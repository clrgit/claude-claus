// Git operations for the Git tab. Every command runs `git` directly with an
// argument array (no shell), never waits for interactive input, and is reported
// to the UI's command log.
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { claudeExecutable } from './paths.js';

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface LogEntry {
  id: number;
  repo: string;
  args: string[];
  code: number | null; // null while running
  output: string;
  startedAt: number;
  durationMs?: number;
  step?: string; // recipe step label
  program?: string; // 'git' unless noted
}

export interface RunOpts {
  input?: string;
  env?: Record<string, string>; // extra environment for this command
  program?: string; // defaults to git
  timeoutMs?: number;
}

const MAX_BUF = 64 * 1024 * 1024;

/**
 * A graphical askpass program, so ssh can ask for a security-key PIN, a key
 * passphrase or a host-key confirmation in a desktop dialog (there's no terminal).
 */
function findAskpass(): string | null {
  if (process.env.SSH_ASKPASS) return process.env.SSH_ASKPASS;
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && process.platform === 'linux') return null;
  const kde = (process.env.XDG_CURRENT_DESKTOP ?? '').toUpperCase().includes('KDE');
  const candidates = kde
    ? ['ksshaskpass', 'ssh-askpass', 'lxqt-openssh-askpass', 'ssh-askpass-gnome']
    : ['ssh-askpass-gnome', 'ssh-askpass', 'ksshaskpass', 'lxqt-openssh-askpass'];
  for (const c of candidates) {
    for (const dir of ['/usr/bin', '/usr/libexec/openssh', '/usr/lib/ssh', '/usr/libexec']) {
      if (existsSync(`${dir}/${c}`)) return `${dir}/${c}`;
    }
    if (spawnSync('sh', ['-c', `command -v ${c}`]).status === 0) return c;
  }
  return null;
}
export const ASKPASS = findAskpass();

const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0', // no terminal to type into
  GIT_MERGE_AUTOEDIT: 'no', // never open an editor for merge messages
  GIT_EDITOR: 'true',
  LC_ALL: 'C',
  ...(ASKPASS
    ? // Prompts (security-key PIN, passphrase, unknown host key, HTTPS password) go to a desktop dialog.
      { SSH_ASKPASS: ASKPASS, SSH_ASKPASS_REQUIRE: 'force', GIT_ASKPASS: process.env.GIT_ASKPASS ?? ASKPASS }
    : // Nowhere to ask: fail fast instead of hanging.
      { GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' }),
};

/** Network operations get a deadline so a forgotten key touch can't block the repo forever. */
const NETWORK_TIMEOUT_MS = 3 * 60 * 1000;
const NETWORK_CMDS = new Set(['fetch', 'pull', 'push', 'clone', 'ls-remote']);

/** What git/ssh print while waiting on the user (YubiKey touch etc.). */
const PROMPT_PATTERNS: [RegExp, 'touch' | 'pin' | 'other'][] = [
  [/confirm user presence/i, 'touch'],
  [/touch (your|the) (security key|authenticator|yubikey)/i, 'touch'],
  [/enter pin/i, 'pin'],
  [/please insert/i, 'other'],
];

const running = new Map<number, ChildProcess>();
/** Kill git and everything it started (ssh waiting on a key touch holds the pipes open). */
function killTree(child: ChildProcess) {
  try {
    if (child.pid) process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}
export function cancel(logId: number) {
  const child = running.get(logId);
  if (!child) return false;
  killTree(child);
  return true;
}

export const gitEvents = new EventEmitter();
let logSeq = 0;

/** Read-only commands aren't logged (they run constantly for refreshes). */
function raw(cwd: string, args: string[], opts: { input?: string; env?: NodeJS.ProcessEnv } = {}): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = execFile('git', args, { cwd, env: opts.env ? { ...ENV, ...opts.env } : ENV, maxBuffer: MAX_BUF, encoding: 'utf8' }, (err: any, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
    if (opts.input != null) {
      child.stdin?.write(opts.input);
      child.stdin?.end();
    }
  });
}

/**
 * A mutating command: logged to the UI with its output. Streams stderr so the UI
 * can tell the user when ssh is waiting for a security-key touch, and can be cancelled.
 */
async function run(repo: string, args: string[], step?: string, opts: RunOpts = {}): Promise<GitResult> {
  const program = opts.program ?? 'git';
  const entry: LogEntry = { id: ++logSeq, repo, args, code: null, output: '', startedAt: Date.now(), step, program: program === 'git' ? undefined : program };
  gitEvents.emit('log', entry);
  // Own process group, so cancelling also stops ssh/askpass children.
  const child = spawn(program, args, { cwd: repo, env: opts.env ? { ...ENV, ...opts.env } : ENV, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  running.set(entry.id, child);
  let stdout = '';
  let stderr = '';
  let prompting = false;
  let timedOut = false;
  const timeoutMs = opts.timeoutMs ?? (program === 'git' && NETWORK_CMDS.has(args[0]) ? NETWORK_TIMEOUT_MS : 0);
  const timer = timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs)
    : null;
  // Live output for long commands, throttled.
  let liveTimer: NodeJS.Timeout | null = null;
  const live = () => {
    if (liveTimer) return;
    liveTimer = setTimeout(() => {
      liveTimer = null;
      if (entry.code !== null) return;
      entry.output = (stdout + (stderr ? (stdout ? '\n' : '') + stderr : '')).trim().slice(-20000);
      gitEvents.emit('log', entry);
    }, 500);
  };
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    stdout += d;
    live();
  });
  child.stderr.setEncoding('utf8').on('data', (d: string) => {
    stderr += d;
    live();
    const hit = PROMPT_PATTERNS.find(([re]) => re.test(d));
    if (hit) {
      prompting = true;
      gitEvents.emit('prompt', { logId: entry.id, repo, kind: hit[1], text: d.trim().split('\n').pop(), command: program === 'git' ? `git ${args[0]}` : `${program} ${step ?? ''}`.trim() });
    }
  });
  if (opts.input != null) child.stdin.end(opts.input);
  else child.stdin.end();
  const code: number = await new Promise((resolve) => {
    child.on('error', (err) => {
      stderr += String(err.message);
      resolve(1);
    });
    child.on('close', (c, signal) => resolve(c ?? (signal ? 130 : 1)));
    // If something in the group survives and keeps the pipes open, don't wait on it.
    child.on('exit', (c, signal) => setTimeout(() => resolve(c ?? (signal ? 130 : 1)), 2000));
  });
  if (timer) clearTimeout(timer);
  running.delete(entry.id);
  if (prompting) gitEvents.emit('promptDone', { logId: entry.id, repo });
  if (liveTimer) clearTimeout(liveTimer);
  if (timedOut) stderr += `\nTimed out after ${Math.round(timeoutMs / 60000)} minutes (waiting for a key touch or the network?).`;
  else if (code === 130) stderr += '\nCancelled.';
  const r = { code, stdout, stderr };
  entry.code = code;
  entry.output = (stdout + (stderr ? (stdout ? '\n' : '') + stderr : '')).trim();
  entry.durationMs = Date.now() - entry.startedAt;
  gitEvents.emit('log', entry);
  return r;
}

