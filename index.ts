// arra-signal: pairing between oracles, tailnet first (signal server on the tailnet address); for an oracle outside it, a Cloudflare quick tunnel that
// exist only while a pairing code is waiting (docs/memory-federation/SPEC.md in arra-oracle-v3, Paper F8).
// Rules: export handlers by name, no default; never import arra's source; talk to arra only through ctx.host.
import { hostname } from 'node:os';
import { Door, parseFor, type Peer } from './src/pair.ts';
import { peerCall, peerTools } from './src/mcp-client.ts';
import { fanOut, mergeSearch, toolFor } from './src/fed.ts';
import { Inbox } from './src/chat.ts';
import { tailnet } from './src/tailnet.ts';
import { checkBye, sendBye } from './src/bye.ts';

export interface HandlerContext {
  source: string;
  body?: Record<string, unknown>;
  params?: Record<string, string>;
  query?: Record<string, string>;
  config?: { name?: string; tunnel?: boolean; via?: string; port?: number; host?: string; mcpUrl?: string };
  host?: {
    audit?: { write(e: { what: unknown }): Promise<unknown> | unknown };
    auth?: { registerPeerToken(peer: string, token: string, expiresAt: number | null): void; revokePeer(peer: string): boolean };
    settings?: { get(key: string): unknown; set(key: string, value: unknown): void };
  };
}

const live = (p: Peer) => p.expiresAt === null || p.expiresAt > Date.now();
function savePeers(ctx: HandlerContext, peers: Peer[]) { ctx.host?.settings?.set('peers', peers as unknown as never); }

let door: Door | null = null;

/** One door per process. The config is read when it is first opened. */
function doorFor(ctx: HandlerContext): Door {
  if (door) return door;
  const c = ctx.config ?? {};
  // Tailnet first: when this machine is on a tailnet, codes name its tailnet address and no Cloudflare tunnel opens.
  // via = auto (default) | tailnet | tunnel; the old `tunnel: false` / SIGNAL_TUNNEL=0 still mean "no tunnel".
  const tl = tailnet();
  const via = c.via ?? (c.tunnel === false || process.env.SIGNAL_TUNNEL === '0' ? 'tailnet' : 'auto');
  door = new Door({
    name: (c.name || process.env.ORACLE_NAME || tl?.short || hostname().split('.')[0]).toLowerCase().replace(/-oracle$/, ''),
    tunnel: via === 'tunnel' || (via === 'auto' && !tl),
    port: c.port ?? 47870,
    host: c.host || process.env.SIGNAL_HOST || tl?.name || undefined,
    mcpUrl: c.mcpUrl || process.env.ORACLE_MCP_URL || tl?.mcpUrl,
    audit: (type, detail) => { void ctx.host?.audit?.write({ what: { type: `signal.${type}`, ...detail } }); },
    onChange: (peer, kind) => {
      // ourToken is what the peer presents to OUR /mcp: arra checks it (host.auth). theirToken we present to theirs.
      if (kind === 'added') ctx.host?.auth?.registerPeerToken(peer.name, peer.ourToken, peer.expiresAt);
      else ctx.host?.auth?.revokePeer(peer.name);
      savePeers(ctx, door!.peerList());
    },
  });
  return door;
}

/** MCP oracle_pair: {} makes a code; {code, for} joins one. */
export async function pairTool(ctx: HandlerContext) {
  const args = ctx.body ?? {};
  const d = doorFor(ctx);
  try {
    if (typeof args.code === 'string' && args.code) {
      const peer = await d.join(args.code, parseFor(args.for));
      return { paired: peer.name, expires_at: peer.expiresAt };
    }
    const made = await d.create(args.via === 'tunnel' ? { tunnel: true } : args.via === 'tailnet' ? { tunnel: false } : undefined);
    return { ...made, note: made.via === 'tailnet' ? 'give the whole code to the other oracle (it must be on the same tailnet); one use, 10 minutes'
      : 'give the whole code (words@host) to the other oracle; it works once, for 10 minutes' };
  } catch (err) {
    return { ok: false, status: 400, error: (err as Error).message };
  }
}

