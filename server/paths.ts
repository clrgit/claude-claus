// Where claus (claude-claus) keeps and finds things: its own files, in the repository
// (tsx server/index.ts) and when installed from the bundle (scripts/bundle.mjs:
// dist/server/index.mjs, as in the rpm); the user's state; a project's data.
//
//   repository                    bundle (dist/ here, /usr/share/claus installed)
//   server/index.ts               server/index.mjs
//   server/task-rules.md          server/task-rules.md
//   dist/web/                     web/
//
// The bundle sets process.env.CLAUS_LAYOUT to "bundle" at build time. Settings come from
// CLAUS_* variables; the CLAUDE_WEB_* ones of before the rename are still read.
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED = process.env.CLAUS_LAYOUT === 'bundle';

/** A setting from the environment: CLAUS_<name>, else the CLAUDE_WEB_<name> of before the rename. */
export const env = (name: string): string | undefined => process.env[`CLAUS_${name}`] || process.env[`CLAUDE_WEB_${name}`] || undefined;

/** The rules a task session is given. */
export const TASK_RULES = path.join(HERE, 'task-rules.md');

/** The built UI. */
export const WEB_DIR = env('WEB_DIR') ?? (BUNDLED ? path.join(HERE, '../web') : path.join(HERE, '../dist/web'));

// --- The user's state: open sessions, task sessions, the trash ---------------------------

/** ~/.config/claus. The ~/.config/claude-web of before the rename is moved there once. */
export const STATE_DIR = (() => {
  const set = env('STATE_DIR');
  if (set) return set;
  const dir = path.join(homedir(), '.config', 'claus');
  const old = path.join(homedir(), '.config', 'claude-web');
  if (!existsSync(dir) && existsSync(old)) {
    try {
      renameSync(old, dir);
      console.log(`claus: moved ${old} to ${dir}`);
    } catch (err: any) {
      console.error(`claus: could not move ${old} to ${dir}: ${err?.message ?? err}`);
      return old;
    }
  }
  return dir;
})();

// --- A project's data: comments, messages between tasks, what each task has seen ----------

const FILES = ['comments.json', 'messages.json', 'seen.json'];
const moved = new Set<string>();

/**
 * <project>/.claus/, as claus keeps its store there (seen.json is the same file as claus's).
 * The files of <project>/.claude-web/ of before the rename are moved in once; a seen.json
 * that claus wrote already wins over the old one.
 */
export function projectDir(project: string) {
  const dir = path.join(project, '.claus');
  if (moved.has(project)) return dir;
  moved.add(project);
  const old = path.join(project, '.claude-web');
  if (!existsSync(old)) return dir;
  try {
    mkdirSync(dir, { recursive: true });
    for (const f of FILES) {
      const from = path.join(old, f);
      if (!existsSync(from)) continue;
      if (existsSync(path.join(dir, f))) unlinkSync(from);
      else renameSync(from, path.join(dir, f));
    }
    // the .gitignore of "*" earlier versions wrote, then the folder if nothing else is in it
    const gi = path.join(old, '.gitignore');
    if (existsSync(gi) && readFileSync(gi, 'utf8') === '*\n') unlinkSync(gi);
    if (!readdirSync(old).length) rmdirSync(old);
    console.log(`claus: moved ${old} to ${dir}`);
  } catch (err: any) {
    console.error(`claus: could not move ${old} to ${dir}: ${err?.message ?? err}`);
  }
  return dir;
}

// --- Claude Code ------------------------------------------------------------------------

function findClaude(): string | undefined {
  // ~/.local/bin is where Claude Code's installer puts `claude`, the system one: look there
  // first. The PATH can put another ahead of it, such as an old `npm i -g` copy in the bin of
  // the nvm Node that runs claus (that one rejected --permission-mode auto). A user service's
  // PATH may lack ~/.local/bin. ~/.claude/local/claude is where older installs put it.
  const dirs = [path.join(homedir(), '.local/bin'), ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean), path.join(homedir(), '.claude/local')];
  for (const d of dirs) {
    const f = path.join(d, 'claude');
    try {
      accessSync(f, constants.X_OK);
      return f;
    } catch {}
  }
  return undefined;
}

/**
 * The Claude Code to run, looked up every time (so installing or updating Claude Code needs
 * no restart). CLAUS_CLAUDE names one. The package carries no Claude Code of its own and
 * uses the installed `claude`; in the repository the SDK falls back to its own binary in
 * node_modules when none is installed.
 */
export function claudeExecutable(): string | undefined {
  const set = env('CLAUDE') ?? process.env.CLAUDE_WEB_CLAUDE_BIN;
  if (set) return set;
  const found = findClaude();
  if (found || !BUNDLED) return found;
  throw new Error(
    'Claude Code is not installed: claus runs the `claude` command, and none was found on the PATH, in ~/.local/bin or in ~/.claude/local. ' +
      'Install it (https://claude.com/claude-code), or set CLAUS_CLAUDE to its path.',
  );
}
