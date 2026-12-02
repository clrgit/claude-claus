import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { actions, commentsKey, pageKey, useStore, type Answer, type PageComments, type PageSummary, type RenderedPage } from '../store';
import { ClaudeSection } from './PageClaude';
import { TasksOverview } from './TasksOverview';
import { Splitter, usePaneSize } from './Splitter';
import { answerItem, AskMarks, buildModel, CommentsCtx, ModeControl, pageAsks, sectionCounts, sugState, Thread, askOpen, type Model, type PageAsk } from './Comments';

const stamp = (v: string) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(9, 11)}:${v.slice(11, 13)}`;

/** Put the section number into its h2, like claus does. */
const withNumber = (html: string, id: string, num: string) => html.replace(new RegExp(`(<h2 id="${id}"[^>]*>)`), `$1<span class="num">${num}</span>`);

/** Subsections of a section for the menu: number and text of each h3. */
const subsections = (html: string) =>
  [...html.matchAll(/<h3[^>]*?data-k="([^"]+)"[^>]*?data-n="([^"]+)"[^>]*>(.*?)<\/h3>/g)].map((m) => ({ key: m[1], n: m[2], text: m[3].replace(/<[^>]+>/g, '') }));

/** The text of a block, without the comment UI placed inside it. */
function textOf(el: Element) {
  const c = el.cloneNode(true) as Element;
  c.querySelectorAll('.cm-anchor, .cm-marks, .cm-ui, ul').forEach((x) => x.remove());
  return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function PagesView({ sessionId, task, cwd }: { sessionId: string; task: string | null; cwd: string }) {
  const list = useStore((s) => s.pageLists[sessionId]);
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem(`page:${sessionId}`));
  const [version, setVersion] = useState<string | null>(null);
  const [overview, setOverview] = useState(() => localStorage.getItem(`page:${sessionId}`) === '\0tasks');
  const nav = usePaneSize('pagesNav', 250, 160, 500);
  const latestPc = useStore((s) => (selected ? s.comments[commentsKey(cwd, version ? `${selected}@${version}` : selected)] : undefined));
  const pageEntry = useStore((s) => (selected ? s.pages[pageKey(sessionId, selected, version)] : undefined));
  const latestPage = pageEntry?.page;

  // Manual mode: the page stands still (claus): Claude's new answers and edits of the page
  // wait until Sync. Your own comments and ticks always show at once.
  const [frozen, setFrozen] = useState<{ page: RenderedPage; answers: Map<string, Answer> } | null>(null);
  const manual = !version && latestPc?.mode === 'manual';
  const freeze = () =>
    latestPage && latestPc && setFrozen({ page: latestPage, answers: new Map(latestPc.docs.filter((d): d is Answer => d.kind === 'answer').map((a) => [a.id, a])) });
  useEffect(() => {
    if (!manual) setFrozen(null);
    else if (!frozen) freeze();
  }, [manual, !!latestPage, !!latestPc]);
  useEffect(() => setFrozen(null), [selected, version]);

  const page = frozen?.page ?? latestPage;
  const pc: PageComments | undefined = useMemo(() => {
    if (!frozen || !latestPc) return latestPc;
    const latestAnswers = new Map(latestPc.docs.filter((d): d is Answer => d.kind === 'answer').map((a) => [a.id, a]));
    // Frozen answers, with your ticks as they are now.
    const answers = [...frozen.answers.values()].map((a) => ({ ...a, read: latestAnswers.get(a.id)?.read ?? a.read }));
    return { ...latestPc, docs: [...latestPc.docs.filter((d) => d.kind === 'comment'), ...answers] };
  }, [frozen, latestPc]);
  // What Sync would bring in: new or changed answers, and a changed page.
  const incoming = useMemo(() => {
    if (!frozen || !latestPc || !latestPage) return 0;
    let n = latestPage.mtime !== frozen.page.mtime ? 1 : 0;
    for (const d of latestPc.docs) {
      if (d.kind !== 'answer') continue;
      const f = frozen.answers.get(d.id);
      if (!f || f.paragraphs.join() !== d.paragraphs.join() || f.waits.join() !== d.waits.join()) n++;
    }
    return n;
  }, [frozen, latestPc, latestPage]);
  const [syncs, setSyncs] = useState(0);
  const sync = () => {
    if (selected) actions.sendComments(sessionId, selected);
    freeze();
    setSyncs((n) => n + 1);
  };

  const model = useMemo(() => buildModel(pc), [pc]);
  const asks = useMemo(() => (page ? pageAsks(page.sections) : []), [page]);
  const counts = useMemo(() => sectionCounts(model, asks), [model, asks]);

  useEffect(() => {
    actions.loadPages(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (selected) actions.loadComments(sessionId, selected, version);
  }, [sessionId, selected, version]);

  // Default to the first page of this session's task.
  useEffect(() => {
    if (!list?.length) return;
    if (!selected || !list.some((p) => p.name === selected)) setSelected((list.find((p) => p.task === task) ?? list[0]).name);
  }, [list]);

  const select = (name: string, v: string | null = null) => {
    localStorage.setItem(`page:${sessionId}`, name);
    setOverview(false);
    setSelected(name);
    setVersion(v);
  };

  if (!list) return <div className="changes-empty dim">Loading…</div>;
  const showOverview = () => {
    localStorage.setItem(`page:${sessionId}`, '\0tasks');
    setOverview(true);
  };

  if (!list.length)
    return (
      <div className="pages-empty">
        <TasksOverview sessionId={sessionId} cwd={cwd} onOpenPage={(n) => select(n)} />
        <div className="changes-empty dim">
          <p>No pages yet.</p>
          <p className="small">
            {task
              ? 'Pages are documents the session writes for you to read and comment on. Ask it for one, e.g. "write up the design as a page".'
              : 'Pages belong to tasks: start a task session to have Claude write them.'}
          </p>
        </div>
      </div>
    );

  return (
    <div className="pages">
      <aside className="pages-nav" style={{ width: nav.size }}>
        <button className={`page-item ov-entry${overview ? ' active' : ''}`} onClick={showOverview} title="All tasks of the project: their sessions, what waits on their pages, stop and start">
          ☰ Tasks
        </button>
        <PageList list={list} task={task} selected={overview ? null : selected} onSelect={(n) => select(n)} />
        {!overview && selected && page && <SectionMenu page={page} version={version} counts={counts} />}
        {!overview && selected && !version && <ModeControl sessionId={sessionId} page={selected} model={model} incoming={incoming} onSync={sync} />}
      </aside>
      <Splitter {...nav} />
      {overview && <TasksOverview sessionId={sessionId} cwd={cwd} onOpenPage={(n) => select(n)} />}
      {!overview && selected && (
        <PageDoc
          key={`${selected}-${version}`}
          sessionId={sessionId}
          name={selected}
          version={version}
          onOpen={select}
          onOverview={showOverview}
          manual={manual}
          syncs={syncs}
          said={pc?.said ?? {}}
          model={model}
          asks={asks}
          counts={counts}
          refreshRequested={!!latestPc?.refreshRequested}
          page={page}
          error={pageEntry?.error}
        />
      )}
    </div>
  );
}

function PageList({ list, task, selected, onSelect }: { list: PageSummary[]; task: string | null; selected: string | null; onSelect: (n: string) => void }) {
  const groups = useMemo(() => {
    const g = new Map<string, PageSummary[]>();
    // this task first, the stopped tasks last
    for (const p of [...list].sort((a, b) => Number(b.task === task) - Number(a.task === task) || Number(!!a.stopped) - Number(!!b.stopped))) g.set(p.task, [...(g.get(p.task) ?? []), p]);
    return [...g.entries()];
  }, [list, task]);
  return (
    <div className="page-list">
      {groups.map(([t, pages]) => (
        <div key={t} className={pages[0].stopped ? 'stopped' : undefined}>
          <div className="page-group">
            {t}
            {t === task && <span className="dim"> · this task</span>}
            {pages[0].stopped && <span className="dim" title="The task is stopped: nothing on its pages reaches its session until it is started (the ▶ beside a page title)"> · stopped</span>}
          </div>
          {pages.map((p) => (
            <button key={p.name} className={`page-item${p.name === selected ? ' active' : ''}`} onClick={() => onSelect(p.name)} title={p.name}>
              {p.title}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function CountBadges({ c }: { c?: { comments: number; claude: number; you: number } }) {
  if (!c) return null;
  return (
    <span className="menu-counts">
      {c.comments > 0 && <span title="Your comments in this section">{c.comments}</span>}
      {c.claude > 0 && (
        <span className="with-claude" title="With Claude: comments it has been handed and not yet answered, and places where it waits for something">
          ◌ {c.claude}
        </span>
      )}
      {c.you > 0 && (
        <span className="for-you" title="Waiting for you: answer paragraphs to tick, questions to answer, suggestions to say yes or no to">
          ● {c.you}
        </span>
      )}
    </span>
  );
}

function SectionMenu({ page, version, counts }: { page: RenderedPage; version: string | null; counts: Map<string, { comments: number; claude: number; you: number }> }) {
  const go = (id: string) => document.getElementById(`pg-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const goKey = (k: string) => document.querySelector(`.page-doc [data-k="${CSS.escape(k)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="section-menu">
      <div className="page-group">{page.meta.nav ?? page.name}</div>
      {page.sections.map((s) => (
        <div key={s.id}>
          <button className={`menu-sec${(counts.get(s.id)?.you ?? 0) > 0 ? ' needs' : ''}`} onClick={() => go(s.id)}>
            <span className="menu-num">{s.num}</span>
            <span className="menu-title" dangerouslySetInnerHTML={{ __html: s.title }} />
            {!version && <CountBadges c={counts.get(s.id)} />}
          </button>
          {subsections(s.html).map((h) => (
            <button key={h.key} className="menu-sub" onClick={() => goKey(h.key)}>
              <span className="menu-num">{h.n}</span>
              {h.text}
            </button>
          ))}
        </div>
      ))}
      {!version && (
        <>
          <div className="page-group claude-group">Claude</div>
          <button className="menu-sub" onClick={() => go('claude-session')}>
            <span className="menu-num">·</span>Session
          </button>
          <button className="menu-sub" onClick={() => go('claude-activity')}>
            <span className="menu-num">·</span>Activity
          </button>
        </>
      )}
    </div>
  );
}

interface Anchors {
  threads: Map<string, HTMLElement>; // block key -> container after the block
  marks: Map<string, HTMLElement>; // ask/sug key -> container inside the paragraph
  missing: string[]; // commented keys no longer on the page
}

const containerFor = new WeakMap<Element, HTMLElement>();
const marksFor = new WeakMap<Element, HTMLElement>();

/** A place for the thread of a block: after it, inside a list item, or a row under a table row. */
function threadContainer(el: Element): HTMLElement {
  const old = containerFor.get(el);
  if (old?.isConnected) return old;
  const box = document.createElement('div');
  box.className = 'cm-anchor';
  if (el.tagName === 'TR') {
    const tr = document.createElement('tr');
    tr.className = 'cm-row';
    const td = document.createElement('td');
    td.colSpan = el.children.length || 1;
    td.appendChild(box);
    tr.appendChild(td);
    el.after(tr);
  } else if (el.tagName === 'LI') {
    const ul = el.querySelector(':scope > ul');
    ul ? el.insertBefore(box, ul) : el.appendChild(box);
  } else el.after(box);
  containerFor.set(el, box);
  return box;
}

function marksContainer(el: Element): HTMLElement {
  const old = marksFor.get(el);
  if (old?.isConnected) return old;
  const span = document.createElement('span');
  span.className = 'cm-marks';
  el.appendChild(span);
  marksFor.set(el, span);
  return span;
}

function PageDoc({
  sessionId,
  name,
  version,
  onOpen,
  onOverview,
  manual,
  syncs,
  said,
  model,
  asks,
  counts,
  refreshRequested,
  page,
  error,
}: {
  sessionId: string;
  name: string;
  version: string | null;
  onOpen: (name: string, v?: string | null) => void;
  onOverview: () => void;
  manual: boolean;
  syncs: number;
  said: Record<string, boolean>;
  model: Model;
  asks: PageAsk[];
  counts: Map<string, { you: number }>;
  refreshRequested: boolean;
  page: RenderedPage | undefined;
  error?: string;
}) {
  const list = useStore((s) => s.pageLists[sessionId]);
  const ref = useRef<HTMLElement>(null);
  const [boxes, setBoxes] = useState<Set<string>>(new Set());
  const labels = useRef(new Map<string, string>());
  const [anchors, setAnchors] = useState<Anchors>({ threads: new Map(), marks: new Map(), missing: [] });
  const readonly = !!version;

  useEffect(() => {
    actions.openPage(sessionId, name, version);
    return () => actions.closePage(sessionId, name, version);
  }, [sessionId, name, version]);

  // Explain every status label (chip) in a mouse-over, from labels of page.json.
  useEffect(() => {
    const lbl = page?.meta.labels ?? {};
    ref.current?.querySelectorAll<HTMLElement>('.chip').forEach((c) => {
      const t = lbl[c.textContent?.trim().toLowerCase() ?? ''];
      if (t) c.title = t;
    });
    // A heading is the comment place of its whole (sub)section (claus's mouse-over)
    if (!readonly)
      ref.current?.querySelectorAll<HTMLElement>('.page-sec h2[data-k], .page-sec h3[data-k]').forEach((h) => {
        if (!h.title) h.title = `Click to comment on the whole ${h.tagName === 'H2' ? 'section' : 'subsection'}`;
      });
  }, [page]);

  // Place the containers the comment UI is rendered into (portals), after every render
  // of the page HTML, and mark the open questions so Next can find them.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !page) return;
    const find = (k: string) => root.querySelector(`[data-k="${CSS.escape(k)}"]`);
    const threads = new Map<string, HTMLElement>();
    const missing: string[] = [];
    const items = new Set<string>([...boxes].filter((k) => !answerItem(model, k)));
    for (const k of model.byItem.keys()) if (!answerItem(model, k)) items.add(k); // also on earlier versions: their archived conversations
    for (const k of items) {
      if (k.startsWith('claude:')) continue; // a block of the Session list: its thread is under it there
      const el = find(k);
      if (el) {
        threads.set(k, threadContainer(el));
        if (!labels.current.has(k)) labels.current.set(k, textOf(el));
      } else if (model.byItem.has(k)) missing.push(k);
    }
    const marks = new Map<string, HTMLElement>();
    if (!readonly)
      for (const a of asks) {
        const el = find(a.key);
        if (!el) continue;
        marks.set(a.key, marksContainer(el));
        if (!labels.current.has(a.key)) labels.current.set(a.key, textOf(el));
        const st = sugState(model, asks, a);
        el.classList.toggle('cm-needs', !a.under && st === 'open' && askOpen(model, a));
        el.classList.toggle('cm-declined', st === 'declined');
        el.classList.toggle('cm-settled', st === 'settled');
      }
    const same =
      threads.size === anchors.threads.size &&
      [...threads].every(([k, v]) => anchors.threads.get(k) === v) &&
      marks.size === anchors.marks.size &&
      [...marks].every(([k, v]) => anchors.marks.get(k) === v) &&
      missing.join() === anchors.missing.join();
    if (!same) setAnchors({ threads, marks, missing });
  });

  const scrollTo = (id: string) => document.getElementById(`pg-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const a = t.closest('a');
    if (a && ref.current?.contains(a)) {
      // Links (in the page, in answers, in the Claude section): #id and /NAME/#id stay in
      // the viewer; other links open in a new tab, never in place of the app.
      const href = a.getAttribute('href') ?? '';
      e.preventDefault();
      const local = href.match(/^(?:\.\.\/|\/)?([\w.-]+)\/(?:index\.html)?(#[\w-]+)?$/);
      if (href.startsWith('#')) scrollTo(href.slice(1));
      else if (local && local[1] === name) local[2] && scrollTo(local[2].slice(1));
      else if (local && list?.some((p) => p.name === local[1])) {
        onOpen(local[1]);
        if (local[2]) setTimeout(() => scrollTo(local[2].slice(1)), 400);
      } else if (/^https?:/.test(href)) window.open(href, '_blank', 'noopener');
      return;
    }
    if (t.closest('.cm-ui, .cm-anchor, .cm-marks, .cm-row')) return;
    if (readonly || window.getSelection()?.toString()) return;
    const el = t.closest('[data-k]');
    if (!el || !ref.current?.contains(el)) return;
    const k = el.getAttribute('data-k')!;
    labels.current.set(k, textOf(el));
    setBoxes((b) => new Set(b).add(k));
  };

  const ctx = useMemo(
    () => ({
      sessionId,
      page: name,
      model,
      readonly,
      boxes,
      labels: labels.current,
      openBox: (item: string, label: string) => {
        labels.current.set(item, label);
        setBoxes((b) => new Set(b).add(item));
      },
      closeBox: (item: string) =>
        setBoxes((b) => {
          const n = new Set(b);
          n.delete(item);
          return n;
        }),
    }),
    [sessionId, name, model, readonly, boxes],
  );

  if (error) return <div className="page-doc error-line">{error}</div>;
  if (!page) return <div className="page-doc dim">Loading…</div>;

  // Section ids are prefixed so they can't collide with ids of the app.
  const html = (s: RenderedPage['sections'][number]) => withNumber(s.html, s.id, s.num).replace(/<h2 id="/, '<h2 id="pg-');
  const forYou = [...counts.values()].reduce((n, c) => n + c.you, 0);

  return (
    <CommentsCtx.Provider value={ctx}>
      <article className={`page-doc${readonly ? '' : ' commentable'}`} ref={ref} onClick={onClick}>
        {version && (
          <div className="version-note">
            Version of {stamp(version)}, read only ·{' '}
            <button className="link" onClick={() => onOpen(name, null)}>
              to the current page
            </button>
          </div>
        )}
        <div className="page-head">
          {page.meta.eyebrow && (
            <div
              className="eyebrow eyebrow-link cm-ui"
              title="All tasks of the project"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) return;
                onOverview();
              }}
              dangerouslySetInnerHTML={{ __html: page.meta.eyebrow }}
            />
          )}
          <h1 data-k={page.top?.h1 || undefined}>
            {page.meta.h1 ?? page.meta.title ?? page.name}
            {!readonly && (
              <button
                className={`refresh-mark${refreshRequested ? ' busy' : ''}`}
                disabled={refreshRequested}
                title={
                  refreshRequested
                    ? 'Refresh asked for: Claude regenerates the page as a decision brief'
                    : 'Refresh: Claude rewrites the page as a decision brief (what is decided, the questions that still stand). The page as it is, with its conversations, is kept as an earlier version, and the session starts fresh from the task files afterwards'
                }
                onClick={() => {
                  if (confirm('Regenerate this page as a decision brief? Claude answers what waits first; the current page and its conversations are kept as an earlier version, and the task session starts fresh afterwards.'))
                    actions.requestRefresh(sessionId, name);
                }}
              >
                ↻
              </button>
            )}
            {!readonly && page.task && <TaskMarks sessionId={sessionId} task={page.task} stopped={!!list?.find((p) => p.name === name)?.stopped} />}
            {!readonly && page.versions[0] && <span className="refreshed dim small">refreshed {stamp(page.versions[0])}</span>}
          </h1>
          {page.meta.lede && <p className="lede" data-k={page.top?.lede || undefined} dangerouslySetInnerHTML={{ __html: page.meta.lede }} />}
          {!readonly && <p className="dim small cm-hint">Click any heading, paragraph, list item or table row to comment on it. Claude answers under your comment; tick its paragraphs as you read them.</p>}
        </div>
        {page.sections.map((s) => (
          <section key={s.id} className={`page-sec${s.id === 'updates' ? ' updates' : ''}`} dangerouslySetInnerHTML={{ __html: html(s) }} />
        ))}
        {!readonly && <ClaudeSection viewerId={sessionId} task={page.task} page={name} said={said} frozen={manual} syncs={syncs} />}
        {anchors.missing.length > 0 && (
          <section className="page-sec cm-orphans cm-ui">
            <h2>Comments on text that has since changed</h2>
            {anchors.missing.map((k) => (
              <div key={k} className="cm-orphan">
                <blockquote>{model.byItem.get(k)?.[0]?.label || '(text not kept)'}</blockquote>
                <Thread item={k} />
              </div>
            ))}
          </section>
        )}
        {page.versions.length > 0 && !version && (
          <div className="versions">
            Earlier versions:{' '}
            {page.versions.map((v, i) => (
              <span key={v}>
                {i > 0 && ', '}
                <button className="link" onClick={() => onOpen(name, v)}>
                  {stamp(v)}
                </button>
              </span>
            ))}
          </div>
        )}
        {[...anchors.threads].map(([k, el]) => createPortal(<Thread item={k} />, el, k))}
        {[...anchors.marks].map(([k, el]) => {
          const a = asks.find((x) => x.key === k);
          return a ? createPortal(<AskMarks ask={a} asks={asks} />, el, `m:${k}`) : null;
        })}
      </article>
      {!readonly && forYou > 0 && <NextButton root={ref} count={forYou} />}
    </CommentsCtx.Provider>
  );
}

