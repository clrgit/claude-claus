import { useEffect, useMemo, type ReactNode } from 'react';
import { DiffView, hunksFromStrings, type Hunk } from '../DiffView';

export function Dialog({ title, children, onClose, actions, wide }: { title: ReactNode; children: ReactNode; onClose: () => void; actions?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal git-dialog${wide ? ' wide' : ''}`} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

/** Shows the exact git commands an action will run. */
export function CommandPreview({ commands }: { commands: string[] }) {
  return (
    <div className="cmd-preview">
      {commands.map((c, i) => (
        <div key={i}>
          <span className="dim">$</span> {c}
        </div>
      ))}
    </div>
  );
}

export function CommitList({ commits, empty, onPick }: { commits: any[] | null; empty?: string; onPick?: (sha: string) => void }) {
  if (!commits) return <div className="dim small">Loading…</div>;
  if (!commits.length) return <div className="dim small">{empty ?? 'No commits'}</div>;
  return (
    <div className="commit-mini-list">
      {commits.map((c) => (
        <div key={c.sha} className={`commit-mini${onPick ? ' clickable' : ''}`} onClick={() => onPick?.(c.sha)}>
          <code>{c.short}</code> <span className="commit-mini-subject">{c.subject}</span> <span className="dim small">{c.author}</span>
        </div>
      ))}
    </div>
  );
}

export const FULL_CONTEXT = Number.MAX_SAFE_INTEGER;

export function useHunks(original: string | null | undefined, current: string | null | undefined, path: string, full: boolean): Hunk[] | null {
  return useMemo(() => {
    if (original === undefined || current === undefined) return null;
    return hunksFromStrings(path, original ?? '', current ?? '', full ? FULL_CONTEXT : 3);
  }, [original, current, path, full]);
}

export function FullDiff({ data, full }: { data: { path: string; original: string | null; current: string | null; note?: string } | null; full: boolean }) {
  const hunks = useHunks(data?.note ? undefined : data?.original, data?.note ? undefined : data?.current, data?.path ?? '', full);
  if (!data) return <div className="dim small">Loading…</div>;
  if (data.note) return <div className="dim">{data.note}</div>;
  return (
    <>
      {data.original === null && <div className="dim small">New file</div>}
      {data.current === null && <div className="dim small">File deleted</div>}
      {hunks && <DiffView hunks={hunks} file={data.path} maxRows={full ? 20000 : 3000} className="diff-fill" />}
    </>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map(([v, label]) => (
        <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export const timeAgo = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 60) return `${d}d ago`;
  return new Date(ms).toLocaleDateString();
};

/** Build a patch git can apply for one hunk of a diff. */
export function hunkPatch(path: string, h: Hunk) {
  const body = h.lines.join('\n');
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${body}\n`;
}
