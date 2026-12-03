import { useEffect, useMemo, useRef, useState } from 'react';
import { FileIcon } from './FileIcon';
import { actions, diffKey, useStore, useTranscript, type ChangedFile } from '../store';
import type { Block } from '../transcript';
import { DiffView, hunksFromStrings, type DiffNav } from './DiffView';
import { Splitter, usePaneSize } from './Splitter';
import { ImageDiff } from './git/ui';

const FULL = Number.MAX_SAFE_INTEGER;
const STATUS_LETTER: Record<ChangedFile['status'], string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' };
const FILE_TOOLS: Record<string, string> = { Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' };

/** Absolute paths Claude edited with its file tools in this session (incl. subagents). */
export function claudeEdited(blocks: Block[], out = new Set<string>()) {
  for (const b of blocks) {
    if (b.kind !== 'tool') continue;
    const key = FILE_TOOLS[b.name];
    if (key && typeof b.input?.[key] === 'string' && !b.result?.isError) out.add(b.input[key]);
    if (b.children.length) claudeEdited(b.children, out);
  }
  return out;
}

// The file selected per session, so coming back to the tab shows the same one.
const selectedFile = new Map<string, string>();

export function ChangesView({ sessionId, cwd, request }: { sessionId: string; cwd: string; request?: { path: string; at: number } | null }) {
  const data = useStore((s) => s.changes[sessionId]);
  const transcript = useTranscript(sessionId);
  // A request is only acted on when it is new: mounting later with an old one keeps the remembered file.
  const fresh = (r: typeof request): r is { path: string; at: number } => !!r && Date.now() - r.at < 2000;
  const [selected, setSelectedState] = useState<string | null>(() => (fresh(request) ? request.path : null) ?? selectedFile.get(sessionId) ?? null);
  const setSelected = (p: string | null) => {
    if (p) selectedFile.set(sessionId, p);
    setSelectedState(p);
  };
  // "Diff" from the Files tab: show that file (also when this tab is already open, side by side).
  useEffect(() => {
    if (fresh(request)) setSelected(request.path);
  }, [request?.at]);
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    list.current?.querySelector('.change-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const [full, setFull] = useState(() => localStorage.getItem('changesFull') !== '0');
  const files = data?.files ?? [];
  const listPane = usePaneSize('changesList', 300, 180, 800);

  const edited = useMemo(() => {
    const abs = claudeEdited(transcript?.blocks ?? []);
    const root = data?.root ?? cwd;
    return new Set([...abs].map((p) => (p.startsWith(root + '/') ? p.slice(root.length + 1) : p)));
  }, [transcript?.version, data?.root]);

  useEffect(() => {
    actions.refreshChanges(sessionId);
  }, [sessionId]);

  // Keep a valid selection (once the list has loaded).
  useEffect(() => {
    if (!data) return;
    if (!files.length) setSelected(null);
    else if (!selected || !files.some((f) => f.path === selected)) setSelected(files[0].path);
  }, [files, selected]);

  if (!data) return <div className="changes-empty dim">Loading…</div>;
  if (data.notRepo)
    return (
      <div className="changes-empty dim">
        <p>The Changes tab reads changes from git, and {cwd} isn't inside a git repository.</p>
        <p className="small">
          Run <code>git init</code> there (or ask Claude to) and changes will show up here.
        </p>
      </div>
    );

  const totals = files.reduce((t, f) => ({ add: t.add + f.additions, del: t.del + f.deletions }), { add: 0, del: 0 });
  const short = (sha: string | null) => sha?.slice(0, 7) ?? '—';
  const sameBase = data.sessionBase === data.head;
  const current = files.find((f) => f.path === selected);

  return (
    <div className="changes">
      <aside className="changes-list" ref={list} style={{ width: listPane.size }}>
        <div className="changes-mode">
          <div className="seg">
            <button className={data.mode === 'session' ? 'on' : ''} onClick={() => actions.setChangesMode(sessionId, 'session')} disabled={!data.sessionBase}>
              {data.resetAt ? 'Since reset' : 'Since session start'}
            </button>
            <button className={data.mode === 'uncommitted' ? 'on' : ''} onClick={() => actions.setChangesMode(sessionId, 'uncommitted')}>
              Uncommitted
            </button>
          </div>
          <div className="dim small">
            {data.mode === 'session'
              ? data.resetAt
                ? `Compared with the files as they were at ${resetTime(data.resetAt)}, when you reset${data.commitsSinceStart ? ` (${data.commitsSinceStart} commit${data.commitsSinceStart === 1 ? '' : 's'} since)` : ''}.`
                : data.sessionBase
                  ? `Compared with ${short(data.sessionBase)}, where HEAD was when the session started${sameBase ? '' : ` (${data.commitsSinceStart} commit${data.commitsSinceStart === 1 ? '' : 's'} since)`}.`
                  : 'The repository had no commits when the session started.'
              : `Compared with HEAD (${short(data.head)}): staged, unstaged and untracked.`}{' '}
            {data.mode === 'session' && (
              <button
                className="link"
                onClick={() => {
                  if (confirm('Start counting changes from now?\n\nThe current changes disappear from this list. Your files, commits and staging are not touched.')) actions.resetChanges(sessionId);
                }}
                title="Done with these changes (after /clear or on a new ticket)? Count from the current state of the files instead"
              >
                Reset to now
              </button>
            )}
          </div>
        </div>
        {files.length > 0 && (
          <div className="changes-summary">
            <span>
              {files.length} file{files.length === 1 ? '' : 's'}
            </span>
            <span className="diff-stat add">+{totals.add}</span>
            <span className="diff-stat del">−{totals.del}</span>
            {edited.size > 0 && <span className="dim small">✻ = edited by Claude</span>}
          </div>
        )}
        {!files.length && <div className="dim small changes-foot">No changes {data.mode === 'session' ? (data.resetAt ? 'since the reset' : 'since the session started') : 'since the last commit'}.</div>}
        {files.map((f) => {
          const slash = f.path.lastIndexOf('/');
          return (
            <button key={f.path} className={`change-item${f.path === selected ? ' active' : ''}`} onClick={() => setSelected(f.path)} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
              <span className={`change-status ${f.status}`}>{STATUS_LETTER[f.status]}</span>
              <FileIcon name={f.path.slice(slash + 1)} />
              <span className="change-name">
                <span>
                  {f.path.slice(slash + 1)}
                  {edited.has(f.path) && <span className="claude-mark" title="Edited by Claude in this session"> ✻</span>}
                </span>
                {slash > 0 && <span className="dim small">{f.path.slice(0, slash)}</span>}
              </span>
              <span className="change-counts">
                {f.note ? (
                  <span className="dim small">{f.note}</span>
                ) : (
                  <>
                    <span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
      </aside>
      <Splitter {...listPane} />
      <section className="changes-diff">
        {current ? (
          <FileDiffPane
            sessionId={sessionId}
            file={current}
            base={data.base}
            full={full}
            setFull={(v) => {
              localStorage.setItem('changesFull', v ? '1' : '0');
              setFull(v);
            }}
          />
        ) : (
          <div className="changes-empty dim small">Nothing to show.</div>
        )}
      </section>
    </div>
  );
}

function FileDiffPane({ sessionId, file, base, full, setFull }: { sessionId: string; file: ChangedFile; base: string | null; full: boolean; setFull: (v: boolean) => void }) {
  const diff = useStore((s) => s.fileDiffs[diffKey(sessionId, base, file.path)]);
  const changes = useStore((s) => s.changes[sessionId]);
  const nav = useRef<DiffNav | null>(null);

  // Reload whenever the change list refreshes (Claude or you edited something).
  useEffect(() => {
    actions.loadFileDiff(sessionId, file, base);
  }, [sessionId, file.path, base, changes]);

  const hunks = useMemo(() => {
    if (!diff || diff.note || (diff.image && diff.original === null && diff.current === null)) return null;
    return hunksFromStrings(file.path, diff.original ?? '', diff.current ?? '', full ? FULL : 3);
  }, [diff, file.path, full]);

  // Jump between change blocks (also with n / p keys).
  const jump = (dir: 1 | -1) => nav.current?.jump(dir);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'j') jump(1);
      if (e.key === 'p' || e.key === 'k') jump(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="file-diff">
      <div className="file-diff-bar">
        <span className="file-diff-path">
          {file.oldPath && <span className="dim">{file.oldPath} → </span>}
          {file.path}
        </span>
        <span className="spacer" />
        <div className="seg">
          <button className={full ? 'on' : ''} onClick={() => setFull(true)}>
            Full file
          </button>
          <button className={!full ? 'on' : ''} onClick={() => setFull(false)}>
            Changes only
          </button>
        </div>
        {file.status !== 'deleted' && (
          <button onClick={() => window.dispatchEvent(new CustomEvent('open-file', { detail: { id: sessionId, path: file.path } }))} title="Read the whole file in the Files tab, and ask Claude about lines of it">
            Open in Files
          </button>
        )}
        <button onClick={() => jump(-1)} title="Previous change (p)">
          ↑
        </button>
        <button onClick={() => jump(1)} title="Next change (n)">
          ↓
        </button>
      </div>
      <div className="file-diff-body">
        {!diff ? (
          <div className="dim small">Loading…</div>
        ) : diff.note ? (
          <div className="dim">{diff.note}</div>
        ) : diff.image ? (
          <ImageDiff data={diff} />
        ) : diff.current === null ? (
          <div className="dim small deleted-note">File was deleted.</div>
        ) : diff.original === null ? (
          <div className="dim small deleted-note">New file.</div>
        ) : null}
        {hunks && <DiffView hunks={hunks} file={file.path} maxRows={full ? 20000 : 2000} className="diff-fill" nav={nav} />}
      </div>
    </div>
  );
}

/** "14:32" today, or "3 Dec 14:32" on another day. */
function resetTime(t: number) {
  const d = new Date(t);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`;
}
