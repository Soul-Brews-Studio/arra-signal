// The chat inbox (arra.chat/1): messages in and out, newest last, kept in host.settings so a restart keeps them.
// Ids are increasing numbers as strings, so a reader asks for "after <id>" and never sees one twice.
export interface ChatMessage { id: string; at: number; dir: 'in' | 'out'; peer: string; text: string; thread?: string }

const KEEP = 200;
const MAX_TEXT = 4000;

export interface Store { get(key: string): unknown; set(key: string, value: unknown): void }

export class Inbox {
  private list: ChatMessage[];
  private next: number;
  constructor(private store?: Store) {
    this.list = (store?.get('chat') as ChatMessage[] | null) ?? [];
    this.next = this.list.reduce((n, m) => Math.max(n, Number(m.id) + 1), 1);
  }

  add(dir: ChatMessage['dir'], peer: string, text: string, thread?: string): ChatMessage {
    const clean = String(text ?? '').slice(0, MAX_TEXT);
    if (!clean.trim()) throw new Error('text is empty');
    const msg: ChatMessage = { id: String(this.next++), at: Date.now(), dir, peer, text: clean, ...(thread ? { thread: String(thread).slice(0, 80) } : {}) };
    this.list.push(msg);
    if (this.list.length > KEEP) this.list.splice(0, this.list.length - KEEP);
    this.store?.set('chat', this.list);
    return msg;
  }

  /** Messages after an id (all when absent), oldest first. */
  after(id?: string | null, limit = 50): ChatMessage[] {
    const from = id ? Number(id) : 0;
    return this.list.filter((m) => Number(m.id) > from).slice(0, limit);
  }

  lastId(): string { return this.list.at(-1)?.id ?? '0'; }
}