/** The task of the page beside its title (claus): a start mark and a stop mark, the one of the
 *  state the task is in filled; a click on the other changes it. */
function TaskMarks({ sessionId, task, stopped }: { sessionId: string; task: string; stopped: boolean }) {
  const set = (stop: boolean) => (e: React.MouseEvent) => {
    e.stopPropagation(); // not a comment on the title
    if (stop !== stopped) actions.setTaskStopped(sessionId, task, stop);
  };
  const start = stopped
    ? `Start the task ${task}: comments, refreshes and questions from other tasks reach its session again`
    : `The task ${task} is started: what waits on its pages is handed to its session`;
  const stop = stopped
    ? `The task ${task} is stopped: nothing reaches its session by itself, and your comments wait until it is started`
    : `Stop the task ${task}: nothing on its pages reaches its session until it is started again. A session of it you talk to directly is left as it is`;
  return (
    <>
      <button className={`task-mark first go${stopped ? '' : ' is'}`} title={start} aria-label={start} onClick={set(false)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
          <path d="M8 5.5v13l10.5-6.5z" />
        </svg>
      </button>
      <button className={`task-mark halt${stopped ? ' is' : ''}`} title={stop} aria-label={stop} onClick={set(true)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
          <rect x="6.5" y="6.5" width="11" height="11" rx="1" />
        </svg>
      </button>
    </>
  );
}

/** "Next ↓ N": the next place below that waits for you, then around from the top. */
function NextButton({ root, count }: { root: React.RefObject<HTMLElement | null>; count: number }) {
  const go = () => {
    const r = root.current;
    if (!r) return;
    const places = [...r.querySelectorAll<HTMLElement>('.cm-needs')];
    if (!places.length) return;
    const top = r.getBoundingClientRect().top + 60;
    const next = places.find((p) => p.getBoundingClientRect().top > top + 5) ?? places[0];
    next.scrollIntoView({ behavior: 'smooth', block: 'center' });
    next.classList.add('cm-flash');
    setTimeout(() => next.classList.remove('cm-flash'), 1400);
  };
  return (
    <button className="cm-next" onClick={go} title="The next place that waits for you: an answer paragraph to tick, a question to answer, a suggestion to say yes or no to">
      Next ↓ {count}
    </button>
  );
}
