// The signed bye (arra-oracle-v3 issue #3170, step 5): unpairing on one side tells the other, so it drops the
// pairing too instead of keeping a token nobody will use. The bye goes to the peer's arra.bye/1 tool with the token
// the peer gave us (its /mcp checks it as peer:<us>), and is signed with that same token: HMAC-SHA256 over who, to
// whom and when. Only the two paired oracles hold it, so no one else can end a pairing; a bye older than 5 minutes,
// or meant for another oracle, is refused.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Peer } from './pair.ts';
import { peerCall } from './mcp-client.ts';
import { toolFor } from './fed.ts';

export const BYE_IFACE = 'arra.bye/1';
export const BYE_MAX_AGE_MS = 5 * 60_000;
export interface Bye { from: string; to: string; at: number; sig: string }

export const byeSig = (token: string, from: string, to: string, at: number): string =>
  createHmac('sha256', token).update(`${BYE_IFACE}\n${from}\n${to}\n${at}`).digest('hex');

/** The bye `us` sends to `peer`, signed with the token we present to it. */
export const makeBye = (peer: Peer, us: string, at = Date.now()): Bye =>
  ({ from: us, to: peer.name, at, sig: byeSig(peer.theirToken, us, peer.name, at) });

/** null when the bye is from `peer` (signed with the token it presents to us), for us, and fresh; else why not. */
export function checkBye(b: Partial<Bye>, peer: Peer | undefined, us: string, now = Date.now()): string | null {
  if (!peer || peer.name !== b.from) return `not paired with "${b.from ?? ''}"`;
  if (b.to !== us) return 'this bye is for another oracle';
  if (typeof b.at !== 'number' || !Number.isFinite(b.at) || Math.abs(now - b.at) > BYE_MAX_AGE_MS) return 'the bye is stale (or has no time)';
  const want = Buffer.from(byeSig(peer.ourToken, peer.name, us, b.at));
  const got = Buffer.from(String(b.sig ?? ''));
  return got.length === want.length && timingSafeEqual(got, want) ? null : 'bad signature';
}

/** Say goodbye to `peer`: 'sent', or why not (no address, an older plugin, unreachable, refused). Never throws. */
export async function sendBye(peer: Peer, us: string, timeoutMs = 10_000): Promise<string> {
  if (!peer.mcp) return 'not sent: the peer gave no MCP address';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = async () => {
    const tool = await toolFor(peer, BYE_IFACE);
    if (!tool) return `not sent: ${peer.name} offers no ${BYE_IFACE} tool (an older arra-signal)`;
    const r = await peerCall(peer.mcp!, peer.theirToken, tool, { ...makeBye(peer, us) });
    return r.isError ? `refused: ${r.text}` : 'sent';
  };
  try {
    return await Promise.race([send(), new Promise<string>((ok) => { timer = setTimeout(() => ok(`not sent: no answer in ${timeoutMs / 1000} s`), timeoutMs); })]);
  } catch (err) {
    return `not sent: ${(err as Error).message}`;
  } finally { clearTimeout(timer); }
}
