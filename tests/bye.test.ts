// The signed bye (arra-oracle-v3 #3170 step 5): m5 unpairs white, white drops m5 too. The bye travels as a real MCP
// tools/call to white's arra.bye/1 tool with the token m5 presents to white, and only a bye signed with that token,
// meant for white and fresh, ends the pairing there.
import { afterEach, expect, test } from 'bun:test';
import type { Peer } from '../src/pair.ts';
import { BYE_MAX_AGE_MS, byeSig, makeBye, sendBye } from '../src/bye.ts';
import { clearToolCache } from '../src/fed.ts';

const M5_TO_WHITE = 'k'.repeat(43), WHITE_TO_M5 = 'w'.repeat(43);

/** white's /mcp: checks the bearer m5 holds, lists oracle_pair_bye (arra.bye/1), runs the real handler on tools/call. */
function whiteMcp(handle: (args: Record<string, unknown>) => unknown) {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    if (req.headers.get('authorization') !== `Bearer ${M5_TO_WHITE}`) return new Response('no', { status: 401 });
    const body = await req.json() as { id?: number; method: string; params?: any };
    if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: {} }, { headers: { 'mcp-session-id': 's1' } });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'oracle_pair_bye', _meta: { 'arra/implements': ['arra.bye/1'] } }] } });
    const out = handle(body.params.arguments) as Record<string, unknown>;
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }], ...(out.ok === false ? { isError: true } : {}) } });
  } });
  return { url: `http://127.0.0.1:${server.port}/mcp`, stop: () => server.stop(true) };
}

/** The plugin module plays white: m5 is restored as a paired peer, its token registered. */
async function white() {
  const store = new Map<string, unknown>([['peers', [{ name: 'm5', theirToken: WHITE_TO_M5, ourToken: M5_TO_WHITE, pairedAt: 1, expiresAt: null, via: 'x' }]]]);
  const log: string[] = [];
  const ctx = { source: 'test', config: { name: 'white', tunnel: false, port: 0 }, host: {
    settings: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: unknown) => { store.set(k, v); } },
    auth: { registerPeerToken: (p: string) => { log.push(`+${p}`); }, revokePeer: (p: string) => { log.push(`-${p}`); return true; } },
    audit: { write: (e: { what: any }) => { log.push(`${e.what.type}:${e.what.ok ?? e.what.by ?? ''}`); } },
  } };
  const plugin = await import('../index.ts');
  plugin.init(ctx);
  return { plugin, ctx, log, peers: () => (store.get('peers') as Peer[]).map((p) => p.name) };
}

const m5sView = (mcp: string): Peer => ({ name: 'white', theirToken: M5_TO_WHITE, ourToken: WHITE_TO_M5, pairedAt: 1, expiresAt: null, via: 'x', mcp });
afterEach(() => clearToolCache());

test('m5 unpairs white: the signed bye reaches white, white drops m5 and revokes its token', async () => {
  const w = await white();
  const mcp = whiteMcp((args) => w.plugin.byeTool({ ...w.ctx, body: args }));
  try {
    expect(await sendBye(m5sView(mcp.url), 'm5')).toBe('sent');
    expect(w.peers()).toEqual([]);
    expect(w.log).toEqual(['+m5', 'signal.pair.bye:true', 'signal.pair.end:peer', '-m5']);
  } finally { mcp.stop(); await w.plugin.destroy(); }
});

test('a forged, stale or misaddressed bye is refused and white keeps m5', async () => {
  const w = await white();
  const now = Date.now();
  const bye = (over: Record<string, unknown>) => w.plugin.byeTool({ ...w.ctx, body: { ...makeBye(m5sView('x'), 'm5', now), ...over } });
  try {
    expect(bye({ sig: byeSig('x'.repeat(43), 'm5', 'white', now) })).toMatchObject({ ok: false, error: 'bad signature' });
    const old = now - BYE_MAX_AGE_MS - 1;
    expect(bye({ at: old, sig: byeSig(M5_TO_WHITE, 'm5', 'white', old) })).toMatchObject({ ok: false, error: expect.stringContaining('stale') });
    expect(bye({ to: 'neo' })).toMatchObject({ ok: false, error: 'this bye is for another oracle' });
    expect(bye({ from: 'neo' })).toMatchObject({ ok: false, error: 'not paired with "neo"' });
    expect(w.peers()).toEqual(['m5']);
  } finally { await w.plugin.destroy(); }
});

test('a peer that cannot be reached or gave no address: the bye says why, it never throws', async () => {
  expect(await sendBye({ ...m5sView(''), mcp: undefined }, 'm5')).toBe('not sent: the peer gave no MCP address');
  expect(await sendBye(m5sView('http://127.0.0.1:1/mcp'), 'm5')).toStartWith('not sent:');
});
