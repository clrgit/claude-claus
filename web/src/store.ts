import { useSyncExternalStore } from 'react';
import { Transcript } from './transcript';
import { getView, setView } from './viewState';

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto';
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface SessionMeta {
  id: string;
  sdkSessionId: string | null;
  cwd: string;
  title: string;
  model: string | null;
  permissionMode: PermissionMode;
  status: 'starting' | 'idle' | 'running' | 'waiting' | 'closed' | 'error';
  createdAt: number;
  lastActivity: number;
  costUsd: number;
  gitBase?: string | null;
  task?: string | null;
  workerModel?: string | null;
  effort?: EffortLevel | null; // null: the model's default
  effortLevels?: EffortLevel[] | null; // what the model supports ([] none, null not known)
  error?: string;
}

export interface TaskSettingsInfo {
  values: { userModel: string | null; workerModel: string; contextLimit: number; idleHours: number };
  sources: Record<'userModel' | 'workerModel' | 'contextLimit' | 'idleHours', 'task' | 'project' | 'default'>;
  file: string;
  exists: boolean;
}

export interface PlanLimit {
  key: string;
  label: string;
  percent: number;
  resetsAt: number | null; // ms epoch
  severity?: string;
}

export interface SessionUsage {
  usage: any | null; // SDK /usage payload (session totals + plan limits)
  context: any | null; // context-window breakdown
  fetchedAt: number;
}

export interface ChangedFile {
  path: string; // relative to the repository root
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  note?: string;
}

/** The Changes tab's view of a session: git diff from where it started (or HEAD) to the working tree. */
export interface SessionChanges {
  notRepo?: boolean;
  root: string;
  base: string | null;
  mode: 'session' | 'uncommitted';
  sessionBase: string | null;
  resetAt?: number | null; // set when the baseline was reset to a snapshot ("Reset" in the Changes tab)
  head: string | null;
  commitsSinceStart: number;
  files: ChangedFile[];
}
export interface FileDiff {
  path: string;
  original: string | null;
  current: string | null;
  note?: string;
  image?: boolean;
  originalImage?: string | null;
  currentImage?: string | null;
}

export interface GitLogEntry {
  id: number;
  repo: string;
  args: string[];
  code: number | null;
  output: string;
  startedAt: number;
  durationMs?: number;
  step?: string;
  program?: string;
}

export interface GitPrompt {
  logId: number;
  repo: string;
  kind: 'touch' | 'pin' | 'other';
  text: string;
  command: string;
}

export interface PageSummary {
  name: string;
  task: string;
  title: string;
  mtime: number;
  stopped?: boolean; // its task is stopped: nothing on it reaches the session until started
}
export interface TaskOverview {
  name: string;
  description: string;
  stopped: boolean;
  session: { id: string; status: SessionMeta['status']; lastActivity: number; sdkSessionId: string | null } | null;
  questions: number;
  messages: { id: string; from: string; to: string; text: string; at: number; delivered: boolean; reply: { text: string; at: number } | null }[];
  pages: { name: string; title: string; waiting: number; held: number; refresh: boolean; manual: boolean }[];
  changedAt: number;
  changedWhat: string;
  usage: TaskUsage;
}
export interface TokenCounts {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  calls: number;
}
export interface TaskUsage {
  all: TokenCounts;
  week: TokenCounts;
  rows: { role: 'session' | 'workers'; model: string; all: TokenCounts; week: TokenCounts }[];
  latest: { session: string; context: number; calls: number } | null;
}
export interface RenderedPage {
  name: string;
  task: string;
  meta: { title?: string; h1?: string; eyebrow?: string; lede?: string; nav?: string; labels?: Record<string, string> };
  sections: { id: string; num: string; title: string; html: string }[];
  top?: { h1: string; lede: string };
  versions: string[];
  version: string | null;
  mtime: number;
}

