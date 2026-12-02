import { useCallback, useRef, useState } from 'react';

/** A pane size (px) remembered in localStorage. */
export function usePaneSize(key: string, initial: number, min: number, max: number) {
  const storageKey = `pane:${key}`;
  const [size, setSizeState] = useState(() => {
    const saved = Number(localStorage.getItem(storageKey));
    return saved ? Math.min(max, Math.max(min, saved)) : initial;
  });
  const setSize = useCallback(
    (v: number) => {
      const clamped = Math.round(Math.min(max, Math.max(min, v)));
      localStorage.setItem(storageKey, String(clamped));
      setSizeState(clamped);
    },
    [storageKey, min, max],
  );
  const reset = useCallback(() => {
    localStorage.removeItem(storageKey);
    setSizeState(initial);
  }, [storageKey, initial]);
  return { size, setSize, reset };
}

/**
 * Drag handle between two panes. `dir` is the axis being resized; `invert` when the
 * pane being sized sits after the handle (e.g. a bottom panel resized from its top edge).
 */
export function Splitter({ dir = 'x', size, setSize, reset, invert = false }: { dir?: 'x' | 'y'; size: number; setSize: (v: number) => void; reset: () => void; invert?: boolean }) {
  const start = useRef<{ pos: number; size: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { pos: dir === 'x' ? e.clientX : e.clientY, size };
    setDragging(true);
    document.body.classList.add(dir === 'x' ? 'resizing-x' : 'resizing-y');
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const delta = (dir === 'x' ? e.clientX : e.clientY) - start.current.pos;
    setSize(start.current.size + (invert ? -delta : delta));
  };
  const onPointerUp = () => {
    start.current = null;
    setDragging(false);
    document.body.classList.remove('resizing-x', 'resizing-y');
  };

  return (
    <div
      className={`splitter splitter-${dir}${dragging ? ' dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={reset}
      title="Drag to resize · double-click to reset"
    />
  );
}
