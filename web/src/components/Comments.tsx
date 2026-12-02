// Comments on pages: threads under any block, Claude's answers paragraph by paragraph
// with circles to tick, yes/no on questions and suggestions, folding when settled.
// (The conversation model of claus, ../claude-claus doc/user-guide.md.)
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { actions, type Answer, type PageComments, type UserComment } from '../store';

// --- The model -----------------------------------------------------------------------

export interface Model {
  comments: UserComment[];
  answerOf: Map<string, Answer>; // comment id -> answer
  byItem: Map<string, UserComment[]>; // item -> comments on it, oldest first
  answers: Map<string, Answer>; // answer id -> answer
  mode: 'live' | 'manual';
  liveDelayMs: number;
}

export function buildModel(pc: PageComments | undefined): Model {
  const m: Model = { comments: [], answerOf: new Map(), byItem: new Map(), answers: new Map(), mode: pc?.mode ?? 'live', liveDelayMs: pc?.liveDelayMs ?? 30000 };
  for (const d of pc?.docs ?? []) {
    if (d.kind === 'answer') {
      m.answerOf.set(d.replyTo, d);
      m.answers.set(d.id, d);
    } else {
      m.comments.push(d);
      m.byItem.set(d.item, [...(m.byItem.get(d.item) ?? []), d]);
    }
  }
  for (const list of m.byItem.values()) list.sort((a, b) => a.createdAt - b.createdAt);
  return m;
}

// Items as claus names them: a paragraph of an answer is "<answer id>:<n>", the whole answer "<answer id>:all"
export const ansItem = (a: Answer, i: number) => `${a.id}:${i}`;
export const wholeItem = (a: Answer) => `${a.id}:all`;

/** The answer (and paragraph, or 'all') an item points into; null for a block of the page. */
export function answerItem(m: Model, item: string): { answer: Answer; para: number | 'all' } | null {
  const r = item.match(/^(.+):(\d+|all)$/);
  const answer = r && m.answers.get(r[1]);
  return answer ? { answer, para: r![2] === 'all' ? 'all' : Number(r![2]) } : null;
}

/** An answer paragraph is done when ticked, commented, answered yes/no, or the whole answer was commented on; a waiting one never is. */
export function paraDone(m: Model, a: Answer, i: number) {
  if (a.waits.includes(i)) return false;
  return a.read.includes(i) || (m.byItem.get(ansItem(a, i))?.length ?? 0) > 0 || (m.byItem.get(wholeItem(a))?.length ?? 0) > 0;
}

/** Settled: every comment answered, every paragraph done, and the same below. */
export function settled(m: Model, item: string): boolean {
  const cs = m.byItem.get(item) ?? [];
  if (!cs.length) return true;
  return cs.every((c) => {
    const a = m.answerOf.get(c.id);
    if (!a) return false;
    return a.paragraphs.every((_, i) => paraDone(m, a, i) && settled(m, ansItem(a, i))) && settled(m, wholeItem(a));
  });
}

export type Status = 'answered' | 'with-claude' | 'queued' | 'held' | 'draft';
export function status(m: Model, c: UserComment): Status {
  if (m.answerOf.has(c.id)) return 'answered';
  if (!c.text.trim()) return 'draft';
  if (c.releasedAt) return 'with-claude';
  return m.mode === 'manual' ? 'held' : 'queued';
}

/** The block (page) item a comment ultimately belongs to, following replies up. */
export function rootItem(m: Model, item: string): string {
  for (let i = 0; i < 20; i++) {
    const r = answerItem(m, item);
    if (!r) return item;
    const a = r.answer;
    const c = a && m.comments.find((x) => x.id === a.replyTo);
    if (!c) return item;
    item = c.item;
  }
  return item;
}

// --- Questions and suggestions on the page ------------------------------------------------

export interface PageAsk {
  key: string;
  kind: 'ask' | 'yesno' | 'sug';
  under: boolean; // a suggestion right under a question (claus's askAbove): no circles of its own, not a place of its own
  closed: boolean; // a question followed by a Decided paragraph in its subsection
  section: string;
}

