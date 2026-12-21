// The door: a signal server (+ an optional quick tunnel) that exists only while a pairing code is waiting.
// oracle_pair {}      -> open the door if closed, make a code, wait in its room for the other side.
// oracle_pair {code}  -> join the other side's room, swap sealed hellos (name + token), done.
// When no code is waiting any more (paired, or 10 minutes passed), the tunnel and the server stop.
import { newToken, newWords, open, roomOf, seal, WORD_RE } from './crypto.ts';
import { ROOM_MS, startSignal, type SignalServer } from './signal.ts';
import { openTunnel, type Tunnel } from './tunnel.ts';

export interface Peer { name: string; theirToken: string; ourToken: string; pairedAt: number; expiresAt: number | null; via: string; mcp?: string }
export interface DoorOptions {
  name: string; tunnel: boolean; port?: number;
  /** where the signal server listens and what the code names when tunnel is false (a tailnet name); default 127.0.0.1 */
  host?: string;
  /** this oracle's own /mcp URL, sent sealed in the hello so the peer can call back (tailnet name or LAN) */
  mcpUrl?: string;
  audit?: (what: string, detail: Record<string, unknown>) => void;
  /** called when a peer is added or removed, to persist and to (un)register its token with arra */
  onChange?: (peer: Peer, kind: 'added' | 'removed') => void;
}
interface Hello { name: string; token: string; forMs: number | null; mcp?: string }

const DURATIONS: Record<string, number | null> = { '15m': 15 * 60_000, '1h': 3_600_000, '7d': 7 * 86_400_000, forever: null };
export const parseFor = (v: unknown) => (typeof v === 'string' && v in DURATIONS ? DURATIONS[v] : 3_600_000);

export class Door {
  private server: SignalServer | null = null;
  private tunnel: Tunnel | null = null;
  private waiting = new Map<string, { expires: number; timer: ReturnType<typeof setTimeout>; ws: WebSocket }>();
  readonly peers = new Map<string, Peer>();
  constructor(private opts: DoorOptions) {}

  /** This oracle's name as peers know it. */
  get name(): string { return this.opts.name; }

  peerList(): Peer[] { return [...this.peers.values()]; }

  status() {
    return {
      door: this.server ? 'open' : 'closed', url: this.tunnel?.url ?? this.server?.url ?? null, tunnel_pid: this.tunnel?.pid ?? null,
      codes_waiting: this.waiting.size,
      peers: this.peerList().map((p) => ({ name: p.name, via: p.via, expires_at: p.expiresAt, callable: !!p.mcp })),
    };
  }

  /** Host side: open the door, make a code, wait in the room. Resolves at once with the code; pairing finishes later. */
  async create(want?: { tunnel?: boolean }): Promise<{ code: string; expires_at: number; via: 'tunnel' | 'tailnet' | 'local' }> {
    const tunnel = want?.tunnel ?? this.opts.tunnel;
    if (this.server && tunnel !== !!this.tunnel) throw new Error(`the door is already open ${this.tunnel ? 'through the tunnel' : 'on the tailnet'}; use that, or wait for its codes to finish`);
    if (!this.server) {
      // a tunnel reaches the signal server on 127.0.0.1; without one it listens on the tailnet name itself
      this.server = startSignal(this.opts.port ?? 47870, tunnel ? '127.0.0.1' : this.opts.host ?? '127.0.0.1');
      if (tunnel) this.tunnel = await openTunnel(this.server.url);
      this.opts.audit?.('door.open', { url: this.tunnel?.url ?? this.server.url, tunnel_pid: this.tunnel?.pid ?? null });
    }
    const words = newWords();
    const host = new URL(this.tunnel?.url ?? this.server.url).host;
    // the host waits in its own room over 127.0.0.1: a fresh quick tunnel takes seconds to route, and only the
    // other side needs it
    let ws: WebSocket;
    try { ws = await this.connect(new URL(this.server.url).host, words); }
    catch (err) { if (this.waiting.size === 0) await this.close(); throw err; }
    const expires = Date.now() + ROOM_MS;
    const timer = setTimeout(() => this.finish(words, 'expired'), ROOM_MS);
    this.waiting.set(words, { expires, timer, ws });
    const via = this.tunnel ? 'tunnel' as const : /^(127\.0\.0\.1|localhost)(:|$)/.test(host) ? 'local' as const : 'tailnet' as const;
    this.handshake(ws, words, null).then(
      (peer) => { this.addPeer(peer, host); this.finish(words, 'paired'); },
      () => this.finish(words, 'failed'),
    );
    return { code: `${words}@${host}`, expires_at: expires, via };
  }

