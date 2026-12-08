// Pairing over 127.0.0.1 (no tunnel): two oracles swap sealed hellos; the door closes when nothing is waiting.
import { expect, test } from 'bun:test';
import { Door } from '../src/pair.ts';
import { newWords, open, roomOf, seal } from '../src/crypto.ts';

const log: string[] = [];
const audit = (what: string) => { log.push(what); };

test('m5 makes a code, neo joins with it: both hold each other, then the door closes', async () => {
  const m5 = new Door({ name: 'm5', tunnel: false, port: 0, audit });
  const neo = new Door({ name: 'neo', tunnel: false, port: 0 });
  const { code } = await m5.create();
  expect(code).toMatch(/^[a-z]+(-[a-z]+){5}@127\.0\.0\.1:\d+$/);
  expect(m5.status().door).toBe('open');
  const peer = await neo.join(code, 3_600_000);
  expect(peer.name).toBe('m5');
  await Bun.sleep(100);
  const fromM5 = m5.peers.get('neo')!;
  expect(fromM5.theirToken).toBe(neo.peers.get('m5')!.ourToken); // m5 holds the token neo gave it
  expect(fromM5.expiresAt! - Date.now()).toBeGreaterThan(3_500_000); // the joiner chose 1h
  expect(m5.status()).toMatchObject({ door: 'closed', codes_waiting: 0, url: null });
  expect(log).toEqual(['door.open', 'pair.ok', 'code.paired', 'door.close']);
});

test('a wrong code cannot read the other side: sealed with other words does not open', async () => {
  const a = newWords(); const b = newWords();
  const box = await seal(a, { token: 'secret' });
  expect(await open(a, box)).toEqual({ token: 'secret' });
  expect(open(b, box)).rejects.toThrow();
  expect(await roomOf(a)).toMatch(/^[a-f0-9]{32}$/);
  expect(await roomOf(a)).not.toContain(a.split('-')[0]); // the words never appear in the room id
});

test('a join with a malformed code is refused before any network call', async () => {
  const neo = new Door({ name: 'neo', tunnel: false, port: 0 });
  expect(neo.join('hello@127.0.0.1:1', null)).rejects.toThrow('six-words@host');
});