export function pageAsks(sections: { id: string; html: string }[]): PageAsk[] {
  const out: PageAsk[] = [];
  for (const s of sections) {
    const re = /<p class="(ask yesno|ask|sug)"[^>]*data-k="([^"]+)"[^>]*>/g;
    for (const m of s.html.matchAll(re)) {
      const rest = s.html.slice((m.index ?? 0) + m[0].length);
      const sub = rest.split(/<h[23][\s>]/)[0];
      // the block before it in the section; a suggestion is "under" a question when that is the question
      const before = [...s.html.slice(0, m.index).matchAll(/<(?:p|h2|h3|ul|ol|table|pre)[\s>]|<div class="(?:tw|note)\b/g)].pop()?.index ?? -1;
      out.push({
        key: m[2],
        kind: m[1] === 'ask yesno' ? 'yesno' : m[1] === 'ask' ? 'ask' : 'sug',
        under: m[1] === 'sug' && before >= 0 && /^<p class="ask[" ]/.test(s.html.slice(before, before + 20)),
        closed: m[1].startsWith('ask') && sub.includes('class="decided"'),
        section: s.id,
      });
    }
  }
  return out;
}

/** The yes/no given on an item, from the newest comment with a choice. */
export const choiceOf = (m: Model, item: string) => [...(m.byItem.get(item) ?? [])].reverse().find((c) => c.choice);

/**
 * A suggestion's state: declined (said No: greyed and cut short), settled (said Yes and the
 * conversation is settled, or a Recommended whose question above is answered), or open.
 */
export function sugState(m: Model, asks: PageAsk[], a: PageAsk): 'open' | 'declined' | 'settled' {
  if (a.kind !== 'sug') return 'open';
  const chosen = choiceOf(m, a.key);
  if (chosen?.choice === 'no') return 'declined';
  const cs = (m.byItem.get(a.key) ?? []).filter((c) => c.text.trim());
  if (cs.length && settled(m, a.key)) return 'settled';
  if (a.under && !cs.length) {
    const i = asks.indexOf(a);
    const q = [...asks.slice(0, i)].reverse().find((x) => x.section === a.section && x.kind !== 'sug');
    if (q && (q.closed || !askOpen(m, q))) return 'settled';
  }
  return 'open';
}

export function askOpen(m: Model, a: PageAsk) {
  if (a.closed) return false;
  const cs = m.byItem.get(a.key) ?? [];
  return !cs.some((c) => c.text.trim()); // answered by a comment or a yes/no
}

// --- Counts for the menu and Next ---------------------------------------------------

export interface Counts {
  comments: number;
  claude: number;
  you: number;
}

export function sectionCounts(m: Model, asks: PageAsk[]): Map<string, Counts> {
  const out = new Map<string, Counts>();
  const get = (s: string) => {
    let c = out.get(s);
    if (!c) out.set(s, (c = { comments: 0, claude: 0, you: 0 }));
    return c;
  };
  for (const c of m.comments) {
    if (!c.text.trim()) continue;
    const sec = rootItem(m, c.item).split('/')[0];
    const k = get(sec);
    k.comments++;
    if (status(m, c) === 'with-claude') k.claude++;
    const a = m.answerOf.get(c.id);
    if (a)
      a.paragraphs.forEach((_, i) => {
        if (a.waits.includes(i)) k.claude++;
        else if (!paraDone(m, a, i)) k.you++;
      });
  }
  for (const a of asks) if (!a.under && askOpen(m, a) && sugState(m, asks, a) === 'open') get(a.section).you++;
  return out;
}

// --- Context shared by the pieces ---------------------------------------------------

interface Ctx {
  sessionId: string;
  page: string;
  model: Model;
  readonly: boolean;
  boxes: Set<string>; // items with an open new-comment box
  openBox: (item: string, label: string) => void;
  closeBox: (item: string) => void;
  labels: Map<string, string>;
}
export const CommentsCtx = createContext<Ctx | null>(null);
const useCtx = () => useContext(CommentsCtx)!;

const newId = () => `c${Math.random().toString(36).slice(2, 10)}`;

/** Paragraphs that a tick can take: not waiting, not a question. */
const tickable = (a: Answer) => a.paragraphs.map((_, i) => i).filter((i) => !a.waits.includes(i) && !a.asks.includes(i));