  /** Joiner side: `words@host` from the other oracle. */
  async join(code: string, forMs: number | null): Promise<Peer> {
    const [words, host] = code.split('@');
    if (!WORD_RE.test(words ?? '') || !host) throw new Error('code must look like six-words@host');
    const ws = await this.connect(host, words);
    try {
      const peer = await this.handshake(ws, words, forMs);
      this.addPeer(peer, host);
      return peer;
    } finally { ws.close(); }
  }

  private async connect(host: string, words: string): Promise<WebSocket> {
    // a quick tunnel is https on 443 (no port in the code); our own signal server is plain ws on its port
    const scheme = /:\d+$/.test(host) ? 'ws' : 'wss';
    const ws = new WebSocket(`${scheme}://${host}/join/${await roomOf(words)}`);
    await new Promise<void>((ok, fail) => { ws.onopen = () => ok(); ws.onerror = () => fail(new Error(`cannot reach ${host}`)); });
    return ws;
  }

  /** Both sides send a sealed hello when the room has two; each opens the other's with the same words. */
  private handshake(ws: WebSocket, words: string, forMs: number | null): Promise<Peer> {
    const ourToken = newToken();
    return new Promise((resolve, reject) => {
      ws.onclose = (e) => reject(new Error(e.reason || 'closed before pairing'));
      ws.onmessage = async (e) => {
        try {
          const msg = JSON.parse(String(e.data));
          if (msg.type === 'ready') ws.send(JSON.stringify({ type: 'hello', ...(await seal(words, { name: this.opts.name, token: ourToken, forMs, mcp: this.opts.mcpUrl } satisfies Hello)) }));
          if (msg.type === 'hello') {
            const theirs = await open<Hello>(words, msg);
            const span = forMs ?? theirs.forMs; // the joiner chooses the duration
            resolve({ name: theirs.name, theirToken: theirs.token, ourToken, pairedAt: Date.now(), expiresAt: span === null ? null : Date.now() + span, via: '', mcp: theirs.mcp });
          }
        } catch (err) { reject(err as Error); }
      };
    });
  }

  private addPeer(peer: Peer, host: string) {
    // A fresh code was made here, so whoever holds its words may pair, also under a name already paired (it unpaired
    // on its side and joined again). Refusing left the joiner "paired" and every call 401 (white, 2026-12-08): the
    // old pairing ends, its token is revoked, the new one is registered.
    const old = this.peers.get(peer.name);
    if (old && old.theirToken !== peer.theirToken) {
      this.peers.delete(peer.name);
      this.opts.audit?.('pair.replaced', { peer: peer.name });
      this.opts.onChange?.(old, 'removed');
    }
    const stored = { ...peer, via: host };
    this.peers.set(peer.name, stored);
    this.opts.audit?.('pair.ok', { peer: peer.name, expires_at: peer.expiresAt });
    this.opts.onChange?.(stored, 'added');
  }

  /** End a pairing. `by`: we ended it, or the peer did (its signed bye). */
  unpair(name: string, by: 'us' | 'peer' = 'us'): boolean {
    const peer = this.peers.get(name);
    if (!peer) return false;
    this.peers.delete(name);
    this.opts.audit?.('pair.end', { peer: name, by });
    this.opts.onChange?.(peer, 'removed');
    return true;
  }

  /** Peers kept from before a restart (already checked for expiry by the caller). */
  restore(peers: Peer[]) { for (const p of peers) this.peers.set(p.name, p); }

  private finish(words: string, why: string) {
    const w = this.waiting.get(words);
    if (!w) return;
    clearTimeout(w.timer);
    try { w.ws.close(); } catch { /* closed */ }
    this.waiting.delete(words);
    this.opts.audit?.(`code.${why}`, {});
    if (this.waiting.size === 0) void this.close();
  }

  /** Stop the tunnel by its PID and the signal server. */
  async close() {
    const pid = this.tunnel?.pid ?? null;
    await this.tunnel?.stop();
    this.tunnel = null;
    this.server?.stop();
    if (this.server) this.opts.audit?.('door.close', { tunnel_pid: pid });
    this.server = null;
  }
}