class GitError extends Error {
  constructor(public result: GitResult, public args: string[]) {
    super((result.stderr || result.stdout).trim() || `git ${args[0]} failed`);
  }
}
async function must(repo: string, args: string[], step?: string, opts?: RunOpts) {
  const r = await run(repo, args, step, opts);
  if (r.code !== 0) throw new GitError(r, args);
  return r;
}
async function read(repo: string, args: string[]) {
  const r = await raw(repo, args);
  if (r.code !== 0) throw new GitError(r, args);
  return r.stdout;
}

export async function repoRoot(cwd: string): Promise<string | null> {
  const r = await raw(cwd, ['rev-parse', '--show-toplevel']);
  return r.code === 0 ? r.stdout.trim() : null;
}

// --- Status --------------------------------------------------------------------

export interface FileStatus {
  path: string;
  origPath?: string;
  index: string; // X: status in index (staged)
  worktree: string; // Y: status in worktree (unstaged)
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface RepoStatus {
  root: string;
  branch: string | null; // null when detached
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: FileStatus[];
  operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null;
  stashCount: number;
}

export async function status(root: string): Promise<RepoStatus> {
  const out = await read(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  const parts = out.split('\0');
  const st: RepoStatus = { root, branch: null, head: null, upstream: null, ahead: 0, behind: 0, files: [], operation: null, stashCount: 0 };
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      const b = line.slice(14);
      st.branch = b === '(detached)' ? null : b;
    } else if (line.startsWith('# branch.oid ')) st.head = line.slice(13);
    else if (line.startsWith('# branch.upstream ')) st.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/);
      if (m) {
        st.ahead = +m[1];
        st.behind = +m[2];
      }
    } else if (line[0] === '1' || line[0] === '2') {
      const f = line.split(' ');
      const xy = f[1];
      const path = line[0] === '1' ? f.slice(8).join(' ') : f.slice(9).join(' ');
      const entry: FileStatus = mk(path, xy[0], xy[1]);
      if (line[0] === '2') entry.origPath = parts[++i];
      st.files.push(entry);
    } else if (line[0] === 'u') {
      const f = line.split(' ');
      st.files.push({ ...mk(f.slice(10).join(' '), 'U', 'U'), conflicted: true });
    } else if (line[0] === '?') {
      st.files.push({ ...mk(line.slice(2), '?', '?'), untracked: true, staged: false, unstaged: true });
    }
  }
  // In-progress operation: look for git's marker files.
  const marks = (await read(root, ['rev-parse', '--git-path', 'MERGE_HEAD', '--git-path', 'CHERRY_PICK_HEAD', '--git-path', 'REVERT_HEAD', '--git-path', 'rebase-merge', '--git-path', 'rebase-apply']))
    .split('\n')
    .filter(Boolean)
    .map((p) => path.resolve(root, p));
  const ops = ['merge', 'cherry-pick', 'revert', 'rebase', 'rebase'] as const;
  const hit = marks.findIndex((p) => p && existsSync(p));
  st.operation = hit >= 0 ? ops[hit] : null;
  st.stashCount = (await raw(root, ['stash', 'list'])).stdout.split('\n').filter(Boolean).length;
  return st;
}

function mk(path: string, x: string, y: string): FileStatus {
  return { path, index: x, worktree: y, staged: x !== '.' && x !== '?', unstaged: y !== '.', untracked: false, conflicted: false };
}

// --- Branches, tags, remotes ---------------------------------------------------

export interface BranchInfo {
  name: string;
  remote: boolean;
  current: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  gone: boolean;
  sha: string;
  date: number;
  subject: string;
}

export async function branches(root: string): Promise<BranchInfo[]> {
  const fmt = ['%(refname)', '%(HEAD)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(objectname:short)', '%(committerdate:unix)', '%(contents:subject)'].join('%1f');
  const out = await read(root, ['for-each-ref', `--format=${fmt}`, 'refs/heads', 'refs/remotes']);
  const list: BranchInfo[] = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const [ref, head, upstream, track, sha, date, subject] = line.split('\x1f');
    if (ref.endsWith('/HEAD')) continue;
    const remote = ref.startsWith('refs/remotes/');
    const ahead = +(track.match(/ahead (\d+)/)?.[1] ?? 0);
    const behind = +(track.match(/behind (\d+)/)?.[1] ?? 0);
    list.push({
      name: ref.replace(/^refs\/(heads|remotes)\//, ''),
      remote,
      current: head === '*',
      upstream: upstream || null,
      ahead,
      behind,
      gone: track === 'gone',
      sha,
      date: +date * 1000,
      subject,
    });
  }
  return list;
}

export async function tags(root: string) {
  const out = await read(root, ['for-each-ref', '--sort=-creatordate', '--count=50', '--format=%(refname:short)%1f%(objectname:short)%1f%(*objectname:short)%1f%(creatordate:unix)%1f%(contents:subject)', 'refs/tags']);
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [name, sha, target, date, subject] = l.split('\x1f');
      return { name, sha: target || sha, date: +date * 1000, subject };
    });
}

export async function remotes(root: string) {
  return (await read(root, ['remote'])).split('\n').filter(Boolean);
}

// --- Log -----------------------------------------------------------------------

export interface Commit {
  sha: string;
  short: string;
  parents: string[];
  author: string;
  email: string;
  date: number;
  refs: string[];
  subject: string;
}

