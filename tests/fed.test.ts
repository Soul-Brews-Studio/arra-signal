// oracle_fed_call: one search to every paired oracle; hits fused by rank and tagged; a dead peer is skipped, said so.
import { expect, test } from 'bun:test';
import type { Peer } from '../src/pair.ts';
import { clearToolCache, fanOut, mergeSearch } from '../src/fed.ts';

function oracle(token: string, hits: string[], implementsSearch = true) {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    if (req.headers.get('authorization') !== `Bearer ${token}`) return new Response('no', { status: 401 });
    const b = await req.json() as { id?: number; method: string };
    if (b.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: b.id, result: {} }, { headers: { 'mcp-session-id': 's' } });
    if (b.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (b.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: b.id, result: { tools: [
      { name: 'oracle_search', _meta: { 'arra/implements': implementsSearch ? ['arra.search/1'] : [] } }] } });
    return Response.json({ jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: JSON.stringify({ results: hits.map((id) => ({ id })) }) }] } });
  } });
  return { url: `http://127.0.0.1:${server.port}/mcp`, stop: () => server.stop(true) };
}
const peer = (name: string, mcp: string, token: string): Peer => ({ name, mcp, theirToken: token, ourToken: 'o'.repeat(40), pairedAt: 0, expiresAt: null, via: '' });

test('two peers answer, one is down and one lacks the interface: hits fused and tagged, the rest skipped with a reason', async () => {
  clearToolCache();
  const neo = oracle('n'.repeat(40), ['n1', 'n2']);
  const ath = oracle('a'.repeat(40), ['a1']);
  const plain = oracle('p'.repeat(40), ['x'], false);
  try {
    const answers = await fanOut([
      peer('neo', neo.url, 'n'.repeat(40)), peer('athena', ath.url, 'a'.repeat(40)),
      peer('plain', plain.url, 'p'.repeat(40)), peer('gone', 'http://127.0.0.1:1/mcp', 'g'.repeat(40)),
    ], 'arra.search/1', { query: 'pkill' });
    expect(answers.filter((a) => a.ok).map((a) => a.peer).sort()).toEqual(['athena', 'neo']);
    expect(answers.find((a) => a.peer === 'plain')!.error).toBe('does not implement arra.search/1');
    expect(answers.find((a) => a.peer === 'gone')!.ok).toBe(false);
    const hits = mergeSearch(answers);
    expect(hits.map((h) => `${h.oracle}:${h.id}`)).toEqual(['neo:n1', 'athena:a1', 'neo:n2']);
  } finally { neo.stop(); ath.stop(); plain.stop(); }
});

test('a slow peer is cut at the timeout instead of holding the whole call', async () => {
  clearToolCache();
  const slow = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async () => { await Bun.sleep(2000); return new Response('late'); } });
  try {
    const t0 = Date.now();
    const [a] = await fanOut([peer('slow', `http://127.0.0.1:${slow.port}/mcp`, 's'.repeat(40))], 'arra.search/1', {}, 200);
    expect(a).toMatchObject({ ok: false, error: 'no answer in 0.2 s' });
    expect(Date.now() - t0).toBeLessThan(1000);
  } finally { slow.stop(true); }
});
