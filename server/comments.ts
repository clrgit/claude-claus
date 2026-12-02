// Comments on pages, and Claude's answers to them (the conversation model of claus,
// ../claude-claus doc/user-guide.md). Kept per project in .claus/comments.json.
//
// A comment sits on an item: a block of the page (its data-k key) or a paragraph of
// an answer ("<answerId>:<n>", or "<answerId>:all" for all of it; as claus names them). An answer belongs to one comment and is a list of
// paragraphs; some of them ask (a question, or a yes/no question) or wait (Claude is
// waiting for something). The user ticks answer paragraphs as read.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { inline, legacyKeyMap } from './pages.js';
import { projectDir } from './paths.js';

export interface UserComment {
  kind: 'comment';
  id: string;
  page: string;
  item: string; // block item id, or <answerId>:<n> / <answerId>:all
  label: string; // the text commented on, as it was
  text: string;
  choice?: 'yes' | 'no'; // a yes/no answer to a question or suggestion
  createdAt: number;
  updatedAt: number;
  releasedAt?: number; // handed to Claude
  deliveredAt?: number; // Claude was told about it
  handled?: boolean;
  orphaned?: boolean; // kept for display; the text it sat on is gone
}

export interface Answer {
  kind: 'answer';
  id: string;
  page: string;
  replyTo: string; // comment id
  paragraphs: string[]; // Markdown-ish: inline syntax, or a ``` code block
  asks: number[];
  yesno: number[];
  waits: number[];
  read: number[]; // paragraphs the user ticked
  createdAt: number;
}

export type Doc = UserComment | Answer;

interface PageSync {
  mode: 'live' | 'manual';
  refreshRequestedAt?: number; // the user asked for the page to be regenerated
  refreshDeliveredAt?: number; // the session was told
  refreshBegun?: string; // the version (.history/ name) made by refresh_begin
  said?: Record<string, boolean>; // Session list entries opened or closed by hand (claus: said/ENTRY {open})
}

interface StoreFile {
  docs: Doc[];
  sync: Record<string, PageSync>;
  archive: Record<string, Doc[]>; // "page@version" -> the conversations of that version
}

/** How long a comment must be still before it goes to Claude in live mode. */
export const LIVE_DELAY_MS = 30_000;

export class CommentStore extends EventEmitter {
  private data: StoreFile = { docs: [], sync: {}, archive: {} };
  private file: string;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(public project: string) {
    super();
    this.file = path.join(projectDir(project), 'comments.json');
    try {
      this.data = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {}
    this.data.docs ??= [];
    this.data.sync ??= {};
    this.data.archive ??= {};
    this.migrateKeys();
  }

  /**
   * Comments stored before items were named as claus names them ("sec/p:sha1", "ans:<id>:<n>")
   * move to claus's ids: "sec:<hash>", "<id>:<n>", "<id>:all". Unknown old keys are left (orphaned).
   */
  private migrateKeys() {
    const maps = new Map<string, Map<string, string>>();
    let moved = 0;
    const fix = (d: UserComment) => {
      let m: RegExpMatchArray | null;
      if ((m = d.item.match(/^ans:(.+):(\d+)$/))) d.item = `${m[1]}:${m[2]}`;
      else if ((m = d.item.match(/^ansall:(.+)$/))) d.item = `${m[1]}:all`;
      else if ((m = d.item.match(/^([\w.-]+)\/h2$/))) d.item = m[1];
      else if (/^[\w.-]+\/(p|li|tr|h3|note|pre):[0-9a-f]{10}(~\d+)?$/.test(d.item)) {
        if (!maps.has(d.page)) {
          try {
            maps.set(d.page, legacyKeyMap(this.project, d.page));
          } catch {
            maps.set(d.page, new Map());
          }
        }
        const k = maps.get(d.page)!.get(d.item);
        if (!k) return;
        d.item = k;
      } else return;
      moved++;
    };
    for (const d of this.data.docs) if (d.kind === 'comment') fix(d);
    for (const docs of Object.values(this.data.archive)) for (const d of docs) if (d.kind === 'comment') fix(d);
    if (moved) this.save();
  }

  private changed(page: string) {
    this.emit('changed', page);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 300);
  }

