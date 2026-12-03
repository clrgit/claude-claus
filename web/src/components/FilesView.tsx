import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Chevron, FileIcon, FolderIcon } from './FileIcon';
import { actions, diffKey, filesCall, useStore, useTranscript, type ProjectFile, type ProjectFiles } from '../store';
import { hunksFromStrings } from './DiffView';
import { claudeEdited } from './ChangesView';
import { Splitter, usePaneSize } from './Splitter';
import { highlightLines } from '../highlight';
import { ROW_H, scrollToRow, useRowWindow, virtualStyle } from '../virtual';

// Files tab: browse the project, read any file with line numbers, see which lines changed
// since the session started, and ask Claude about a file or a range of lines. Questions can
// go at once, or be collected as review comments and sent together.

const MAX_SNIPPET_LINES = 300;

interface Sel {
  from: number;
  to: number;
}
interface ReviewItem {
  path: string;
  sel: Sel | null;
  snippet: string | null;
  text: string;
}

// Kept per session across tab switches (the view unmounts when you leave the tab).
const reviews = new Map<string, ReviewItem[]>();
// Everything else the view shows is remembered here too, so leaving the Files tab (or the
// session) and coming back finds it as it was: the tree, and per file its selection, scroll
// position and unsent question. Lasts until the page reloads.
interface TreeMemory {
  list: ProjectFiles | null;
  filter: string;
  onlyChanged: boolean;
  open: Set<string>; // expanded folders
  scrollTop: number;
}
interface FileMemory {
  file: ProjectFile | null;
  hl: { text: string; lines: string[] | null } | null; // highlighted lines of that text
  sel: Sel | null;
  anchor: number | null;
  question: string;
  scrollTop: number;
  cursor: number;
}
const treeMemory = new Map<string, TreeMemory>();
const fileMemory = new Map<string, FileMemory>();
const treeMem = (id: string) => {
  let m = treeMemory.get(id);
  // First visit: open the folders down to the file last open in this browser tab.
  const last = lastFile(id);
  if (!m) treeMemory.set(id, (m = { list: null, filter: '', onlyChanged: false, open: new Set(last ? ancestors(last) : []), scrollTop: 0 }));
  return m;
};
const fileMem = (id: string, path: string) => {
  const k = `${id}\n${path}`;
  let m = fileMemory.get(k);
  if (!m) fileMemory.set(k, (m = { file: null, hl: null, sel: null, anchor: null, question: '', scrollTop: 0, cursor: -1 }));
  return m;
};
/** useState whose value is also written to a memory object, so it survives unmounting. */
function useKept<T extends object, K extends keyof T>(mem: T, key: K) {
  const [v, setV] = useState<T[K]>(mem[key]);
  const set = (next: T[K] | ((prev: T[K]) => T[K])) =>
    setV((prev) => {
      const val = typeof next === 'function' ? (next as (p: T[K]) => T[K])(prev) : next;
      mem[key] = val;
      return val;
    });
  return [v, set] as const;
}

const lastFile = (id: string) => sessionStorage.getItem(`files:${id}`);
const rememberFile = (id: string, path: string) => sessionStorage.setItem(`files:${id}`, path);

const FENCE: Record<string, string> = { mjs: 'js', cjs: 'js', yml: 'yaml', h: 'c', hpp: 'cpp', cc: 'cpp', rs: 'rust', py: 'python', rb: 'ruby', sh: 'bash', md: 'markdown', kt: 'kotlin' };
const fenceFor = (p: string) => {
  const ext = p.slice(p.lastIndexOf('.') + 1).toLowerCase();
  return p.includes('.') ? FENCE[ext] ?? ext : '';
};
/** After sending: show the conversation, unless it is already beside this tab (side by side). */
const showConversation = (id: string) => {
  if (localStorage.getItem('sideBySide') !== '1') window.dispatchEvent(new CustomEvent('open-tab', { detail: { id, tab: 'chat' } }));
};
const range = (s: Sel) => (s.from === s.to ? `line ${s.from}` : `lines ${s.from}–${s.to}`);

