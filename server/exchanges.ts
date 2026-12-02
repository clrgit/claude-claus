// The exchanges of a task's sessions, for the Session list of a page's Claude section (claus:
// claus_pages.session): one entry per message to the session with what it wrote after it,
// from the current session and the earlier ones of the task, newest first. Read from the
// transcripts under ~/.claude/projects/, so entries keep their id (the message uuid) and time.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { STATE_DIR } from './paths.js';

const SESSIONS_FILE = path.join(STATE_DIR, 'task-sessions.json');

export interface Exchange {
  key: string; // uuid of the user message
  session: string;
  at: number;
  said: string;
  replies: string[];
  tools: number;
}

const transcriptDir = (cwd: string) => path.join(homedir(), '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));

// --- Which sessions belong to a task -------------------------------------------------

type Known = Record<string, Record<string, { id: string; at: number }[]>>; // cwd -> task -> sessions
function readKnown(): Known {
  try {
    return JSON.parse(readFileSync(SESSIONS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

/** Remember that a session belongs to a task (on this machine, as its transcript is). */
export function recordTaskSession(cwd: string, task: string, id: string) {
  const known = readKnown();
  const list = ((known[cwd] ??= {})[task] ??= []);
  if (list.some((s) => s.id === id)) return;
  list.push({ id, at: Date.now() });
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(SESSIONS_FILE, JSON.stringify(known, null, 1));
}

/** The task's sessions, oldest first: those recorded here and those named under "Earlier sessions" of its README. */
export function taskSessionIds(cwd: string, task: string): string[] {
  const ids = new Set<string>();
  try {
    const readme = readFileSync(path.join(cwd, 'tasks', task, 'README.md'), 'utf8');
    const earlier = readme.split(/^## Earlier sessions\s*$/m)[1] ?? '';
    for (const m of earlier.matchAll(/session ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g)) ids.add(m[1]);
  } catch {}
  for (const s of (readKnown()[cwd]?.[task] ?? []).sort((a, b) => a.at - b.at)) ids.add(s.id);
  return [...ids];
}

// --- Reading a transcript ------------------------------------------------------------

const cache = new Map<string, { mtime: number; size: number; exchanges: Exchange[] }>();

function textOf(content: unknown): string | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  if (content.some((p: any) => p?.type === 'tool_result')) return null;
  const t = content.filter((p: any) => p?.type === 'text').map((p: any) => p.text).join('\n');
  return t || (content.some((p: any) => p?.type === 'image') ? '(image)' : null);
}

function parse(file: string, session: string): Exchange[] {
  let st;
  try {
    st = statSync(file);
  } catch {
    return [];
  }
  const hit = cache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.exchanges;
  const out: Exchange[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.isSidechain || e.isMeta || e.isCompactSummary) continue;
    if (e.type === 'user') {
      const said = textOf(e.message?.content);
      // skip what the CLI writes as a user message (command output, interrupts)
      if (said === null || /^<(local-command|command-name|command-message)|^\[Request interrupted/.test(said)) continue;
      out.push({ key: e.uuid, session, at: Date.parse(e.timestamp) || 0, said, replies: [], tools: 0 });
    } else if (e.type === 'assistant' && out.length) {
      const cur = out[out.length - 1];
      for (const p of e.message?.content ?? []) {
        if (p?.type === 'text' && p.text?.trim()) cur.replies.push(p.text);
        else if (p?.type === 'tool_use') cur.tools++;
      }
    }
  }
  cache.set(file, { mtime: st.mtimeMs, size: st.size, exchanges: out });
  return out;
}

/** Every exchange of the task's sessions, newest first. */
export function taskExchanges(cwd: string, task: string, limit = 80): Exchange[] {
  const dir = transcriptDir(cwd);
  const all: Exchange[] = [];
  for (const id of taskSessionIds(cwd, task)) {
    const file = path.join(dir, `${id}.jsonl`);
    if (existsSync(file)) all.push(...parse(file, id));
  }
  return all.sort((a, b) => b.at - a.at).slice(0, limit);
}

// --- Token use of a task (claus: claus_stats) -----------------------------------------
// Every assistant line carries the usage of its API message; a message streamed in several
// blocks is several lines with the same id and usage, so each id is counted once. Workers'
// transcripts are SID/subagents/agent-*.jsonl beside SID.jsonl.

export interface Counts {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  calls: number;
}
interface Call {
  at: number;
  model: string;
  c: Counts;
}
const usageCache = new Map<string, { mtime: number; size: number; calls: Call[] }>();

function scanUsage(file: string): Call[] {
  let st;
  try {
    st = statSync(file);
  } catch {
    return [];
  }
  const hit = usageCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.calls;
  const seen = new Set<string>();
  const calls: Call[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const m = e.message;
    if (e.type !== 'assistant' || !m?.usage || !m.id || seen.has(m.id) || m.model === '<synthetic>') continue;
    seen.add(m.id);
    const u = m.usage;
    calls.push({
      at: Date.parse(e.timestamp) || 0,
      model: String(m.model ?? '?').replace(/^claude-/, ''),
      c: { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0, calls: 1 },
    });
  }
  usageCache.set(file, { mtime: st.mtimeMs, size: st.size, calls });
  return calls;
}

const zero = (): Counts => ({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0, calls: 0 });
const addTo = (a: Counts, b: Counts) => {
  a.input += b.input;
  a.cacheWrite += b.cacheWrite;
  a.cacheRead += b.cacheRead;
  a.output += b.output;
  a.calls += b.calls;
};

export interface TaskUsage {
  all: Counts;
  week: Counts; // the last 7 days
  rows: { role: 'session' | 'workers'; model: string; all: Counts; week: Counts }[];
  // cost factors of the newest session: context at its latest call, and its number of calls
  latest: { session: string; context: number; calls: number } | null;
}

export function taskUsage(cwd: string, task: string): TaskUsage {
  const dir = transcriptDir(cwd);
  const since = Date.now() - 7 * 24 * 3600_000;
  const out: TaskUsage = { all: zero(), week: zero(), rows: [], latest: null };
  const row = (role: 'session' | 'workers', model: string) => {
    let r = out.rows.find((x) => x.role === role && x.model === model);
    if (!r) out.rows.push((r = { role, model, all: zero(), week: zero() }));
    return r;
  };
  const count = (calls: Call[], role: 'session' | 'workers') => {
    for (const k of calls) {
      const r = row(role, k.model);
      addTo(r.all, k.c);
      addTo(out.all, k.c);
      if (k.at >= since) {
        addTo(r.week, k.c);
        addTo(out.week, k.c);
      }
    }
  };
  for (const id of taskSessionIds(cwd, task)) {
    const main = scanUsage(path.join(dir, `${id}.jsonl`));
    count(main, 'session');
    const last = main[main.length - 1];
    if (last) out.latest = { session: id, context: last.c.input + last.c.cacheWrite + last.c.cacheRead + last.c.output, calls: main.length };
    const sub = path.join(dir, id, 'subagents');
    try {
      for (const f of readdirSync(sub)) if (f.endsWith('.jsonl')) count(scanUsage(path.join(sub, f)), 'workers');
    } catch {}
  }
  out.rows.sort((a, b) => (a.role === b.role ? 0 : a.role === 'session' ? -1 : 1) || b.all.output - a.all.output);
  return out;
}
