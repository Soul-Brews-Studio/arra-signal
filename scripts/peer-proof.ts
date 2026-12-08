// A sandboxed arra + arra-signal for a two-machine pairing proof (issue arra-oracle-v3#3167).
//   bun scripts/peer-proof.ts serve --arra <arra checkout> --name m5 --host <tailnet name or address> [--port 47793] [--dir /tmp/signal-proof]
//   bun scripts/peer-proof.ts call  <tool> '<json args>' [--dir ...]       (MCP tools/call on the sandbox, server token)
// The sandbox has its own HOME (fresh DB, no other plugins), listens on --host only, and locks REST (ARRA_API_KEY)
// and /mcp (ORACLE_MCP_HTTP_TOKEN) with random tokens kept in <dir>/tokens.json (mode 600). Ctrl-C stops it.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { peerCall } from '../src/mcp-client.ts';

const argv = process.argv.slice(2);
const flag = (name: string, fallback?: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const dir = resolve(flag('dir', '/tmp/signal-proof')!);
const tokensFile = join(dir, 'tokens.json');

async function serve() {
  const arra = resolve(flag('arra') ?? ''); const name = flag('name'); const host = flag('host'); const port = flag('port', '47793')!;
  if (!existsSync(join(arra, 'src/server.ts')) || !name || !host) throw new Error('need --arra <checkout> --name <name> --host <tailnet host>');
  const home = join(dir, 'home'); const plugins = join(dir, 'plugins');
  mkdirSync(home, { recursive: true }); mkdirSync(plugins, { recursive: true });
  cpSync(resolve(import.meta.dir, '..'), join(plugins, 'signal'), { recursive: true, filter: (p) => !p.includes('/.git') && !p.includes('node_modules') });
  const tokens = existsSync(tokensFile) ? JSON.parse(readFileSync(tokensFile, 'utf8'))
    : (() => { const t = randomBytes(24).toString('base64url'); return { api: t, mcp: t, url: `http://${host}:${port}` }; })(); // one token: ARRA_API_KEY also guards /mcp
  writeFileSync(tokensFile, JSON.stringify(tokens)); chmodSync(tokensFile, 0o600);
  const child = Bun.spawn(['bun', 'run', 'src/server.ts'], { cwd: arra, stdout: 'inherit', stderr: 'inherit', env: {
    ...process.env, HOME: home, ORACLE_DATA_DIR: join(home, '.oracle'), ORACLE_REPO_ROOT: join(home, 'vault'), MAW_PLUGINS_DIR: plugins,
    ORACLE_HOST: host, ORACLE_PORT: port, ARRA_API_KEY: tokens.api, ORACLE_MCP_HTTP_TOKEN: tokens.mcp,
    ORACLE_NAME: name, ORACLE_MCP_URL: `${tokens.url}/mcp`, SIGNAL_TUNNEL: '0', SIGNAL_HOST: host,
  } });
  process.on('SIGINT', () => { child.kill(); process.exit(130); });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${tokens.url}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) break; } catch {}
    await Bun.sleep(500);
  }
  // /api/health answers before /mcp is ready (503 while starting): retry
  const callUntilUp = async (tool: string, args: Record<string, unknown>) => {
    for (let i = 0; ; i++) {
      try { return await peerCall(`${tokens.url}/mcp`, tokens.mcp, tool, args); }
      catch (err) { if (i > 60 || !String(err).includes('503')) { child.kill(); throw err; } await Bun.sleep(1000); }
    }
  };
  // one note in a shared tier, so a peer's search has something to find
  const learned = await callUntilUp('oracle_learn', { pattern: `${name} proof note: peers find this through arra.search/1 (signal proof ${new Date().toISOString()})`, concepts: ['signal-proof'] });
  const file = /"(?:source_file|file|path)"\s*:\s*"([^"]+)"/.exec(learned.text)?.[1]?.replace(/^.*\/vault\//, ''); // vault-relative
  const moved = file ? await callUntilUp('oracle_tier_move', { source_file: file, tier: 'principle' }) : { isError: true, text: 'no file in learn answer' };
  console.log(`\nREADY ${name} ${tokens.url} pid=${child.pid} seeded=${!moved.isError} ${moved.isError ? moved.text.slice(0, 160) : file}`);
  await child.exited;
}

async function call() {
  const [tool, json] = argv.slice(1).filter((a) => !a.startsWith('--') && a !== flag('dir'));
  const tokens = JSON.parse(readFileSync(tokensFile, 'utf8'));
  const r = await peerCall(`${tokens.url}/mcp`, tokens.mcp, tool, json ? JSON.parse(json) : {});
  console.log(r.isError ? `ERROR ${r.text}` : r.text);
}

await (argv[0] === 'serve' ? serve() : argv[0] === 'call' ? call() : Promise.reject(new Error('serve | call')));