/** How Claude should see the path: relative to its cwd when inside it, else absolute. */
function claudePath(root: string, cwd: string, rel: string) {
  const abs = `${root}/${rel}`;
  return abs.startsWith(cwd + '/') ? abs.slice(cwd.length + 1) : abs;
}

function describe(item: ReviewItem, root: string, cwd: string) {
  const p = claudePath(root, cwd, item.path);
  if (!item.sel) return `\`${p}\` (whole file):\n${item.text}`;
  const head = `\`${p}\` ${range(item.sel)}:`;
  const code = item.snippet != null ? `\n\`\`\`\`${fenceFor(item.path)}\n${item.snippet}\n\`\`\`\`` : '';
  return `${head}${code}\n${item.text}`;
}

// --- Tree --------------------------------------------------------------------------

interface Dir {
  name: string;
  path: string;
  dirs: Map<string, Dir>;
  files: string[];
}
function buildTree(files: string[]): Dir {
  const root: Dir = { name: '', path: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.split('/');
    let d = root;
    for (let i = 0; i < parts.length - 1; i++) {
      let next = d.dirs.get(parts[i]);
      if (!next) {
        next = { name: parts[i], path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [] };
        d.dirs.set(parts[i], next);
      }
      d = next;
    }
    d.files.push(f);
  }
  return root;
}
const ancestors = (p: string) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'));
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