export async function log(root: string, opts: { ref?: string; all?: boolean; limit?: number; skip?: number; range?: string }): Promise<Commit[]> {
  const fmt = ['%H', '%h', '%P', '%an', '%ae', '%ct', '%D', '%s'].join('%x1f') + '%x1e';
  const args = ['log', `--format=${fmt}`, `-n`, String(opts.limit ?? 300), '--topo-order'];
  if (opts.skip) args.push(`--skip=${opts.skip}`);
  if (opts.range) args.push(opts.range);
  else if (opts.all) args.push('--branches', '--remotes', '--tags', 'HEAD');
  else if (opts.ref) args.push(opts.ref);
  const r = await raw(root, [...args, '--']);
  if (r.code !== 0) return []; // e.g. empty repo
  return r.stdout
    .split('\x1e')
    .map((s) => s.replace(/^\n/, ''))
    .filter(Boolean)
    .map((rec) => {
      const [sha, short, parents, author, email, date, refs, subject] = rec.split('\x1f');
      return {
        sha,
        short,
        parents: parents ? parents.split(' ') : [],
        author,
        email,
        date: +date * 1000,
        refs: refs ? refs.split(', ').filter(Boolean) : [],
        subject,
      };
    });
}

export async function commitDetail(root: string, sha: string) {
  const fmt = ['%H', '%P', '%an', '%ae', '%at', '%cn', '%ct', '%D', '%B'].join('%x1f');
  const head = await read(root, ['show', '-s', `--format=${fmt}`, sha]);
  const [full, parents, author, email, adate, committer, cdate, refs, body] = head.split('\x1f');
  const parentList = parents ? parents.split(' ') : [];
  // Diff against first parent (or the empty tree for a root commit).
  const base = parentList[0] ?? '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  const numstat = await read(root, ['diff', '--numstat', '-z', '-M', base, full]);
  const nameStatus = await read(root, ['diff', '--name-status', '-z', '-M', base, full]);
  const statuses = new Map<string, string>();
  const ns = nameStatus.split('\0');
  for (let i = 0; i < ns.length - 1; ) {
    const s = ns[i++];
    if (s[0] === 'R' || s[0] === 'C') {
      i++; // old path
      statuses.set(ns[i++], s[0]);
    } else statuses.set(ns[i++], s[0]);
  }
  const files: { path: string; oldPath?: string; additions: number; deletions: number; status: string; binary: boolean }[] = [];
  const parts = numstat.split('\0');
  for (let i = 0; i < parts.length - 1; ) {
    const rec = parts[i++];
    const [a, d, p] = rec.split('\t');
    let path = p;
    let oldPath: string | undefined;
    if (p === '') {
      oldPath = parts[i++];
      path = parts[i++];
    }
    files.push({ path, oldPath, additions: a === '-' ? 0 : +a, deletions: d === '-' ? 0 : +d, binary: a === '-', status: statuses.get(path) ?? 'M' });
  }
  return {
    sha: full,
    parents: parentList,
    author,
    email,
    authorDate: +adate * 1000,
    committer,
    commitDate: +cdate * 1000,
    refs: refs ? refs.split(', ') : [],
    message: body.trim(),
    files,
  };
}

const MAX_FILE = 2 * 1024 * 1024;

/** `git show <rev>:<path>` as text; null when absent, a note when binary/huge. */
async function blob(root: string, spec: string): Promise<{ text: string | null; note?: string }> {
  const r = await raw(root, ['cat-file', '-s', spec]);
  if (r.code !== 0) return { text: null };
  if (+r.stdout.trim() > MAX_FILE) return { text: null, note: 'File too large to diff' };
  const c = await raw(root, ['show', spec]);
  if (c.code !== 0) return { text: null };
  if (c.stdout.slice(0, 8000).includes('\0')) return { text: null, note: 'Binary file' };
  return { text: c.stdout };
}

// Images are shown as pictures in the diff views (sent as data URLs).
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};
export const imageType = (file: string) => IMAGE_TYPES[file.split('.').pop()?.toLowerCase() ?? ''] as string | undefined;
const dataUrl = (mime: string, buf: Buffer) => `data:${mime};base64,${buf.toString('base64')}`;

/** A blob as a data URL; null when absent or too large. */
function blobImage(root: string, spec: string, mime: string): Promise<string | null> {
  return new Promise((resolve) =>
    execFile('git', ['cat-file', 'blob', spec], { cwd: root, env: ENV, maxBuffer: MAX_FILE + 1, encoding: 'buffer' }, (err, stdout) =>
      resolve(err || stdout.length > MAX_FILE ? null : dataUrl(mime, stdout)),
    ),
  );
}

function worktreeImage(root: string, file: string, mime: string): string | null {
  const p = path.join(root, file);
  if (!existsSync(p)) return null;
  const st = statSync(p);
  if (!st.isFile() || st.size > MAX_FILE) return null;
  return dataUrl(mime, readFileSync(p));
}

async function worktreeFile(root: string, file: string): Promise<{ text: string | null; note?: string }> {
  const p = path.join(root, file);
  if (!existsSync(p)) return { text: null };
  const st = statSync(p);
  if (!st.isFile()) return { text: null };
  if (st.size > MAX_FILE) return { text: null, note: 'File too large to diff' };
  const buf = readFileSync(p);
  if (buf.subarray(0, 8000).includes(0)) return { text: null, note: 'Binary file' };
  return { text: buf.toString('utf8') };
}

/**
 * The working tree as git would commit it with `git add -A` (tracked changes and untracked,
 * non-ignored files), written as a tree object. Uses a throwaway copy of the index, so the
 * real index, the files and HEAD are left alone.
 */