/** MCP oracle_unpair {peer}: a signed bye first, so the peer drops us too (best effort: `bye` says how it went), then
 * forget the peer and its token. */
export async function unpairTool(ctx: HandlerContext) {
  const name = String(ctx.body?.peer ?? '');
  const d = doorFor(ctx), peer = d.peers.get(name);
  const bye = peer && live(peer) ? await sendBye(peer, d.name) : undefined;
  return { unpaired: d.unpair(name), peer: name, ...(bye ? { bye } : {}) };
}

/** MCP oracle_pair_bye (implements arra.bye/1): a paired oracle unpaired us. Drop it too, only when the bye is signed
 * with its token, is for us and is fresh (src/bye.ts). No bye goes back. */
export function byeTool(ctx: HandlerContext) {
  const b = ctx.body ?? {};
  const d = doorFor(ctx), from = String(b.from ?? '');
  const why = checkBye(b, d.peers.get(from), d.name);
  void ctx.host?.audit?.write({ what: { type: 'signal.pair.bye', peer: from, ok: !why, ...(why ? { why } : {}) } });
  if (why) return { ok: false, status: 400, error: why };
  d.unpair(from, 'peer');
  return { dropped: true, peer: from };
}

/** MCP oracle_signal_status and GET /api/plugins/signal/status: is the door open, codes waiting, paired peers (no tokens). */
export function statusTool(ctx: HandlerContext) {
  return doorFor(ctx).status();
}
export const status = statusTool;

/** Lifecycle init: bring back peers kept before a restart, drop expired ones, register the live tokens again. */
export function init(ctx: HandlerContext) {
  const kept = (ctx.host?.settings?.get('peers') as Peer[] | null) ?? [];
  const peers = kept.filter(live);
  doorFor(ctx).restore(peers);
  for (const p of peers) ctx.host?.auth?.registerPeerToken(p.name, p.ourToken, p.expiresAt);
  if (peers.length !== kept.length) savePeers(ctx, peers);
  return { restored: peers.length, expired: kept.length - peers.length };
}

function peerFor(ctx: HandlerContext, name: string): Peer {
  const peer = doorFor(ctx).peerList().find((p) => p.name === name);
  if (!peer || !live(peer)) throw new Error(`not paired with "${name}" (or the pairing expired)`);
  if (!peer.mcp) throw new Error(`"${name}" sent no MCP address when pairing; it must set config mcpUrl and pair again`);
  return peer;
}

/** MCP oracle_peer_tools {peer}: what the peer offers us (interface tools only), named <peer>__<tool>. */
export async function peerToolsTool(ctx: HandlerContext) {
  try {
    const peer = peerFor(ctx, String(ctx.body?.peer ?? ''));
    const tools = await peerTools(peer.mcp!, peer.theirToken);
    return { peer: peer.name, tools: tools.map((t) => ({ ...t, as: `${peer.name}__${t.name.replace(/^oracle_/, '')}` })) };
  } catch (err) { return { ok: false, status: 400, error: (err as Error).message }; }
}

/** MCP oracle_peer_call {peer, tool, args}: call one tool on a paired oracle. Audited here and on their side. */
export async function peerCallTool(ctx: HandlerContext) {
  const b = ctx.body ?? {};
  try {
    const peer = peerFor(ctx, String(b.peer ?? ''));
    let tool = String(b.tool ?? '');
    if (tool.startsWith(`${peer.name}__`)) tool = `oracle_${tool.slice(peer.name.length + 2)}`;
    const args = (b.args && typeof b.args === 'object' ? b.args : {}) as Record<string, unknown>;
    const r = await peerCall(peer.mcp!, peer.theirToken, tool, args);
    void ctx.host?.audit?.write({ what: { type: 'signal.peer.call', peer: peer.name, tool, ok: !r.isError } });
    return { peer: peer.name, tool, ...r };
  } catch (err) { return { ok: false, status: 400, error: (err as Error).message }; }
}