  save() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(this.data, null, 1));
    renameSync(this.file + '.tmp', this.file);
  }

  docs(page: string) {
    return this.data.docs.filter((d) => d.page === page);
  }
  all() {
    return this.data.docs;
  }
  get(id: string) {
    return this.data.docs.find((d) => d.id === id);
  }
  mode(page: string): PageSync['mode'] {
    return this.data.sync[page]?.mode ?? 'live';
  }
  setMode(page: string, mode: PageSync['mode']) {
    this.data.sync[page] = { ...this.data.sync[page], mode };
    this.changed(page);
  }

  sync(page: string): PageSync {
    return (this.data.sync[page] ??= { mode: 'live' });
  }

  /** Open or close Session list entries by hand; null forgets the choice (the two newest open again). */
  setSaid(page: string, open: Record<string, boolean | null>) {
    const s = this.sync(page);
    const said = (s.said ??= {});
    for (const [k, v] of Object.entries(open)) {
      if (v === null) delete said[k];
      else said[k] = v;
    }
    this.changed(page);
  }

  // --- Refresh ---------------------------------------------------------------------

  requestRefresh(page: string) {
    const s = this.sync(page);
    s.refreshRequestedAt = Date.now();
    delete s.refreshDeliveredAt;
    this.release(page); // whatever is held back goes along, as claus's Sync does
  }

  /** Comments of a page that are not answered yet (also those held back). */
  unanswered(page: string) {
    return this.docs(page).filter((d): d is UserComment => d.kind === 'comment' && !!d.text.trim() && !this.answerOf(d.id));
  }

  /** After refresh_done: the conversations move to the archive of the version, and the request is closed. */
  archive(page: string, version: string) {
    this.data.archive[`${page}@${version}`] = this.docs(page);
    this.data.docs = this.data.docs.filter((d) => d.page !== page);
    const s = this.sync(page);
    delete s.refreshRequestedAt;
    delete s.refreshDeliveredAt;
    delete s.refreshBegun;
    this.changed(page);
  }

  archived(page: string, version: string) {
    return this.data.archive[`${page}@${version}`] ?? [];
  }

  /** Create or update a comment of the user. Answered comments can't change. */
  upsertComment(c: Partial<UserComment> & { page: string; item: string }) {
    const now = Date.now();
    const existing = c.id ? (this.get(c.id) as UserComment | undefined) : undefined;
    if (existing) {
      if (existing.kind !== 'comment') throw new Error('Not a comment');
      if (this.answerOf(existing.id)) throw new Error('This comment has been answered and can no longer change');
      existing.text = c.text ?? existing.text;
      existing.choice = c.choice ?? existing.choice;
      existing.updatedAt = now;
      delete existing.releasedAt;
      delete existing.deliveredAt;
      this.changed(existing.page);
      return existing;
    }
    const doc: UserComment = {
      kind: 'comment',
      id: c.id ?? `c${randomUUID().slice(0, 8)}`,
      page: c.page,
      item: c.item,
      label: (c.label ?? '').slice(0, 400),
      text: c.text ?? '',
      choice: c.choice,
      createdAt: now,
      updatedAt: now,
    };
    this.data.docs.push(doc);
    this.changed(doc.page);
    return doc;
  }

  deleteComment(id: string) {
    const c = this.get(id);
    if (!c || c.kind !== 'comment') return;
    if (this.answerOf(id)) throw new Error('This comment has been answered and can no longer be deleted');
    this.data.docs = this.data.docs.filter((d) => d.id !== id);
    this.changed(c.page);
  }

  answerOf(commentId: string) {
    return this.data.docs.find((d) => d.kind === 'answer' && d.replyTo === commentId) as Answer | undefined;
  }

  /** The user ticks (or unticks) paragraphs of an answer as read. */
  tick(answerId: string, paragraphs: number[], on: boolean) {
    const a = this.get(answerId);
    if (!a || a.kind !== 'answer') return;
    const set = new Set(a.read);
    for (const p of paragraphs) on ? set.add(p) : set.delete(p);
    a.read = [...set].sort((x, y) => x - y);
    this.changed(a.page);
  }

  /** Hand the comments of a page to Claude now (manual mode's Send). */
  release(page: string) {
    const now = Date.now();
    for (const d of this.docs(page)) if (d.kind === 'comment' && !d.releasedAt && !d.handled && d.text.trim()) d.releasedAt = now;
    this.changed(page);
  }

  /** Comments that wait for Claude: released (or still long enough in live mode) and unanswered. */
  waiting(pages?: string[]) {
    const now = Date.now();
    const out: UserComment[] = [];
    const released = new Set<string>();
    for (const d of this.data.docs) {
      if (d.kind !== 'comment' || d.handled || !d.text.trim() || this.answerOf(d.id)) continue;
      if (pages && !pages.includes(d.page)) continue;
      const live = this.mode(d.page) === 'live';
      if (!d.releasedAt && live && now - d.updatedAt >= LIVE_DELAY_MS) {
        d.releasedAt = now;
        released.add(d.page);
      }
      if (d.releasedAt) out.push(d);
    }
    for (const p of released) this.changed(p); // the page shows the comment as with Claude
    return out;
  }

  /** Everything the page needs: comments, answers (with HTML per paragraph) and the mode. */
  payload(page: string, version?: string | null) {
    const docs = version ? this.archived(page, version) : this.docs(page);
    const s = this.data.sync[page];
    return {
      version: version ?? null,
      mode: this.mode(page),
      liveDelayMs: LIVE_DELAY_MS,
      refreshRequested: !version && !!s?.refreshRequestedAt,
      said: s?.said ?? {},
      docs: docs.map((d) => (d.kind === 'answer' ? { ...d, html: d.paragraphs.map(paragraphHtml) } : d)),
    };
  }

  markDelivered(ids: string[]) {
    const now = Date.now();
    const pages = new Set<string>();
    for (const id of ids) {
      const c = this.get(id);
      if (c?.kind === 'comment') {
        c.deliveredAt = now;
        pages.add(c.page);
      }
    }
    for (const p of pages) this.changed(p);
  }

  addAnswer(commentId: string, text: string, opts: { asks?: number[]; yesno?: number[]; waits?: number[] } = {}) {
    const c = this.get(commentId);
    if (!c || c.kind !== 'comment') throw new Error(`No comment ${commentId}`);
    if (this.answerOf(commentId)) throw new Error(`Comment ${commentId} is answered already`);
    // "(?) " and "(y/n) " at the start of a paragraph mark it as a question, as on a page.
    const asks = [...(opts.asks ?? [])];
    const yesno = [...(opts.yesno ?? [])];
    const paragraphs = splitParagraphs(text).map((p, i) => {
      const m = p.match(/^\((\?|y\/n)\)\s+/);
      if (!m) return p;
      (m[1] === '?' ? asks : yesno).push(i);
      return p.slice(m[0].length);
    });
    if (!paragraphs.length) throw new Error('The answer is empty');
    const a: Answer = {
      kind: 'answer',
      id: `${commentId}-r1`,
      page: c.page,
      replyTo: commentId,
      paragraphs,
      asks: [...new Set([...asks, ...yesno])].filter((n) => n < paragraphs.length),
      yesno: yesno.filter((n) => n < paragraphs.length),
      waits: (opts.waits ?? []).filter((n) => n < paragraphs.length),
      read: [],
      createdAt: Date.now(),
    };
    this.data.docs.push(a);
    c.handled = true;
    this.changed(c.page);
    return a;
  }

  waited(answerId: string, paragraphs?: number[]) {
    const a = this.get(answerId);
    if (!a || a.kind !== 'answer') throw new Error(`No answer ${answerId}`);
    a.waits = paragraphs ? a.waits.filter((n) => !paragraphs.includes(n)) : [];
    this.changed(a.page);
  }

  move(commentId: string, item: string, label: string) {
    const c = this.get(commentId);
    if (!c || c.kind !== 'comment') throw new Error(`No comment ${commentId}`);
    c.item = item;
    c.label = label.slice(0, 400);
    delete c.orphaned;
    this.changed(c.page);
  }
}