/** Ticking a paragraph also ticks everything below it: the answers to comments on it, and below those. */
function tickDeep(ctx: Ctx, a: Answer, paragraphs: number[]) {
  const seen = new Set<string>();
  const ticks = new Map<string, Set<number>>();
  const walk = (ans: Answer, ps: number[]) => {
    if (seen.has(`${ans.id}:${ps.join()}`)) return;
    seen.add(`${ans.id}:${ps.join()}`);
    const set = ticks.get(ans.id) ?? new Set();
    ps.forEach((p) => set.add(p));
    ticks.set(ans.id, set);
    const items = [...ps.map((p) => ansItem(ans, p)), wholeItem(ans)];
    for (const item of items)
      for (const c of ctx.model.byItem.get(item) ?? []) {
        const b = ctx.model.answerOf.get(c.id);
        if (b) walk(b, tickable(b));
      }
  };
  walk(a, paragraphs);
  for (const [id, ps] of ticks) if (ps.size) actions.tick(ctx.sessionId, id, [...ps], true);
}

/** Answering a question in an answer also ticks the paragraphs before it, back to the nearest one you commented on. */
function tickBefore(ctx: Ctx, item: string) {
  const r = answerItem(ctx.model, item);
  if (!r || r.para === 'all') return;
  const a = r.answer;
  const i = r.para;
  if (!a.asks.includes(i)) return;
  const ps: number[] = [];
  for (let j = i - 1; j >= 0; j--) {
    if ((ctx.model.byItem.get(ansItem(a, j))?.length ?? 0) > 0) break;
    if (!a.waits.includes(j) && !a.asks.includes(j) && !a.read.includes(j)) ps.push(j);
  }
  if (ps.length) actions.tick(ctx.sessionId, a.id, ps, true);
}

// --- A thread: the comments on one item ------------------------------------------------

export function Thread({ item }: { item: string }) {
  const ctx = useCtx();
  const cs = (ctx.model.byItem.get(item) ?? []).filter((c) => c.text.trim() || !ctx.model.answerOf.has(c.id));
  const boxOpen = ctx.boxes.has(item);
  const isSettled = cs.length > 0 && settled(ctx.model, item);
  const [unfolded, setUnfolded] = useState(false);

  if (!cs.length && !boxOpen) return null;
  if (isSettled && !unfolded && !boxOpen) {
    const words = cs[0].text.split(/\s+/).slice(0, 10).join(' ');
    return (
      <div className="cm-thread cm-ui">
        <button className="cm-fold" onClick={() => setUnfolded(true)}>
          ▸ Conversation, {cs.length} comment{cs.length === 1 ? '' : 's'}: <span className="dim">{words}…</span>
        </button>
      </div>
    );
  }
  return (
    <div className="cm-thread cm-ui">
      {isSettled && (
        <button className="cm-fold" onClick={() => setUnfolded(false)}>
          ▾ fold
        </button>
      )}
      {cs.map((c) => (
        <div key={c.id}>
          <CommentView c={c} />
          {ctx.model.answerOf.get(c.id) && <AnswerView a={ctx.model.answerOf.get(c.id)!} />}
        </div>
      ))}
      {boxOpen && <NewComment item={item} />}
    </div>
  );
}

const STATUS_TITLE: Record<Status, string> = {
  answered: 'Answered',
  'with-claude': 'With Claude: handed over, waiting for the answer',
  queued: 'Goes to Claude when it has been still for a short while (Live mode)',
  held: 'Held back: press Send to hand it to Claude (Manual mode)',
  draft: '',
};

function CommentView({ c }: { c: UserComment }) {
  const ctx = useCtx();
  const st = status(ctx.model, c);
  const [editing, setEditing] = useState(false);
  if (st === 'answered' || ctx.readonly) {
    return (
      <div className="cm-comment answered">
        {c.choice ? <span className={`cm-choice ${c.choice}`}>{c.choice === 'yes' ? 'Yes' : 'No'}</span> : null}
        {c.choice && c.text.toLowerCase() === c.choice ? null : <span className="cm-text">{c.text}</span>}
      </div>
    );
  }
  if (editing) return <Editor initial={c.text} onSave={(t) => save(ctx, c, t)} onDone={() => setEditing(false)} />;
  return (
    <div className={`cm-comment ${st}`} onClick={() => !c.choice && setEditing(true)} title={c.choice ? '' : 'Click to edit'}>
      {c.choice ? <span className={`cm-choice ${c.choice}`}>{c.choice === 'yes' ? 'Yes' : 'No'}</span> : <span className="cm-text">{c.text}</span>}
      <span className={`cm-status ${st}`} title={STATUS_TITLE[st]}>
        {st === 'with-claude' ? '◌' : st === 'queued' ? '⏱' : st === 'held' ? '⏸' : ''}
      </span>
      <button
        className="cm-del"
        title="Delete comment"
        onClick={(e) => {
          e.stopPropagation();
          if (confirm('Delete this comment?')) actions.deleteComment(ctx.sessionId, c.id);
        }}
      >
        ×
      </button>
    </div>
  );
}

