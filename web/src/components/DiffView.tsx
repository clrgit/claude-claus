import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { structuredPatch, diffWordsWithSpace } from 'diff';
import { cachedHighlight, highlightLines, markRanges } from '../highlight';
import { revealRow, ROW_H, scrollToRow, useRowWindow, VIRTUAL_FROM, virtualStyle } from '../virtual';

/** Lets a parent step through the change blocks (n / p), also those not rendered yet. */
export interface DiffNav {
  jump(dir: 1 | -1): void;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

type Seg = { text: string; changed: boolean };
// oi / ni: the row's line in the old / new side text (for syntax highlighting)
type Row =
  | { type: 'ctx'; oldNo: number; newNo: number; text: string; oi: number; ni: number }
  | { type: 'del'; oldNo: number; segs: Seg[]; oi: number }
  | { type: 'add'; newNo: number; segs: Seg[]; ni: number }
  | { type: 'gap'; text: string };

export function hunksFromStrings(path: string, oldStr: string, newStr: string, context = 3): Hunk[] {
  return structuredPatch(path, path, oldStr, newStr, '', '', { context }).hunks;
}

/** Pair runs of deletions/additions so we can highlight changed words within lines. */
function buildRows(hunks: Hunk[]): { rows: Row[]; oldSide: string[]; newSide: string[] } {
  const rows: Row[] = [];
  const oldSide: string[] = [];
  const newSide: string[] = [];
  hunks.forEach((h, hi) => {
    if (hi > 0 || h.oldStart > 1) rows.push({ type: 'gap', text: `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@` });
    let o = h.oldStart;
    let n = h.newStart;
    let i = 0;
    const lines = h.lines.filter((l) => !l.startsWith('\\'));
    while (i < lines.length) {
      const l = lines[i];
      if (l[0] === '-' || l[0] === '+') {
        const dels: string[] = [];
        const adds: string[] = [];
        while (i < lines.length && lines[i][0] === '-') dels.push(lines[i++].slice(1));
        while (i < lines.length && lines[i][0] === '+') adds.push(lines[i++].slice(1));
        const pairs = Math.min(dels.length, adds.length);
        const delSegs: Seg[][] = [];
        const addSegs: Seg[][] = [];
        dels.forEach((d, k) => {
          if (k < pairs && similar(d, adds[k])) {
            const parts = diffWordsWithSpace(d, adds[k]);
            delSegs.push(parts.filter((p) => !p.added).map((p) => ({ text: p.value, changed: !!p.removed })));
            addSegs[k] = parts.filter((p) => !p.removed).map((p) => ({ text: p.value, changed: !!p.added }));
          } else delSegs.push([{ text: d, changed: false }]);
        });
        adds.forEach((a, k) => {
          if (!addSegs[k]) addSegs[k] = [{ text: a, changed: false }];
        });
        const startIdx = rows.length;
        delSegs.forEach((segs, k) => rows.push({ type: 'del', oldNo: o++, segs, oi: oldSide.push(dels[k]) - 1 }));
        addSegs.forEach((segs, k) => rows.push({ type: 'add', newNo: n++, segs, ni: newSide.push(adds[k]) - 1 }));
        (rows[startIdx] as any).start = true;
      } else {
        rows.push({ type: 'ctx', oldNo: o++, newNo: n++, text: l.slice(1), oi: oldSide.push(l.slice(1)) - 1, ni: newSide.push(l.slice(1)) - 1 });
        i++;
      }
    }
  });
  return { rows, oldSide, newSide };
}

type Hl = { old: string[] | null; new: string[] | null };

/** Syntax-highlighted lines of both sides (null until ready, or for an unknown language). */
function useHighlight(file: string | undefined, oldSide: string[], newSide: string[]): Hl {
  const oldText = useMemo(() => oldSide.join('\n'), [oldSide]);
  const newText = useMemo(() => newSide.join('\n'), [newSide]);
  const now = (): Hl => ({ old: file ? cachedHighlight(file, oldText) ?? null : null, new: file ? cachedHighlight(file, newText) ?? null : null });
  const [hl, setHl] = useState<Hl>(now);
  useEffect(() => {
    if (!file) return setHl({ old: null, new: null });
    setHl(now());
    let live = true;
    Promise.all([highlightLines(file, oldText), highlightLines(file, newText)])
      .then(([o, n]) => live && setHl({ old: o, new: n }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [file, oldText, newText]);
  return hl;
}

/** Props for a code cell: highlighted HTML (with changed words marked) when there is one, else plain text. */
function codeProps(row: Row, hl: Hl) {
  if (row.type === 'gap') return {};
  if (row.type === 'ctx') {
    const html = hl.new?.[row.ni];
    return html != null ? { dangerouslySetInnerHTML: { __html: html } } : { children: row.text };
  }
  const html = row.type === 'del' ? hl.old?.[row.oi] : hl.new?.[row.ni];
  const cls = row.type === 'del' ? 'wdel' : 'wadd';
  if (html == null) return { children: <Segs segs={row.segs} cls={cls} /> };
  const ranges: [number, number][] = [];
  let at = 0;
  for (const sg of row.segs) {
    if (sg.changed) ranges.push([at, at + sg.text.length]);
    at += sg.text.length;
  }
  return { dangerouslySetInnerHTML: { __html: markRanges(html, ranges, cls) } };
}

/** Only word-highlight when lines share enough content; otherwise it's noise. */
function similar(a: string, b: string) {
  if (!a.trim() || !b.trim()) return false;
  const parts = diffWordsWithSpace(a, b);
  const same = parts.filter((p) => !p.added && !p.removed).reduce((s, p) => s + p.value.length, 0);
  return same / Math.max(a.length, b.length) > 0.4;
}

const Segs = ({ segs, cls }: { segs: Seg[]; cls: string }) => (
  <>
    {segs.map((s, i) => (
      <span key={i} className={s.changed ? cls : undefined}>
        {s.text}
      </span>
    ))}
  </>
);

/** `file` names the file for syntax highlighting when `path` (the shown heading) is not given. */
// Long diffs render only the rows in view, one fixed-height line per row, so they can't wrap.
// With wrapping on, diffs up to this many rows render in full instead; longer ones stay unwrapped.
const WRAP_MAX_ROWS = 3000;

/** Wrap long lines in diffs (on) or scroll them sideways (off): one choice for every diff, kept. */
function useDiffWrap(): [boolean, () => void] {
  const [wrap, setWrap] = useState(() => localStorage.getItem('diffWrap') === '1');
  useEffect(() => {
    const on = () => setWrap(localStorage.getItem('diffWrap') === '1');
    window.addEventListener('diff-wrap', on);
    return () => window.removeEventListener('diff-wrap', on);
  }, []);
  const toggle = () => {
    localStorage.setItem('diffWrap', wrap ? '0' : '1');
    window.dispatchEvent(new Event('diff-wrap'));
  };
  return [wrap, toggle];
}

export const DiffView = memo(function DiffView({ hunks, path, file, maxRows = 400, className, nav }: { hunks: Hunk[]; path?: string; file?: string; maxRows?: number; className?: string; nav?: { current: DiffNav | null } }) {
  const [split, setSplit] = useState(() => localStorage.getItem('diffSplit') === '1');
  const [showAll, setShowAll] = useState(false);
  const [wrapOn, toggleWrap] = useDiffWrap();
  const { rows, oldSide, newSide } = useMemo(() => buildRows(hunks), [hunks]);
  const hl = useHighlight(file ?? path, oldSide, newSide);
  const stats = useMemo(() => {
    let add = 0;
    let del = 0;
    for (const r of rows) r.type === 'add' ? add++ : r.type === 'del' && del++;
    return { add, del };
  }, [rows]);
  // For a windowed table: its width (longest line) and gutter (largest line number)
  const sizing = useMemo(() => {
    let maxNo = 0;
    for (const r of rows) maxNo = Math.max(maxNo, r.type === 'gap' ? 0 : r.type === 'del' ? r.oldNo : r.newNo);
    return virtualStyle([...oldSide, ...newSide], maxNo);
  }, [rows, oldSide, newSide]);

  const visible = useMemo(() => (showAll ? rows : rows.slice(0, maxRows)), [rows, showAll, maxRows]);
  if (!hunks.length) return <div className="diff-empty">No changes</div>;
  const wrap = wrapOn && visible.length <= WRAP_MAX_ROWS;

  const toggle = () => {
    localStorage.setItem('diffSplit', split ? '0' : '1');
    setSplit(!split);
  };

  return (
    <div className={`diff${wrap ? ' wrap' : ''}${className ? ' ' + className : ''}`}>
      <div className="diff-head">
        {path && <span className="diff-path">{path}</span>}
        <span className="diff-stat add">+{stats.add}</span>
        <span className="diff-stat del">−{stats.del}</span>
        <button className="link" onClick={toggleWrap} title={wrapOn && !wrap ? `Too long to wrap (over ${WRAP_MAX_ROWS} lines): long lines scroll sideways` : wrapOn ? 'Long lines scroll sideways' : 'Wrap long lines'}>
          {wrapOn ? 'No wrap' : 'Wrap'}
        </button>
        <button className="link" onClick={toggle}>
          {split ? 'Unified' : 'Split'}
        </button>
      </div>
      <div className="diff-body">{split ? <SplitRows rows={visible} hl={hl} sizing={sizing} nav={nav} wrap={wrap} /> : <UnifiedRows rows={visible} hl={hl} sizing={sizing} nav={nav} wrap={wrap} />}</div>
      {rows.length > maxRows && !showAll && (
        <button className="link diff-more" onClick={() => setShowAll(true)}>
          Show {rows.length - maxRows} more lines
        </button>
      )}
    </div>
  );
});

function UnifiedRows({ rows, hl, sizing, nav, wrap }: { rows: Row[]; hl: Hl; sizing: object; nav?: { current: DiffNav | null }; wrap: boolean }) {
  const starts = useMemo(() => rows.flatMap((r, i) => ((r as any).start ? [i] : [])), [rows]);
  return (
    <Windowed count={rows.length} starts={starts} nav={nav} sizing={sizing} wrap={wrap} className="diff-table">
      {(i, focus) => {
          const r = rows[i];
          if (r.type === 'gap')
            return (
              <tr key={i} className="gap">
                <td colSpan={4}>{r.text}</td>
              </tr>
            );
          if (r.type === 'ctx')
            return (
              <tr key={i}>
                <td className="ln">{r.oldNo}</td>
                <td className="ln">{r.newNo}</td>
                <td className="sign"> </td>
                <td className="code" {...codeProps(r, hl)} />
              </tr>
            );
          if (r.type === 'del')
            return (
              <tr key={i} className={`del${(r as any).start ? ' chg-start' : ''}${focus ? ' chg-focus' : ''}`}>
                <td className="ln">{r.oldNo}</td>
                <td className="ln" />
                <td className="sign">-</td>
                <td className="code" {...codeProps(r, hl)} />
              </tr>
            );
          return (
            <tr key={i} className={`add${(r as any).start ? ' chg-start' : ''}${focus ? ' chg-focus' : ''}`}>
              <td className="ln" />
              <td className="ln">{r.newNo}</td>
              <td className="sign">+</td>
              <td className="code" {...codeProps(r, hl)} />
            </tr>
          );
      }}
    </Windowed>
  );
}

function SplitRows({ rows, hl, sizing, nav, wrap }: { rows: Row[]; hl: Hl; sizing: object; nav?: { current: DiffNav | null }; wrap: boolean }) {
  // Align deletions on the left with additions on the right.
  const { out, starts } = useMemo(() => {
    const out: { l?: Row; r?: Row; gap?: string }[] = [];
    let i = 0;
    while (i < rows.length) {
      const r = rows[i];
      if (r.type === 'gap') {
        out.push({ gap: r.text });
        i++;
      } else if (r.type === 'ctx') {
        out.push({ l: r, r });
        i++;
      } else {
        const dels: Row[] = [];
        const adds: Row[] = [];
        while (i < rows.length && rows[i].type === 'del') dels.push(rows[i++]);
        while (i < rows.length && rows[i].type === 'add') adds.push(rows[i++]);
        for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push({ l: dels[k], r: adds[k] });
      }
    }
    const starts = out.flatMap((o, i) => ((o.l as any)?.start || (o.r as any)?.start ? [i] : []));
    return { out, starts };
  }, [rows]);
  const cell = (row: Row | undefined, side: 'l' | 'r') => {
    if (!row) return [<td key="n" className="ln empty" />, <td key="c" className="code empty" />];
    if (row.type === 'ctx')
      return [
        <td key="n" className="ln">
          {side === 'l' ? row.oldNo : row.newNo}
        </td>,
        <td key="c" className="code" {...codeProps(row, hl)} />,
      ];
    if (row.type === 'del')
      return [
        <td key="n" className="ln del">
          {row.oldNo}
        </td>,
        <td key="c" className="code del" {...codeProps(row, hl)} />,
      ];
    if (row.type === 'add')
      return [
        <td key="n" className="ln add">
          {row.newNo}
        </td>,
        <td key="c" className="code add" {...codeProps(row, hl)} />,
      ];
    return [];
  };
  return (
    <Windowed count={out.length} starts={starts} nav={nav} sizing={sizing} wrap={wrap} className="diff-table split">
      {(i, focus) => {
        const o = out[i];
        return o.gap ? (
          <tr key={i} className="gap">
            <td colSpan={4}>{o.gap}</td>
          </tr>
        ) : (
          <tr key={i} className={[(o.l as any)?.start || (o.r as any)?.start ? 'chg-start' : '', focus ? 'chg-focus' : ''].join(' ').trim() || undefined}>
            {cell(o.l, 'l')}
            {cell(o.r, 'r')}
          </tr>
        );
      }}
    </Windowed>
  );
}

/**
 * The table of a diff. Long ones render only the rows in view (see virtual.ts). `starts` are
 * the rows where change blocks begin, for the parent's n / p (`nav`).
 */
function Windowed({ count, starts, nav, sizing, wrap, className, children }: { count: number; starts: number[]; nav?: { current: DiffNav | null }; sizing: object; wrap: boolean; className: string; children: (i: number, focus: boolean) => ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  const virtual = !wrap && count > VIRTUAL_FROM; // wrapped rows have no fixed height
  const split = className.includes('split');
  const win = useRowWindow(table, count, virtual);
  const [cursor, setCursor] = useState(-1);
  // Open at the first change. A reload with the same change blocks (the list refreshed) keeps the scroll.
  const shown = useRef('');
  useLayoutEffect(() => {
    const key = `${count}:${starts.join(',')}`;
    if (key === shown.current) return;
    shown.current = key;
    setCursor(starts.length ? 0 : -1);
    if (starts.length) revealRow(table.current, starts[0], virtual);
  }, [starts, count, virtual]);
  if (nav)
    nav.current = {
      jump(dir) {
        if (!starts.length) return;
        const next = (cursor + dir + starts.length) % starts.length;
        setCursor(next);
        scrollToRow(table.current, starts[next], virtual);
      },
    };
  const focused = cursor >= 0 ? starts[cursor] : -1;
  const rows: ReactNode[] = [];
  for (let i = win.start; i < win.end; i++) rows.push(children(i, i === focused));
  return (
    <table ref={table} className={`${className}${virtual ? ' virtual' : ''}`} style={virtual ? (split ? { ['--ln-w' as string]: (sizing as any)['--ln-w'], ['--code-w' as string]: (sizing as any)['--code-w'] } : sizing) : undefined}>
      {virtual && split && (
        // Two equal halves rather than one side as wide as its longest line
        <colgroup>
          <col className="ln-col" />
          <col />
          <col className="ln-col" />
          <col />
        </colgroup>
      )}
      <tbody>
        {win.start > 0 && <tr className="vspace" style={{ height: win.start * ROW_H }}><td colSpan={4} /></tr>}
        {rows}
        {win.end < count && <tr className="vspace" style={{ height: (count - win.end) * ROW_H }}><td colSpan={4} /></tr>}
      </tbody>
    </table>
  );
}
