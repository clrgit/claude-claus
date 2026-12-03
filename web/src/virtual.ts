// Windowed rendering for long code tables (file viewer, big diffs): only the rows in view, plus
// some margin, are in the DOM; spacer rows above and below keep the scroll height right. Every
// row is ROW_H high (the table gets the `virtual` class, which stops lines from wrapping).
import { useLayoutEffect, useState, type RefObject } from 'react';

export const ROW_H = 18;
const OVERSCAN = 40;
/** Tables with more rows than this are windowed. */
export const VIRTUAL_FROM = 300;

export function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}

/** The rows [start, end) to render for a table of `count` rows. */
export function useRowWindow(ref: RefObject<HTMLElement | null>, count: number, enabled: boolean) {
  const [win, setWin] = useState(() => ({ start: 0, end: enabled ? Math.min(count, 120) : count }));
  useLayoutEffect(() => {
    if (!enabled) {
      setWin({ start: 0, end: count });
      return;
    }
    const el = ref.current;
    if (!el) return;
    const sc = scrollParent(el);
    const update = () => {
      const t = el.getBoundingClientRect();
      const c = sc ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const start = Math.max(0, Math.min(count, Math.floor((c.top - t.top) / ROW_H) - OVERSCAN));
      const end = Math.max(start, Math.min(count, Math.ceil((c.bottom - t.top) / ROW_H) + OVERSCAN));
      setWin((w) => (w.start === start && w.end === end ? w : { start, end }));
    };
    update();
    const target: HTMLElement | Window = sc ?? window;
    target.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    if (sc) ro.observe(sc);
    return () => {
      target.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, [ref, count, enabled]);
  return enabled ? win : { start: 0, end: count };
}

/** Scroll the table's scroll container so row `index` (0-based) is centred: smoothly when it is near, at once when far. */
export function scrollToRow(table: HTMLElement | null, index: number, virtual = true) {
  const sc = scrollParent(table);
  if (!table || !sc) return;
  // Every row is in the DOM when not windowed, and may wrap: measure it.
  const tr = virtual ? null : (table as HTMLTableElement).tBodies?.[0]?.rows[index];
  const scTop = sc.getBoundingClientRect().top - sc.scrollTop;
  const top = tr
    ? tr.getBoundingClientRect().top - scTop - sc.clientHeight / 2 + tr.offsetHeight / 2
    : table.getBoundingClientRect().top - scTop + index * ROW_H - sc.clientHeight / 2 + ROW_H / 2;
  const near = Math.abs(top - sc.scrollTop) < sc.clientHeight * 2;
  sc.scrollTo({ top, behavior: near ? 'smooth' : 'auto' });
}

/** Style for a windowed table: a fixed gutter and a width that fits its longest line, so nothing shifts while scrolling. */
export function virtualStyle(lines: string[], lineCount: number) {
  let max = 0;
  for (const l of lines) {
    let w = l.length;
    if (l.includes('\t')) w += (l.split('\t').length - 1) * 7;
    if (w > max) max = w;
  }
  return { minWidth: `calc(${max}ch + ${String(lineCount).length * 2 + 8}ch)`, ['--ln-w' as string]: `${String(lineCount).length + 1}ch`, ['--code-w' as string]: `${max}ch` };
}

/**
 * Scroll the table's scroll container so row `index` (0-based) shows a few rows below the top,
 * unless it is in view already. Measures the row itself when every row is in the DOM.
 */
export function revealRow(table: HTMLTableElement | null, index: number, virtual: boolean) {
  const sc = scrollParent(table);
  if (!table || !sc) return;
  const scTop = sc.getBoundingClientRect().top - sc.scrollTop;
  const tr = virtual ? null : table.tBodies[0]?.rows[index];
  const top = (tr ?? table).getBoundingClientRect().top - scTop + (tr ? 0 : index * ROW_H);
  const h = tr ? tr.offsetHeight : ROW_H;
  if (top >= sc.scrollTop && top + h <= sc.scrollTop + sc.clientHeight) return;
  sc.scrollTop = Math.max(0, top - 3 * ROW_H);
}
