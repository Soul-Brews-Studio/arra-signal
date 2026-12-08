// oracle_fed_call: one call by interface, sent to every live peer that implements it, answers merged.
// The merge mirrors arra's src/federation interfaces (a plugin may not import arra's source):
// arra.search/1 = reciprocal rank fusion with every hit tagged by oracle; anything else = keep every answer.
import type { Peer } from './pair.ts';
import { peerCall, peerTools } from './mcp-client.ts';

export interface PeerAnswer { peer: string; tool?: string; ok: boolean; text?: string; error?: string }
const RRF_K = 60;

/** Which tool on this peer implements the interface (tools/list, cached per peer for 5 minutes). */
const cache = new Map<string, { at: number; byIface: Map<string, string> }>();
export async function toolFor(peer: Peer, iface: string): Promise<string | null> {
  let c = cache.get(peer.name);
  if (!c || Date.now() - c.at > 300_000) {
    const byIface = new Map<string, string>();
    for (const t of await peerTools(peer.mcp!, peer.theirToken)) for (const i of t.implements) if (!byIface.has(i)) byIface.set(i, t.name);
    c = { at: Date.now(), byIface };
    cache.set(peer.name, c);
  }
  const hit = c.byIface.get(iface);
  if (hit || Date.now() - c.at < 10_000) return hit ?? null;
  cache.delete(peer.name); // a miss from an older list: the peer may have gained the tool since (an upgrade), ask once more
  return toolFor(peer, iface);
}
export const clearToolCache = () => cache.clear();

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`no answer in ${ms / 1000} s`)), ms))]);
}

export async function fanOut(peers: Peer[], iface: string, args: Record<string, unknown>, timeoutMs = 120_000): Promise<PeerAnswer[]> {
  return Promise.all(peers.map(async (peer): Promise<PeerAnswer> => {
    try {
      const tool = await withTimeout(toolFor(peer, iface), timeoutMs);
      if (!tool) return { peer: peer.name, ok: false, error: `does not implement ${iface}` };
      const r = await withTimeout(peerCall(peer.mcp!, peer.theirToken, tool, args), timeoutMs);
      return { peer: peer.name, tool, ok: !r.isError, ...(r.isError ? { error: r.text } : { text: r.text }) };
    } catch (err) {
      return { peer: peer.name, ok: false, error: (err as Error).message };
    }
  }));
}

/** arra.search/1: each peer's results (JSON {results:[...]}) fused by rank; every hit says which oracle it came from. */
export function mergeSearch(answers: PeerAnswer[], limit = 20) {
  const scored: Array<{ oracle: string; score: number; hit: Record<string, unknown> }> = [];
  for (const a of answers) {
    if (!a.ok || !a.text) continue;
    let results: unknown[] = [];
    try { const j = JSON.parse(a.text); results = Array.isArray(j) ? j : Array.isArray(j?.results) ? j.results : []; } catch { continue; }
    results.forEach((hit, rank) => scored.push({ oracle: a.peer, score: 1 / (RRF_K + rank + 1), hit: hit as Record<string, unknown> }));
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, limit).map((s) => ({ oracle: s.oracle, ...s.hit }));
}
