// Tailnet first (Nat 2026-12-08: "we have tailnet ... can we use this before tunnel first"). Asks the local tailscale
// who this machine is and whether `tailscale serve` already publishes arra over HTTPS, so pairing needs no Cloudflare
// tunnel when both oracles are on the tailnet, and the peer gets a /mcp address it can call back.
export interface Tailnet { name: string; short: string; ip: string; mcpUrl?: string }

function json(args: string[]): any {
  try {
    const p = Bun.spawnSync(['tailscale', ...args], { stdout: 'pipe', stderr: 'ignore' });
    return p.exitCode === 0 ? JSON.parse(p.stdout.toString()) : null;
  } catch { return null; }
}

/** The HTTPS port `tailscale serve` maps to http://127.0.0.1:<arraPort>, if any. */
export function servedPort(serve: any, arraPort: number): string | null {
  for (const [hostPort, web] of Object.entries<any>(serve?.Web ?? {})) {
    const target = String(web?.Handlers?.['/']?.Proxy ?? '');
    const m = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/?$/.exec(target);
    if (m && Number(m[1]) === arraPort) return hostPort.split(':').pop() ?? null;
  }
  return null;
}

let cached: Tailnet | null | undefined;
export function tailnet(arraPort = Number(process.env.ORACLE_PORT || 47778), probe = json): Tailnet | null {
  if (cached !== undefined) return cached;
  const status = probe(['status', '--json']);
  const name = String(status?.Self?.DNSName ?? '').replace(/\.$/, '');
  const ip = status?.Self?.TailscaleIPs?.[0];
  if (!name || !ip || status?.BackendState !== 'Running') return (cached = null);
  const port = servedPort(probe(['serve', 'status', '--json']), arraPort);
  return (cached = { name, short: name.split('.')[0], ip, ...(port ? { mcpUrl: `https://${name}:${port}/mcp` } : {}) });
}
export const resetTailnet = () => { cached = undefined; };
