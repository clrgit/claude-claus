import { useEffect, useMemo, useRef, useState } from 'react';

interface Entry {
  name: string;
  path: string;
  git: boolean;
}
interface Listing {
  path: string;
  home: string;
  parent: string | null;
  git: boolean;
  entries: Entry[];
}

/**
 * Browse folders on the server's machine. `value` is the currently selected folder;
 * navigating into a folder selects it.
 */
export function FolderPicker({ value, onChange, onConfirm }: { value: string; onChange: (p: string) => void; onConfirm: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [cursor, setCursor] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [editing, setEditing] = useState(false);
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/browse?path=${encodeURIComponent(value)}${hidden ? '&hidden=1' : ''}`, { signal: ctl.signal })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setListing(d);
        setError(null);
        // Normalise "~" etc. to the real path.
        if (d.path !== value) onChange(d.path);
      })
      .catch((e) => e.name !== 'AbortError' && setError(e.message));
    setFilter('');
    setCursor(0);
    return () => ctl.abort();
  }, [value, hidden]);

  const shown = useMemo(() => {
    const f = filter.toLowerCase();
    const hits = (listing?.entries ?? []).filter((e) => e.name.toLowerCase().includes(f));
    // Names starting with the filter come first.
    return f ? [...hits.filter((e) => e.name.toLowerCase().startsWith(f)), ...hits.filter((e) => !e.name.toLowerCase().startsWith(f))] : hits;
  }, [listing, filter]);

  useEffect(() => {
    listRef.current?.querySelector('.fp-item.cursor')?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const go = (p: string) => {
    onChange(p);
    filterRef.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || !filter) onConfirm();
      else if (shown[cursor]) go(shown[cursor].path);
    } else if ((e.key === 'ArrowRight' || e.key === 'Tab') && shown[cursor] && !e.shiftKey) {
      e.preventDefault();
      go(shown[cursor].path);
    } else if ((e.key === 'Backspace' && !filter) || e.key === 'ArrowLeft') {
      if (e.key === 'ArrowLeft' && filter) return;
      e.preventDefault();
      if (listing?.parent) go(listing.parent);
    }
  };

  // Breadcrumb: show the home dir as "~".
  const crumbs = useMemo(() => {
    if (!listing) return [];
    const { path: p, home } = listing;
    const inHome = p === home || p.startsWith(home + '/');
    const rest = inHome ? p.slice(home.length) : p;
    const parts = rest.split('/').filter(Boolean);
    const out: { label: string; path: string }[] = [{ label: inHome ? '~' : '/', path: inHome ? home : '/' }];
    let acc = inHome ? home : '';
    for (const part of parts) {
      acc += '/' + part;
      out.push({ label: part, path: acc });
    }
    return out;
  }, [listing]);

  return (
    <div className="fp">
      <div className="fp-crumbs">
        {editing ? (
          <input
            className="fp-path-input"
            autoFocus
            defaultValue={listing?.path ?? value}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                go((e.target as HTMLInputElement).value);
                setEditing(false);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setEditing(false);
              }
            }}
            onBlur={() => setEditing(false)}
          />
        ) : (
          <>
            {crumbs.map((c, i) => (
              <span key={c.path} className="fp-crumb-wrap">
                {i > 0 && <span className="fp-sep">/</span>}
                <button className={`fp-crumb${i === crumbs.length - 1 ? ' current' : ''}`} onClick={() => go(c.path)}>
                  {c.label}
                </button>
              </span>
            ))}
            {listing?.git && <span className="fp-git" title="Git repository">git</span>}
            <span className="spacer" />
            <button className="icon fp-edit" title="Type a path" onClick={() => setEditing(true)}>
              ✎
            </button>
          </>
        )}
      </div>
      <div className="fp-filter-row">
        <input
          ref={filterRef}
          autoFocus
          placeholder="Filter folders… (↑↓ move, → open, ⌫ up, Enter select)"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setCursor(0);
          }}
          onKeyDown={onKey}
        />
        <label className="fp-hidden">
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> hidden
        </label>
      </div>
      <div className="fp-list" ref={listRef}>
        {error && <div className="error-line">{error}</div>}
        {listing?.parent && !filter && (
          <div className="fp-item fp-up" onClick={() => go(listing.parent!)}>
            <span className="fp-icon">↰</span> ..
          </div>
        )}
        {shown.map((e, i) => (
          <div
            key={e.path}
            className={`fp-item${i === cursor ? ' cursor' : ''}`}
            onClick={() => go(e.path)}
            onMouseEnter={() => setCursor(i)}
          >
            <span className="fp-icon">📁</span>
            <span className="fp-name">{e.name}</span>
            {e.git && <span className="fp-git">git</span>}
          </div>
        ))}
        {listing && !shown.length && !error && <div className="dim small fp-empty">{filter ? 'No matching folders' : 'No subfolders'}</div>}
      </div>
    </div>
  );
}
