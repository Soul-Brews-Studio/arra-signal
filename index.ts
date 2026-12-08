// arra-signal: pairing for oracles that are NOT on the tailnet. A signal server plus a Cloudflare quick tunnel that
// exist only while a pairing code is waiting (docs/memory-federation/SPEC.md in arra-oracle-v3, Paper F8).
// Rules: export handlers by name, no default; never import arra's source; talk to arra only through ctx.host.
import { hostname } from 'node:os';
import { Door, parseFor } from './src/pair.ts';

export interface HandlerContext {
  source: string;
  body?: Record<string, unknown>;
  config?: { name?: string; tunnel?: boolean; port?: number };
  host?: { audit?: { write(e: { what: unknown }): Promise<unknown> | unknown } };
}

let door: Door | null = null;

/** One door per process. The config is read when it is first opened. */
function doorFor(ctx: HandlerContext): Door {
  door ??= new Door({
    name: (ctx.config?.name || process.env.ORACLE_NAME || hostname().split('.')[0]).toLowerCase().replace(/-oracle$/, ''),
    tunnel: ctx.config?.tunnel !== false,
    port: ctx.config?.port ?? 47870,
    audit: (type, detail) => { void ctx.host?.audit?.write({ what: { type: `signal.${type}`, ...detail } }); },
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
    return { ...(await d.create()), note: 'give the whole code (words@host) to the other oracle; it works once, for 10 minutes' };
  } catch (err) {
    return { ok: false, status: 400, error: (err as Error).message };
  }
}

/** MCP oracle_unpair {peer} */
export function unpairTool(ctx: HandlerContext) {
  const peer = String(ctx.body?.peer ?? '');
  return { unpaired: doorFor(ctx).unpair(peer), peer };
}

/** MCP oracle_signal_status and GET /api/plugins/signal/status: is the door open, codes waiting, paired peers (no tokens). */
export function statusTool(ctx: HandlerContext) {
  return doorFor(ctx).status();
}
export const status = statusTool;

/** The loader calls destroy on unload: never leave cloudflared running. */
export async function destroy() {
  await door?.close();
}