/** Paragraphs separated by an empty line; a ``` block stays one paragraph. */
export function splitParagraphs(text: string) {
  const out: string[] = [];
  let cur: string[] = [];
  let code = false;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (line.trim().startsWith('```')) code = !code;
    if (!code && !line.trim()) {
      if (cur.length) out.push(cur.join('\n'));
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) out.push(cur.join('\n'));
  return out.map((p) => p.trim()).filter(Boolean);
}

/** HTML of an answer paragraph. */
export function paragraphHtml(p: string) {
  const fence = p.match(/^```\w*\n?([\s\S]*?)\n?```$/);
  if (fence) return `<pre>${fence[1].replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`;
  if (/^- /m.test(p) && p.split('\n').every((l) => /^\s*- /.test(l) || /^\s+\S/.test(l)))
    return `<ul>${p
      .split(/\n(?=\s*- )/)
      .map((l) => `<li>${inline(l.replace(/^\s*- /, ''))}</li>`)
      .join('')}</ul>`;
  return inline(p.replace(/\n/g, ' '));
}

const stores = new Map<string, CommentStore>();
export function storeFor(project: string) {
  let s = stores.get(project);
  if (!s) stores.set(project, (s = new CommentStore(project)));
  return s;
}
export function allStores() {
  return [...stores.values()];
}
