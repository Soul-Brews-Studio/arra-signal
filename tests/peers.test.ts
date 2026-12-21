// After pairing: each side knows the other's /mcp, the token is registered with arra (host.auth), peers survive a
// restart (host.settings), and the MCP client reads both JSON and SSE answers.
import { expect, test } from 'bun:test';
import { Door, type Peer } from '../src/pair.ts';
import { peerCall, peerTools } from '../src/mcp-client.ts';

test('the hello carries each side\'s MCP URL, and onChange fires added then removed', async () => {
  const seen: string[] = [];
  const m5 = new Door({ name: 'm5', tunnel: false, port: 0, mcpUrl: 'http://m5.example/mcp', onChange: (p, k) => seen.push(`${k}:${p.name}`) });
  const neo = new Door({ name: 'neo', tunnel: false, port: 0, mcpUrl: 'http://neo.example/mcp' });
  const { code } = await m5.create();
  const peer = await neo.join(code, null);
  expect(peer.mcp).toBe('http://m5.example/mcp');
  await Bun.sleep(100);
  expect(m5.peers.get('neo')!.mcp).toBe('http://neo.example/mcp');
  expect(m5.status().peers[0]).toMatchObject({ name: 'neo', callable: true, expires_at: null });
  expect(m5.unpair('neo')).toBe(true);
  expect(seen).toEqual(['added:neo', 'removed:neo']);
});

test('a second pairing under a taken name replaces the first: old token revoked, new one registered', async () => {
  const seen: string[] = [];
  const m5 = new Door({ name: 'm5', tunnel: false, port: 0, onChange: (p, k) => seen.push(`${k}:${p.name}:${p.ourToken.slice(0, 6)}`) });
  const white1 = new Door({ name: 'white', tunnel: false, port: 0 });
  await white1.join((await m5.create()).code, null);
  await Bun.sleep(100);
  const first = m5.peers.get('white')!.ourToken;
  const white2 = new Door({ name: 'white', tunnel: false, port: 0 });
  const again = await white2.join((await m5.create()).code, null);
  await Bun.sleep(100);
  const now = m5.peers.get('white')!;
  expect(now.ourToken).not.toBe(first);
  expect(again.theirToken).toBe(now.ourToken); // what white presents is what m5 accepts
  expect(seen).toEqual([`added:white:${first.slice(0, 6)}`, `removed:white:${first.slice(0, 6)}`, `added:white:${now.ourToken.slice(0, 6)}`]);
  m5.unpair('white');
});

/** A stand-in for arra's /mcp: checks the bearer token, answers initialize, tools/list (as SSE) and tools/call (as JSON). */
function stubMcp(token: string) {
  const calls: Array<{ method: string; auth: string | null }> = [];
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    const auth = req.headers.get('authorization');
    if (auth !== `Bearer ${token}`) return new Response('no', { status: 401 });
    const body = await req.json() as { id?: number; method: string; params?: any };
    calls.push({ method: body.method, auth });
    if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: {} }, { headers: { 'mcp-session-id': 's1' } });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') {
      const data = JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'oracle_search', description: 'search', _meta: { 'arra/implements': ['arra.search/1'] } }] } });
      return new Response(`event: message\ndata: ${data}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `hits for ${body.params.arguments.query}` }] } });
  } });
  return { url: `http://127.0.0.1:${server.port}/mcp`, calls, stop: () => server.stop(true) };
}

test('peerTools reads an SSE tools/list with the interface meta; peerCall reads a JSON tools/call', async () => {
  const stub = stubMcp('t'.repeat(40));
  try {
    expect(await peerTools(stub.url, 't'.repeat(40))).toEqual([{ name: 'oracle_search', description: 'search', implements: ['arra.search/1'] }]);
    expect(await peerCall(stub.url, 't'.repeat(40), 'oracle_search', { query: 'pkill' })).toEqual({ isError: false, text: 'hits for pkill' });
    expect(stub.calls.map((c) => c.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'initialize', 'notifications/initialized', 'tools/call']);
    expect(peerTools(stub.url, 'wrong'.repeat(8))).rejects.toThrow('HTTP 401');
  } finally { stub.stop(); }
});

test('init restores live peers from settings, registers their tokens, drops the expired; peer tools work by <peer>__ name', async () => {
  const stub = stubMcp('their'.repeat(8));
  const store = new Map<string, unknown>();
  const registered: string[] = [];
  const peers: Peer[] = [
    { name: 'neo', theirToken: 'their'.repeat(8), ourToken: 'ours'.repeat(10), pairedAt: 1, expiresAt: null, via: 'x', mcp: stub.url },
    { name: 'old', theirToken: 'a'.repeat(40), ourToken: 'b'.repeat(40), pairedAt: 1, expiresAt: Date.now() - 1, via: 'x' },
  ];
  store.set('peers', peers);
  const ctx = { source: 'init', config: { name: 'm5', tunnel: false, port: 0 }, host: {
    settings: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: unknown) => { store.set(k, v); } },
    auth: { registerPeerToken: (p: string, t: string) => { registered.push(`${p}:${t.length}`); }, revokePeer: (p: string) => { registered.push(`-${p}`); return true; } },
  } };
  const plugin = await import('../index.ts');
  try {
    expect(plugin.init(ctx)).toEqual({ restored: 1, expired: 1 });
    expect(registered).toEqual(['neo:40']);
    expect((store.get('peers') as Peer[]).map((p) => p.name)).toEqual(['neo']);
    const tools = await plugin.peerToolsTool({ ...ctx, body: { peer: 'neo' } });
    expect(tools).toMatchObject({ peer: 'neo', tools: [{ name: 'oracle_search', as: 'neo__search' }] });
    expect(await plugin.peerCallTool({ ...ctx, body: { peer: 'neo', tool: 'neo__search', args: { query: 'q' } } }))
      .toEqual({ peer: 'neo', tool: 'oracle_search', isError: false, text: 'hits for q' });
    expect(await plugin.peerCallTool({ ...ctx, body: { peer: 'old', tool: 'x' } })).toMatchObject({ ok: false, error: expect.stringContaining('not paired') });
    expect(await plugin.unpairTool({ ...ctx, body: { peer: 'neo' } })).toEqual({ unpaired: true, peer: 'neo', bye: 'not sent: neo offers no arra.bye/1 tool (an older arra-signal)' });
    expect(registered).toEqual(['neo:40', '-neo']);
    expect(store.get('peers')).toEqual([]);
  } finally { stub.stop(); await plugin.destroy(); }
});
