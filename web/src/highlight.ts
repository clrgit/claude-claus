// Syntax highlighting for the file viewer and diffs, with highlight.js. The work happens in a
// Web Worker (highlight.worker.ts, loaded on first use), so the page never waits for it; this
// side keeps a cache of recent results and marks changed words inside highlighted lines.

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, (lines: string[] | null) => void>();
function run(path: string, text: string): Promise<string[] | null> {
  if (!worker) {
    worker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; lines: string[] | null }>) => {
      waiting.get(e.data.id)?.(e.data.lines);
      waiting.delete(e.data.id);
    };
  }
  const id = ++seq;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker!.postMessage({ id, path, text });
  });
}

// Recent results, so a view mounted again (tab switch) shows colours at once instead of flashing plain.
const cache = new Map<string, string[] | null>();
const cacheKey = (path: string, text: string) => `${path.slice(path.lastIndexOf('/') + 1)}\0${text}`;
/** A result already computed for this file name and text, else undefined. */
export function cachedHighlight(path: string, text: string): string[] | null | undefined {
  return cache.get(cacheKey(path, text));
}

/** One HTML string per line (text escaped by highlight.js), or null when not highlighted. */
export async function highlightLines(path: string, text: string): Promise<string[] | null> {
  const key = cacheKey(path, text);
  if (cache.has(key)) return cache.get(key)!;
  const out = await run(path, text);
  cache.set(key, out);
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  return out;
}

/**
 * Wraps character ranges [start, end) of a highlighted line's text in <span class="cls">
 * (the changed words of a diff line). The syntax spans are closed and opened again around
 * each range boundary, so the tags stay properly nested.
 */
export function markRanges(html: string, ranges: [number, number][], cls: string): string {
  if (!ranges.length) return html;
  const stack: string[] = [];
  let out = '';
  let pos = 0;
  let marking = false;
  let r = 0;
  const inRange = (p: number) => {
    while (r < ranges.length && ranges[r][1] <= p) r++;
    return r < ranges.length && ranges[r][0] <= p;
  };
  for (const tok of html.match(/<span[^>]*>|<\/span>|&[#\w]+;|[^<&]/g) ?? []) {
    if (tok.startsWith('<span')) {
      stack.push(tok);
      out += tok;
    } else if (tok === '</span>') {
      stack.pop();
      out += tok;
    } else {
      const want = inRange(pos);
      if (want !== marking) {
        out += '</span>'.repeat(stack.length) + (marking ? '</span>' : '') + (want ? `<span class="${cls}">` : '') + stack.join('');
        marking = want;
      }
      out += tok;
      pos++;
    }
  }
  // A highlighted line is balanced, so only the mark itself can still be open here.
  return marking ? out + '</span>' : out;
}
