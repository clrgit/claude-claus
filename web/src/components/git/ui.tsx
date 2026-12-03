import { useEffect, useMemo, useState, type ReactNode } from 'react';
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

export interface FileVersions {
  path: string;
  original: string | null;
  current: string | null;
  note?: string;
  /** Set for image files: the two sides as data URLs (null when absent or too large). */
  image?: boolean;
  originalImage?: string | null;
  currentImage?: string | null;
}

/** One picture of an image diff, with its size once loaded. */
function ImageSide({ label, src, kind }: { label: string; src: string | null | undefined; kind: 'old' | 'new' }) {
  const [size, setSize] = useState<string | null>(null);
  useEffect(() => setSize(null), [src]);
  return (
    <figure className={`image-side image-${kind}`}>
      <figcaption className="dim small">
        {label}
        {size && ` · ${size}`}
        {src && ` · ${fmtBytes(Math.floor((src.length - src.indexOf(',') - 1) * 0.75))}`}
      </figcaption>
      {src ? (
        <div className="image-frame">
          <img src={src} alt={label} onLoad={(e) => setSize(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)} />
        </div>
      ) : (
        <div className="dim small image-none">None</div>
      )}
    </figure>
  );
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Before and after of an image, side by side (only one side for added/deleted files). */
export function ImageDiff({ data }: { data: FileVersions }) {
  const before = data.originalImage;
  const after = data.currentImage;
  if (!before && !after) return <div className="dim">Image too large to show</div>;
  if (before && after && before === after) return <div className="image-diff"><ImageSide label="Unchanged" src={after} kind="new" /></div>;
  return (
    <div className="image-diff">
      {before && <ImageSide label={after ? 'Before' : 'Deleted'} src={before} kind="old" />}
      {after && <ImageSide label={before ? 'After' : 'New'} src={after} kind="new" />}
    </div>
  );
}

export function FullDiff({ data, full }: { data: FileVersions | null; full: boolean }) {
  const textless = !!data?.note || (!!data?.image && data.original === null && data.current === null);
  const hunks = useHunks(textless ? undefined : data?.original, textless ? undefined : data?.current, data?.path ?? '', full);
  if (!data) return <div className="dim small">Loading…</div>;
  if (data.image && textless && !data.note) return <ImageDiff data={data} />;
  if (data.note) return <div className="dim">{data.note}</div>;
  return (
    <>
      {data.image && <ImageDiff data={data} />}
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