export interface UserComment {
  kind: 'comment';
  id: string;
  page: string;
  item: string;
  label: string;
  text: string;
  choice?: 'yes' | 'no';
  createdAt: number;
  updatedAt: number;
  releasedAt?: number;
  deliveredAt?: number;
  handled?: boolean;
}
export interface Answer {
  kind: 'answer';
  id: string;
  page: string;
  replyTo: string;
  paragraphs: string[];
  html: string[];
  asks: number[];
  yesno: number[];
  waits: number[];
  read: number[];
  createdAt: number;
}
export interface PageComments {
  version: string | null;
  refreshRequested: boolean;
  mode: 'live' | 'manual';
  liveDelayMs: number;
  docs: (UserComment | Answer)[];
  said?: Record<string, boolean>; // Session list entries opened or closed by hand
}
export interface Exchange {
  key: string;
  session: string;
  at: number;
  said: string;
  replies: string[];
  tools: number;
}
export const commentsKey = (cwd: string, page: string) => `${cwd}\n${page}`;

interface State {
  taskSettings: Record<string, TaskSettingsInfo>; // by session id
  comments: Record<string, PageComments>; // by commentsKey(cwd, page)
  pageLists: Record<string, PageSummary[]>; // by session id
  tasksOverview: Record<string, TaskOverview[]>; // by project dir
  exchanges: Record<string, Exchange[]>; // by `${cwd}\n${task}`
  pages: Record<string, { page?: RenderedPage; error?: string }>; // by pageKey()
  gitPrompts: GitPrompt[];
  gitLog: GitLogEntry[];
  gitVersion: number; // bumps when any repo may have changed
  extVersion: number; // bumps when skills or MCP config changed anywhere
  changes: Record<string, SessionChanges>;
  fileDiffs: Record<string, FileDiff | null>; // key: `${sessionId}\n${base}\n${path}`
  plan: { limits: PlanLimit[]; subscription: string | null; breakdown: any[] | null; updatedAt: number } | null;
  usage: Record<string, SessionUsage>;
  connected: boolean;
  sessions: Record<string, SessionMeta>;
  order: string[];
  activeId: string | null;
  unread: Record<string, boolean>;
  error: string | null;
}

let state: State = { taskSettings: {}, comments: {}, pageLists: {}, tasksOverview: {}, exchanges: {}, pages: {}, gitPrompts: [], gitLog: [], gitVersion: 0, extVersion: 0, changes: {}, fileDiffs: {}, plan: null, usage: {}, connected: false, sessions: {}, order: [], activeId: null, unread: {}, error: null };
const transcripts = new Map<string, Transcript>();
const listeners = new Set<() => void>();
let ws: WebSocket | null = null;
let reqSeq = 0;
const pendingCreates = new Map<number, (id: string) => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  emit();
}
function emit() {
  for (const l of listeners) l();
}

let rafScheduled = false;
function emitSoon() {
  if (rafScheduled) return;
  rafScheduled = true;
  requestAnimationFrame(() => {
    rafScheduled = false;
    emit();
  });
}

export function getTranscript(id: string) {
  let t = transcripts.get(id);
  if (!t) transcripts.set(id, (t = new Transcript()));
  return t;
}

function upsertMeta(meta: SessionMeta) {
  const order = state.order.includes(meta.id) ? state.order : [...state.order, meta.id];
  set({ sessions: { ...state.sessions, [meta.id]: meta }, order });
}

let disposed = false;