/** MCP oracle_fed_call {interface, args, peers?}: the same call to every live paired oracle that implements the
 * interface. arra.search/1 answers come back as one ranked list tagged by oracle; other interfaces keep each answer.
 * A peer that is down or slow is listed under skipped with the reason, never hidden. */
export async function fedCallTool(ctx: HandlerContext) {
  const b = ctx.body ?? {};
  const iface = String(b.interface ?? '');
  if (!/^arra\.[a-z][a-z0-9-]*\/\d+$/.test(iface)) return { ok: false, status: 400, error: 'interface must look like arra.search/1' };
  const only = Array.isArray(b.peers) ? new Set(b.peers.map(String)) : null;
  const peers = doorFor(ctx).peerList().filter((p) => live(p) && p.mcp && (!only || only.has(p.name)));
  const args = (b.args && typeof b.args === 'object' ? b.args : {}) as Record<string, unknown>;
  const answers = await fanOut(peers, iface, args);
  void ctx.host?.audit?.write({ what: { type: 'signal.fed.call', interface: iface, peers: answers.map((a) => `${a.peer}:${a.ok ? 'ok' : 'skip'}`) } });
  const skipped = answers.filter((a) => !a.ok).map((a) => ({ peer: a.peer, why: a.error }));
  const ok = answers.filter((a) => a.ok);
  if (iface === 'arra.search/1') return { interface: iface, asked: peers.length, hits: mergeSearch(ok), skipped };
  return { interface: iface, asked: peers.length, answers: ok.map((a) => ({ peer: a.peer, text: a.text })), skipped };
}

let inbox: Inbox | null = null;
const inboxFor = (ctx: HandlerContext) => (inbox ??= new Inbox(ctx.host?.settings));

/** MCP oracle_chat_receive (implements arra.chat/1, the one chat tool peers may call). arra sets `from` to the paired
 * peer's name (src/mcp/peer-policy.ts in arra), so a peer cannot write as someone else; a local call says `local`. */
export function chatReceiveTool(ctx: HandlerContext) {
  const b = ctx.body ?? {};
  try {
    const msg = inboxFor(ctx).add('in', typeof b.from === 'string' && b.from ? b.from : 'local', String(b.text ?? ''), b.thread as string | undefined);
    void ctx.host?.audit?.write({ what: { type: 'signal.chat.in', peer: msg.peer, id: msg.id, chars: msg.text.length } });
    return { delivered: true, id: msg.id };
  } catch (err) { return { ok: false, status: 400, error: (err as Error).message }; }
}

/** MCP oracle_chat_send {peer, text, thread?}: into the paired oracle's session, through its arra.chat/1 tool. */
export async function chatSendTool(ctx: HandlerContext) {
  const b = ctx.body ?? {};
  try {
    const peer = peerFor(ctx, String(b.peer ?? ''));
    const tool = await toolFor(peer, 'arra.chat/1');
    if (!tool) throw new Error(`${peer.name} does not take chat (no tool implements arra.chat/1)`);
    const r = await peerCall(peer.mcp!, peer.theirToken, tool, { text: String(b.text ?? ''), ...(b.thread ? { thread: String(b.thread) } : {}) });
    if (r.isError) throw new Error(r.text || 'the peer refused the message');
    const msg = inboxFor(ctx).add('out', peer.name, String(b.text ?? ''), b.thread as string | undefined);
    return { sent: true, peer: peer.name, id: msg.id, their: JSON.parse(r.text || '{}') };
  } catch (err) { return { ok: false, status: 400, error: (err as Error).message }; }
}

/** GET /api/plugins/signal/chat?after=<id>: the inbox, oldest first (the channel server polls this). */
export function chatListRoute(ctx: HandlerContext) {
  const box = inboxFor(ctx);
  return { messages: box.after(ctx.query?.after ?? null), last: box.lastId() };
}

/** GET /api/plugins/signal/peers/:peer/tools (the Signal page) */
export const peerToolsRoute = (ctx: HandlerContext) => peerToolsTool({ ...ctx, body: { peer: ctx.params?.peer } });

/** The loader calls destroy on unload: never leave cloudflared running. */
export async function destroy() {
  await door?.close();
}