export function FilesView({ sessionId, cwd, request }: { sessionId: string; cwd: string; request: { path: string; at: number } | null }) {
  const changes = useStore((s) => s.changes[sessionId]);
  const transcript = useTranscript(sessionId);
  const tm = treeMem(sessionId);
  const [list, setList] = useKept(tm, 'list');
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useKept(tm, 'filter');
  const [onlyChanged, setOnlyChanged] = useKept(tm, 'onlyChanged');
  const [selected, setSelected] = useState<string | null>(() => lastFile(sessionId));
  const [open, setOpen] = useKept(tm, 'open');
  const rows = useRef<HTMLDivElement>(null);
  // Back to where the tree was scrolled (it renders at once from the remembered list).
  useLayoutEffect(() => {
    if (rows.current) rows.current.scrollTop = tm.scrollTop;
  }, [!!list]);
  const [review, setReviewState] = useState<ReviewItem[]>(() => reviews.get(sessionId) ?? []);
  const setReview = (r: ReviewItem[]) => {
    reviews.set(sessionId, r);
    setReviewState(r);
  };
  const listPane = usePaneSize('filesList', 280, 160, 700);

  // (Re)load the file list, and again whenever the Changes data refreshes (Claude made or removed files).
  useEffect(() => {
    filesCall(sessionId, 'list')
      .then((l) => {
        setList(l);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [sessionId, changes]);
  useEffect(() => {
    actions.refreshChanges(sessionId);
  }, [sessionId]);

  const select = (p: string) => {
    setSelected(p);
    rememberFile(sessionId, p);
    setOpen((o) => new Set([...o, ...ancestors(p)]));
  };
  // "Open in Files" from elsewhere (Changes tab).
  useEffect(() => {
    if (request) select(request.path);
  }, [request?.at]);

  // Changed files are relative to the repository root, like ours when in git.
  const changed = useMemo(() => new Map((list?.git ? changes?.files ?? [] : []).map((f) => [f.path, f])), [changes, list?.git]);
  const edited = useMemo(() => {
    const root = list?.root ?? cwd;
    return new Set([...claudeEdited(transcript?.blocks ?? [])].map((p) => (p.startsWith(root + '/') ? p.slice(root.length + 1) : p)));
  }, [transcript?.version, list?.root]);
  const changedDirs = useMemo(() => new Set([...changed.keys()].flatMap(ancestors)), [changed]);
  const tree = useMemo(() => buildTree(list?.files ?? []), [list]);

  const flat = useMemo(() => {
    if (!list) return null;
    if (onlyChanged) return list.files.filter((f) => changed.has(f));
    const q = filter.trim().toLowerCase();
    if (!q) return null;
    const words = q.split(/\s+/);
    return list.files.filter((f) => words.every((w) => f.toLowerCase().includes(w))).slice(0, 500);
  }, [list, filter, onlyChanged, changed]);

  const fileRow = (f: string, depth: number, showDir = false) => {
    const c = changed.get(f);
    const slash = f.lastIndexOf('/');
    return (
      <button key={f} className={`file-row${f === selected ? ' active' : ''}`} style={{ paddingLeft: 8 + depth * 16 + (showDir ? 0 : 20) }} onClick={() => select(f)} title={f}>
        <FileIcon name={baseName(f)} />
        <span className="file-row-name">
          {baseName(f)}
          {edited.has(f) && <span className="claude-mark" title="Edited by Claude in this session"> ✻</span>}
          {showDir && slash > 0 && <span className="dim small"> {f.slice(0, slash)}</span>}
        </span>
        {c && <span className={`change-status ${c.status}`}>{c.status[0].toUpperCase()}</span>}
      </button>
    );
  };
  const dirRows = (d: Dir, depth: number): ReactNode[] => {
    const out: ReactNode[] = [];
    for (const sub of [...d.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      const isOpen = open.has(sub.path);
      out.push(
        <button
          key={'d:' + sub.path}
          className="file-row dir"
          style={{ paddingLeft: 8 + depth * 16 }}
          onClick={() =>
            setOpen((o) => {
              const n = new Set(o);
              n.has(sub.path) ? n.delete(sub.path) : n.add(sub.path);
              return n;
            })
          }
        >
          <Chevron open={isOpen} />
          <FolderIcon />
          <span className="file-row-name">{sub.name}</span>
          {changedDirs.has(sub.path) && <span className="dir-dot" title="Has changes" />}
        </button>,
      );
      if (isOpen) out.push(...dirRows(sub, depth + 1));
    }
    for (const f of d.files) out.push(fileRow(f, depth));
    return out;
  };

  if (error) return <div className="changes-empty dim">Could not list files: {error}</div>;
  if (!list) return <div className="changes-empty dim">Loading…</div>;

  return (
    <div className="changes files">
      <aside className="changes-list files-list" style={{ width: listPane.size }}>
        <div className="files-filter">
          <input placeholder="Filter files…" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFilter('')} />
          <label className="small dim" title="Only files that differ from where the session started (see the Changes tab)">
            <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Changed only ({changed.size})
          </label>
        </div>
        <div className="files-rows" ref={rows} onScroll={(e) => (tm.scrollTop = e.currentTarget.scrollTop)}>
          {flat ? (flat.length ? flat.map((f) => fileRow(f, 0, true)) : <div className="dim small changes-foot">No files match.</div>) : dirRows(tree, 0)}
          {list.truncated && <div className="dim small changes-foot">Only the first {list.files.length} files are listed.</div>}
        </div>
      </aside>
      <Splitter {...listPane} />
      <section className="changes-diff">
        {selected && list.files.includes(selected) ? (
          <FileViewer key={selected} sessionId={sessionId} path={selected} root={list.root} cwd={cwd} review={review} setReview={setReview} />
        ) : (
          <div className="changes-empty dim small">Pick a file to read it. Click a line, or drag over lines, to ask Claude about them.</div>
        )}
        {review.length > 0 && <ReviewBar sessionId={sessionId} items={review} root={list.root} cwd={cwd} setReview={setReview} onOpen={select} />}
      </section>
    </div>
  );
}

// --- One file ----------------------------------------------------------------------

function FileViewer({ sessionId, path, root, cwd, review, setReview }: { sessionId: string; path: string; root: string; cwd: string; review: ReviewItem[]; setReview: (r: ReviewItem[]) => void }) {
  const changes = useStore((s) => s.changes[sessionId]);
  const changedFile = changes?.files?.find((f) => f.path === path);
  const diff = useStore((s) => (changedFile ? s.fileDiffs[diffKey(sessionId, changes?.base ?? null, path)] : undefined));
  const fm = fileMem(sessionId, path);
  const [file, setFile] = useKept(fm, 'file');
  const [sel, setSel] = useKept(fm, 'sel');
  const [question, setQuestion] = useKept(fm, 'question');
  const [sent, setSent] = useState(false);
  // The anchor of a Shift+click / drag, kept in the memory object itself.
  const anchor = useMemo(() => ({
    get current() {
      return fm.anchor;
    },
    set current(v: number | null) {
      fm.anchor = v;
    },
  }), [fm]);
  const dragging = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useKept(fm, 'cursor');
  // Back to where this file was scrolled, once its lines are on screen (from memory at once,
  // or after the first load).
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || file?.text == null || !body.current) return;
    body.current.scrollTop = fm.scrollTop;
    restored.current = true;
  }, [file]);

  // Load, and reload when the Changes data refreshes (the file may have been edited).
  useEffect(() => {
    filesCall(sessionId, 'read', path)
      .then(setFile)
      .catch((e) => setFile({ path, text: null, note: e.message }));
  }, [sessionId, path, changes]);
  useEffect(() => {
    if (changedFile && changes) actions.loadFileDiff(sessionId, changedFile, changes.base);
  }, [sessionId, path, changes]);

  // Syntax highlighting, done again only when the text changed (kept across tab switches).
  const [hl, setHl] = useKept(fm, 'hl');
  useEffect(() => {
    const text = file?.text;
    if (text == null || hl?.text === text) return;
    let live = true;
    highlightLines(path, text)
      .then((l) => live && setHl({ text, lines: l }))
      .catch(() => live && setHl({ text, lines: null }));
    return () => {
      live = false;
    };
  }, [file?.text, path]);
  const hlLines = hl && hl.text === file?.text ? hl.lines : null;

  const lines = useMemo(() => {
    if (file?.text == null) return [];
    const l = file.text.split('\n');
    if (l.length > 1 && l[l.length - 1] === '') l.pop();
    return l;
  }, [file]);

  // Lines added or modified since the base, and where lines were removed.
  const marks = useMemo(() => {
    const m = new Map<number, 'add' | 'mod'>();
    const delBefore = new Set<number>();
    if (!changedFile) return { m, delBefore, isNew: false };
    if (changedFile.status === 'added' && !diff?.original) return { m, delBefore, isNew: true };
    if (!diff || diff.note || diff.original == null || diff.current == null) return { m, delBefore, isNew: false };
    for (const h of hunksFromStrings(path, diff.original, diff.current, 0)) {
      const hasDel = h.lines.some((l) => l[0] === '-');
      let n = h.newStart;
      if (h.newLines === 0) {
        delBefore.add(h.newStart + 1);
        continue;
      }
      for (const l of h.lines) {
        if (l[0] === '+') m.set(n++, hasDel ? 'mod' : 'add');
        else if (l[0] === '-') delBefore.add(n);
        else if (l[0] === ' ') n++;
      }
    }
    return { m, delBefore, isNew: false };
  }, [diff, changedFile?.status, path]);

  // Starts of changed blocks, for n / p.
  const blockStarts = useMemo(() => {
    const out: number[] = [];
    for (let i = 1; i <= lines.length; i++) {
      const here = marks.m.has(i) || marks.delBefore.has(i);
      if (here && !(marks.m.has(i - 1) && !marks.delBefore.has(i))) out.push(i);
    }
    return out;
  }, [marks, lines.length]);

  const jump = (dir: 1 | -1) => {
    if (!blockStarts.length) return;
    const next = (cursor + dir + blockStarts.length) % blockStarts.length;
    setCursor(next);
    scrollToRow(table.current, blockStarts[next] - 1);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n') jump(1);
      if (e.key === 'p') jump(-1);
      if (e.key === 'Escape') setSel(null);
    };
    const up = () => {
      if (dragging.current) {
        dragging.current = false;
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', up);
    };
  });

  const setRange = (a: number, b: number) => setSel({ from: Math.min(a, b), to: Math.max(a, b) });
  // Lines are selected, not text: press on a line and drag over others (Shift+click extends).
  const onLineDown = (e: ReactMouseEvent, line: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    if (e.shiftKey && anchor.current != null) setRange(anchor.current, line);
    else {
      anchor.current = line;
      setRange(line, line);
    }
    dragging.current = true;
  };
  // While dragging near the top or bottom edge, scroll and keep extending to the line under the pointer.
  useEffect(() => {
    let y = -1;
    let x = 0;
    const move = (e: MouseEvent) => {
      x = e.clientX;
      y = e.clientY;
    };
    const tick = setInterval(() => {
      const el = body.current;
      if (!dragging.current || !el || y < 0 || anchor.current == null) return;
      const r = el.getBoundingClientRect();
      const step = y < r.top + 30 ? -Math.min(40, r.top + 30 - y) : y > r.bottom - 30 ? Math.min(40, y - (r.bottom - 30)) : 0;
      if (!step) return;
      el.scrollTop += step;
      const row = document.elementFromPoint(Math.max(r.left + 1, Math.min(x, r.right - 1)), Math.max(r.top + 1, Math.min(y, r.bottom - 1)))?.closest('tr[data-line]');
      const n = Number(row?.getAttribute('data-line'));
      if (n) setRange(anchor.current, n);
    }, 30);
    window.addEventListener('mousemove', move);
    return () => {
      clearInterval(tick);
      window.removeEventListener('mousemove', move);
    };
  }, []);

  const item = (): ReviewItem | null => {
    const text = question.trim();
    if (!text) return null;
    if (!sel) return { path, sel: null, snippet: null, text };
    const n = sel.to - sel.from + 1;
    return { path, sel, snippet: n <= MAX_SNIPPET_LINES ? lines.slice(sel.from - 1, sel.to).join('\n') : null, text };
  };
  const ask = () => {
    const it = item();
    if (!it) return;
    actions.send(sessionId, `Question about ${describe(it, root, cwd)}`, []);
    setQuestion('');
    setSent(true);
    showConversation(sessionId);
  };
  const addToReview = () => {
    const it = item();
    if (!it) return;
    setReview([...review, it]);
    setQuestion('');
    setSel(null);
  };
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(false), 4000);
    return () => clearTimeout(t);
  }, [sent]);

  const commented = useMemo(() => {
    const s = new Set<number>();
    for (const r of review) if (r.path === path && r.sel) for (let i = r.sel.from; i <= r.sel.to; i++) s.add(i);
    return s;
  }, [review, path]);

  // Only the lines in view are rendered (a lock file has thousands).
  const table = useRef<HTMLTableElement>(null);
  const win = useRowWindow(table, lines.length, true);
  const tableStyle = useMemo(() => virtualStyle(lines, lines.length), [lines]);

  return (
    <div className="file-diff file-view">
      <div className="file-diff-bar">
        <span className="file-diff-path" title={`${root}/${path}`}>
          {path}
        </span>
        {changedFile && (
          <span className="dim small">
            {marks.isNew ? 'new since session start' : `+${changedFile.additions} −${changedFile.deletions} since ${changes?.mode === 'uncommitted' ? 'HEAD' : 'session start'}`}
          </span>
        )}
        <span className="spacer" />
        {blockStarts.length > 0 && (
          <>
            <span className="dim small">{cursor >= 0 ? `${cursor + 1}/${blockStarts.length}` : `${blockStarts.length} changes`}</span>
            <button onClick={() => jump(-1)} title="Previous change (p)">
              ↑
            </button>
            <button onClick={() => jump(1)} title="Next change (n)">
              ↓
            </button>
          </>
        )}
        {changedFile && (
          <button onClick={() => window.dispatchEvent(new CustomEvent('open-tab', { detail: { id: sessionId, tab: 'changes', path } }))} title="Show this file's diff in the Changes tab">
            Diff
          </button>
        )}
      </div>
      <div className="file-diff-body file-view-body" ref={body} onScroll={(e) => (fm.scrollTop = e.currentTarget.scrollTop)}>
        {!file ? (
          <div className="dim small">Loading…</div>
        ) : file.image ? (
          <div className="image-diff">
            <div className="image-frame">
              <img src={file.image} alt={path} />
            </div>
          </div>
        ) : file.text == null ? (
          <div className="dim">{file.note}</div>
        ) : (
          <table ref={table} className={`diff-table file-table virtual${marks.isNew ? ' all-new' : ''}`} style={tableStyle}>
            <tbody>
              {win.start > 0 && <tr className="vspace" style={{ height: win.start * ROW_H }}><td colSpan={4} /></tr>}
              {lines.slice(win.start, win.end).map((text, k) => {
                const i = win.start + k;
                const n = i + 1;
                const inSel = sel && n >= sel.from && n <= sel.to;
                const m = marks.m.get(n);
                const cls = [inSel && 'sel', m && `m-${m}`, marks.delBefore.has(n) && 'm-delbefore', commented.has(n) && 'commented', sel?.from === n && 'sel-first', sel?.to === n && 'sel-last'].filter(Boolean).join(' ');
                return (
                  <tr key={n} data-line={n} className={cls || undefined} onMouseDown={(e) => onLineDown(e, n)} onMouseEnter={() => dragging.current && anchor.current != null && setRange(anchor.current, n)}>
                    <td className="ln">
                      {n}
                    </td>
                    <td className="mark" />
                    {hlLines ? <td className="code" dangerouslySetInnerHTML={{ __html: hlLines[i] ?? '' }} /> : <td className="code">{text}</td>}
                  </tr>
                );
              })}
              {win.end < lines.length && <tr className="vspace" style={{ height: (lines.length - win.end) * ROW_H }}><td colSpan={4} /></tr>}
            </tbody>
          </table>
        )}
      </div>
      {file?.text != null && (
        <div className="ask-box">
          <div className="ask-head small">
            {sel ? (
              <>
                Ask about <b>{range(sel)}</b>
                <button className="link" onClick={() => setSel(null)} title="Ask about the whole file instead (Esc)">
                  clear selection
                </button>
              </>
            ) : (
              <>
                Ask about the whole file <span className="dim">· select lines to ask about them</span>
              </>
            )}
            {sent && <span className="ask-sent">Sent to Claude, the answer is in the Conversation</span>}
          </div>
          <div className="ask-row">
            <textarea
              ref={input}
              rows={2}
              value={question}
              placeholder={sel ? 'Why is this here? Is this correct? …' : 'What does this file do? …'}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  e.shiftKey ? addToReview() : ask();
                }
                if (e.key === 'Escape') {
                  setSel(null);
                  input.current?.blur();
                }
              }}
            />
            <div className="ask-actions">
              <button className="primary" disabled={!question.trim()} onClick={ask} title="Send this question now (Ctrl+Enter)">
                Ask
              </button>
              <button disabled={!question.trim()} onClick={addToReview} title="Collect it with other comments and send them together (Ctrl+Shift+Enter)">
                Add to review
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ReviewBar({ sessionId, items, root, cwd, setReview, onOpen }: { sessionId: string; items: ReviewItem[]; root: string; cwd: string; setReview: (r: ReviewItem[]) => void; onOpen: (p: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const send = () => {
    const body = items.map((it, i) => `${i + 1}. ${describe(it, root, cwd)}`).join('\n\n');
    actions.send(sessionId, `Review comments on the code (answer or address each one):\n\n${body}`, []);
    setReview([]);
    showConversation(sessionId);
  };
  return (
    <div className="review-bar">
      <div className="review-head">
        <button className="link" onClick={() => setExpanded(!expanded)}>
          {expanded ? '▾' : '▸'} Review: {items.length} comment{items.length === 1 ? '' : 's'}
        </button>
        <span className="spacer" />
        <button onClick={() => confirm('Discard all review comments?') && setReview([])}>Discard</button>
        <button className="primary" onClick={send}>
          Send review ({items.length})
        </button>
      </div>
      {expanded && (
        <ul className="review-items">
          {items.map((it, i) => (
            <li key={i}>
              <button className="link" onClick={() => onOpen(it.path)}>
                {it.path}
                {it.sel ? ` ${range(it.sel)}` : ''}
              </button>
              <span className="review-text">{it.text}</span>
              <button className="icon" title="Remove" onClick={() => setReview(items.filter((_, k) => k !== i))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
