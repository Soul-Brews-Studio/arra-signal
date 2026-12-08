// arra.chat/1 (arra-oracle-v3#3168): the inbox, receive/send through a paired peer, and the Claude channel server.
import { expect, test } from 'bun:test';
import { Inbox } from '../src/chat.ts';
import { clearToolCache } from '../src/fed.ts';

test('the inbox numbers messages, reads "after", keeps 200, survives a restart through the store, refuses empty text', () => {
  const saved = new Map<string, unknown>();
  const store = { get: (k: string) => saved.get(k) ?? null, set: (k: string, v: unknown) => { saved.set(k, v); } };
  const box = new Inbox(store);
  for (let i = 0; i < 205; i++) box.add('in', 'white', `m${i}`);
  expect(box.after(null, 500).length).toBe(200);
  expect(box.lastId()).toBe('205');
  expect(box.after('203').map((m) => m.text)).toEqual(['m203', 'm204']);
  const again = new Inbox(store);
  expect(again.add('out', 'white', 'next').id).toBe('206');
  expect(() => again.add('in', 'x', '   ')).toThrow('empty');
});

test('receive stores what arra stamped as from; send goes through the peer\'s arra.chat/1 tool and is kept as out', async () => {
  clearToolCache();
  const got: any[] = [];
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    const b = await req.json() as any;
    if (b.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: b.id, result: {} }, { headers: { 'mcp-session-id': 's' } });
    if (b.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (b.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: b.id, result: { tools: [{ name: 'oracle_chat_receive', _meta: { 'arra/implements': ['arra.chat/1'] } }] } });
    got.push(b.params);
    return Response.json({ jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: '{"delivered":true,"id":"9"}' }] } });
  } });
  const plugin = await import('../index.ts');
  const store = new Map<string, unknown>();
  const ctx = { source: 'test', config: { name: 'm5', tunnel: false, port: 0 }, host: {
    settings: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: unknown) => { store.set(k, v); } },
    auth: { registerPeerToken() {}, revokePeer: () => true },
  } };
  try {
    plugin.init({ ...ctx, host: { ...ctx.host, settings: { get: (k: string) => (k === 'peers' ? [{ name: 'white', theirToken: 't'.repeat(40), ourToken: 'o'.repeat(40), pairedAt: 0, expiresAt: null, via: '', mcp: `http://127.0.0.1:${server.port}/mcp` }] : null), set() {} } } });
    expect(plugin.chatReceiveTool({ ...ctx, body: { text: 'hello m5', from: 'white', thread: 'demo' } })).toMatchObject({ delivered: true });
    expect(await plugin.chatSendTool({ ...ctx, body: { peer: 'white', text: 'hi white' } })).toMatchObject({ sent: true, peer: 'white', their: { delivered: true, id: '9' } });
    expect(got).toEqual([{ name: 'oracle_chat_receive', arguments: { text: 'hi white' } }]);
    const list = plugin.chatListRoute({ ...ctx, query: {} }).messages.map((m: any) => `${m.dir}:${m.peer}:${m.text}`);
    expect(list.slice(-2)).toEqual(['in:white:hello m5', 'out:white:hi white']);
    expect(await plugin.chatSendTool({ ...ctx, body: { peer: 'nobody', text: 'x' } })).toMatchObject({ ok: false });
  } finally { server.stop(true); await plugin.destroy(); }
});

test('the channel server: claude/channel capability, an IN message becomes notifications/claude/channel, reply posts back', async () => {
  let served = 0; const posted: any[] = [];
  const arra = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.endsWith('/chat/send')) { posted.push(await req.json()); return Response.json({ sent: true, peer: 'white', id: '8' }); }
    if (url.pathname.endsWith('/chat')) {
      served++;
      if (url.searchParams.get('after') === '999999999') return Response.json({ messages: [], last: '6' });
      if (url.searchParams.get('after') === '6') return Response.json({ messages: [{ id: '7', dir: 'in', peer: 'white', text: 'hello from white', thread: 'demo' }, { id: '8', dir: 'out', peer: 'white', text: 'mine' }], last: '8' });
      return Response.json({ messages: [], last: '8' });
    }
    return new Response('no', { status: 404 });
  } });
  const proc = Bun.spawn(['bun', 'bin/chat-channel.ts'], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, ARRA_URL: `http://127.0.0.1:${arra.port}`, CHAT_POLL_MS: '100' } });
  const lines: any[] = [];
  // one reader loop for the whole test: a fresh read() raced against a timer would drop the chunk it resolves with
  void (async () => {
    let buf = '';
    for await (const chunk of proc.stdout) {
      buf += new TextDecoder().decode(chunk);
      let k; while ((k = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, k))); buf = buf.slice(k + 1); }
    }
  })();
  const until = async (pred: (m: any) => boolean) => {
    for (let i = 0; i < 40; i++) { const hit = lines.find(pred); if (hit) return hit; await Bun.sleep(100); }
    throw new Error(`not seen; got ${JSON.stringify(lines).slice(0, 300)}`);
  };
  const send = (m: unknown) => { proc.stdin.write(`${JSON.stringify(m)}\n`); proc.stdin.flush(); };
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    const init = await until((m) => m.id === 1);
    expect(init.result.capabilities.experimental).toEqual({ 'claude/channel': {} });
    const note = await until((m) => m.method === 'notifications/claude/channel');
    expect(note.params).toEqual({ content: 'hello from white', meta: { from: 'white', id: '7', thread: 'demo' } });
    expect(lines.filter((m) => m.method === 'notifications/claude/channel').length).toBe(1); // the out message is not pushed
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'reply', arguments: { to: 'white', text: 'got it', thread: 'demo' } } });
    expect((await until((m) => m.id === 2)).result.content[0].text).toBe('sent to white (id 8)');
    expect(posted).toEqual([{ peer: 'white', text: 'got it', thread: 'demo' }]);
  } finally { proc.kill(); arra.stop(true); }
});
