// A Cloudflare quick tunnel to the signal server: `cloudflared tunnel --url`, no account. Started per door, stopped
// by its own PID (never a name match), and the URL read from cloudflared's own log line.
export interface Tunnel { url: string; pid: number; stop(): Promise<void> }

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** Poll Cloudflare's DNS over HTTPS (not the local resolver, so no negative answer gets cached here). */
export async function resolvable(host: string, waitMs: number, everyMs = 3000): Promise<boolean> {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, { headers: { accept: 'application/dns-json' } });
      if (((await res.json()) as { Status?: number }).Status === 0) return true;
    } catch { /* network blip: try again */ }
    await Bun.sleep(everyMs);
  }
  return false;
}

export async function openTunnel(localUrl: string, opts: { bin?: string; timeoutMs?: number; dnsWaitMs?: number } = {}): Promise<Tunnel> {
  const proc = Bun.spawn([opts.bin ?? 'cloudflared', 'tunnel', '--no-autoupdate', '--url', localUrl], { stdout: 'pipe', stderr: 'pipe' });
  const stop = async () => { try { process.kill(proc.pid, 'SIGTERM'); } catch { /* gone */ } await proc.exited; };
  const reader = proc.stderr.getReader();
  const decoder = new TextDecoder();
  let seen = '';
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  // one read in flight at a time: racing a fresh read() against a timer each loop would drop the chunk the lost
  // read() resolves with — and that chunk is the one carrying the URL
  let pending = reader.read();
  while (Date.now() < deadline) {
    const chunk = await Promise.race([pending, Bun.sleep(1000).then(() => null)]);
    if (chunk === null) continue;
    if (chunk.done) break;
    seen += decoder.decode(chunk.value);
    const hit = seen.match(URL_RE);
    if (hit) {
      // keep draining the log: a full pipe would block cloudflared
      void (async () => { try { while (!(await reader.read()).done) { /* discard */ } } catch { /* closed */ } })();
      // A new quick-tunnel name answers NXDOMAIN for ~40 s (measured 2026-12-08), and a resolver that asked early
      // caches the miss for 60 s. Hand out the code only once Cloudflare's own DNS answers.
      if (!(await resolvable(new URL(hit[0]).host, opts.dnsWaitMs ?? 120_000))) { await stop(); throw new Error('tunnel name never resolved'); }
      return { url: hit[0], pid: proc.pid, stop };
    }
    pending = reader.read();
  }
  await stop();
  throw new Error(`cloudflared gave no trycloudflare URL within ${opts.timeoutMs ?? 30_000} ms`);
}