function connect() {
  if (disposed) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => set({ connected: true, error: null });
  ws.onclose = () => {
    set({ connected: false });
    setTimeout(connect, 1500);
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    switch (msg.t) {
      case 'sessions': {
        const sessions: Record<string, SessionMeta> = {};
        for (const m of msg.sessions) sessions[m.id] = m;
        transcripts.clear();
        set({ sessions, order: msg.sessions.map((m: SessionMeta) => m.id) });
        for (const m of msg.sessions) wsSend({ t: 'snapshot', id: m.id });
        // ?session=ID (from the CLI) picks the session to show.
        const wanted = new URLSearchParams(location.search).get('session');
        if (wanted && msg.sessions.some((m: SessionMeta) => m.id === wanted)) {
          set({ activeId: wanted });
          history.replaceState(null, '', location.pathname + location.hash);
        }
        // After a refresh: the session in the URL (#s=...)
        const fromHash = getView('s');
        if (!state.activeId && fromHash && msg.sessions.some((m: SessionMeta) => m.id === fromHash)) set({ activeId: fromHash });
        if (!state.activeId && msg.sessions.length) set({ activeId: msg.sessions[0].id });
        if (state.activeId) setView({ s: state.activeId });
        if (state.activeId) wsSend({ t: 'usage', id: state.activeId });
        for (const m of msg.sessions) requestChanges(m.id);
        break;
      }
      case 'snapshot': {
        const t = new Transcript();
        for (const ev of msg.events) t.apply(ev);
        transcripts.set(msg.id, t);
        emit();
        break;
      }
      case 'meta':
        upsertMeta(msg.meta);
        break;
      case 'removed': {
        transcripts.delete(msg.id);
        localStorage.removeItem(`draft:${msg.id}`);
        const { [msg.id]: _, ...rest } = state.sessions;
        const order = state.order.filter((x) => x !== msg.id);
        set({ sessions: rest, order, activeId: state.activeId === msg.id ? order[0] ?? null : state.activeId });
        break;
      }
      case 'event': {
        getTranscript(msg.id).apply(msg.ev);
        if (msg.id !== state.activeId && msg.ev.type === 'result') set({ unread: { ...state.unread, [msg.id]: true } });
        if (msg.ev.type === 'permission_request') notify(msg.id, `Permission needed: ${msg.ev.toolName}`);
        if (msg.ev.type === 'result') {
          notify(msg.id, 'Turn finished');
          wsSend({ t: 'usage', id: msg.id }); // refresh context fill + plan limits
        }
        if (msg.ev.type === 'rate_limit_event') mergeRateLimitEvent(msg.ev.rate_limit_info);
        emitSoon();
        break;
      }
      case 'changed':
        requestChanges(msg.id);
        set({ gitVersion: state.gitVersion + 1 }); // Claude may have changed files
        break;
      case 'gitLog': {
        const others = state.gitLog.filter((e) => e.id !== msg.entry.id);
        const patch: Partial<State> = { gitLog: [...others, msg.entry].slice(-300) };
        if (msg.entry.code !== null) patch.gitPrompts = state.gitPrompts.filter((p) => p.logId !== msg.entry.id);
        set(patch);
        break;
      }
      case 'gitPrompt': {
        const p: GitPrompt = msg.prompt;
        if (state.gitPrompts.some((x) => x.logId === p.logId)) break;
        set({ gitPrompts: [...state.gitPrompts, p] });
        // The key is on the desk, not in the browser: make sure this is noticed.
        if ('Notification' in window && Notification.permission === 'granted' && (!document.hasFocus() || document.hidden)) {
          new Notification(p.kind === 'touch' ? 'Touch your security key' : 'Security key needs you', { body: `${p.command} is waiting`, tag: `gitprompt-${p.logId}`, requireInteraction: true });
        }
        break;
      }
      case 'pages':
        set({ pageLists: { ...state.pageLists, [msg.id]: msg.pages } });
        break;
      case 'taskExchanges':
        set({ exchanges: { ...state.exchanges, [`${msg.cwd}\n${msg.task}`]: msg.exchanges } });
        break;
      case 'tasksOverview':
        set({ tasksOverview: { ...state.tasksOverview, [msg.cwd]: msg.tasks } });
        break;
      case 'taskSettings':
        set({ taskSettings: { ...state.taskSettings, [msg.id]: msg.settings } });
        break;
      case 'comments':
        set({
          comments: {
            ...state.comments,
            [commentsKey(msg.cwd, msg.version ? `${msg.page}@${msg.version}` : msg.page)]: {
              version: msg.version ?? null,
              refreshRequested: !!msg.refreshRequested,
              mode: msg.mode,
              liveDelayMs: msg.liveDelayMs,
              docs: msg.docs,
              said: msg.said,
            },
          },
        });
        break;
      case 'page':
        set({ pages: { ...state.pages, [msg.key]: msg.page ? { page: msg.page } : { error: msg.error } } });
        break;
      case 'pagesChanged': {
        // Reload the list and the pages on screen for sessions in that project, and its task overview.
        if (state.tasksOverview[msg.cwd]) {
          const any = state.order.find((id) => state.sessions[id]?.cwd === msg.cwd);
          if (any) wsSend({ t: 'tasksOverview', id: any });
        }
        for (const id of state.order) {
          if (state.sessions[id]?.cwd !== msg.cwd) continue;
          wsSend({ t: 'pages', id });
          for (const k of openPages.get(id) ?? []) {
            const [name, version] = k.split('\n');
            if (msg.names.includes(name) && !version) wsSend({ t: 'page', id, name, key: pageKey(id, name, null) });
          }
        }
        break;
      }
      case 'gitPromptDone':
        set({ gitPrompts: state.gitPrompts.filter((p) => p.logId !== msg.logId) });
        break;
      case 'gitRes': {
        const p = gitPending.get(msg.reqId);
        gitPending.delete(msg.reqId);
        if (!p) break;
        if (msg.ok) p.resolve(msg.data);
        else p.reject(Object.assign(new Error(msg.error), { failedStep: msg.failedStep, completed: msg.completed }));
        break;
      }
      case 'changes': {
        // A refresh that found nothing new keeps the same object, so the views don't redo their diffs.
        const { t: _t, id: _id, ...rest } = msg;
        if (JSON.stringify(state.changes[msg.id]) !== JSON.stringify(rest)) set({ changes: { ...state.changes, [msg.id]: rest } });
        break;
      }
      case 'fileDiff': {
        const old = state.fileDiffs[msg.key];
        if (msg.diff && !(old && old.original === msg.diff.original && old.current === msg.diff.current && old.note === msg.diff.note && old.originalImage === msg.diff.originalImage && old.currentImage === msg.diff.currentImage)) set({ fileDiffs: { ...state.fileDiffs, [msg.key]: msg.diff } });
        break;
      }
      case 'extRes': {
        const p = extPending.get(msg.reqId);
        extPending.delete(msg.reqId);
        if (!p) break;
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error));
        break;
      }
      case 'filesRes': {
        const p = filesPending.get(msg.reqId);
        filesPending.delete(msg.reqId);
        if (!p) break;
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error));
        break;
      }
      case 'extChanged':
        set({ extVersion: state.extVersion + 1 });
        break;
      case 'gitChanged':
        // Commits, checkouts etc. change what the Changes tab shows too.
        for (const id of state.order) requestChanges(id);
        set({ gitVersion: state.gitVersion + 1 });
        break;
      case 'usage': {
        set({ usage: { ...state.usage, [msg.id]: { usage: msg.usage, context: msg.context, fetchedAt: Date.now() } } });
        const plan = planFromUsage(msg.usage);
        if (plan) set({ plan });
        break;
      }
      case 'order':
        set({ order: (msg.order as string[]).filter((id) => state.sessions[id]) });
        break;
      case 'focus':
        // A session opened from the CLI: show it.
        actions.select(msg.id);
        window.focus();
        break;
      case 'created':
        pendingCreates.get(msg.reqId)?.(msg.id);
        pendingCreates.delete(msg.reqId);
        break;
      case 'error':
        set({ error: msg.message });
        break;
    }
  };
}

