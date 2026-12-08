// The signaling server: rooms by pairing code, relays offer/answer/ICE only. Never memory, never arra's API.
// Same guards as the spike (docs/memory-federation/spike in arra-oracle-v3): room id checked before any room
// exists, 4 KB messages, 2 peers per room, 10-minute rooms.
export const MAX_MSG = 4096;
export const MAX_PEERS = 2;
export const ROOM_MS = 10 * 60_000;
/** A room is sha256(pairing words), first 32 hex chars: the words themselves never reach this server or the tunnel. */
export const CODE_RE = /^[a-f0-9]{32}$/;

type Ws = { send(m: string): void; close(code?: number, reason?: string): void; data: { code: string } };
interface Room { peers: Set<Ws>; born: number }

export interface SignalServer { port: number; url: string; stop(): void; rooms(): number }

/** Start on 127.0.0.1 by default; `hostname` = a tailnet address when pairing without a tunnel. `port: 0` picks a free one (tests). */
export function startSignal(port = 47870, hostname = '127.0.0.1'): SignalServer {
  const rooms = new Map<string, Room>();
  const server = Bun.serve<{ code: string }, never>({
    port, hostname,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === '/health') return new Response('ok');
      const code = url.pathname.startsWith('/join/') ? url.pathname.slice('/join/'.length) : '';
      if (!CODE_RE.test(code)) return new Response('bad code', { status: 400 });
      return srv.upgrade(req, { data: { code } }) ? undefined : new Response('upgrade required', { status: 426 });
    },
    websocket: {
      maxPayloadLength: MAX_MSG,
      open(ws) {
        const { code } = ws.data;
        const room = rooms.get(code) ?? { peers: new Set<Ws>(), born: Date.now() };
        if (room.peers.size >= MAX_PEERS || Date.now() - room.born > ROOM_MS) { ws.close(4001, 'room full or expired'); return; }
        room.peers.add(ws as unknown as Ws); rooms.set(code, room);
        if (room.peers.size === MAX_PEERS) {
          for (const p of room.peers) p.send(JSON.stringify({ type: 'ready', initiator: p === (ws as unknown as Ws) }));
        }
      },
      message(ws, msg) {
        const text = String(msg);
        if (text.length > MAX_MSG) { ws.close(4002, 'too big'); return; }
        for (const p of rooms.get(ws.data.code)?.peers ?? []) if (p !== (ws as unknown as Ws)) p.send(text);
      },
      close(ws) {
        const room = rooms.get(ws.data.code);
        room?.peers.delete(ws as unknown as Ws);
        if (room && room.peers.size === 0) rooms.delete(ws.data.code);
      },
    },
  });
  return { port: server.port, url: `http://${hostname}:${server.port}`, stop: () => server.stop(true), rooms: () => rooms.size };
}
