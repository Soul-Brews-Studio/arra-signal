#!/usr/bin/env bun
// arra chat -> a live agent session, for when a Claude channel cannot be loaded (Nat 2026-12-08: "if not claude
// channel go maw herdr ... with maw hey"). Polls GET /api/plugins/signal/chat and hands each incoming message to a
// delivery command as ONE argument (no shell): e.g. CHAT_DELIVER="herdr agent prompt wPC:p1" or "maw hey neo".
// Env: ARRA_URL, ARRA_TOKEN, CHAT_DELIVER (required), CHAT_POLL_MS. Replies go back with oracle_chat_send / POST /chat/send.
const ARRA = (process.env.ARRA_URL || 'http://127.0.0.1:47778').replace(/\/+$/, '');
const TOKEN = process.env.ARRA_TOKEN || '';
const DELIVER = (process.env.CHAT_DELIVER || '').trim().split(/\s+/).filter(Boolean);
const POLL_MS = Number(process.env.CHAT_POLL_MS || 2000);
if (!DELIVER.length) { console.error('chat-bridge: set CHAT_DELIVER, e.g. "herdr agent prompt wPC:p1" or "maw hey neo"'); process.exit(2); }

async function inbox(after: string) {
  const res = await fetch(`${ARRA}/api/plugins/signal/chat?after=${encodeURIComponent(after)}`, { headers: TOKEN ? { authorization: `Bearer ${TOKEN}` } : {} });
  const body = await res.json() as any;
  if (!res.ok) throw new Error(`arra answered HTTP ${res.status}`);
  return body?.data ?? body;
}

export function line(m: { peer: string; text: string; thread?: string; id: string }) {
  return `[arra-chat from ${m.peer}${m.thread ? ` #${m.thread}` : ''} id ${m.id}] ${m.text}\n(reply: oracle_chat_send {peer:"${m.peer}", text})`;
}

let cursor = (await inbox('999999999')).last ?? '0'; // start now: no replay
console.log(`chat-bridge: ${ARRA} -> ${DELIVER.join(' ')} (after id ${cursor})`);
for (;;) {
  try {
    const { messages } = await inbox(cursor);
    for (const m of messages ?? []) {
      cursor = m.id;
      if (m.dir !== 'in') continue;
      const p = Bun.spawn([...DELIVER, line(m)], { stdout: 'ignore', stderr: 'pipe' });
      const rc = await p.exited;
      console.log(`delivered ${m.id} from ${m.peer} rc=${rc}`);
    }
  } catch (err) { console.error(`chat-bridge: ${(err as Error).message}`); }
  await Bun.sleep(POLL_MS);
}
