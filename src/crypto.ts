// The pairing words are the shared secret, passed person to person. Everything on the wire is derived from them:
// the room id (a hash) and an AES-GCM key. Cloudflare and the signal server see a room hash and ciphertext only.
const enc = new TextEncoder();
const dec = new TextDecoder();

const WORDS = ('amber anchor apple arrow aspen atlas autumn badge bamboo banner basil beacon birch blaze bloom bolt '
  + 'breeze brick brook cabin canal candle canyon cedar chalk cherry cinder citrus clay cliff cloud clover comet coral '
  + 'cotton crane crest crystal dawn delta denim desert dew drift dune eagle echo ember fable falcon fern field flame '
  + 'flint forest fossil frost garnet glade glacier granite grove harbor hazel heron hollow honey horizon iris island '
  + 'ivory jade jasmine juniper kelp kettle lagoon lamp lantern laurel lava leaf lemon lilac linen lotus lunar maple '
  + 'marble meadow mesa mint mist moss north oak ocean olive onyx opal orbit orchid otter pebble pepper pine planet '
  + 'plum pollen prairie quartz quill rain raven reed ridge river robin ruby saffron sage salt sand shell silver slate '
  + 'snow spark spruce stone storm summit sunset thistle thunder tide timber topaz tulip valley velvet violet willow '
  + 'winter wren').split(' ');

/** Six words from 192: about 45 bits, used once, for 10 minutes. */
export function newWords(): string {
  const pick = crypto.getRandomValues(new Uint32Array(6));
  return Array.from(pick, (n) => WORDS[n % WORDS.length]).join('-');
}

export const WORD_RE = /^[a-z]+(-[a-z]+){5}$/;

export async function roomOf(words: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`arra-pair/1 room ${words}`));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function keyOf(words: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(words), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('arra-pair/1'), info: enc.encode('hello') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

export async function seal(words: string, value: unknown): Promise<{ iv: string; box: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(words), enc.encode(JSON.stringify(value)));
  return { iv: b64(iv), box: b64(new Uint8Array(box)) };
}

/** Throws when the words differ: a wrong code can never read the other side's token. */
export async function open<T>(words: string, sealed: { iv: string; box: string }): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, await keyOf(words), unb64(sealed.box));
  return JSON.parse(dec.decode(plain)) as T;
}

export const newToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
