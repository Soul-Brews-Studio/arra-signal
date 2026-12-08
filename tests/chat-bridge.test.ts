// bin/chat-bridge.ts: an incoming message goes to the delivery command as one argument (no shell); out messages and
// history before start are not delivered.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('delivers each new IN message once, as one argument, with a reply hint', async () => {
  const file = join(tmpdir(), `bridge-${process.pid}.txt`); rmSync(file, { force: true });
  let phase = 0;
  const arra = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const after = new URL(req.url).searchParams.get('after');
    if (after === '999999999') return Response.json({ messages: [], last: '4' }); // history: never replayed
    if (after === '4' && phase++ === 0) return Response.json({ messages: [
      { id: '5', dir: 'in', peer: 'white', text: 'hello "m5"; $(rm -rf /)', thread: 'proof' },
      { id: '6', dir: 'out', peer: 'white', text: 'mine' }], last: '6' });
    return Response.json({ messages: [], last: '6' });
  } });
  const proc = Bun.spawn(['bun', 'bin/chat-bridge.ts'], { stdout: 'ignore', stderr: 'ignore', env: { ...process.env,
    ARRA_URL: `http://127.0.0.1:${arra.port}`, CHAT_POLL_MS: '50', CHAT_DELIVER: `bun ${join(import.meta.dir, 'fixtures/record.ts')}`, RECORD_FILE: file } });
  try {
    for (let i = 0; i < 60 && !existsSync(file); i++) await Bun.sleep(100);
    await Bun.sleep(300);
    expect(readFileSync(file, 'utf8')).toBe('[arra-chat from white #proof id 5] hello "m5"; $(rm -rf /)\n(reply: oracle_chat_send {peer:"white", text})\n---\n');
  } finally { proc.kill(); arra.stop(true); rmSync(file, { force: true }); }
});