const LIMIT_LABELS: Record<string, string> = {
  session: 'Current session (5h)',
  five_hour: 'Current session (5h)',
  weekly_all: 'Weekly · all models',
  seven_day: 'Weekly · all models',
};

/** Normalise the /usage plan-limit payload into a flat list. */
function planFromUsage(u: any): State['plan'] {
  const rl = u?.rate_limits;
  if (!u?.rate_limits_available || !rl) return null;
  let limits: PlanLimit[];
  if (Array.isArray(rl.limits) && rl.limits.length) {
    limits = rl.limits.map((l: any, i: number) => ({
      key: `${l.kind}:${l.scope?.model?.display_name ?? i}`,
      label: l.scope?.model?.display_name ? `Weekly · ${l.scope.model.display_name}` : LIMIT_LABELS[l.kind] ?? l.kind,
      percent: l.percent ?? 0,
      resetsAt: l.resets_at ? Date.parse(l.resets_at) : null,
      severity: l.severity,
    }));
  } else {
    limits = (['five_hour', 'seven_day'] as const)
      .filter((k) => rl[k])
      .map((k) => ({ key: k, label: LIMIT_LABELS[k], percent: rl[k].utilization ?? 0, resetsAt: rl[k].resets_at ? Date.parse(rl[k].resets_at) : null }));
    for (const m of rl.model_scoped ?? [])
      limits.push({ key: `m:${m.display_name}`, label: `Weekly · ${m.display_name}`, percent: m.utilization ?? 0, resetsAt: m.resets_at ? Date.parse(m.resets_at) : null });
  }
  return { limits, subscription: u.subscription_type ?? null, breakdown: rl.seven_day_breakdown?.rows ?? null, updatedAt: Date.now() };
}

