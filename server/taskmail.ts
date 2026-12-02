// Between the tasks of a project (claus: `claus send`, and the entries of other tasks'
// conversation.md shown to a session): questions from one task's session to another's,
// their replies, and what is new in the other tasks' decisions.
// Kept in <project>/.claus/messages.json and seen.json (seen.json as claus keeps it).
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { projectDir } from './paths.js';

export interface TaskMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  createdAt: number;
  deliveredAt?: number;
  reply?: { text: string; at: number; deliveredAt?: number };
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(data, null, 1));
  renameSync(file + '.tmp', file);
}

const msgFile = (project: string) => path.join(projectDir(project), 'messages.json');

export function listMessages(project: string): TaskMessage[] {
  return readJson(msgFile(project), [] as TaskMessage[]);
}

export function postMessage(project: string, from: string, to: string, text: string) {
  const all = listMessages(project);
  const m: TaskMessage = { id: `m${randomUUID().slice(0, 8)}`, from, to, text, createdAt: Date.now() };
  all.push(m);
  writeJson(msgFile(project), all);
  return m;
}

export function replyMessage(project: string, id: string, fromTask: string, text: string) {
  const all = listMessages(project);
  const m = all.find((x) => x.id === id);
  if (!m) throw new Error(`No message ${id}`);
  if (m.to !== fromTask) throw new Error(`Message ${id} was sent to task ${m.to}, not to ${fromTask}`);
  if (m.reply) throw new Error(`Message ${id} is answered already`);
  m.reply = { text, at: Date.now() };
  writeJson(msgFile(project), all);
  return m;
}

/** What should be handed to a task's session: questions to it, and replies to its questions. */
export function pendingFor(project: string) {
  return listMessages(project).filter((m) => !m.deliveredAt || (m.reply && !m.reply.deliveredAt));
}

export function markDelivered(project: string, ids: { id: string; reply: boolean }[]) {
  const all = listMessages(project);
  const now = Date.now();
  for (const { id, reply } of ids) {
    const m = all.find((x) => x.id === id);
    if (!m) continue;
    if (reply && m.reply) m.reply.deliveredAt = now;
    else m.deliveredAt = now;
  }
  writeJson(msgFile(project), all);
}

// --- What is new in the other tasks' conversation.md ------------------------------------

/** The dated entries under "## Conclusions": a "- " line and the lines that continue it. */
/**
 * The entries of a conversation.md, as claus reads them (bin/claus, entries): the list items of
 * its section Conclusions that start with a date, with their continuation lines (indented, up
 * to a blank line), each as written.
 */
function conclusions(file: string): string[] {
  let lines: string[];
  try {
    lines = readFileSync(file, 'utf8').split('\n');
  } catch {
    return [];
  }
  const out: string[][] = [];
  let inside = false;
  let cur: string[] | null = null;
  for (const l of lines) {
    if (l.startsWith('## ')) {
      inside = l.slice(3).trim().toLowerCase() === 'conclusions';
      cur = null;
    } else if (inside && l.startsWith('- 20')) out.push((cur = [l]));
    else if (cur && (l[0] === ' ' || l[0] === '\t') && l.trim()) cur.push(l);
    else cur = null;
  }
  return out.map((e) => e.join('\n'));
}

const seenFile = (project: string) => path.join(projectDir(project), 'seen.json');
// As claus hashes an entry (bin/claus, shared), so .claus/seen.json is one file for both
const hash = (s: string) => createHash('sha1').update(s.split(/\s+/).filter(Boolean).join(' ')).digest('hex').slice(0, 16);

/**
 * Entries of other tasks' conversations that `task` has not seen, marking them seen.
 * The first time a task looks at another, only the count is given (as claus does).
 */
export function taskNews(project: string, task: string) {
  const seen = readJson(seenFile(project), {} as Record<string, Record<string, string[]>>);
  const mine = (seen[task] ??= {});
  const tasksDir = path.join(project, 'tasks');
  const out: { task: string; entries: string[]; firstLook: number }[] = [];
  if (!existsSync(tasksDir)) return out;
  for (const e of readdirSync(tasksDir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === task) continue;
    const entries = conclusions(path.join(tasksDir, e.name, 'conversation.md'));
    const known = new Set(mine[e.name] ?? []);
    const first = !mine[e.name];
    const fresh = entries.filter((x) => !known.has(hash(x)));
    mine[e.name] = entries.map(hash); // as claus: marked seen also when there is nothing yet
    if (!fresh.length) continue;
    out.push(first ? { task: e.name, entries: [], firstLook: entries.length } : { task: e.name, entries: fresh, firstLook: 0 });
  }
  writeJson(seenFile(project), seen);
  return out;
}

export function newsText(project: string, task: string) {
  const news = taskNews(project, task);
  if (!news.length) return '';
  const lines = ['New in the conversations of the other tasks:'];
  for (const n of news) {
    if (n.firstLook) lines.push(`- task ${n.task}: ${n.firstLook} entries (first look; read tasks/${n.task}/conversation.md when it matters)`);
    else for (const e of n.entries) lines.push(`- task ${n.task}: ${e.replace(/^- /, '').split(/\s+/).join(' ')}`);
  }
  return lines.join('\n');
}
