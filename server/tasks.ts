// Tasks: a line of work with a session of its own, whose memory lives in files
// under tasks/NAME/ (the layout of claus, ../claude-claus, so projects stay portable).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { TASK_RULES } from './paths.js';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

export interface TaskSettings {
  userModel: string | null; // the session model; the one picked in New session wins
  workerModel: string;
  contextLimit: number;
  idleHours: number;
}

const DEFAULTS: TaskSettings = { userModel: 'fable', workerModel: 'opus', contextLimit: 150_000, idleHours: 12 };

type Source = 'task' | 'project' | 'default';
const KEYS = { userModel: 'user-model', workerModel: 'worker-model', contextLimit: 'context-limit', idleHours: 'idle-hours' } as const;

function readClausJson(project: string): any {
  try {
    return JSON.parse(readFileSync(path.join(project, 'claus.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** Settings from claus.json in the project (same keys as claus), per task overriding the project. */
export function taskSettings(project: string, task: string): TaskSettings {
  return describeTaskSettings(project, task).values;
}

/** The settings and where each comes from, for the UI. */
export function describeTaskSettings(project: string, task: string) {
  const cfg = readClausJson(project);
  const values = { ...DEFAULTS } as TaskSettings;
  const sources = {} as Record<keyof TaskSettings, Source>;
  for (const [k, json] of Object.entries(KEYS) as [keyof TaskSettings, string][]) {
    const t = cfg.tasks?.[task]?.[json];
    const p = cfg[json];
    const v = t ?? p;
    sources[k] = t !== undefined ? 'task' : p !== undefined ? 'project' : 'default';
    if (v !== undefined) (values as any)[k] = k === 'contextLimit' || k === 'idleHours' ? Number(v) : String(v);
  }
  return { values, sources, file: path.join(project, 'claus.json'), exists: existsSync(path.join(project, 'claus.json')) };
}

/**
 * Write settings into claus.json, for the project or one task; other keys are kept.
 * A value of null removes the key (so the project's value or the default applies).
 */
export function saveTaskSettings(project: string, task: string, scope: 'project' | 'task', values: Partial<Record<keyof TaskSettings, string | number | null>>) {
  const cfg = readClausJson(project);
  const target = scope === 'project' ? cfg : ((cfg.tasks ??= {})[task] ??= {});
  for (const [k, json] of Object.entries(KEYS) as [keyof TaskSettings, string][]) {
    if (!(k in values)) continue;
    const v = values[k];
    if (v === null || v === '') delete target[json];
    else if (k === 'userModel' || k === 'workerModel') {
      if (!/^[\w.\[\]-]{1,60}$/.test(String(v))) throw new Error(`Not a model name: ${v}`);
      target[json] = String(v);
    } else {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`${json} must be a positive number`);
      target[json] = n;
    }
  }
  if (cfg.tasks?.[task] && !Object.keys(cfg.tasks[task]).length) delete cfg.tasks[task];
  if (cfg.tasks && !Object.keys(cfg.tasks).length) delete cfg.tasks;
  writeFileSync(path.join(project, 'claus.json'), JSON.stringify(cfg, null, 2) + '\n');
  return describeTaskSettings(project, task);
}

/** A stopped task (claus.json, "stopped" of the task, as in claus): nothing is handed to its session by itself. */
export function taskStopped(project: string, task: string): boolean {
  return readClausJson(project).tasks?.[task]?.stopped === true;
}

/** claus's "server-turns" (task > project > true): false means nothing starts a session of the task by itself;
 *  what waits is handed only to a session of it that is open. */
export function serverTurns(project: string, task: string): boolean {
  const cfg = readClausJson(project);
  return (cfg.tasks?.[task]?.['server-turns'] ?? cfg['server-turns'] ?? true) !== false;
}

/** Stop or start a task; started removes the key, as claus's default is false. */
export function setTaskStopped(project: string, task: string, stopped: boolean) {
  const cfg = readClausJson(project);
  if (stopped) ((cfg.tasks ??= {})[task] ??= {}).stopped = true;
  else if (cfg.tasks?.[task]) {
    delete cfg.tasks[task].stopped;
    if (!Object.keys(cfg.tasks[task]).length) delete cfg.tasks[task];
    if (!Object.keys(cfg.tasks).length) delete cfg.tasks;
  } else return;
  writeFileSync(path.join(project, 'claus.json'), JSON.stringify(cfg, null, 2) + '\n');
}

export function validTaskName(name: string) {
  return NAME_RE.test(name);
}

export interface TaskInfo {
  name: string;
  description: string;
  pages: string[];
  updatedAt: number;
  stopped: boolean;
}

/** Tasks of a project: the directories under tasks/, described by tasks/README.md. */
export function listTasks(project: string): TaskInfo[] {
  const dir = path.join(project, 'tasks');
  if (!existsSync(dir)) return [];
  const descriptions = readIndexDescriptions(project);
  const cfg = readClausJson(project);
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && validTaskName(e.name))
    .map((e) => {
      const tdir = path.join(dir, e.name);
      const pagesDir = path.join(tdir, 'pages');
      const pages = existsSync(pagesDir)
        ? readdirSync(pagesDir, { withFileTypes: true })
            .filter((p) => p.isDirectory() && existsSync(path.join(pagesDir, p.name, 'page.json')))
            .map((p) => p.name)
        : [];
      let updatedAt = 0;
      for (const f of ['README.md', 'conversation.md']) {
        try {
          updatedAt = Math.max(updatedAt, statSync(path.join(tdir, f)).mtimeMs);
        } catch {}
      }
      const stopped = cfg.tasks?.[e.name]?.stopped === true;
      return { name: e.name, description: descriptions[e.name] ?? firstLine(path.join(tdir, 'README.md')), pages, updatedAt, stopped };
    })
    // the stopped tasks last, as on claus's index page
    .sort((a, b) => +a.stopped - +b.stopped || (a.name === 'main' ? -1 : b.name === 'main' ? 1 : b.updatedAt - a.updatedAt));
}

function firstLine(file: string) {
  try {
    const text = readFileSync(file, 'utf8');
    return (
      text
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#')) ?? ''
    );
  } catch {
    return '';
  }
}

/** The "What" column of the table in tasks/README.md. */
function readIndexDescriptions(project: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (const line of readFileSync(path.join(project, 'tasks', 'README.md'), 'utf8').split('\n')) {
      const cells = line.split('|').map((c) => c.trim());
      if (cells.length >= 4 && validTaskName(cells[1])) out[cells[1]] = cells[cells.length - 2];
    }
  } catch {}
  return out;
}

/** Make tasks/NAME/ with README.md, conversation.md and pages/, and a row in tasks/README.md. Existing files are left alone. */
export function ensureTask(project: string, name: string, description = '') {
  if (!validTaskName(name)) throw new Error(`Task names are lower case letters, digits and dashes: ${name}`);
  const today = new Date().toISOString().slice(0, 10);
  const tdir = path.join(project, 'tasks', name);
  mkdirSync(path.join(tdir, 'pages'), { recursive: true });
  const write = (file: string, text: string) => {
    const p = path.join(tdir, file);
    if (!existsSync(p)) writeFileSync(p, text);
  };
  write('README.md', `# ${name}\n\n${description || 'What this task is, to be written by its session'}. Made ${today}\n\n## Where things are\n\n## Where it stands\n\nNot started\n`);
  write('conversation.md', `# ${name}, conversation\n\n## Abstract\n\nNothing yet\n\n## Conclusions\n`);

  const index = path.join(project, 'tasks', 'README.md');
  if (!existsSync(index)) writeFileSync(index, `# Tasks\n\n| Task | Session | Pages | What |\n|---|---|---|---|\n`);
  const text = readFileSync(index, 'utf8');
  if (!new RegExp(`^\\|\\s*${name}\\s*\\|`, 'm').test(text)) {
    writeFileSync(index, text.replace(/\n*$/, '\n') + `| ${name} | none yet | none | ${(description || 'Made ' + today).replace(/\|/g, '\\|')} |\n`);
  }
  return tdir;
}

const RULES = () => readFileSync(TASK_RULES, 'utf8');

/** Appended to the system prompt of a task session. */
export function taskPrompt(project: string, task: string, opts: { fresh: boolean; settings: TaskSettings }) {
  return `${RULES()}

## This session

- Project: ${path.basename(project)} (${project})
- Task: ${task}. Its files are tasks/${task}/
- ${opts.fresh ? 'This is a new session of the task: start by reading the task files as described under "Start"' : 'This session is resumed: you have read the task files before'}
- The session is replaced after ${opts.settings.idleHours} idle hours, and compacted at about ${Math.round(opts.settings.contextLimit / 1000)}k tokens of context`;
}

/** The worker agent: grunt work on its own model, so its output stays out of the session's context. */
export function workerAgent(model: string): AgentDefinition {
  return {
    description:
      "Does the grunt work of a task session, so its output stays out of the session's context. Use for running tests and commands, reading code to answer a stated question, and writing patches. Give it a brief with the goal, the files, what is ruled out and the evidence to bring back",
    model,
    prompt: `You are the worker of a task session. The session that briefs you talks to the user and decides; you do the work it hands you and report

- Start by reading \`tasks/TASK/worker.md\` when the brief names a task: it is what earlier workers learnt about the code and the tools of the task. Before you report, add what the next worker would otherwise have to find out again, and remove what turned out wrong. Keep it under a page
- Do what the brief says and nothing next to it. When the brief cannot be done as written, stop and say why
- Write the evidence the brief asked for (the failing output, a test run, a diff stat, a diff) to a file \`tasks/TASK/evidence/NAME.txt\`, named after the piece of work, and overwrite the file of an earlier brief on the same work
- Report in a few lines: what you did, what you found, the path of the evidence and the few lines of it that carry the result. Do not paste long output
- Say plainly what you did not check`,
  };
}