/** Live updates from rate_limit_event (utilization is 0..1 there, resetsAt in seconds). */
function mergeRateLimitEvent(info: any) {
  const windows = info?.unifiedWindows;
  if (!windows) return;
  const limits = [...(state.plan?.limits ?? [])];
  for (const [k, w] of Object.entries<any>(windows)) {
    const key = k === 'five_hour' ? 'session' : k === 'seven_day' ? 'weekly_all' : k;
    const idx = limits.findIndex((l) => l.key.startsWith(key + ':') || l.key === k);
    const entry: PlanLimit = {
      key: idx >= 0 ? limits[idx].key : k,
      label: LIMIT_LABELS[k] ?? k,
      percent: Math.round((w.utilization ?? 0) * 100),
      resetsAt: w.resetsAt ? w.resetsAt * 1000 : null,
      severity: w.status === 'allowed' ? 'normal' : w.status,
    };
    if (idx >= 0) limits[idx] = { ...limits[idx], percent: entry.percent, resetsAt: entry.resetsAt ?? limits[idx].resetsAt };
    else limits.push(entry);
  }
  set({ plan: { limits, subscription: state.plan?.subscription ?? null, breakdown: state.plan?.breakdown ?? null, updatedAt: Date.now() } });
}

function notify(id: string, body: string) {
  if (document.hasFocus() && id === state.activeId) return;
  if ('Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(state.sessions[id]?.title ?? 'Claude', { body, tag: id });
    n.onclick = () => {
      window.focus();
      actions.select(id);
    };
  }
}

const gitPending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

/** Request/response call into the git backend for a session's repository. */
export function gitCall<T = any>(id: string, q: string, params: Record<string, unknown> = {}): Promise<T> {
  const reqId = ++reqSeq;
  return new Promise<T>((resolve, reject) => {
    gitPending.set(reqId, { resolve, reject });
    if (!wsSend({ t: 'git', id, q, reqId, ...params })) {
      gitPending.delete(reqId);
      reject(new Error('Not connected'));
    }
  });
}

const extPending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

/** Request/response call for a session's skills and MCP servers. */
export function extCall<T = any>(id: string, q: string, params: Record<string, unknown> = {}): Promise<T> {
  const reqId = ++reqSeq;
  return new Promise<T>((resolve, reject) => {
    extPending.set(reqId, { resolve, reject });
    if (!wsSend({ t: 'ext', id, q, reqId, ...params })) {
      extPending.delete(reqId);
      reject(new Error('Not connected'));
    }
  });
}

const filesPending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

export interface ProjectFiles {
  root: string;
  git: boolean;
  files: string[]; // relative to root
  truncated: boolean;
}
export interface ProjectFile {
  path: string;
  text: string | null;
  note?: string;
  /** A binary image, as a data URL. */
  image?: string;
}

