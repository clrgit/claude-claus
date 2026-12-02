// Pages: documents a task session writes as Markdown section files, in the format
// of claus (../claude-claus, lib/claus_md.py and lib/claus_pages.py, BSD license):
//
//   tasks/TASK/pages/NAME/page.json      title, h1, eyebrow, lede, nav, labels
//   tasks/TASK/pages/NAME/01-updates.md  one file per section, in the order of the names,
//   tasks/TASK/pages/NAME/02-design.md   each starting with "## Title {#id}"
//   tasks/TASK/pages/NAME/numbers.json   the numbers of the subsections (kept stable)
//
// The Markdown is rendered here; the page script in the browser only adds behaviour.
// Every block a reader can comment on carries data-k, the item id claus gives it in its page
// script (template/review.html, scan()): "<section>:<hash of its text>", the section's id for
// an h2, and an "x" added for the same text twice in a section. Comments are stored by that
// id, so they find their block in both tools and notice when its text has changed.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

// --- The Markdown dialect (claus_md.py) ---------------------------------------------

const DECIDED = 'The behaviour as it is decided, with what came out of the comments on this section';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s: string) => esc(s).replace(/"/g, '&quot;');
const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

export function inline(src: string): string {
  const keep: string[] = [];
  const hold = (x: string) => `\0${keep.push(x) - 1}\0`;
  let s = src.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = s.replace(/<\/?[A-Za-z][^<>]*>|&(?:#\d+|#x[0-9A-Fa-f]+|[A-Za-z]\w*);/g, (m) => hold(m));
  s = esc(s);
  s = s.replace(/\{(ok|part|miss): ([^{}]+)\}/g, '<span class="chip $1">$2</span>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${u.replace(/"/g, '&quot;')}">${t}</a>`);
  s = s.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<b>$1</b>');
  s = s.replace(/(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g, '<i>$1</i>');
  while (s.includes('\0')) s = s.replace(/\0(\d+)\0/g, (_, i) => keep[+i]);
  return s;
}

// --- Item ids, as claus computes them in the browser ---------------------------------------

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', middot: '·', mdash: '—', ndash: '–', hellip: '…',
  rarr: '→', larr: '←', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒', lArr: '⇐', times: '×', divide: '÷', minus: '−', plusmn: '±',
  le: '≤', ge: '≥', ne: '≠', asymp: '≈', deg: '°', copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', bull: '•', laquo: '«',
  raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', check: '✓', cross: '✗', hearts: '♥', euro: '€', pound: '£', yen: '¥',
  thinsp: '\u2009', ensp: '\u2002', emsp: '\u2003', zwj: '\u200d', zwnj: '\u200c', shy: '\u00ad', frac12: '½', frac14: '¼', frac34: '¾',
};
/** What a browser's textContent gives for an HTML fragment, whitespace collapsed as claus's textOf does. */
export function textContent(html: string) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? m),
    )
    .replace(/\s+/g, ' ')
    .trim();
}
/** claus's hash() of review.html: djb2 with xor, as an unsigned 32-bit number in base 36. */
export function clausHash(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** The keys of one render: claus's item ids, plus the earlier keys of this app (for moving old comments). */
export class Keys {
  private seen = new Set<string>();
  readonly legacy: { legacy: string; key: string }[] = [];
  private legacySeen = new Map<string, number>();
  constructor(public section: string) {}
  /** The id of a block with this rendered HTML; '' when claus gives it none (code blocks, header rows). */
  key(kind: string, src: string, html: string, commentable = true) {
    let k = '';
    if (commentable) {
      const t = textContent(html);
      if (t) {
        k = `${this.section}:${clausHash(t)}`;
        while (this.seen.has(k)) k += 'x';
        this.seen.add(k);
      }
    }
    // The key this app used before (section/kind:sha1 of the Markdown source)
    let old = `${this.section}/${kind}:${createHash('sha1').update(plain(src)).digest('hex').slice(0, 10)}`;
    const n = this.legacySeen.get(old) ?? 0;
    this.legacySeen.set(old, n + 1);
    if (n) old += `~${n}`;
    this.legacy.push({ legacy: old, key: k });
    return k;
  }
}
const dk = (k: string) => (k ? ` data-k="${k}"` : '');

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** Tags a new opening tag closes implicitly when they are open (enough of the browser's rules for page HTML). */
const CLOSES: Record<string, string[]> = { li: ['li'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], p: ['p'], div: ['p'], ul: ['p'], table: ['p'], pre: ['p'], h2: ['p'], h3: ['p'] };

/**
 * Give the blocks inside raw HTML (a block starting with "<", or an .html section file) their
 * item ids, as claus's scan() finds them in the browser: h1, h2[id] (a new section), h3, p, li,
 * tr with a td, and .note / .quote, keyed by their whole text, in document order.
 */
export function annotateHtml(html: string, keys: Keys, onSection?: (k: Keys) => void): { html: string; keys: Keys } {
  interface Node { tag: string; attrs: string; insertAt: number; text: string; hasTd: boolean; parent: Node | null }
  const nodes: Node[] = [];
  const stack: Node[] = [];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|[^<]+|</g;
  let m: RegExpExecArray | null;
  const close = (tag: string) => {
    const i = stack.map((n) => n.tag).lastIndexOf(tag);
    if (i >= 0) stack.splice(i);
  };
  while ((m = re.exec(html))) {
    const [tok, slash, rawTag, attrs, selfClose] = m;
    if (tok.startsWith('<!--')) continue;
    if (!rawTag) {
      const text = tok === '<' ? '<' : tok;
      for (const n of stack) n.text += text;
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (slash) {
      close(tag);
      continue;
    }
    for (const t of CLOSES[tag] ?? []) if (stack.length && stack[stack.length - 1].tag === t) stack.pop();
    if (tag === 'td') for (const n of stack) if (n.tag === 'tr') n.hasTd = true;
    const node: Node = { tag, attrs, insertAt: m.index + tok.length - (selfClose ? 2 : 1), text: '', hasTd: false, parent: stack[stack.length - 1] ?? null };
    nodes.push(node);
    if (!selfClose && !VOID.has(tag)) stack.push(node);
  }
  const inserts: { at: number; text: string }[] = [];
  for (const n of nodes) {
    const cls = n.attrs.match(/\bclass\s*=\s*["']([^"']*)["']/i)?.[1].split(/\s+/) ?? [];
    const id = n.attrs.match(/\bid\s*=\s*["']([^"']*)["']/i)?.[1];
    if (/\bdata-k=/.test(n.attrs)) continue;
    if (n.tag === 'h2' && id) {
      keys = new Keys(id);
      onSection?.(keys);
      inserts.push({ at: n.insertAt, text: ` data-k="${id}"` });
      continue;
    }
    const wanted = ['h1', 'h3', 'p', 'li'].includes(n.tag) || (n.tag === 'tr' && n.hasTd) || cls.includes('note') || cls.includes('quote');
    if (!wanted) continue;
    const k = keys.key(n.tag, n.text, n.text.replace(/</g, '&lt;'));
    if (k) inserts.push({ at: n.insertAt, text: ` data-k="${k}"` });
  }
  let out = html;
  for (const ins of inserts.sort((a, b) => b.at - a.at)) out = out.slice(0, ins.at) + ins.text + out.slice(ins.at);
  return { html: out, keys };
}

function para(text: string, keys: Keys) {
  const m = text.match(/^\((\?|y\/n)\) /);
  if (m) {
    const h = inline(text.slice(m[0].length));
    return `<p class="${m[1] === '?' ? 'ask' : 'ask yesno'}"${dk(keys.key('p', text, h))}>${h}</p>`;
  }
  const h = inline(text);
  if (/^\*\*(Suggestions|Recommended)\*\* /.test(text)) return `<p class="sug"${dk(keys.key('p', text, h))}>${h}</p>`;
  if (text.startsWith('**Decided** ')) return `<p class="decided" title="${DECIDED}"${dk(keys.key('p', text, h))}>${h}</p>`;
  return `<p${dk(keys.key('p', text, h))}>${h}</p>`;
}

function cells(line: string) {
  let l = line.trim();
  if (l.startsWith('|')) l = l.slice(1);
  if (l.endsWith('|') && !l.endsWith('\\|')) l = l.slice(0, -1);
  return l.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function items(lines: string[], keys: Keys, depth = 0): string {
  const out: [string, string[]][] = [];
  let cur: [string, string[]] | null = null;
  for (const l of lines) {
    const ind = l.length - l.trimStart().length;
    if (ind <= depth && l.trimStart().startsWith('- ')) {
      cur = [l.trimStart().slice(2), []];
      out.push(cur);
    } else if (cur && (cur[1].length || l.trimStart().startsWith('- '))) cur[1].push(l);
    else if (cur) cur[0] += ' ' + l.trim();
  }
  const rows = out.map(([text, sub]) => {
    // The item's id comes before its nested items' (document order), but its text includes them
    const slot = keys.legacy.length;
    const inner = sub.length ? '\n' + items(sub, keys, sub[0].length - sub[0].trimStart().length) + '\n' : '';
    const h = inline(text);
    const k = keys.key('li', text, h + inner);
    keys.legacy.splice(slot, 0, keys.legacy.pop()!); // keep the pairs in document order
    return `<li${dk(k)}>${h}${inner}</li>`;
  });
  return `<ul>\n${rows.join('\n')}\n</ul>`;
}

/** The HTML of one section file; it starts with <h2 id="...">. */
export function renderSection(text: string, sid: string, keysOut?: Keys[]): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let id = sid;
  let keys = new Keys(id);
  keysOut?.push(keys);
  const starts = (l: string) => /^(#{2,3} |```|- |\||> )/.test(l);
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
      continue;
    }
    if (l.startsWith('```')) {
      let j = i + 1;
      while (j < lines.length && !lines[j].startsWith('```')) j++;
      const code = lines.slice(i + 1, j).join('\n');
      keys.key('pre', code, '', false); // claus gives code blocks no comments
      out.push(`<pre>${esc(code)}</pre>`);
      i = j + 1;
      continue;
    }
    if (l.startsWith('<')) {
      let j = i;
      while (j < lines.length && lines[j].trim()) j++;
      const r = annotateHtml(lines.slice(i, j).join('\n'), keys, (k) => keysOut?.push(k));
      if (r.keys !== keys) id = r.keys.section;
      keys = r.keys;
      out.push(r.html);
      i = j;
      continue;
    }
    const h2 = l.match(/^## (.*?)(?:\s*\{#([\w-]+)\})?\s*$/);
    if (h2) {
      id = h2[2] || sid;
      keys = new Keys(id);
      keysOut?.push(keys);
      keys.legacy.push({ legacy: `${id}/h2`, key: id });
      out.push(`<h2 id="${id}" data-k="${id}">${inline(h2[1])}</h2>`); // claus: a heading's id is its section
      i++;
      continue;
    }
    if (l.startsWith('### ')) {
      const t = l.slice(4).trim();
      const h = inline(t);
      out.push(`<h3${dk(keys.key('h3', t, h))}>${h}</h3>`);
      i++;
      continue;
    }
    let j = i;
    if (l.startsWith('- ')) {
      while (j < lines.length && lines[j].trim() && (j === i || lines[j].startsWith(' ') || lines[j].startsWith('- '))) j++;
      out.push(items(lines.slice(i, j), keys));
      i = j;
      continue;
    }
    if (l.startsWith('|')) {
      while (j < lines.length && lines[j].startsWith('|')) j++;
      const rows = lines
        .slice(i, j)
        .filter((r) => !/^\|?[\s:|-]+$/.test(r))
        .map(cells);
      const body = rows.map((r, n) => {
        const t = n === 0 ? 'th' : 'td';
        const cellsHtml = r.map((c) => `<${t}>${inline(c)}</${t}>`).join('');
        // claus: a header row (no td) takes no comments
        return `  <tr${dk(keys.key('tr', r.join(' | '), cellsHtml, n > 0))}>${cellsHtml}</tr>`;
      });
      out.push(`<div class="tw"><table>\n${body.join('\n')}\n</table></div>`);
      i = j;
      continue;
    }
    if (l.startsWith('> ')) {
      while (j < lines.length && lines[j].startsWith('>')) j++;
      const t = lines
        .slice(i, j)
        .map((x) => x.slice(1).trim())
        .join(' ');
      const h = inline(t);
      out.push(`<div class="note"${dk(keys.key('note', t, h))}>${h}</div>`);
      i = j;
      continue;
    }
    while (j < lines.length && lines[j].trim() && (j === i || !starts(lines[j]))) j++;
    out.push(
      para(
        lines
          .slice(i, j)
          .map((x) => x.trim())
          .join(' '),
        keys,
      ),
    );
    i = j;
  }
  return out.join('\n') + '\n';
}

// --- Pages on disk (claus_pages.py) ---------------------------------------------------

export interface PageInfo {
  name: string;
  task: string;
  title: string;
  dir: string;
  mtime: number;
}

/** Every page of the project: tasks/*\/pages/*\/ with a page.json. */
export function listPages(project: string): PageInfo[] {
  const tasksDir = path.join(project, 'tasks');
  if (!existsSync(tasksDir)) return [];
  const out: PageInfo[] = [];
  for (const t of readdirSync(tasksDir, { withFileTypes: true })) {
    if (!t.isDirectory()) continue;
    const pagesDir = path.join(tasksDir, t.name, 'pages');
    if (!existsSync(pagesDir)) continue;
    for (const p of readdirSync(pagesDir, { withFileTypes: true })) {
      const dir = path.join(pagesDir, p.name);
      if (!p.isDirectory() || !existsSync(path.join(dir, 'page.json'))) continue;
      let title = p.name;
      try {
        title = JSON.parse(readFileSync(path.join(dir, 'page.json'), 'utf8')).title ?? p.name;
      } catch {}
      out.push({ name: p.name, task: t.name, title, dir, mtime: pageMtime(dir) });
    }
  }
  return out.sort((a, b) => a.task.localeCompare(b.task) || a.name.localeCompare(b.name));
}

export function findPage(project: string, name: string) {
  if (!/^[\w.-]+$/.test(name)) return null;
  return listPages(project).find((p) => p.name === name) ?? null;
}

/** The section files, one per NN-name (the .md one when there are both), in the order of the names. */
function sectionFiles(dir: string) {
  const fs = new Map<string, string>();
  for (const ext of ['.html', '.md']) {
    for (const f of readdirSync(dir).filter((f) => f.endsWith(ext)).sort()) fs.set(f.slice(0, -ext.length), path.join(dir, f));
  }
  return [...fs.keys()].sort().map((k) => fs.get(k)!);
}

function pageMtime(dir: string) {
  let m = 0;
  for (const f of [...sectionFiles(dir), path.join(dir, 'page.json')]) {
    try {
      m = Math.max(m, statSync(f).mtimeMs);
    } catch {}
  }
  return m;
}

const NEW = 'A placeholder number: the subsection was added after the page was numbered';

/**
 * Number the subsections: a number once given stays (numbers.json, keyed by section
 * id and heading text); a new one gets the number before it and a letter (3.2a).
 */
function number(dir: string, sections: { sid: string; num: string; html: string }[], renumber = false) {
  const file = path.join(dir, 'numbers.json');
  let old: Record<string, string> = {};
  if (!renumber && existsSync(file)) {
    try {
      old = JSON.parse(readFileSync(file, 'utf8'));
    } catch {}
  }
  const fresh = Object.keys(old).length === 0;
  const next: Record<string, string> = {};
  const out = sections.map(({ sid, num, html }) => {
    let last = 0;
    let letter = 0;
    let count = 0;
    const body = html.replace(/^<h3((?: [^>]*)?)>(.*)/gm, (whole, attrs: string, rest: string) => {
      const k = `${sid}/${rest.replace(/<[^>]+>/g, '').trim()}`; // as claus keys numbers.json
      count++;
      let n = old[k];
      if (renumber || (n === undefined && fresh)) n = String(count);
      if (n === undefined) {
        letter++;
        n = `${last}${String.fromCharCode(96 + letter)}`;
      }
      if (/^\d+$/.test(n)) {
        last = +n;
        letter = 0;
      }
      next[k] = n;
      if (!/^\d+$/.test(num)) return whole;
      const mark = /^\d+$/.test(n) ? '' : ` data-new title="${NEW}"`;
      return `<h3${attrs} data-n="${num}.${n}"${mark}>${rest}`;
    });
    return { sid, num, html: body };
  });
  if (JSON.stringify(next) !== JSON.stringify(old)) {
    try {
      writeFileSync(file, JSON.stringify(next, null, 1));
    } catch {}
  }
  return out;
}

const VERSION_RE = /^\d{8}-\d{6}$/;
export function pageVersions(dir: string) {
  const h = path.join(dir, '.history');
  if (!existsSync(h)) return [];
  return readdirSync(h)
    .filter((v) => VERSION_RE.test(v) && existsSync(path.join(h, v, 'page.json')))
    .sort()
    .reverse();
}

export interface RenderedPage {
  name: string;
  task: string;
  meta: { title?: string; h1?: string; eyebrow?: string; lede?: string; nav?: string; labels?: Record<string, string> };
  sections: { id: string; num: string; title: string; html: string }[];
  top: { h1: string; lede: string }; // item ids of the title and the lede (claus's section "top")
  versions: string[];
  version: string | null;
  mtime: number;
}

export function renderPage(project: string, name: string, version?: string | null): RenderedPage {
  const info = findPage(project, name);
  if (!info) throw new Error(`No page ${name}`);
  let dir = info.dir;
  const versions = pageVersions(info.dir);
  if (version) {
    if (!versions.includes(version)) throw new Error(`No version ${version} of ${name}`);
    dir = path.join(info.dir, '.history', version);
  }
  const meta = JSON.parse(readFileSync(path.join(dir, 'page.json'), 'utf8'));
  const raw: { sid: string; num: string; html: string; title: string }[] = [];
  let n = 0;
  for (const f of sectionFiles(dir)) {
    const text = readFileSync(f, 'utf8');
    const base = path.basename(f).replace(/\.(md|html)$/, '').replace(/^\d+-/, '');
    const html = f.endsWith('.md') ? renderSection(text, base).trim() : annotateHtml(text.trim(), new Keys(base)).html;
    const m = html.match(/<h2 id="([^"]+)"[^>]*>(.*?)<\/h2>/);
    if (!m) continue;
    const num = m[1] === 'updates' ? '↻' : String(++n);
    raw.push({ sid: m[1], num, html, title: m[2] });
  }
  const numbered = number(dir, raw);
  const topKeys = new Keys('top');
  const h1Html = String(meta.h1 ?? meta.title ?? name);
  const top = { h1: topKeys.key('h1', h1Html, h1Html), lede: meta.lede ? topKeys.key('p', meta.lede, meta.lede) : '' };
  return {
    top,
    name,
    task: info.task,
    meta,
    sections: numbered.map((s, i) => ({ id: s.sid, num: s.num, title: raw[i].title, html: s.html })),
    versions,
    version: version ?? null,
    mtime: pageMtime(dir),
  };
}

// --- Making a page (claus page NAME) ----------------------------------------------------

export function createPage(project: string, task: string, name: string, opts: { title?: string; lede?: string } = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(name)) throw new Error('Page names are lower case letters, digits and dashes');
  const existing = findPage(project, name);
  if (existing) throw new Error(`A page ${name} exists already, in task ${existing.task}`);
  const dir = path.join(project, 'tasks', task, 'pages', name);
  mkdirSync(dir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const title = opts.title || name;
  writeFileSync(
    path.join(dir, 'page.json'),
    JSON.stringify(
      { name, title, h1: title, nav: name, eyebrow: `${path.basename(project)} &middot; ${task} &middot; ${today}`, lede: opts.lede ?? '', labels: {} },
      null,
      1,
    ) + '\n',
  );
  writeFileSync(path.join(dir, '01-updates.md'), `## Updates {#updates}\n\n- ${today}: the page is made\n`);
  writeFileSync(path.join(dir, '99-changes.md'), `## All changes {#changes}\n\n| Date | Change |\n|---|---|\n| ${today} | The page is made |\n`);
  return dir;
}

/** The commentable blocks of a page: key and plain text, in page order. */
export function pageBlocks(project: string, name: string) {
  const page = renderPage(project, name);
  const out: { key: string; text: string; section: string }[] = [];
  for (const s of page.sections) {
    const parts = s.html.split(/(?=<[a-z0-9]+[^>]*\sdata-k=")/);
    for (const part of parts) {
      const m = part.match(/^<[a-z0-9]+[^>]*\sdata-k="([^"]+)"/);
      if (m) out.push({ key: m[1], text: textContent(part), section: s.id });
    }
  }
  return out;
}

/** Keep a copy of the page as it is, in .history/YYYYMMDD-HHMMSS/ (claus refresh --begin). */
export function snapshotPage(project: string, name: string) {
  const info = findPage(project, name);
  if (!info) throw new Error(`No page ${name}`);
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const version = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const dest = path.join(info.dir, '.history', version);
  mkdirSync(dest, { recursive: true });
  for (const f of readdirSync(info.dir)) {
    if (/\.(md|html)$/.test(f) || f === 'page.json' || f === 'numbers.json') writeFileSync(path.join(dest, f), readFileSync(path.join(info.dir, f)));
  }
  return version;
}

/** Old comment keys of this app (section/kind:sha1) to claus item ids, for moving stored comments. */
export function legacyKeyMap(project: string, name: string): Map<string, string> {
  const info = findPage(project, name);
  const out = new Map<string, string>();
  if (!info) return out;
  for (const f of sectionFiles(info.dir)) {
    if (!f.endsWith('.md')) continue;
    const keys: Keys[] = [];
    renderSection(readFileSync(f, 'utf8'), path.basename(f).replace(/\.md$/, '').replace(/^\d+-/, ''), keys);
    for (const k of keys) for (const { legacy, key } of k.legacy) if (key) out.set(legacy, key);
  }
  return out;
}
