import express from 'express';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { listSessions } from '@anthropic-ai/claude-agent-sdk';
import { SessionManager } from './sessions.js';
import * as git from './git.js';
import { describeTaskSettings, ensureTask, listTasks, saveTaskSettings, serverTurns, setTaskStopped, taskStopped, validTaskName } from './tasks.js';
import { listPages, renderPage, findPage } from './pages.js';
import { taskExchanges, taskUsage } from './exchanges.js';
import { WEB_DIR } from './paths.js';
import { allStores, storeFor } from './comments.js';
import { listMessages, markDelivered as markMessagesDelivered, pendingFor } from './taskmail.js';
import { watch, type FSWatcher } from 'node:fs';
import * as ext from './extensions.js';
import { listFiles, readProjectFile } from './files.js';

const PORT = Number(process.env.PORT ?? 4317);
// Bound to localhost by default: this server can run arbitrary tools on your machine.
const HOST = process.env.HOST ?? '127.0.0.1';

const app = express();
app.use(express.json({ limit: '50mb' }));
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 100 * 1024 * 1024 });
const manager = new SessionManager();
// Resume the sessions of the previous run; connections wait for this (see 'connection').
const restored = manager.restore().catch((err) => console.error('Restoring sessions failed:', err));

const expand = (p: string) => (p.startsWith('~') ? path.join(homedir(), p.slice(1)) : p);

// --- REST helpers -----------------------------------------------------------