/** Files tab: list the session's project files, or read one (path relative to the root). */
export function filesCall(id: string, q: 'list'): Promise<ProjectFiles>;
export function filesCall(id: string, q: 'read', path: string): Promise<ProjectFile>;
export function filesCall(id: string, q: 'list' | 'read', path?: string): Promise<any> {
  const reqId = ++reqSeq;
  return new Promise((resolve, reject) => {
    filesPending.set(reqId, { resolve, reject });
    if (!wsSend({ t: 'files', id, q, path, reqId })) {
      filesPending.delete(reqId);
      reject(new Error('Not connected'));
    }
  });
}

export const pageKey = (id: string, name: string, version: string | null) => `${id}\n${name}\n${version ?? ''}`;
const openPages = new Map<string, Set<string>>(); // pages on screen, per session: "name\nversion"

const changesModes = new Map<string, 'session' | 'uncommitted'>();
function requestChanges(id: string) {
  wsSend({ t: 'changes', id, mode: changesModes.get(id) ?? 'session' });
}
export const diffKey = (id: string, base: string | null, path: string) => `${id}\n${base ?? ''}\n${path}`;

function wsSend(msg: unknown) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
    return true;
  }
  return false;
}

export const actions = {
  select(id: string) {
    const { [id]: _, ...unread } = state.unread;
    set({ activeId: id, unread });
    // The tab and git panel in the URL were the last session's: the new one brings back its own
    if (getView('s') !== id) setView({ s: id, t: null, g: null });
    if (!state.usage[id]) wsSend({ t: 'usage', id });
  },
  loadComments(id: string, page: string, version: string | null = null) {
    wsSend({ t: 'comments', id, page, version });
  },
  /** Ask the task's session to regenerate the page as a decision brief. */
  requestRefresh(id: string, page: string) {
    wsSend({ t: 'refreshRequest', id, page });
  },
  upsertComment(id: string, page: string, comment: { id: string; item: string; label: string; text: string; choice?: 'yes' | 'no' }) {
    wsSend({ t: 'commentUpsert', id, page, comment });
  },
  deleteComment(id: string, commentId: string) {
    wsSend({ t: 'commentDelete', id, commentId });
  },
  tick(id: string, answerId: string, paragraphs: number[], on: boolean) {
    wsSend({ t: 'commentTick', id, answerId, paragraphs, on });
  },
  setCommentMode(id: string, page: string, mode: 'live' | 'manual') {
    wsSend({ t: 'commentMode', id, page, mode });
  },
  sendComments(id: string, page: string) {
    wsSend({ t: 'commentSend', id, page });
  },
  loadExchanges(id: string, task: string) {
    wsSend({ t: 'taskExchanges', id, task });
  },
  /** Session list entries opened (true) or closed (false) by hand on a page; null forgets the choice. */
  setSaidOpen(id: string, page: string, open: Record<string, boolean | null>) {
    wsSend({ t: 'saidOpen', id, page, open });
  },
  loadTasksOverview(id: string) {
    wsSend({ t: 'tasksOverview', id });
  },
  /** Message the session of a task of this session's project (started if none is open). */
  sendToTask(id: string, task: string, text: string) {
    wsSend({ t: 'taskSend', id, task, text });
  },
  /** Stop or start a task (claus.json "stopped"): a stopped task gets no comments, refreshes or questions by itself. */
  setTaskStopped(id: string, task: string, stopped: boolean) {
    wsSend({ t: 'taskStopped', id, task, stopped });
  },
  loadPages(id: string) {
    wsSend({ t: 'pages', id });
  },
  /** Load a page and keep it live (reloaded when its files change) until closePage. */
  openPage(id: string, name: string, version: string | null) {
    const set = openPages.get(id) ?? new Set();
    set.add(`${name}\n${version ?? ''}`);
    openPages.set(id, set);
    wsSend({ t: 'page', id, name, version, key: pageKey(id, name, version) });
  },
  closePage(id: string, name: string, version: string | null) {
    openPages.get(id)?.delete(`${name}\n${version ?? ''}`);
  },
  loadFileDiff(id: string, f: ChangedFile, base: string | null) {
    wsSend({ t: 'fileDiff', id, path: f.path, oldPath: f.oldPath, base, key: diffKey(id, base, f.path) });
  },
  setChangesMode(id: string, mode: 'session' | 'uncommitted') {
    changesModes.set(id, mode);
    requestChanges(id);
  },
  refreshChanges(id: string) {
    requestChanges(id);
  },
  /** Count changes from now on: the server snapshots the working tree as the new baseline. */
  resetChanges(id: string) {
    changesModes.set(id, 'session');
    wsSend({ t: 'resetChanges', id });
  },
  refreshUsage(id: string) {
    wsSend({ t: 'usage', id });
  },
  create(opts: { cwd: string; model?: string; permissionMode?: PermissionMode; resume?: string; title?: string; task?: string }) {
    const reqId = ++reqSeq;
    return new Promise<string>((resolve) => {
      pendingCreates.set(reqId, (id) => {
        actions.select(id);
        resolve(id);
      });
      wsSend({ t: 'create', reqId, ...opts });
    });
  },
  send(id: string, text: string, images: { mediaType: string; data: string }[]) {
    wsSend({ t: 'send', id, text, images });
  },
  loadTaskSettings(id: string) {
    wsSend({ t: 'taskSettings', id });
  },
  /** Write claus.json for this task or the whole project; restart applies the worker model too. */
  saveTaskSettings(id: string, scope: 'task' | 'project', values: Record<string, string | number | null>, restart: boolean) {
    wsSend({ t: 'saveTaskSettings', id, scope, values, restart });
  },
  /** Replace the Claude session by a new one (a task session starts from its task files); `clear` also empties the transcript (/clear). */
  fresh(id: string, clear = false) {
    wsSend({ t: 'fresh', id, clear });
  },
  interrupt(id: string) {
    wsSend({ t: 'interrupt', id });
  },
  permission(id: string, requestId: string, decision: { behavior: 'allow' | 'deny'; updatedInput?: any; message?: string; always?: boolean }) {
    wsSend({ t: 'permission', id, requestId, decision });
  },
  setMode(id: string, mode: PermissionMode) {
    wsSend({ t: 'setMode', id, mode });
  },
  setModel(id: string, model: string) {
    wsSend({ t: 'setModel', id, model });
  },
  /** Effort for the next turns; null goes back to the model's default. */
  setEffort(id: string, effort: EffortLevel | null) {
    const s = state.sessions[id];
    if (s) upsertMeta({ ...s, effort }); // show it at once; the server confirms with its meta
    wsSend({ t: 'setEffort', id, effort });
  },
  /** New sidebar order (shown at once, saved on the server for every tab and restart). */
  reorder(order: string[]) {
    set({ order });
    wsSend({ t: 'reorder', order });
  },
  /** Move a session up (-1) or down (+1), or to the top ('top'). */
  move(id: string, by: -1 | 1 | 'top') {
    const order = [...state.order];
    const i = order.indexOf(id);
    if (i < 0) return;
    const j = by === 'top' ? 0 : Math.max(0, Math.min(order.length - 1, i + by));
    if (i === j) return;
    order.splice(i, 1);
    order.splice(j, 0, id);
    actions.reorder(order);
  },
  rename(id: string, title: string) {
    wsSend({ t: 'rename', id, title });
  },
  close(id: string) {
    wsSend({ t: 'close', id });
  },
  clearError() {
    set({ error: null });
  },
};

connect();

// Vite HMR: when this module is replaced, drop the old socket instead of
// leaving it running (and reconnecting) next to the new one.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposed = true;
    ws?.close();
  });
}

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(state),
  );
}

/** Re-renders whenever the transcript for `id` changes. */
export function useTranscript(id: string | null) {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (id ? getTranscript(id).version : 0),
  );
  return id ? getTranscript(id) : null;
}