async function worktreeTree(root: string): Promise<string> {
  const index = path.resolve(root, (await read(root, ['rev-parse', '--git-path', 'index'])).trim());
  const tmp = path.join(tmpdir(), `claus-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    if (existsSync(index)) copyFileSync(index, tmp); // keeps git's stat cache: only changed files are hashed
    const env = { GIT_INDEX_FILE: tmp };
    const add = await raw(root, ['add', '-A', '--', '.'], { env });
    if (add.code !== 0) throw new GitError(add, ['add']);
    const r = await raw(root, ['write-tree'], { env });
    if (r.code !== 0) throw new GitError(r, ['write-tree']);
    return r.stdout.trim();
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * Snapshot the working tree as a commit (parent: HEAD), so the Changes tab can count
 * changes from "now" instead of from where the session started. Nothing in the repository
 * changes but a ref that keeps the snapshot from being garbage collected.
 */
export async function snapshotWorktree(root: string, refName: string): Promise<string> {
  const tree = await worktreeTree(root);
  const head = (await raw(root, ['rev-parse', '-q', '--verify', 'HEAD'])).stdout.trim();
  const who = { GIT_AUTHOR_NAME: 'claus', GIT_AUTHOR_EMAIL: 'claus@localhost', GIT_COMMITTER_NAME: 'claus', GIT_COMMITTER_EMAIL: 'claus@localhost' };
  const c = await raw(root, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', 'claus: Changes tab baseline'], { env: who });
  if (c.code !== 0) throw new GitError(c, ['commit-tree']);
  const sha = c.stdout.trim();
  await raw(root, ['update-ref', `refs/claus/baselines/${refName}`, sha]);
  return sha;
}

/** Changes from a snapshot commit to the working tree. Files untracked at snapshot time are in it, so compare whole trees. */
async function snapshotChanges(root: string, base: string) {
  const now = await worktreeTree(root);
  const [numstat, nameStatus] = await Promise.all([read(root, ['diff', '--numstat', '-z', '-M', base, now, '--']), read(root, ['diff', '--name-status', '-z', '-M', base, now, '--'])]);
  const statuses = new Map<string, string>();
  const ns = nameStatus.split('\0');
  for (let i = 0; i < ns.length - 1; ) {
    const st = ns[i++];
    if (st[0] === 'R' || st[0] === 'C') {
      i++;
      statuses.set(ns[i++], st[0]);
    } else statuses.set(ns[i++], st[0]);
  }
  const STATUS: Record<string, string> = { A: 'added', D: 'deleted', R: 'renamed', C: 'added' };
  const files: { path: string; oldPath?: string; status: string; additions: number; deletions: number; note?: string }[] = [];
  const parts = numstat.split('\0');
  for (let i = 0; i < parts.length - 1; ) {
    const [a, d, p] = parts[i++].split('\t');
    let file = p;
    let oldPath: string | undefined;
    if (p === '') {
      oldPath = parts[i++];
      file = parts[i++];
    }
    files.push({ path: file, oldPath, status: STATUS[statuses.get(file) ?? 'M'] ?? 'modified', additions: a === '-' ? 0 : +a, deletions: d === '-' ? 0 : +d, note: a === '-' ? 'binary' : undefined });
  }
  return files.sort((x, y) => x.path.localeCompare(y.path));
}

/**
 * Before/after contents for a full-file diff.
 * - mode 'worktree': index → working tree (unstaged changes)
 * - mode 'staged':   HEAD → index (what will be committed)
 * - mode 'all':      HEAD → working tree
 * - mode 'commit':   <sha>^ → <sha>
 */
export async function fileVersions(root: string, path: string, mode: 'worktree' | 'staged' | 'all' | 'commit' | 'base', sha?: string, oldPath?: string) {
  let a: { text: string | null; note?: string };
  let b: { text: string | null; note?: string };
  // Where each side comes from: a blob spec, the working tree ('wt'), or nothing.
  let aSpec: string | null = null;
  let bSpec: string | 'wt' | null = 'wt';
  if (mode === 'base') {
    // <sha> → working tree (used by the Changes tab)
    if (sha) assertRef(sha);
    aSpec = sha ? `${sha}:${oldPath ?? path}` : null;
    a = aSpec ? await blob(root, aSpec) : { text: null };
    b = await worktreeFile(root, path);
  } else if (mode === 'commit') {
    const parent = (await raw(root, ['rev-parse', '-q', '--verify', `${sha}^`])).stdout.trim();
    aSpec = parent ? `${parent}:${oldPath ?? path}` : null;
    a = aSpec ? await blob(root, aSpec) : { text: null };
    bSpec = `${sha}:${path}`;
    b = await blob(root, bSpec);
  } else if (mode === 'staged') {
    aSpec = `HEAD:${oldPath ?? path}`;
    a = await blob(root, aSpec);
    bSpec = `:${path}`;
    b = await blob(root, bSpec);
  } else if (mode === 'worktree') {
    aSpec = `:${path}`;
    a = await blob(root, aSpec);
    if (a.text === null && !a.note) a = await blob(root, (aSpec = `HEAD:${path}`));
    b = await worktreeFile(root, path);
  } else {
    aSpec = `HEAD:${oldPath ?? path}`;
    a = await blob(root, aSpec);
    b = await worktreeFile(root, path);
  }
  const mime = imageType(path);
  if (!mime) return { path, original: a.text, current: b.text, note: a.note ?? b.note };
  const [originalImage, currentImage] = await Promise.all([
    aSpec ? blobImage(root, aSpec, mime) : null,
    bSpec === 'wt' ? worktreeImage(root, path, mime) : bSpec ? blobImage(root, bSpec, mime) : null,
  ]);
  // A raster image has no text to diff: the pictures replace the "Binary file" note.
  const note = (a.note ?? b.note) === 'Binary file' ? undefined : (a.note ?? b.note);
  return { path, original: a.text, current: b.text, note, image: true, originalImage, currentImage };
}

// --- Changes since a commit (Changes tab) --------------------------------------------

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * Every file that differs between `base` and the working tree (committed since,
 * staged, unstaged and untracked), with line counts.
 */
export async function changedFiles(root: string, base: string | null, opts: { snapshot?: boolean } = {}) {
  if (base) assertRef(base);
  if (base && opts.snapshot) return snapshotChanges(root, base);
  const from = base ?? EMPTY_TREE;
  const [numstat, nameStatus, untracked] = await Promise.all([
    read(root, ['diff', '--numstat', '-z', '-M', from, '--']),
    read(root, ['diff', '--name-status', '-z', '-M', from, '--']),
    read(root, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  const statuses = new Map<string, string>();
  const ns = nameStatus.split('\0');
  for (let i = 0; i < ns.length - 1; ) {
    const st = ns[i++];
    if (st[0] === 'R' || st[0] === 'C') {
      i++;
      statuses.set(ns[i++], st[0]);
    } else statuses.set(ns[i++], st[0]);
  }
  const STATUS: Record<string, string> = { A: 'added', D: 'deleted', R: 'renamed', C: 'added' };
  const files: { path: string; oldPath?: string; status: string; additions: number; deletions: number; note?: string }[] = [];
  const parts = numstat.split('\0');
  for (let i = 0; i < parts.length - 1; ) {
    const [a, d, p] = parts[i++].split('\t');
    let file = p;
    let oldPath: string | undefined;
    if (p === '') {
      oldPath = parts[i++];
      file = parts[i++];
    }
    files.push({ path: file, oldPath, status: STATUS[statuses.get(file) ?? 'M'] ?? 'modified', additions: a === '-' ? 0 : +a, deletions: d === '-' ? 0 : +d, note: a === '-' ? 'binary' : undefined });
  }
  for (const f of untracked.split('\0').filter(Boolean)) {
    const w = await worktreeFile(root, f);
    files.push({ path: f, status: 'added', additions: w.text ? w.text.split('\n').length - (w.text.endsWith('\n') ? 1 : 0) : 0, deletions: 0, note: w.note });
  }
  return files.sort((x, y) => x.path.localeCompare(y.path));
}

export async function resolveCommit(root: string, ref: string | null) {
  if (!ref) return null;
  const r = await raw(root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  return r.code === 0 ? r.stdout.trim() : null;
}

// --- Pipeline (dev → stage → main) ----------------------------------------------

/** Configured in the repo's local git config: `git config claudeweb.pipeline "dev stage main"`. */
export async function pipeline(root: string, allBranches?: BranchInfo[]) {
  const cfg = (await raw(root, ['config', '--get', 'claudeweb.pipeline'])).stdout.trim();
  const bs = allBranches ?? (await branches(root));
  const local = new Set(bs.filter((b) => !b.remote).map((b) => b.name));
  let names = cfg ? cfg.split(/\s+/) : [];
  if (!names.length) {
    // Auto-detect the common dev → stage → main layout.
    const candidates = [['dev', 'stage', 'main'], ['develop', 'staging', 'main'], ['dev', 'staging', 'main'], ['dev', 'stage', 'master'], ['develop', 'main'], ['dev', 'main']];
    names = candidates.find((c) => c.every((n) => local.has(n))) ?? [];
  }
  if (names.length < 2) return null;
  const count = async (range: string) => {
    const r = await raw(root, ['rev-list', '--count', range]);
    return r.code === 0 ? +r.stdout.trim() : null;
  };
  const stages = [];
  for (const n of names) {
    const b = bs.find((x) => !x.remote && x.name === n);
    stages.push({ name: n, exists: !!b, sha: b?.sha ?? null, upstream: b?.upstream ?? null, ahead: b?.ahead ?? 0, behind: b?.behind ?? 0, subject: b?.subject ?? '' });
  }
  // For each hop source → target: commits waiting to be promoted, and commits on
  // the target that the source lacks (which make a fast-forward impossible).
  const hops = [];
  for (let i = 0; i < names.length - 1; i++) {
    const from = names[i];
    const to = names[i + 1];
    hops.push({ from, to, pending: await count(`${to}..${from}`), diverged: await count(`${from}..${to}`) });
  }
  // Production commits the integration branch lacks (e.g. an un-merged hotfix).
  const first = names[0];
  const last = names[names.length - 1];
  const needsBackMerge = stages[0].exists && stages[stages.length - 1].exists ? await count(`${first}..${last}`) : 0;
  return { names, configured: !!cfg, stages, hops, needsBackMerge };
}

export async function setPipeline(root: string, names: string[]) {
  if (names.length) await must(root, ['config', '--local', 'claudeweb.pipeline', names.join(' ')]);
  else await run(root, ['config', '--local', '--unset', 'claudeweb.pipeline']);
}

// --- Mutations -------------------------------------------------------------------

const BRANCH_RE = /^(?!-)(?!.*\.\.)(?!.*\/\/)[\w./-]+(?<!\.lock)(?<![./])$/;
function assertName(name: string, what = 'branch') {
  if (!BRANCH_RE.test(name)) throw new Error(`Invalid ${what} name: ${name}`);
}
function assertRef(ref: string) {
  if (!ref || ref.startsWith('-') || /[\s~^:?*[\\]/.test(ref.replace(/\^$/, ''))) throw new Error(`Invalid ref: ${ref}`);
}
function assertPaths(paths: string[]) {
  if (!Array.isArray(paths) || !paths.length) throw new Error('No files given');
}

export interface Step {
  label: string;
  args: string[];
  input?: string;
  env?: Record<string, string>;
  program?: string;
  timeoutMs?: number;
  allowFail?: boolean; // e.g. deleting a remote branch that is already gone
  /** Not a command: some work done in-process (e.g. editing a version file). */
  fn?: () => Promise<void> | void;
}

/** Run steps in order, stopping at the first failure. */
export async function recipe(root: string, steps: Step[]) {
  const done: string[] = [];
  for (const s of steps) {
    if (s.fn) {
      try {
        await s.fn();
      } catch (e: any) {
        const err: any = new Error(e?.message ?? String(e));
        err.failedStep = s.label;
        err.completed = done;
        throw err;
      }
      done.push(s.label);
      continue;
    }
    const r = await run(root, s.args, s.label, { input: s.input, env: s.env, program: s.program, timeoutMs: s.timeoutMs });
    if (r.code !== 0 && !s.allowFail) {
      const err = new GitError(r, s.args);
      (err as any).failedStep = s.label;
      (err as any).completed = done;
      throw err;
    }
    done.push(s.label);
  }
  return { completed: done };
}

async function currentBranch(root: string) {
  const r = await raw(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  return r.code === 0 ? r.stdout.trim() : null;
}
async function hasRemote(root: string, remote = 'origin') {
  return (await remotes(root)).includes(remote);
}
async function remoteBranchExists(root: string, name: string, remote = 'origin') {
  return (await raw(root, ['rev-parse', '-q', '--verify', `refs/remotes/${remote}/${name}`])).code === 0;
}

export type GitOp = { op: string; [k: string]: any };

export async function perform(root: string, a: GitOp): Promise<any> {
  switch (a.op) {
    // Files
    case 'stage':
      assertPaths(a.paths);
      return must(root, ['add', '-A', '--', ...a.paths]);
    case 'stageAll':
      return must(root, ['add', '-A']);
    case 'unstage':
      assertPaths(a.paths);
      return (await raw(root, ['rev-parse', '-q', '--verify', 'HEAD'])).code === 0
        ? must(root, ['restore', '--staged', '--', ...a.paths])
        : must(root, ['rm', '--cached', '-r', '-q', '--', ...a.paths]);
    case 'unstageAll':
      return must(root, ['reset', '-q']);
    case 'discard': {
      // Tracked files: restore from index; untracked: delete.
      assertPaths(a.paths);
      const st = await status(root);
      const untracked = a.paths.filter((p: string) => st.files.find((f) => f.path === p)?.untracked);
      const tracked = a.paths.filter((p: string) => !untracked.includes(p));
      if (tracked.length) await must(root, ['restore', '--worktree', '--', ...tracked]);
      if (untracked.length) await must(root, ['clean', '-f', '-q', '--', ...untracked]);
      return;
    }
    case 'stageHunk':
      // a.patch is a minimal unified diff for one hunk.
      return must(root, ['apply', '--cached', '--whitespace=nowarn', '-'], `Stage hunk in ${a.path}`, { input: a.patch });
    case 'unstageHunk':
      return must(root, ['apply', '--cached', '--reverse', '--whitespace=nowarn', '-'], `Unstage hunk in ${a.path}`, { input: a.patch });
    case 'commit': {
      const msg = String(a.message ?? '').trim();
      if (!msg && !a.amend) throw new Error('Commit message is empty');
      const args = ['commit', '--cleanup=strip'];
      if (a.amend) args.push('--amend');
      if (a.all) args.push('-a');
      if (msg) args.push('-F', '-');
      else args.push('--no-edit');
      return must(root, args, undefined, { input: msg || undefined });
    }

    // Remote
    case 'fetch':
      return must(root, ['fetch', '--all', '--prune', '--tags']);
    case 'pull': {
      const args = ['pull'];
      if (a.ffOnly) args.push('--ff-only');
      return must(root, args);
    }
    case 'push': {
      const branch = a.branch ?? (await currentBranch(root));
      if (!branch) throw new Error('Not on a branch');
      const st = await status(root);
      const args = ['push'];
      if (a.forceWithLease) args.push('--force-with-lease');
      if (a.followTags) args.push('--follow-tags');
      if (branch === st.branch && !st.upstream) args.push('-u');
      args.push(a.remote ?? 'origin', branch);
      return must(root, args);
    }

    // Branches
    case 'checkout': {
      assertRef(a.branch);
      if (a.remote) {
        // origin/foo → local foo tracking it
        const local = a.branch.replace(/^[^/]+\//, '');
        const exists = (await raw(root, ['rev-parse', '-q', '--verify', `refs/heads/${local}`])).code === 0;
        return must(root, exists ? ['switch', local] : ['switch', '--track', a.branch]);
      }
      return must(root, ['switch', a.branch]);
    }
    case 'createBranch': {
      assertName(a.name);
      if (a.from) assertRef(a.from);
      // checkout: false makes the branch without switching to it
      const args = a.checkout === false ? ['branch', a.name] : ['switch', '-c', a.name];
      if (a.from) args.push(a.from);
      if (a.from?.includes('/') && !a.track) args.push('--no-track');
      return must(root, args, `New branch ${a.name}`);
    }
    case 'deleteBranch': {
      assertRef(a.name);
      const steps: Step[] = [{ label: `Delete local ${a.name}`, args: ['branch', a.force ? '-D' : '-d', a.name] }];
      if (a.remote && (await remoteBranchExists(root, a.name))) steps.push({ label: `Delete origin/${a.name}`, args: ['push', 'origin', '--delete', a.name] });
      return recipe(root, steps);
    }
    case 'renameBranch':
      assertRef(a.from);
      assertName(a.to);
      return must(root, ['branch', '-m', a.from, a.to]);
    case 'merge': {
      assertRef(a.branch);
      const args = ['merge'];
      if (a.mode === 'ff-only') args.push('--ff-only');
      else if (a.mode === 'no-ff') args.push('--no-ff');
      else if (a.mode === 'squash') args.push('--squash');
      if (a.message && a.mode !== 'squash') args.push('-m', a.message);
      args.push(a.branch);
      return must(root, args);
    }
    case 'abortMerge':
      return must(root, ['merge', '--abort']);
    case 'tag': {
      assertName(a.name, 'tag');
      const args = ['tag', '-a', a.name, '-m', a.message || a.name];
      if (a.ref) {
        assertRef(a.ref);
        args.push(a.ref);
      }
      const steps: Step[] = [{ label: `Tag ${a.name}`, args }];
      if (a.push) steps.push({ label: `Push tag ${a.name}`, args: ['push', 'origin', a.name] });
      return recipe(root, steps);
    }

    // Commits
    case 'revert':
      assertRef(a.sha);
      return must(root, ['revert', '--no-edit', a.sha]);
    case 'cherryPick':
      assertRef(a.sha);
      return must(root, ['cherry-pick', a.sha]);
    case 'resetTo': {
      assertRef(a.sha);
      const mode = ['soft', 'mixed', 'hard'].includes(a.mode) ? a.mode : 'mixed';
      return must(root, ['reset', `--${mode}`, a.sha]);
    }

    // Stash
    case 'stash':
      return must(root, ['stash', 'push', '--include-untracked', ...(a.message ? ['-m', a.message] : [])]);
    case 'stashPop':
      return must(root, ['stash', 'pop']);

    // --- In-progress operations & conflicts ---------------------------------------
    case 'writeFile': {
      // Save a conflict-resolved file (only inside the repository).
      const full = path.resolve(root, String(a.path));
      const realRoot = realpathSync(root);
      const parent = realpathSync(path.dirname(full));
      if (!(parent + path.sep).startsWith(realRoot + path.sep) && parent !== realRoot) throw new Error('Path is outside the repository');
      writeFileSync(full, String(a.content));
      if (a.stage) await must(root, ['add', '--', a.path]);
      return;
    }
    case 'takeSide': {
      assertPaths(a.paths);
      const side = a.side === 'theirs' ? '--theirs' : '--ours';
      return recipe(root, [
        { label: `Take ${a.side}`, args: ['checkout', side, '--', ...a.paths] },
        { label: 'Mark resolved', args: ['add', '--', ...a.paths] },
      ]);
    }
    case 'continue': {
      const op = (await status(root)).operation;
      const env = { GIT_EDITOR: 'true' };
      if (op === 'merge') return must(root, ['commit', '--no-edit'], 'Conclude merge');
      if (op === 'rebase') return must(root, ['rebase', '--continue'], 'Continue rebase', { env });
      if (op === 'cherry-pick') return must(root, ['cherry-pick', '--continue'], 'Continue cherry-pick', { env });
      if (op === 'revert') return must(root, ['revert', '--continue'], 'Continue revert', { env });
      throw new Error('Nothing in progress');
    }
    case 'abort': {
      const op = (await status(root)).operation;
      if (!op) throw new Error('Nothing in progress');
      return must(root, [op, '--abort'], `Abort ${op}`);
    }
    case 'skip':
      return must(root, ['rebase', '--skip'], 'Skip commit', { env: { GIT_EDITOR: 'true' } });

    // --- Rebase ---------------------------------------------------------------------
    case 'rebase':
      assertRef(a.onto);
      return must(root, ['rebase', '--autostash', a.onto], `Rebase onto ${a.onto}`);
    case 'interactiveRebase':
      return interactiveRebase(root, a);

    // --- Versions ----------------------------------------------------------------------
    case 'release':
      return release(root, a);

    // --- Workflow recipes (see docs/git-workflow.md style) -----------------------
    case 'land':
      return land(root, a);
    case 'promote':
      return promote(root, a);
    case 'startBranch': {
      // Feature from the first pipeline branch (dev), hotfix from the last (main).
      assertName(a.name);
      assertRef(a.base);
      const remote = await hasRemote(root);
      const steps: Step[] = [];
      if (remote) steps.push({ label: 'Fetch origin', args: ['fetch', 'origin', '--prune'] });
      const base = a.fromRemote && remote && (await remoteBranchExists(root, a.base)) ? `origin/${a.base}` : a.base;
      if (!a.fromRemote && remote && (await remoteBranchExists(root, a.base))) {
        steps.push({ label: `Switch to ${a.base}`, args: ['switch', a.base] });
        steps.push({ label: `Update ${a.base}`, args: ['pull', '--ff-only', 'origin', a.base] });
      }
      steps.push({ label: `Create ${a.name} from ${base}`, args: ['switch', '-c', a.name, ...(a.fromRemote ? [base, '--no-track'] : [a.base])] });
      return recipe(root, steps);
    }
    case 'backMerge': {
      // Merge the production branch back into dev after a hotfix.
      assertRef(a.from);
      assertRef(a.into);
      const remote = await hasRemote(root);
      const orig = await currentBranch(root);
      const steps: Step[] = [{ label: `Switch to ${a.into}`, args: ['switch', a.into] }];
      if (remote) steps.push({ label: `Pull ${a.into}`, args: ['pull', '--ff-only', 'origin', a.into] });
      steps.push({ label: `Merge ${a.from} into ${a.into}`, args: ['merge', '--no-ff', '-m', `Merge ${a.from} into ${a.into}`, a.from] });
      if (remote && a.push !== false) steps.push({ label: `Push ${a.into}`, args: ['push', 'origin', a.into] });
      if (a.deleteBranch) {
        assertRef(a.deleteBranch);
        steps.push({ label: `Delete ${a.deleteBranch}`, args: ['branch', '-d', a.deleteBranch], allowFail: true });
        if (remote && (await remoteBranchExists(root, a.deleteBranch)))
          steps.push({ label: `Delete origin/${a.deleteBranch}`, args: ['push', 'origin', '--delete', a.deleteBranch], allowFail: true });
      }
      if (orig && orig !== a.into && orig !== a.deleteBranch) steps.push({ label: `Back to ${orig}`, args: ['switch', orig], allowFail: true });
      return recipe(root, steps);
    }
    default:
      throw new Error(`Unknown git operation: ${a.op}`);
  }
}

/** Land a feature branch on the integration branch: squash (default) or --no-ff merge. */
async function land(root: string, a: any) {
  assertRef(a.branch);
  assertRef(a.into);
  const msg = String(a.message ?? '').trim();
  if (!msg) throw new Error('A commit message is required');
  const remote = await hasRemote(root);
  const steps: Step[] = [{ label: `Switch to ${a.into}`, args: ['switch', a.into] }];
  if (remote && (await remoteBranchExists(root, a.into))) steps.push({ label: `Pull ${a.into}`, args: ['pull', '--ff-only', 'origin', a.into] });
  if (a.mode === 'merge') {
    steps.push({ label: `Merge ${a.branch} (--no-ff)`, args: ['merge', '--no-ff', '-m', msg, a.branch] });
  } else {
    steps.push({ label: `Squash ${a.branch}`, args: ['merge', '--squash', a.branch] });
    steps.push({ label: 'Commit', args: ['commit', '--cleanup=strip', '-F', '-'], input: msg });
  }
  if (remote && a.push !== false) steps.push({ label: `Push ${a.into}`, args: ['push', 'origin', a.into] });
  if (a.deleteBranch) {
    // Squash doesn't record the branch as merged, so -d would refuse.
    steps.push({ label: `Delete ${a.branch}`, args: ['branch', a.mode === 'merge' ? '-d' : '-D', a.branch] });
    if (remote && (await remoteBranchExists(root, a.branch)))
      steps.push({ label: `Delete origin/${a.branch}`, args: ['push', 'origin', '--delete', a.branch], allowFail: true });
  }
  return recipe(root, steps);
}

/** Fast-forward `to` onto `from`, push it, and return to where you were. */
async function promote(root: string, a: any) {
  assertRef(a.from);
  assertRef(a.to);
  const remote = await hasRemote(root);
  const orig = await currentBranch(root);
  const steps: Step[] = [];
  if (remote) steps.push({ label: 'Fetch origin', args: ['fetch', 'origin', '--prune', '--tags'] });
  steps.push({ label: `Switch to ${a.to}`, args: ['switch', a.to] });
  if (remote && (await remoteBranchExists(root, a.to))) steps.push({ label: `Sync ${a.to} with origin`, args: ['merge', '--ff-only', `origin/${a.to}`] });
  steps.push({ label: `Fast-forward ${a.to} to ${a.from}`, args: ['merge', '--ff-only', a.from] });
  if (remote && a.push !== false) steps.push({ label: `Push ${a.to}`, args: ['push', 'origin', a.to] });
  const back = a.returnTo ?? orig;
  if (back && back !== a.to) steps.push({ label: `Back to ${back}`, args: ['switch', back] });
  try {
    return await recipe(root, steps);
  } catch (err) {
    // Don't leave the user stranded on the target branch.
    if (back && back !== a.to && (await currentBranch(root)) !== back) await run(root, ['switch', back], `Back to ${back}`);
    throw err;
  }
}

// --- Commit message suggestion --------------------------------------------------

export async function suggestCommitMessage(root: string, model = 'haiku'): Promise<string> {
  const staged = await read(root, ['diff', '--cached', '--stat', '--patch', '--no-color', '-M']);
  if (!staged.trim()) throw new Error('Nothing staged');
  const recent = await read(root, ['log', '--format=%s', '-n', '15']).catch(() => '');
  const diff = staged.length > 60000 ? staged.slice(0, 60000) + '\n[diff truncated]' : staged;
  const prompt = `Write a git commit message for the staged changes below.
Use Conventional Commits (feat, fix, refactor, chore, docs, test, perf), matching the style of the recent commits if they use it.
First line: under 72 characters, imperative mood. Add a short body only if the change needs explaining.
Reply with the commit message only — no code fences, no commentary.

Recent commits:
${recent}

Staged diff:
${diff}`;
  let text = '';
  for await (const m of query({
    prompt,
    options: { model, pathToClaudeCodeExecutable: claudeExecutable(), tools: [], maxTurns: 1, persistSession: false, settingSources: [], cwd: root, thinking: { type: 'disabled' } },
  })) {
    if (m.type === 'assistant') for (const c of (m as any).message.content) if (c.type === 'text') text += c.text;
  }
  return text.replace(/^```\w*\n?|```$/g, '').trim();
}


// --- Interactive rebase ----------------------------------------------------------

const REBASE_ACTIONS = new Set(['pick', 'reword', 'squash', 'fixup', 'drop']);

/** Commits from `base` (exclusive) to HEAD, oldest first, with whether each is already pushed. */
export async function rebasePlan(root: string, base: string | null) {
  if (base) assertRef(base);
  const commits = await log(root, { range: base ? `${base}..HEAD` : 'HEAD', limit: 200 });
  const upstream = (await raw(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).stdout.trim();
  const unpushed = new Set(upstream ? (await read(root, ['rev-list', '@{u}..HEAD'])).split('\n').filter(Boolean) : commits.map((c) => c.sha));
  return {
    upstream: upstream || null,
    commits: commits.reverse().map((c) => ({ ...c, pushed: !unpushed.has(c.sha), merge: c.parents.length > 1 })),
  };
}

async function interactiveRebase(root: string, a: any) {
  const todo: { action: string; sha: string; message?: string }[] = a.todo ?? [];
  if (!todo.length) throw new Error('Nothing to rebase');
  if (a.base) assertRef(a.base);
  const dir = mkdtempSync(path.join(tmpdir(), 'claudeweb-rebase-'));
  try {
    const lines: string[] = [];
    todo.forEach((t, i) => {
      if (!REBASE_ACTIONS.has(t.action)) throw new Error(`Bad action ${t.action}`);
      if (!/^[0-9a-f]{7,40}$/.test(t.sha)) throw new Error(`Bad sha ${t.sha}`);
      if (i === 0 && (t.action === 'squash' || t.action === 'fixup')) throw new Error('The first commit cannot be squashed or fixed up (nothing before it)');
      if (t.action === 'reword') {
        // Reword without an editor: pick, then amend the message from a file.
        const msgFile = path.join(dir, `msg-${i}.txt`);
        writeFileSync(msgFile, String(t.message ?? '').trim() + '\n');
        lines.push(`pick ${t.sha}`, `exec git commit --amend --only --no-verify -F '${msgFile}'`);
      } else lines.push(`${t.action} ${t.sha}`);
    });
    const todoFile = path.join(dir, 'todo');
    writeFileSync(todoFile, lines.join('\n') + '\n');
    return await must(root, ['rebase', '-i', '--autostash', a.base ?? '--root'], 'Interactive rebase', {
      // git opens the todo list in GIT_SEQUENCE_EDITOR: ours just copies the prepared list in.
      env: { GIT_SEQUENCE_EDITOR: `cp '${todoFile}'`, GIT_EDITOR: 'true' },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- Version files & release ------------------------------------------------------

const VERSION_FILES = ['version.json', 'package.json'];
const VERSION_RE = /("version"\s*:\s*")([^"]*)(")/;

export function versionInfo(root: string) {
  return VERSION_FILES.filter((f) => existsSync(path.join(root, f)))
    .map((f) => ({ path: f, version: readFileSync(path.join(root, f), 'utf8').match(VERSION_RE)?.[2] ?? null }))
    .filter((f) => f.version !== null);
}

/** Bump version file(s) → commit → annotated tag → push branch with --follow-tags. */
async function release(root: string, a: any) {
  assertName(a.name, 'tag');
  const version = String(a.name).replace(/^v/, '');
  const bump: string[] = (a.bump ?? []).filter((f: string) => VERSION_FILES.includes(f));
  const branch = await currentBranch(root);
  const steps: Step[] = [];
  if (bump.length) {
    if ((await status(root)).files.some((f) => f.staged)) throw new Error('Unstage your staged changes first: the version bump must be its own commit');
    steps.push({
      label: `Set version ${version} in ${bump.join(', ')}`,
      args: [],
      fn: () => {
        for (const f of bump) {
          const p = path.join(root, f);
          const text = readFileSync(p, 'utf8');
          if (!VERSION_RE.test(text)) throw new Error(`No "version" field in ${f}`);
          writeFileSync(p, text.replace(VERSION_RE, `$1${version}$3`));
        }
      },
    });
    steps.push({ label: 'Stage version files', args: ['add', '--', ...bump] });
    steps.push({ label: 'Commit bump', args: ['commit', '-m', `Bump version to ${version}`] });
  }
  steps.push({ label: `Tag ${a.name}`, args: ['tag', '-a', a.name, '-m', a.message || a.name, ...(a.ref ? [a.ref] : [])] });
  if (a.push && (await hasRemote(root))) {
    if (bump.length && branch) steps.push({ label: `Push ${branch} with tags`, args: ['push', 'origin', branch, '--follow-tags'] });
    else steps.push({ label: `Push tag ${a.name}`, args: ['push', 'origin', a.name] });
  }
  return recipe(root, steps);
}