app.get('/api/history', async (req, res) => {
  try {
    const dir = req.query.dir ? expand(String(req.query.dir)) : undefined;
    const sessions = await listSessions({ dir, limit: 100 });
    res.json(sessions);
  } catch (err: any) {
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

// Tasks of a project (tasks/NAME/), for the New session dialog.
app.get('/api/tasks', (req, res) => {
  const dir = path.resolve(expand(String(req.query.dir || '~')));
  const task = req.query.task ? String(req.query.task) : null;
  res.json({ dir, defaultMode: ext.defaultPermissionMode(dir), tasks: isDir(dir) ? listTasks(dir) : [], settings: isDir(dir) && task && validTaskName(task) ? describeTaskSettings(dir, task) : null });
});

// Folder browser for the picker: lists subdirectories of one directory.
app.get('/api/browse', (req, res) => {
  const target = path.resolve(expand(String(req.query.path || '~')));
  const showHidden = req.query.hidden === '1';
  try {
    const entries = readdirSync(target, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(target, e.name)))) && (showHidden || !e.name.startsWith('.')))
      .map((e) => {
        const full = path.join(target, e.name);
        return { name: e.name, path: full, git: existsSync(path.join(full, '.git')) };
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const parent = path.dirname(target);
    res.json({
      path: target,
      home: homedir(),
      parent: parent === target ? null : parent,
      git: existsSync(path.join(target, '.git')),
      entries,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.code === 'ENOENT' ? `No such folder: ${target}` : String(err?.message ?? err), path: target });
  }
});

// Native OS folder dialog. The server runs on the user's machine, so it can open one
// and hand back a real absolute path (which a browser's own picker never exposes).
function hasCmd(cmd: string) {
  return spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
}

function nativeDialogCommand(start: string, title: string): [string, string[]] | null {
  if (process.platform === 'darwin') {
    const script = `POSIX path of (choose folder with prompt ${JSON.stringify(title)} default location (POSIX file ${JSON.stringify(start)}))`;
    return ['osascript', ['-e', script]];
  }
  if (process.platform === 'win32') {
    const ps = `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${title}'; $d.SelectedPath = '${start.replace(/'/g, "''")}'; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath } else { exit 1 }`;
    return ['powershell', ['-NoProfile', '-Command', ps]];
  }
  const kde = (process.env.XDG_CURRENT_DESKTOP ?? '').toUpperCase().includes('KDE');
  const kdialog: [string, string[]] = ['kdialog', ['--title', title, '--getexistingdirectory', start]];
  const zenity: [string, string[]] = ['zenity', ['--file-selection', '--directory', `--title=${title}`, `--filename=${start.replace(/\/?$/, '/')}`]];
  const order = kde ? [kdialog, zenity] : [zenity, kdialog];
  return order.find(([cmd]) => hasCmd(cmd)) ?? null;
}

let dialogOpen = false;
app.post('/api/pick-folder', (req, res) => {
  const start = path.resolve(expand(String(req.body?.start || '~')));
  const dialog = nativeDialogCommand(isDir(start) ? start : homedir(), 'Choose working directory for Claude');
  if (!dialog) return res.status(501).json({ error: 'No native folder dialog available (install zenity or kdialog).' });
  if (dialogOpen) return res.status(409).json({ error: 'A folder dialog is already open.' });
  dialogOpen = true;
  const child = spawn(dialog[0], dialog[1], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.on('error', (err) => {
    dialogOpen = false;
    res.status(500).json({ error: String(err.message) });
  });
  child.on('close', (code) => {
    dialogOpen = false;
    if (res.headersSent) return;
    const picked = out.trim().replace(/\/$/, '') || '/';
    if (code !== 0 || !out.trim()) return res.json({ cancelled: true });
    res.json({ path: picked });
  });
});

function isDir(p: string) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// --- WebSocket protocol -----------------------------------------------------

const send = (ws: WebSocket, msg: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
const broadcast = (msg: unknown) => {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(data);
};

manager.on('meta', (meta) => broadcast({ t: 'meta', meta }));
manager.on('removed', (id) => broadcast({ t: 'removed', id }));
manager.on('order', (order) => broadcast({ t: 'order', order }));
manager.on('changed', (id) => broadcast({ t: 'changed', id }));
git.gitEvents.on('log', (entry) => broadcast({ t: 'gitLog', entry }));
// Security-key prompts currently waiting, so a browser that connects (or reloads) mid-push sees them.
const activePrompts = new Map<number, unknown>();
git.gitEvents.on('prompt', (p) => {
  activePrompts.set(p.logId, p);
  broadcast({ t: 'gitPrompt', prompt: p });
});
git.gitEvents.on('promptDone', (p) => {
  activePrompts.delete(p.logId);
  broadcast({ t: 'gitPromptDone', logId: p.logId });
});
console.log(git.ASKPASS ? `git: prompts (security-key PIN, passphrases) go to ${git.ASKPASS}` : 'git: no askpass program found; prompts will fail');

// Mutating git operations run one at a time per repository.
const repoQueues = new Map<string, Promise<unknown>>();
function serial<T>(root: string, fn: () => Promise<T>): Promise<T> {
  const prev = repoQueues.get(root) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  repoQueues.set(root, next);
  return next;
}

/** Changes tab: everything that differs from where the session started (or from HEAD). */
async function sessionChanges(cwd: string, gitBase: string | null, mode: string, resetAt: number | null = null) {
  const root = await git.repoRoot(cwd);
  if (!root) return { notRepo: true };
  const head = await git.resolveCommit(root, 'HEAD');
  const sessionBase = await git.resolveCommit(root, gitBase);
  const base = mode === 'uncommitted' ? head : sessionBase ?? head;
  const files = await git.changedFiles(root, base, { snapshot: !!resetAt && mode !== 'uncommitted' });
  const commits = sessionBase && head && sessionBase !== head ? (await git.log(root, { range: `${sessionBase}..HEAD`, limit: 50 })).length : 0;
  return { root, base, mode: mode === 'uncommitted' ? 'uncommitted' : 'session', sessionBase, resetAt, head, commitsSinceStart: commits, files };
}

// --- Pages: live reload by watching tasks/ of each project that has a viewer ----------

const pageWatchers = new Map<string, FSWatcher>();
function watchPages(project: string) {
  if (pageWatchers.has(project)) return;
  const dir = path.join(project, 'tasks');
  if (!isDir(dir)) return;
  let timer: NodeJS.Timeout | null = null;
  const changed = new Set<string>();
  try {
    const w = watch(dir, { recursive: true }, (_ev, file) => {
      // tasks/TASK/pages/NAME/FILE; numbers.json is written by the renderer itself
      const m = String(file ?? '').match(/^[^/]+\/pages\/([^/]+)\/(.+)$/);
      if (!m || m[2] === 'numbers.json' || m[2].endsWith('.tmp')) return;
      changed.add(m[1]);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        broadcast({ t: 'pagesChanged', cwd: project, names: [...changed] });
        changed.clear();
      }, 150);
    });
    w.on('error', () => pageWatchers.delete(project));
    pageWatchers.set(project, w);
  } catch {}
}

// --- Comments: push changes to the browsers, and hand ready comments to the task's session ---

const watchedStores = new Set<string>();
function commentStore(project: string) {
  const store = storeFor(project);
  if (!watchedStores.has(project)) {
    watchedStores.add(project);
    store.on('changed', (page: string) => broadcast({ t: 'comments', cwd: project, page, ...store.payload(page) }));
  }
  return store;
}

// --- The tasks of a project at a glance (claus's index page) --------------------------

/** The newest file under tasks/TASK/ (not usage.json), as claus's "Last change" reads it. */
function newestFile(project: string, dir: string): { at: number; what: string } {
  let best = { at: 0, what: '' };
  const walk = (d: string) => {
    let es;
    try {
      es = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (!(e.name === 'usage.json' && d === dir))
        try {
          const m = statSync(f).mtimeMs;
          if (m > best.at) best = { at: m, what: path.relative(project, f) };
        } catch {}
    }
  };
  walk(dir);
  return best;
}

function tasksOverview(project: string) {
  const store = commentStore(project);
  const pages = listPages(project);
  const asked = pendingFor(project);
  const messages = listMessages(project);
  return listTasks(project).map((t) => {
    const open = [...manager.sessions.values()].filter((x) => x.meta.task === t.name && x.meta.cwd === project && x.meta.status !== 'closed' && x.meta.status !== 'error');
    const sess = open[open.length - 1]?.meta;
    let last = newestFile(project, path.join(project, 'tasks', t.name));
    const mine = pages.filter((p) => p.task === t.name);
    const pageRows = mine.map((p) => {
      const docs = store.docs(p.name);
      for (const d of docs) {
        const at = d.kind === 'comment' ? d.updatedAt : d.createdAt;
        if (at > last.at) last = { at, what: `a comment or an answer on the page ${p.name}` };
      }
      const open = store.unanswered(p.name);
      const sy = store.sync(p.name);
      return {
        name: p.name,
        title: p.title,
        waiting: open.filter((c) => c.releasedAt).length,
        held: open.filter((c) => !c.releasedAt).length,
        refresh: !!sy.refreshRequestedAt,
        manual: sy.mode === 'manual',
      };
    });
    return {
      name: t.name,
      description: t.description,
      stopped: t.stopped,
      session: sess ? { id: sess.id, status: sess.status, lastActivity: sess.lastActivity, sdkSessionId: sess.sdkSessionId } : null,
      // waiting for the task: questions to it, and answers to its questions, not yet handed over
      questions: asked.filter((m) => (m.to === t.name && !m.deliveredAt) || (m.from === t.name && m.reply && !m.reply.deliveredAt)).length,
      // the conversation with other tasks, newest first (claus shows them on the task's first page)
      messages: messages
        .filter((m) => m.to === t.name || m.from === t.name)
        .slice(-20)
        .reverse()
        .map((m) => ({ id: m.id, from: m.from, to: m.to, text: m.text, at: m.createdAt, delivered: !!m.deliveredAt, reply: m.reply ? { text: m.reply.text, at: m.reply.at } : null })),
      pages: pageRows,
      changedAt: last.at,
      changedWhat: last.what,
      usage: taskUsage(project, t.name),
    };
  });
}

const DELIVERY_EVERY_MS = 3000;
const starting = new Set<string>(); // project\ntask with a session being started

/** The open session of a task, or start one (claus runs a turn of the task instead), unless server-turns is false. */
function taskSession(project: string, task: string) {
  const s = [...manager.sessions.values()].find((x) => x.meta.task === task && x.meta.cwd === project && x.meta.status !== 'closed' && x.meta.status !== 'error');
  if (s) return s;
  if (!serverTurns(project, task)) return null;
  const key = `${project}\n${task}`;
  if (!starting.has(key)) {
    starting.add(key);
    manager
      .create({ cwd: project, task, permissionMode: 'acceptEdits' })
      .catch((err) => console.error(`Could not start a session for task ${task}:`, err))
      .finally(() => starting.delete(key));
  }
  return null;
}

interface Delivery {
  parts: string[];
  commit: () => void; // mark everything in it as delivered
}

setInterval(() => {
  const projects = new Set<string>();
  for (const s of manager.sessions.values()) if (s.meta.task) projects.add(s.meta.cwd);
  for (const st of allStores()) projects.add(st.project);

  for (const project of projects) {
    const store = commentStore(project);
    const pages = listPages(project);
    const taskOf = (page: string) => pages.find((p) => p.name === page)?.task;
    const out = new Map<string, Delivery[]>(); // task -> what to tell its session
    const add = (task: string | undefined, d: Delivery) => task && out.set(task, [...(out.get(task) ?? []), d]);

    // Comments that are ready, per task.
    const byTask = new Map<string, { ids: string[]; pages: Set<string> }>();
    for (const c of store.waiting()) {
      if (c.deliveredAt) continue;
      const task = taskOf(c.page);
      if (!task) continue;
      const e = byTask.get(task) ?? { ids: [], pages: new Set() };
      e.ids.push(c.id);
      e.pages.add(c.page);
      byTask.set(task, e);
    }
    for (const [task, { ids, pages: on }] of byTask)
      add(task, {
        parts: [`${ids.length} comment${ids.length === 1 ? '' : 's'} wait on ${[...on].join(', ')}. Read them with the comments tool and answer them all in one round with the answer tool.`],
        commit: () => store.markDelivered(ids),
      });

    // Refresh requests.
    for (const p of pages) {
      const sy = store.sync(p.name);
      if (!sy.refreshRequestedAt || sy.refreshDeliveredAt) continue;
      add(p.task, {
        parts: [`The user asks for a refresh of the page ${p.name}. Follow the rules under "Refresh".`],
        commit: () => {
          sy.refreshDeliveredAt = Date.now();
          store.save();
        },
      });
    }

    // Questions between tasks, and their answers.
    for (const m of pendingFor(project)) {
      if (!m.deliveredAt)
        add(m.to, {
          parts: [
            `[Question from task ${m.from}, id ${m.id}] ${m.text}\n\nAnswer from what your task knows: read tasks/${m.to}/README.md and conversation.md first if you have not. Then answer with the tool reply_to_task (id ${m.id}).`,
          ],
          commit: () => markMessagesDelivered(project, [{ id: m.id, reply: false }]),
        });
      else if (m.reply && !m.reply.deliveredAt)
        add(m.from, {
          parts: [`[Answer from task ${m.to} to your question ${m.id}: "${m.text.slice(0, 120)}"] ${m.reply.text}`],
          commit: () => markMessagesDelivered(project, [{ id: m.id, reply: true }]),
        });
    }

    for (const [task, ds] of out) {
      // A stopped task gets nothing by itself (as in claus): what waits stays waiting until it is started.
      if (taskStopped(project, task)) continue;
      const session = taskSession(project, task);
      // Wait until the session is free, so everything goes as one round.
      if (!session || session.meta.status !== 'idle') continue;
      for (const d of ds) d.commit();
      session.send(`[Pages] ${ds.flatMap((d) => d.parts).join('\n\n')}`);
    }
  }
}, DELIVERY_EVERY_MS);

async function gitRequest(cwd: string, msg: any) {
  const root = await git.repoRoot(cwd);
  if (!root) return { notRepo: true, cwd };
  switch (msg.q) {
    case 'overview': {
      const [status, branches, remotes, tags] = await Promise.all([git.status(root), git.branches(root), git.remotes(root), git.tags(root)]);
      return { root, status, branches, remotes, tags, pipeline: await git.pipeline(root, branches) };
    }
    case 'log':
      return git.log(root, { all: msg.all, ref: msg.ref, limit: msg.limit, skip: msg.skip, range: msg.range });
    case 'commit':
      return git.commitDetail(root, String(msg.sha));
    case 'file':
      return git.fileVersions(root, String(msg.path), msg.mode, msg.sha, msg.oldPath);
    case 'setPipeline':
      return serial(root, () => git.setPipeline(root, msg.names ?? []));
    case 'rebasePlan':
      return git.rebasePlan(root, msg.base ?? null);
    case 'versionInfo':
      return git.versionInfo(root);
    case 'cancel':
      return { cancelled: git.cancel(Number(msg.logId)) };
    case 'suggest':
      return { message: await git.suggestCommitMessage(root, msg.model) };
    case 'op': {
      const result = await serial(root, () => git.perform(root, msg.action));
      return { ok: true, completed: (result as any)?.completed };
    }
  }
  throw new Error(`Unknown git request ${msg.q}`);
}
manager.on('event', (id, ev) => broadcast({ t: 'event', id, ev }));

// --- Skills & MCP servers of a session ------------------------------------------

async function extRequest(s: NonNullable<ReturnType<typeof manager.get>>, msg: any) {
  const cwd = s.meta.cwd;
  const root = await git.repoRoot(cwd);
  // Skill files are read when a session starts or reloads skills: tell every session.
  const skillsChanged = async () => {
    await Promise.all([...manager.sessions.values()].map((x) => x.reloadSkills()));
    broadcast({ t: 'extChanged', what: 'skills' });
  };
  switch (msg.q) {
    case 'list': {
      const [commands, mcp] = await Promise.all([s.liveCommands(), s.liveMcp()]);
      return { cwd, root, running: !!commands, skills: ext.listSkills(cwd, root, commands), mcp: ext.listMcp(cwd, mcp) };
    }
    case 'commands':
      return { commands: (await s.liveCommands()) ?? [] };
    case 'skillState': {
      const note = ext.setSkillState(cwd, String(msg.name), msg.state, msg.scope === 'user' ? 'user' : 'local');
      await skillsChanged();
      return { note };
    }
    case 'skillCreate': {
      const file = ext.createSkill(cwd, root, { scope: msg.scope === 'user' ? 'user' : 'project', name: msg.name, description: msg.description, body: msg.body });
      await skillsChanged();
      return { file };
    }
    case 'skillRead':
      return ext.readSkill(cwd, root, String(msg.file));
    case 'skillSave':
      ext.saveSkill(cwd, root, String(msg.file), String(msg.content ?? ''));
      await skillsChanged();
      return { ok: true };
    case 'skillDelete': {
      const movedTo = ext.deleteSkill(cwd, root, String(msg.dir));
      await skillsChanged();
      return { movedTo };
    }
    case 'mcpToggle':
      await s.toggleMcp(String(msg.name), !!msg.enabled);
      return { ok: true };
    case 'mcpReconnect':
      await s.reconnectMcp(String(msg.name));
      return { ok: true };
    case 'mcpAdd': {
      const output = await ext.addMcp(cwd, msg.server);
      broadcast({ t: 'extChanged', what: 'mcp' });
      return { output, needsReload: true };
    }
    case 'mcpRemove': {
      const output = await ext.removeMcp(cwd, String(msg.name), String(msg.scope));
      broadcast({ t: 'extChanged', what: 'mcp' });
      return { output, needsReload: true };
    }
    case 'mcpApprove':
      ext.setMcpApproval(cwd, String(msg.name), !!msg.approve);
      broadcast({ t: 'extChanged', what: 'mcp' });
      return { needsReload: true };
    case 'reload':
      await s.reload('Skills & MCP');
      return { ok: true };
  }
  throw new Error(`Unknown request ${msg.q}`);
}

// --- CLI: `claus [dir]` opens a session from a terminal -------------------

// Where the browser UI was last opened from (the Vite dev server or this server), so
// the CLI can open the same one.
let uiUrl = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
wss.on('connection', (_ws, req) => {
  if (req.headers.host) uiUrl = `http://${req.headers.host}`;
});

// --- Local commands (bin/claus.mjs) ------------------------------------------
// Only for local tools: a web page could post here, so refuse browser origins.
// (A JSON body also needs a CORS preflight, which this server never grants.)
const localOnly = (req: express.Request, res: express.Response) => {
  if (req.headers.origin || !req.is('application/json')) {
    res.status(403).json({ error: 'Forbidden' });
    return false;
  }
  return true;
};
const projectDir = (req: express.Request, res: express.Response) => {
  const cwd = expand(String(req.body?.cwd ?? ''));
  if (path.isAbsolute(cwd) && existsSync(cwd) && statSync(cwd).isDirectory()) return cwd;
  res.status(400).json({ error: `Not a directory: ${cwd}` });
  return null;
};
const openTaskSession = (cwd: string, task: string) =>
  [...manager.sessions.values()].filter((x) => x.meta.task === task && x.meta.cwd === cwd && x.meta.status !== 'closed' && x.meta.status !== 'error').pop();

/** Opening a session of a stopped task starts it again (claus start NAME does the same). */
function startIfStopped(cwd: string, task: string) {
  if (!taskStopped(cwd, task)) return false;
  setTaskStopped(cwd, task, false);
  broadcast({ t: 'pagesChanged', cwd, names: [] });
  return true;
}

// claus [dir] [-t TASK] [--new]: as claus start, a task's open session is reused unless --new.
app.post('/api/open', async (req, res) => {
  if (!localOnly(req, res)) return;
  const cwd = projectDir(req, res);
  if (!cwd) return;
  const task = req.body.task ? String(req.body.task).trim() : '';
  if (task && !validTaskName(task)) return res.status(400).json({ error: `Task names are lower case letters, digits and dashes: ${task}` });
  try {
    const started = task ? startIfStopped(cwd, task) : false;
    const existing = task && !req.body.new ? openTaskSession(cwd, task) : undefined;
    const sess =
      existing ??
      (await manager.create({
        task: task || null,
        cwd,
        model: req.body.model || undefined,
        permissionMode: req.body.permissionMode || undefined, // as the CLI: settings, else auto
      }));
    if (existing && req.body.model && req.body.model !== existing.meta.model) await existing.setModel(String(req.body.model));
    if (req.body.prompt) sess.send(String(req.body.prompt), []);
    broadcast({ t: 'focus', id: sess.meta.id });
    const clients = [...wss.clients].filter((c) => c.readyState === WebSocket.OPEN).length;
    res.json({ id: sess.meta.id, title: sess.meta.title, reused: !!existing, started, clients, url: `${uiUrl}/?session=${encodeURIComponent(sess.meta.id)}` });
  } catch (err: any) {
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

// claus stop [dir]: close every session of the project (in it or below), as claus stop. The server keeps running.
app.post('/api/stop', (req, res) => {
  if (!localOnly(req, res)) return;
  const cwd = projectDir(req, res);
  if (!cwd) return;
  const inside = (d: string) => d === cwd || d.startsWith(cwd.endsWith(path.sep) ? cwd : cwd + path.sep);
  const closed = [...manager.sessions.values()]
    .filter((x) => inside(x.meta.cwd))
    .map((x) => ({ id: x.meta.id, title: x.meta.title, task: x.meta.task ?? null, cwd: x.meta.cwd, status: x.meta.status }));
  for (const c of closed) manager.remove(c.id);
  res.json({ closed });
});

// claus task NAME [--stop | --start] [dir]: make a task, or stop / start it (claus task).
app.post('/api/task', (req, res) => {
  if (!localOnly(req, res)) return;
  const cwd = projectDir(req, res);
  if (!cwd) return;
  const task = String(req.body?.task ?? '');
  if (!validTaskName(task)) return res.status(400).json({ error: `Task names are lower case letters, digits and dashes: ${task}` });
  const exists = listTasks(cwd).some((t) => t.name === task);
  try {
    if (typeof req.body.stopped === 'boolean') {
      if (!exists) return res.status(404).json({ error: `No task ${task} in ${cwd}. Tasks: ${listTasks(cwd).map((t) => t.name).join(', ') || 'none'}` });
      setTaskStopped(cwd, task, req.body.stopped);
      broadcast({ t: 'pagesChanged', cwd, names: [] });
    } else ensureTask(cwd, task);
    res.json({ task, dir: path.join(cwd, 'tasks', task), created: !exists, stopped: taskStopped(cwd, task) });
  } catch (err: any) {
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

// claus url: where the UI was last opened from.
app.get('/api/url', (_req, res) => res.json({ url: uiUrl }));

wss.on('connection', async (ws) => {
  // Sessions from the previous run are still being resumed right after a start:
  // wait for them, so the browser gets the full list and transcripts.
  await restored;
  send(ws, { t: 'sessions', sessions: manager.list() });
  for (const p of activePrompts.values()) send(ws, { t: 'gitPrompt', prompt: p });

  ws.on('message', async (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const s = msg.id ? manager.get(msg.id) : undefined;
    try {
      switch (msg.t) {
        case 'create': {
          const cwd = expand(String(msg.cwd || homedir()));
          if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
            return send(ws, { t: 'error', message: `Not a directory: ${cwd}` });
          }
          const task = msg.task ? String(msg.task).trim() : '';
          if (task && !validTaskName(task)) return send(ws, { t: 'error', message: `Task names are lower case letters, digits and dashes: ${task}` });
          if (task) startIfStopped(cwd, task);
          const sess = await manager.create({
            task: task || null,
            cwd,
            model: msg.model || undefined,
            permissionMode: msg.permissionMode || undefined,
            resume: msg.resume || undefined,
            title: msg.title,
          });
          send(ws, { t: 'created', id: sess.meta.id, reqId: msg.reqId });
          break;
        }
        case 'snapshot':
          if (s) send(ws, { t: 'snapshot', id: s.meta.id, events: s.events });
          break;
        case 'send':
          s?.send(String(msg.text ?? ''), Array.isArray(msg.images) ? msg.images : []);
          break;
        case 'fresh':
          s?.fresh(msg.clear ? 'cleared by you' : undefined, { clear: !!msg.clear });
          break;
        case 'taskSettings':
          if (s?.meta.task) send(ws, { t: 'taskSettings', id: s.meta.id, settings: describeTaskSettings(s.meta.cwd, s.meta.task) });
          break;
        case 'saveTaskSettings':
          if (s?.meta.task) {
            const values = msg.values ?? {};
            const settings = saveTaskSettings(s.meta.cwd, s.meta.task, msg.scope === 'project' ? 'project' : 'task', values);
            send(ws, { t: 'taskSettings', id: s.meta.id, settings });
            // The session model can change on the fly; the worker's needs a fresh session.
            const model = 'userModel' in values ? settings.values.userModel : null;
            if (msg.restart) {
              if (model) s.meta.model = model;
              s.fresh('task settings changed');
            } else if (model && model !== s.meta.model) await s.setModel(model);
          }
          break;
        case 'interrupt':
          await s?.interrupt();
          break;
        case 'permission':
          s?.resolvePermission(msg.requestId, msg.decision);
          break;
        case 'setMode':
          await s?.setPermissionMode(msg.mode);
          break;
        case 'setModel':
          await s?.setModel(msg.model);
          break;
        case 'setEffort':
          await s?.setEffort(msg.effort || null);
          break;
        case 'rename':
          if (s) {
            s.meta.title = String(msg.title);
            manager.emit('meta', s.meta);
          }
          break;
        case 'close':
          manager.remove(msg.id);
          break;
        case 'reorder':
          if (Array.isArray(msg.order)) manager.reorder(msg.order.map(String));
          break;
        case 'changes':
          if (s) send(ws, { t: 'changes', id: s.meta.id, ...(await sessionChanges(s.meta.cwd, s.meta.gitBase, msg.mode, s.meta.gitBaseResetAt ?? null)) });
          break;
        case 'resetChanges':
          // Count changes from now: snapshot the working tree and compare against that from here on
          if (s) {
            const root = await git.repoRoot(s.meta.cwd);
            if (!root) break;
            try {
              s.meta.gitBase = await git.snapshotWorktree(root, s.meta.id);
              s.meta.gitBaseResetAt = Date.now();
              s.emit('meta');
            } catch (e: any) {
              send(ws, { t: 'error', message: `Could not reset the changes: ${e.message}` });
            }
            send(ws, { t: 'changes', id: s.meta.id, ...(await sessionChanges(s.meta.cwd, s.meta.gitBase, 'session', s.meta.gitBaseResetAt ?? null)) });
          }
          break;
        case 'fileDiff':
          if (s) {
            const root = await git.repoRoot(s.meta.cwd);
            if (root) send(ws, { t: 'fileDiff', id: s.meta.id, key: msg.key, diff: await git.fileVersions(root, String(msg.path), 'base', msg.base ?? undefined, msg.oldPath) });
          }
          break;
        case 'files': {
          // Files tab: list the project, or read one file (request/response by reqId)
          if (!s) break;
          try {
            const data = msg.q === 'read' ? await readProjectFile(s.meta.cwd, String(msg.path)) : await listFiles(s.meta.cwd);
            send(ws, { t: 'filesRes', reqId: msg.reqId, ok: true, data });
          } catch (err: any) {
            send(ws, { t: 'filesRes', reqId: msg.reqId, ok: false, error: String(err?.message ?? err) });
          }
          break;
        }
        case 'git': {
          if (!s) break;
          try {
            const data = await gitRequest(s.meta.cwd, msg);
            send(ws, { t: 'gitRes', reqId: msg.reqId, ok: true, data });
            if (msg.q === 'op' || msg.q === 'setPipeline') broadcast({ t: 'gitChanged', cwd: s.meta.cwd });
          } catch (err: any) {
            send(ws, { t: 'gitRes', reqId: msg.reqId, ok: false, error: String(err?.message ?? err), failedStep: err?.failedStep, completed: err?.completed });
            if (msg.q === 'op') broadcast({ t: 'gitChanged', cwd: s.meta.cwd });
          }
          break;
        }
        case 'ext': {
          if (!s) break;
          try {
            send(ws, { t: 'extRes', reqId: msg.reqId, ok: true, data: await extRequest(s, msg) });
          } catch (err: any) {
            send(ws, { t: 'extRes', reqId: msg.reqId, ok: false, error: String(err?.message ?? err) });
          }
          break;
        }
        case 'pages':
          if (s) {
            watchPages(s.meta.cwd);
            send(ws, { t: 'pages', id: s.meta.id, pages: listPages(s.meta.cwd).map(({ dir, ...p }) => ({ ...p, stopped: taskStopped(s.meta.cwd, p.task) })) });
          }
          break;
        case 'taskExchanges': {
          const task = String(msg.task ?? '');
          if (s && validTaskName(task)) send(ws, { t: 'taskExchanges', cwd: s.meta.cwd, task, exchanges: taskExchanges(s.meta.cwd, task) });
          break;
        }
        case 'saidOpen':
          if (s && findPage(s.meta.cwd, String(msg.page)) && msg.open && typeof msg.open === 'object') {
            const open: Record<string, boolean | null> = {};
            for (const [k, v] of Object.entries(msg.open)) if (/^[\w-]{1,64}$/.test(k)) open[k] = v === null ? null : !!v;
            commentStore(s.meta.cwd).setSaid(String(msg.page), open);
          }
          break;
        case 'tasksOverview':
          if (s) send(ws, { t: 'tasksOverview', cwd: s.meta.cwd, tasks: tasksOverview(s.meta.cwd) });
          break;
        case 'taskSend': {
          // The message box of a page's Claude section: to the session of the page's task, started if none is open.
          const task = String(msg.task ?? '');
          const text = String(msg.text ?? '').trim();
          if (!s || !text || !validTaskName(task) || !listTasks(s.meta.cwd).some((t) => t.name === task)) break;
          const open = [...manager.sessions.values()].find((x) => x.meta.task === task && x.meta.cwd === s.meta.cwd && x.meta.status !== 'closed' && x.meta.status !== 'error');
          const target = open ?? (await manager.create({ cwd: s.meta.cwd, task, permissionMode: 'acceptEdits' }));
          target.send(text, []);
          break;
        }
        case 'taskStopped': {
          // Stop or start the task of a page (the marks beside its title), stored as claus stores it.
          const task = String(msg.task ?? '');
          if (s && validTaskName(task) && listTasks(s.meta.cwd).some((t) => t.name === task)) {
            setTaskStopped(s.meta.cwd, task, !!msg.stopped);
            broadcast({ t: 'pagesChanged', cwd: s.meta.cwd, names: [] });
          }
          break;
        }
        case 'page':
          if (s) {
            try {
              send(ws, { t: 'page', id: s.meta.id, key: msg.key, page: renderPage(s.meta.cwd, String(msg.name), msg.version || null) });
            } catch (err: any) {
              send(ws, { t: 'page', id: s.meta.id, key: msg.key, error: String(err?.message ?? err) });
            }
          }
          break;
        case 'comments':
          if (s && findPage(s.meta.cwd, String(msg.page))) send(ws, { t: 'comments', cwd: s.meta.cwd, page: msg.page, ...commentStore(s.meta.cwd).payload(String(msg.page), msg.version || null) });
          break;
        case 'refreshRequest':
          if (s && findPage(s.meta.cwd, String(msg.page))) commentStore(s.meta.cwd).requestRefresh(String(msg.page));
          break;
        case 'commentUpsert':
          if (s && findPage(s.meta.cwd, String(msg.page))) {
            const c = msg.comment ?? {};
            commentStore(s.meta.cwd).upsertComment({
              id: typeof c.id === 'string' && /^[\w-]{1,40}$/.test(c.id) ? c.id : undefined,
              page: String(msg.page),
              item: String(c.item),
              label: String(c.label ?? ''),
              text: String(c.text ?? ''),
              choice: c.choice === 'yes' || c.choice === 'no' ? c.choice : undefined,
            });
          }
          break;
        case 'commentDelete':
          if (s) commentStore(s.meta.cwd).deleteComment(String(msg.commentId));
          break;
        case 'commentTick':
          if (s) commentStore(s.meta.cwd).tick(String(msg.answerId), (msg.paragraphs ?? []).map(Number), !!msg.on);
          break;
        case 'commentMode':
          if (s && findPage(s.meta.cwd, String(msg.page))) commentStore(s.meta.cwd).setMode(String(msg.page), msg.mode === 'manual' ? 'manual' : 'live');
          break;
        case 'commentSend':
          if (s && findPage(s.meta.cwd, String(msg.page))) commentStore(s.meta.cwd).release(String(msg.page));
          break;
        case 'usage':
          if (s) send(ws, { t: 'usage', id: s.meta.id, ...(await s.getUsage()) });
          break;
      }
    } catch (err: any) {
      send(ws, { t: 'error', message: String(err?.message ?? err) });
    }
  });
});

// --- Static frontend (production build) ------------------------------------

const webDist = WEB_DIR;
if (existsSync(webDist)) {
  // The UI's files have stable names (see vite.config.ts): always revalidate, so an update is picked up.
  app.use(express.static(webDist, { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
  app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

server.listen(PORT, HOST, () => {
  console.log(`claus server on http://${HOST}:${PORT}`);
});

const shutdown = () => {
  manager.shutdown();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
