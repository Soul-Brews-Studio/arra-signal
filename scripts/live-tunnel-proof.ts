// One real pairing through a Cloudflare quick tunnel: m5 opens the door, "neo" joins over wss://…trycloudflare.com,
// then the door must close and the cloudflared PID must be gone. Signal stub only; arra is not behind the tunnel.
import { Door } from '../src/pair.ts';
const log: string[] = [];
const m5 = new Door({ name: 'm5', tunnel: true, port: 47871, audit: (w, d) => log.push(`${w} ${JSON.stringify(d)}`) });
const neo = new Door({ name: 'neo', tunnel: false, port: 0 });
const t0 = Date.now();
const { code } = await m5.create();
const host = code.split('@')[1];
const pid = m5.status().tunnel_pid!;
console.log('code host', host, 'tunnel pid', pid, `opened in ${Date.now() - t0}ms`);
let joined = null;
for (let i = 0; i < 6 && !joined; i++) {             // a fresh quick tunnel can take a few seconds to route
  try { joined = await neo.join(code, 900_000); } catch (e) { console.log('join retry', i + 1, (e as Error).message); await Bun.sleep(3000); }
}
console.log('paired with', joined?.name, `after ${Date.now() - t0}ms`);
await Bun.sleep(1500);
let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
console.log('door', m5.status().door, '| cloudflared pid alive:', alive, '| m5 sees', [...m5.peers.keys()]);
console.log(log.map((l) => l.replace(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/, 'https://<tunnel>')).join('\n'));
await m5.close();
process.exit(joined && !alive ? 0 : 1);