function save(ctx: Ctx, c: UserComment, text: string) {
  if (!text.trim()) actions.deleteComment(ctx.sessionId, c.id);
  else if (text !== c.text) actions.upsertComment(ctx.sessionId, ctx.page, { id: c.id, item: c.item, label: c.label, text });
}

function NewComment({ item }: { item: string }) {
  const ctx = useCtx();
  const id = useRef(newId());
  const saved = useRef(false);
  const label = ctx.labels.get(item) ?? '';
  return (
    <Editor
      initial=""
      autoFocus
      onSave={(text) => {
        if (!text.trim()) {
          if (saved.current) actions.deleteComment(ctx.sessionId, id.current);
          saved.current = false;
          return;
        }
        actions.upsertComment(ctx.sessionId, ctx.page, { id: id.current, item, label, text });
        if (!saved.current) tickBefore(ctx, item);
        saved.current = true;
      }}
      onDone={() => ctx.closeBox(item)}
    />
  );
}

/** A comment box: saved shortly after typing stops and when left; Ctrl+Enter or Escape leaves. */
function Editor({ initial, onSave, onDone, autoFocus = true }: { initial: string; onSave: (t: string) => void; onDone: () => void; autoFocus?: boolean }) {
  const [text, setText] = useState(initial);
  const timer = useRef<number | null>(null);
  const last = useRef(initial);
  const flush = (t: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (t !== last.current) {
      last.current = t;
      onSave(t);
    }
  };
  useEffect(
    () => () => {
      if (timer.current != null) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <div className="cm-editor cm-ui">
      <textarea
        autoFocus={autoFocus}
        value={text}
        rows={Math.min(10, Math.max(2, text.split('\n').length + 1))}
        placeholder="Your comment… (saved as you type; Ctrl+Enter or Esc to leave)"
        onChange={(e) => {
          setText(e.target.value);
          if (timer.current) clearTimeout(timer.current);
          const v = e.target.value;
          timer.current = window.setTimeout(() => flush(v), 900);
        }}
        onBlur={() => {
          flush(text);
          onDone();
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' && (e.ctrlKey || e.metaKey)) || e.key === 'Escape') {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
      />
    </div>
  );
}

// --- An answer, paragraph by paragraph -----------------------------------------------------

function AnswerView({ a }: { a: Answer }) {
  const ctx = useCtx();
  const m = ctx.model;
  const allDone = a.paragraphs.every((_, i) => paraDone(m, a, i) || a.waits.includes(i));
  const ticks = tickable(a);
  return (
    <div className="cm-answer">
      {a.paragraphs.map((_, i) => {
        const item = ansItem(a, i);
        const done = paraDone(m, a, i);
        const waits = a.waits.includes(i);
        const needs = !waits && !done && !ctx.readonly; // an earlier version asks nothing of you
        return (
          <div key={i}>
            <div className={`cm-para${needs ? ' cm-needs' : ''}${done ? ' done' : ''}`}>
              <div
                className="cm-para-text"
                title={ctx.readonly ? '' : 'Click to comment on this paragraph'}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
                  if (!ctx.readonly) ctx.openBox(item, a.paragraphs[i]);
                }}
                dangerouslySetInnerHTML={{ __html: a.html[i] }}
              />
              {paraLinks(a.paragraphs[i]).map((l) => (
                <LinkMark key={l.url} link={l} page={ctx.page} />
              ))}
              <ParaMark a={a} i={i} item={item} />
            </div>
            <Thread item={item} />
          </div>
        );
      })}
      {a.paragraphs.length > 1 && !ctx.readonly && (
        <div className="cm-answer-foot">
          {ticks.length > 1 && (
            <button className="link" onClick={() => (allDone ? actions.tick(ctx.sessionId, a.id, ticks, false) : tickDeep(ctx, a, ticks))}>
              {allDone ? 'Untick all' : `✓ Tick all ${ticks.length} paragraphs`}
            </button>
          )}
          <button className="link" onClick={() => ctx.openBox(wholeItem(a), a.paragraphs.join('\n\n'))} title="One comment on the whole answer; it counts as having read every paragraph">
            Comment on all {a.paragraphs.length} paragraphs
          </button>
        </div>
      )}
      <Thread item={wholeItem(a)} />
    </div>
  );
}

// --- Links in an answer paragraph (claus: review.html links/linkMark) ---------------------

/** The links in a paragraph: [text](url) and bare http(s) addresses, in order, each once; other schemes left out. */
export function paraLinks(text: string): { text: string; url: string }[] {
  const out: { text: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)|\bhttps?:\/\/[^\s<>"'`\[\]]+/g)) {
    const url = m[2] ?? m[0].replace(/[.,;:!?)]+$/, '');
    const scheme = url.split(/[/?#]/)[0];
    if (m[2] && scheme.includes(':') && !/^https?:$/i.test(scheme)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ text: m[1] ?? url, url });
  }
  return out;
}

/** A target in this page: #id, or this page's address (/NAME/#id) with an #id. */
function inPage(url: string, page: string) {
  if (url.startsWith('#')) return true;
  const local = url.match(/^(?:\.\.\/|\/)?([\w.-]+)\/(?:index\.html)?(#[\w-]+)$/);
  return !!local && local[1] === page;
}

/** An arrow right of the paragraph, outside its clickable text, to the target of a link.
 *  The page viewer follows the click: in-page targets scroll, others open beside the app. */
function LinkMark({ link, page }: { link: { text: string; url: string }; page: string }) {
  const here = inPage(link.url, page);
  const title = here ? `Go to ${link.text} in this page` : `Open ${link.text}${link.text !== link.url ? ` (${link.url})` : ''}`;
  return (
    <a className="cm-link" href={link.url} title={title} aria-label={title}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {/* an arrow down to a line within the page, an arrow out of a box to another page */}
        <path d={here ? 'M8 2v8.5M4.5 7L8 10.5 11.5 7M3 13.5h10' : 'M6.5 3.5H3.5v9h9v-3M9 2.5h4.5V7M13.5 2.5L7.5 8.5'} />
      </svg>
    </a>
  );
}

function ParaMark({ a, i, item }: { a: Answer; i: number; item: string }) {
  const ctx = useCtx();
  const m = ctx.model;
  if (a.waits.includes(i)) return <span className="cm-mark wait" title="Claude is waiting for something (a test, a worker)">◌</span>;
  const commented = (m.byItem.get(item)?.length ?? 0) > 0;
  if (a.yesno.includes(i)) return <YesNo item={item} label={a.paragraphs[i]} />;
  if (a.asks.includes(i))
    return (
      <button className={`cm-mark ask${commented ? ' on' : ''}`} title={commented ? 'Answered' : 'Claude asks you here: click to answer'} disabled={ctx.readonly} onClick={() => ctx.openBox(item, a.paragraphs[i])}>
        {commented ? '✓' : '?'}
      </button>
    );
  const read = a.read.includes(i) || commented;
  return (
    <button
      className={`cm-mark tick${read ? ' on' : ''}`}
      title={commented ? 'Commented (counts as read)' : read ? 'Read: click to take the tick back' : 'Not read yet: click to tick'}
      disabled={ctx.readonly || commented}
      onClick={() => (read ? actions.tick(ctx.sessionId, a.id, [i], false) : tickDeep(ctx, a, [i]))}
    >
      ✓
    </button>
  );
}

/** Yes / No circles: the choice is a comment "Yes" or "No" on the item, so Claude reads it like any comment. */
export function YesNo({ item, label, settledMark }: { item: string; label: string; settledMark?: boolean }) {
  const ctx = useCtx();
  const m = ctx.model;
  const chosen = choiceOf(m, item);
  const answered = chosen && m.answerOf.has(chosen.id);
  if (settledMark) return <span className="cm-mark tick on" title="Settled">✓</span>;
  const choose = (choice: 'yes' | 'no') => {
    if (ctx.readonly) return;
    if (chosen && !answered) {
      if (chosen.choice === choice) actions.deleteComment(ctx.sessionId, chosen.id); // take it back
      else actions.upsertComment(ctx.sessionId, ctx.page, { id: chosen.id, item, label, text: choice === 'yes' ? 'Yes' : 'No', choice });
    } else {
      actions.upsertComment(ctx.sessionId, ctx.page, { id: newId(), item, label: label.slice(0, 400), text: choice === 'yes' ? 'Yes' : 'No', choice });
      tickBefore(ctx, item);
    }
  };
  return (
    <span className="cm-yesno">
      <button className={`cm-mark yes${chosen?.choice === 'yes' ? ' on' : ''}`} title="Yes" disabled={ctx.readonly} onClick={() => choose('yes')}>
        ✓
      </button>
      <button className={`cm-mark no${chosen?.choice === 'no' ? ' on' : ''}`} title="No" disabled={ctx.readonly} onClick={() => choose('no')}>
        −
      </button>
    </span>
  );
}

/** Marks beside a question or suggestion paragraph of the page. */
export function AskMarks({ ask, asks }: { ask: PageAsk; asks: PageAsk[] }) {
  const ctx = useCtx();
  const m = ctx.model;
  const label = ctx.labels.get(ask.key) ?? '';
  const chosen = choiceOf(m, ask.key)?.choice;
  if (ask.closed)
    // a yes or no you gave stays visible (claus), greyed beside the ✓
    return (
      <span className="cm-ui cm-yesno">
        {chosen && (
          <span className={`cm-mark ${chosen} on cm-given`} title={`You answered ${chosen}`}>
            {chosen === 'yes' ? '✓' : '−'}
          </span>
        )}
        <span className="cm-mark tick on" title="Closed: decided below">
          ✓
        </span>
      </span>
    );
  if (sugState(m, asks, ask) === 'settled')
    return (
      <span className="cm-mark tick on cm-ui" title={ask.under ? 'Settled: the question above is answered' : 'Settled: the conversation on it is done'}>
        ✓
      </span>
    );
  // A suggestion right under a question has no circles of its own: the question is the one place to answer
  if (ask.under && !chosen) return null;
  if (ask.kind === 'ask') {
    const answered = (m.byItem.get(ask.key) ?? []).some((c) => c.text.trim());
    return (
      <button className={`cm-mark ask cm-ui${answered ? ' on' : ''}`} title={answered ? 'Answered' : 'A question for you: click to answer'} disabled={ctx.readonly} onClick={() => ctx.openBox(ask.key, label)}>
        {answered ? '✓' : '?'}
      </button>
    );
  }
  return (
    <span className="cm-ui">
      <YesNo item={ask.key} label={label} />
    </span>
  );
}

// --- Manual / Live, Send --------------------------------------------------------------------

export function ModeControl({ sessionId, page, model, incoming, onSync }: { sessionId: string; page: string; model: Model; incoming: number; onSync: () => void }) {
  const held = model.comments.filter((c) => status(model, c) === 'held').length;
  const queued = model.comments.filter((c) => status(model, c) === 'queued').length;
  // "(↓N, ↑M)": N changes not shown yet, M comments not handed over yet; a zero is left out.
  const counts = (down: number, up: number) => {
    const parts = [down ? `↓${down}` : '', up ? `↑${up}` : ''].filter(Boolean);
    return parts.length ? ` (${parts.join(', ')})` : '';
  };
  // One line of three links, "Live, Sync, Send" (claus). In live mode a click on Sync or Send
  // enters manual mode and does nothing else; in manual mode they hand over (and Sync takes in).
  const manual = model.mode === 'manual';
  const delay = Math.round(model.liveDelayMs / 1000);
  return (
    <div className="cm-mode">
      <button
        className={`link mode-link${manual ? '' : ' on'}`}
        onClick={() => !manual || actions.setCommentMode(sessionId, page, 'live')}
        title={manual ? 'Back to live mode: comments go to Claude by themselves, and the page takes in changes' : `Live: comments go to Claude when they have been still for ${delay} seconds, and the page takes in changes by itself`}
      >
        Live
      </button>
      ,
      <button
        className={`link mode-link${manual ? ' on' : ''}`}
        onClick={() => (manual ? onSync() : actions.setCommentMode(sessionId, page, 'manual'))}
        title={manual ? 'Hand your comments to Claude and take in what has changed (new answers, a new version of the page)' : 'Enter manual mode: the page stands still and your comments wait, until Sync or Send'}
      >
        Sync{manual ? counts(incoming, held) : ''}
      </button>
      ,
      <button
        className={`link mode-link${manual ? ' on' : ''}`}
        onClick={() => (manual ? actions.sendComments(sessionId, page) : actions.setCommentMode(sessionId, page, 'manual'))}
        title={manual ? 'Only hand your comments to Claude; the page stays as it is until Sync' : 'Enter manual mode: the page stands still and your comments wait, until Sync or Send'}
      >
        Send{manual ? counts(0, held) : ''}
      </button>
      {!manual && queued > 0 && (
        <span className="dim small" title="Waiting until they have been still for a moment">
          {' '}
          · {queued} queued
        </span>
      )}
    </div>
  );
}
