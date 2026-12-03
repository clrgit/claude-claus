// Files tab: list a session's project files and read one, for review.
// Paths are relative to the root (the git repository root, else the session's cwd),
// and a read never leaves that root.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { imageType, repoRoot } from './git.js';

const MAX_FILES = 50_000;
const MAX_READ = 2 * 1024 * 1024;
// Skipped when walking a folder that is not a git repository (in git, .gitignore decides).
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.cache', '__pycache__', '.venv', 'venv', 'target']);

function gitLsFiles(root: string): Promise<string[]> {
  return new Promise((resolve, reject) =>
    execFile('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout.split('\0').filter(Boolean)),
    ),
  );
}

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, rel: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) visit(path.join(dir, e.name), r);
      } else if (e.isFile() || e.isSymbolicLink()) out.push(r);
    }
  };
  visit(root, '');
  return out;
}

export async function listFiles(cwd: string) {
  const repo = await repoRoot(cwd);
  const root = repo ?? cwd;
  const git = !!repo;
  let files = git ? await gitLsFiles(root).catch(() => walk(root)) : walk(root);
  // ls-files lists deleted-but-tracked files too: keep only what is on disk.
  if (git) files = [...new Set(files)].filter((f) => existsSync(path.join(root, f)));
  const truncated = files.length > MAX_FILES;
  files = files.slice(0, MAX_FILES).sort((a, b) => a.localeCompare(b));
  return { root, git, files, truncated };
}

/** The file's text, or a note saying why there is none. */
export async function readProjectFile(cwd: string, rel: string) {
  const root = (await repoRoot(cwd)) ?? cwd;
  const full = path.resolve(root, rel);
  let real: string;
  try {
    real = realpathSync(full);
  } catch {
    return { path: rel, text: null, note: 'File not found (deleted?)' };
  }
  const realRoot = realpathSync(root);
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) return { path: rel, text: null, note: 'Outside the project' };
  const st = statSync(real);
  if (!st.isFile()) return { path: rel, text: null, note: 'Not a file' };
  if (st.size > MAX_READ) return { path: rel, text: null, note: `File too large to show (${Math.round(st.size / 1024)} KB)` };
  const buf = readFileSync(real);
  if (buf.subarray(0, 8000).includes(0)) {
    const mime = imageType(rel);
    if (mime) return { path: rel, text: null, image: `data:${mime};base64,${buf.toString('base64')}`, mtimeMs: st.mtimeMs };
    return { path: rel, text: null, note: 'Binary file' };
  }
  return { path: rel, text: buf.toString('utf8'), mtimeMs: st.mtimeMs };
}
