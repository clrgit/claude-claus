import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureTask, taskPrompt, taskSettings, workerAgent } from './tasks.js';
import { createPage, findPage, listPages, pageBlocks, snapshotPage } from './pages.js';
import { listTasks, taskStopped } from './tasks.js';
import { recordTaskSession } from './exchanges.js';
import { claudeExecutable, STATE_DIR } from './paths.js';
import { newsText, postMessage, replyMessage } from './taskmail.js';
import { appendFileSync, readFileSync as readText, writeFileSync as writeText } from 'node:fs';
import { homedir as home } from 'node:os';
import { storeFor } from './comments.js';
import { defaultPermissionMode } from './extensions.js';
import { z } from 'zod';
import {
  createSdkMcpServer,
  tool,
  query,
  getSessionMessages,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type PermissionMode,
  type EffortLevel,
  type PermissionResult,
  type PermissionUpdate,
} from '@anthropic-ai/claude-agent-sdk';

/** Async queue that feeds user messages into a long-lived query(). */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiter: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  private closed = false;

  push(msg: SDKUserMessage) {
    if (this.closed) return;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: msg, done: false });
    } else this.items.push(msg);
  }
  close() {
    this.closed = true;
    this.waiter?.({ value: undefined as any, done: true });
    this.waiter = null;
  }
  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined as any, done: true });
        return new Promise((resolve) => (this.waiter = resolve));
      },
    };
  }
}

export type SessionStatus = 'starting' | 'idle' | 'running' | 'waiting' | 'closed' | 'error';

export interface SessionMeta {
  id: string; // our id (stable for the UI)
  sdkSessionId: string | null; // Claude Code session id (for resume)
  cwd: string;
  title: string;
  model: string | null;
  permissionMode: PermissionMode;
  status: SessionStatus;
  createdAt: number;
  lastActivity: number;
  costUsd: number;
  gitBase: string | null; // HEAD when the session started (null outside git repos), or a snapshot from "Reset" in the Changes tab
  gitBaseResetAt?: number | null; // when gitBase was reset to a snapshot of the working tree
  task: string | null; // tasks/NAME/ of the project (cwd) when this is a task session
  workerModel?: string | null; // the model of the task's worker agent, as started
  effort: EffortLevel | null; // null: the model's default
  effortLevels: EffortLevel[] | null; // what the current model supports ([] none, null not known yet)
  error?: string;
}

export const EFFORT_LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Events we emit to the UI: raw SDK messages plus a few of our own. */
export type UIEvent =
  | SDKMessage
  | { type: 'ui_user'; uuid: string; content: any[] }
  | {
      type: 'permission_request';
      requestId: string;
      toolName: string;
      toolUseId?: string;
      input: Record<string, unknown>;
      suggestions?: PermissionUpdate[];
      blockedPath?: string;
      decisionReason?: string;
      title?: string;
      description?: string;
    }
  | { type: 'permission_resolved'; requestId: string; behavior: 'allow' | 'deny' }
  | { type: 'ui_error'; message: string }
  | { type: 'ui_notice'; message: string }
  | { type: 'ui_clear' };

export interface PermissionDecision {
  behavior: 'allow' | 'deny';
  updatedInput?: Record<string, unknown>;
  message?: string;
  always?: boolean; // apply the suggested permission updates
}

export interface ImageInput {
  mediaType: string;
  data: string; // base64, no data: prefix
}

interface PendingPermission {
  resolve: (r: PermissionResult) => void;
  input: Record<string, unknown>;
  suggestions?: PermissionUpdate[];
  toolUseId?: string;
}

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const fail = (err: unknown) => ({ content: [{ type: 'text' as const, text: String((err as any)?.message ?? err) }], isError: true });

export class Session extends EventEmitter {
  meta: SessionMeta;
  events: UIEvent[] = [];
  private q: Query | null = null;
  private input = new InputQueue();
  private pending = new Map<string, PendingPermission>();
  private generation = 0; // bumps when the session is replaced by a fresh one
  private replaceAfterTurn: string | null = null; // set by refresh_done
  // Whether the mode was chosen (New session, the mode menu, a restored session). If not,
  // Claude Code picks it as the CLI does, from the settings or auto.
  private modeChosen: boolean;

  constructor(opts: CreateOpts) {
    super();
    this.meta = {
      id: opts.id ?? randomUUID(),
      sdkSessionId: opts.resume ?? null,
      cwd: opts.cwd,
      title: opts.title || (opts.task ? `${opts.cwd.split('/').filter(Boolean).pop()} · ${opts.task}` : opts.cwd.split('/').filter(Boolean).pop() || opts.cwd),
      model: opts.model ?? null,
      permissionMode: opts.permissionMode ?? (defaultPermissionMode(opts.cwd) as PermissionMode),
      status: 'starting',
      createdAt: Date.now(),
      lastActivity: Date.now(),
      costUsd: 0,
      gitBase: null,
      task: opts.task ?? null,
      effort: opts.effort && EFFORT_LEVELS.includes(opts.effort) ? opts.effort : null,
      effortLevels: null,
    };
    this.modeChosen = !!opts.permissionMode;
    if (opts.lastActivity) this.meta.lastActivity = opts.lastActivity;
    // The commit HEAD was at when the session started: the Changes tab diffs against it.
    this.meta.gitBase = opts.gitBase ?? currentHead(opts.cwd);
    this.meta.gitBaseResetAt = opts.gitBase ? (opts.gitBaseResetAt ?? null) : null;
  }

  async start(resume?: string, { history = true }: { history?: boolean } = {}) {
    if (resume && history) await this.loadHistory(resume);
    const gen = ++this.generation;
    // A task session: its rules, its worker and its limits; memory lives in tasks/NAME/.
    const task = this.meta.task;
    const ts = task ? taskSettings(this.meta.cwd, task) : null;
    if (task) {
      ensureTask(this.meta.cwd, task);
      if (!this.meta.model && ts!.userModel) this.meta.model = ts!.userModel;
      this.meta.workerModel = ts!.workerModel;
    }
    let claude: string | undefined;
    try {
      claude = claudeExecutable();
    } catch (err: any) {
      // No Claude Code to run: the session shows why, instead of the server failing
      this.meta.error = String(err?.message ?? err);
      this.push({ type: 'ui_error', message: this.meta.error });
      this.setStatus('error');
      return;
    }
    this.q = query({
      prompt: this.input,
      options: {
        cwd: this.meta.cwd,
        pathToClaudeCodeExecutable: claude,
        model: this.meta.model ?? undefined,
        effort: this.meta.effort ?? undefined,
        ...(task && ts
          ? {
              agents: { worker: workerAgent(ts.workerModel) },
              mcpServers: { pages: this.pagesServer() },
              settings: { autoCompactWindow: Math.max(100_000, ts.contextLimit) } as any,
            }
          : {}),
        // Not chosen: the mode `claude` in a terminal starts in (settings, else auto). Left out, the
        // SDK starts in default instead, while the UI shows the predicted mode.
        permissionMode: this.modeChosen ? this.meta.permissionMode : (this.meta.permissionMode = defaultPermissionMode(this.meta.cwd) as PermissionMode),
        allowDangerouslySkipPermissions: true,
        resume,
        includePartialMessages: true,
        thinking: { type: 'adaptive', display: 'summarized' },
        systemPrompt: task && ts ? { type: 'preset', preset: 'claude_code', append: taskPrompt(this.meta.cwd, task, { fresh: !resume, settings: ts }) } : { type: 'preset', preset: 'claude_code' },
        settingSources: ['user', 'project', 'local'],
        canUseTool: (toolName, input, opts: any) =>
          // The session's own page tools only touch its pages and comments: no need to ask.
          toolName.startsWith('mcp__pages__') ? Promise.resolve({ behavior: 'allow' as const, updatedInput: input }) : this.askPermission(toolName, input, opts),
        // Tell the UI when a tool may have changed files, so Changes/Git refresh.
        hooks: {
          PostToolUse: [
            {
              matcher: 'Edit|MultiEdit|Write|NotebookEdit|Bash',
              hooks: [
                async () => {
                  this.emit('changed');
                  return {};
                },
              ],
            },
          ],
        },
        stderr: (data: string) => process.env.DEBUG && process.stderr.write(`[${this.meta.id.slice(0, 8)}] ${data}`),
      },
    });
    this.setStatus('idle');
    this.refreshEffortLevels();
    this.pump(gen).catch((err) => {
      if (gen !== this.generation) return;
      this.meta.error = String(err?.message ?? err);
      this.push({ type: 'ui_error', message: this.meta.error });
      this.setStatus('error');
    });
  }

  private async loadHistory(sessionId: string) {
    try {
      const msgs = await getSessionMessages(sessionId, { dir: this.meta.cwd });
      for (const m of msgs) {
        if (m.type === 'user' || m.type === 'assistant') {
          this.events.push({ ...(m as any), type: m.type, message: m.message, parent_tool_use_id: m.parent_tool_use_id });
        }
      }
    } catch (err: any) {
      this.events.push({ type: 'ui_error', message: `Could not load history: ${err?.message ?? err}` });
    }
  }

  private async pump(gen: number) {
    const q = this.q!;
    for await (const msg of q) {
      if (gen !== this.generation) break; // replaced by a fresh session
      this.meta.lastActivity = Date.now();
      if (msg.type === 'system' && (msg as any).subtype === 'init') {
        const init = msg as any;
        this.meta.sdkSessionId = init.session_id;
        if (this.meta.task) recordTaskSession(this.meta.cwd, this.meta.task, init.session_id);
        this.meta.model = init.model;
        this.meta.permissionMode = init.permissionMode;
        this.emit('meta');
        this.refreshEffortLevels();
      }
      if (msg.type === 'system' && (msg as any).subtype === 'status' && (msg as any).permissionMode) {
        this.meta.permissionMode = (msg as any).permissionMode;
        this.emit('meta');
      }
      if (msg.type === 'result') {
        this.meta.costUsd += (msg as any).total_cost_usd ?? 0;
        if (this.pending.size === 0) this.setStatus('idle');
      }
      this.push(msg);
      if (msg.type === 'result' && this.replaceAfterTurn) {
        const reason = this.replaceAfterTurn;
        this.replaceAfterTurn = null;
        setTimeout(() => this.fresh(reason), 100); // closes this query; the loop then ends on its own
      }
    }
    if (gen === this.generation) this.setStatus('closed');
  }

  private push(ev: UIEvent) {
    // Stream deltas are only useful live; don't keep them in the replay log.
    const noisy = ev.type === 'stream_event' || (ev.type === 'system' && (ev as any).subtype === 'thinking_tokens');
    if (!noisy) this.events.push(ev);
    this.emit('event', ev);
  }

  private setStatus(s: SessionStatus) {
    if (this.meta.status === s) return;
    this.meta.status = s;
    this.emit('meta');
  }

  private askPermission(
    toolName: string,
    input: Record<string, unknown>,
    o: {
      signal: AbortSignal;
      suggestions?: PermissionUpdate[];
      blockedPath?: string;
      toolUseID?: string;
      decisionReason?: string;
      title?: string;
      description?: string;
    },
  ): Promise<PermissionResult> {
    const requestId = randomUUID();
    return new Promise<PermissionResult>((resolve) => {
      this.pending.set(requestId, { resolve, input, suggestions: o.suggestions, toolUseId: o.toolUseID });
      this.push({
        type: 'permission_request',
        requestId,
        toolName,
        toolUseId: o.toolUseID,
        input,
        suggestions: o.suggestions,
        blockedPath: o.blockedPath,
        decisionReason: typeof o.decisionReason === 'string' ? o.decisionReason : undefined,
        title: o.title,
        description: o.description,
      });
      this.setStatus('waiting');
      o.signal.addEventListener('abort', () => {
        if (this.pending.delete(requestId)) {
          this.push({ type: 'permission_resolved', requestId, behavior: 'deny' });
          resolve({ behavior: 'deny', message: 'Aborted' });
        }
      });
    });
  }

  resolvePermission(requestId: string, d: PermissionDecision) {
    const p = this.pending.get(requestId);
    if (!p) return;
    this.pending.delete(requestId);
    if (d.behavior === 'allow') {
      p.resolve({
        behavior: 'allow',
        updatedInput: d.updatedInput ?? p.input,
        updatedPermissions: d.always ? p.suggestions : undefined,
      });
    } else {
      p.resolve({ behavior: 'deny', message: d.message || 'The user denied this tool use.', interrupt: !d.message });
    }
    this.push({ type: 'permission_resolved', requestId, behavior: d.behavior });
    this.setStatus(this.pending.size ? 'waiting' : 'running');
  }

  send(text: string, images: ImageInput[] = []) {
    // A task session idle for longer than its limit starts fresh from the task files.
    if (this.meta.task && this.meta.sdkSessionId) {
      const { idleHours } = taskSettings(this.meta.cwd, this.meta.task);
      const idle = Date.now() - this.meta.lastActivity;
      if (idle > idleHours * 3600_000) this.fresh(`idle for ${idle >= 3600_000 ? `${Math.round(idle / 3600_000)} hours` : `${Math.max(1, Math.round(idle / 60_000))} min`}`);
    }
    const content: any[] = images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType, data: img.data },
    }));
    if (text) content.push({ type: 'text', text });
    if (!content.length) return;
    const uuid = randomUUID();
    this.push({ type: 'ui_user', uuid, content });
    if (this.meta.title === this.defaultTitle() && text) {
      this.meta.title = text.slice(0, 60);
    }
    this.input.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid } as SDKUserMessage);
    this.setStatus('running');
  }

  /**
   * Replace the Claude session by a new one that starts from the task files (or,
   * outside a task, from nothing). The transcript in the UI is kept, with a divider,
   * unless `clear` (/clear): then it is emptied, as in the CLI.
   */
  fresh(reason = 'started by you', { clear = false }: { clear?: boolean } = {}) {
    for (const [id] of this.pending) this.resolvePermission(id, { behavior: 'deny', message: 'Session replaced' });
    if (clear) {
      this.events = [];
      this.emit('event', { type: 'ui_clear' }); // live only: nothing to replay
    }
    this.input.close();
    this.q?.close();
    this.input = new InputQueue();
    this.meta.sdkSessionId = null;
    this.meta.lastActivity = Date.now();
    if (!clear || this.meta.task) this.notice(`New session (${reason})${this.meta.task ? `: it starts from tasks/${this.meta.task}/` : ''}`);
    this.start();
    this.emit('meta');
  }

  /**
   * Restart the Claude Code process and resume the same conversation, so it picks up
   * changed MCP servers, skills and settings. The transcript stays as it is.
   */
  reload(reason = 'reloaded') {
    if (this.meta.status === 'running' || this.meta.status === 'waiting') throw new Error('Claude is working: wait for the turn to end (or stop it) before reloading');
    const resume = this.meta.sdkSessionId ?? undefined;
    this.input.close();
    this.q?.close();
    this.input = new InputQueue();
    this.notice(`Session reloaded (${reason}): same conversation, MCP servers and skills read again`);
    return this.start(resume, { history: false });
  }

  /** The skills and commands the running session knows (null when it has none running). */
  async liveCommands() {
    if (!this.q) return null;
    return this.q.supportedCommands().catch(() => null);
  }

  async liveMcp() {
    if (!this.q) return null;
    return this.q.mcpServerStatus().catch(() => null);
  }

  async reloadSkills() {
    await this.q?.reloadSkills().catch(() => {});
  }

  async toggleMcp(name: string, enabled: boolean) {
    if (!this.q) throw new Error('The session is not running');
    await this.q.toggleMcpServer(name, enabled);
  }

  async reconnectMcp(name: string) {
    if (!this.q) throw new Error('The session is not running');
    await this.q.reconnectMcpServer(name);
  }

  /** In-process tools of a task session (claus did these with its command line). */
  private pagesServer() {
    const cwd = this.meta.cwd;
    const task = this.meta.task!;
    return createSdkMcpServer({
      name: 'pages',
      version: '1.0.0',
      tools: [
        tool(
          'create_page',
          `Make a page of task ${task}: tasks/${task}/pages/NAME/ with page.json, an Updates section and an All changes section. The user sees it at once in the Pages tab. Then write the other sections as files NN-name.md with the Write tool`,
          {
            name: z.string().describe('page name: lower case letters, digits and dashes'),
            title: z.string().describe('the title of the page'),
            lede: z.string().optional().describe('one or two sentences under the title'),
          },
          async ({ name, title, lede }) => {
            try {
              const dir = createPage(cwd, task, name, { title, lede });
              return { content: [{ type: 'text', text: `Made ${path.relative(cwd, dir)}/ (page.json, 01-updates.md, 99-changes.md). Add sections as files like 02-design.md starting with "## Title {#design}".` }] };
            } catch (err: any) {
              return { content: [{ type: 'text', text: String(err?.message ?? err) }], isError: true };
            }
          },
        ),
        tool(
          'comments',
          'The comments of the user that wait for you on the pages of this task (all pages of the project with all: true): id, where it sits, the text commented on, the comment. Handle them all in one round, then answer them with one call of answer',
          { all: z.boolean().optional().describe('every page of the project, not only this task') },
          async ({ all }) => ok(this.commentListing(all ?? false)),
        ),
        tool(
          'answer',
          'Answer comments, several in one call. text: paragraphs separated by an empty line, code between lines of ```. asks: numbers (from 0) of the paragraphs that ask the user something; yesno: those answered by yes or no; waits: those that say you are waiting for something (a worker, a test)',
          {
            answers: z
              .array(
                z.object({
                  id: z.string(),
                  text: z.string(),
                  asks: z.array(z.number()).optional(),
                  yesno: z.array(z.number()).optional(),
                  waits: z.array(z.number()).optional(),
                }),
              )
              .min(1),
          },
          async ({ answers }) => {
            const store = storeFor(cwd);
            const lines: string[] = [];
            for (const a of answers) {
              try {
                const doc = store.addAnswer(a.id, a.text, a);
                lines.push(`${a.id}: answered (${doc.paragraphs.length} paragraph${doc.paragraphs.length === 1 ? '' : 's'}, answer id ${doc.id})`);
              } catch (err: any) {
                lines.push(`${a.id}: NOT answered: ${err?.message ?? err}`);
              }
            }
            return ok(lines.join('\n'));
          },
        ),
        tool(
          'waited',
          'The thing an answer paragraph was waiting for has come: take its waiting mark off (all of the answer, or the given paragraph numbers)',
          { answer_id: z.string(), paragraphs: z.array(z.number()).optional() },
          async ({ answer_id, paragraphs }) => {
            try {
              storeFor(cwd).waited(answer_id, paragraphs);
              return ok('Done');
            } catch (err: any) {
              return fail(err);
            }
          },
        ),
        tool(
          'refresh_begin',
          'Start the refresh of a page the user asked for: keeps a copy of the page as it is now (with its conversations) as an earlier version. Then rewrite the section files as a decision brief, bring the task files up to date, and call refresh_done',
          { page: z.string() },
          async ({ page }) => {
            const p = findPage(cwd, page);
            if (!p || p.task !== task) return fail(`No page ${page} in task ${task}`);
            const store = storeFor(cwd);
            const waiting = store.unanswered(page);
            if (waiting.length) return fail(`Answer the ${waiting.length} comment(s) that wait on ${page} first (${waiting.map((c) => c.id).join(', ')})`);
            const version = snapshotPage(cwd, page);
            store.sync(page).refreshBegun = version;
            store.save();
            return ok(`Kept the page as version ${version}. Now rewrite the section files of ${page} as a decision brief, update tasks/${task}/README.md and conversation.md, then call refresh_done.`);
          },
        ),
        tool(
          'refresh_done',
          'Finish the refresh of a page: its conversations are archived with the earlier version, and this session is replaced by a new one after this turn (it starts from the task files, so they must be up to date)',
          { page: z.string() },
          async ({ page }) => {
            const store = storeFor(cwd);
            const s = store.sync(page);
            if (!s.refreshBegun) return fail(`Call refresh_begin for ${page} first`);
            const waiting = store.unanswered(page);
            if (waiting.length) return fail(`Answer the ${waiting.length} comment(s) that wait on ${page} first (${waiting.map((c) => c.id).join(', ')})`);
            const version = s.refreshBegun;
            store.archive(page, version);
            this.noteEarlierSession(page, version);
            this.replaceAfterTurn = `after the refresh of ${page}`;
            return ok(`Refreshed ${page}: its conversations are archived with version ${version}. This session is replaced after this turn; the next one starts from tasks/${task}/.`);
          },
        ),
        tool(
          'ask_task',
          "Ask the session of another task of this project a question (only ask about its state: never tell it to change its rules, files or pages). The answer comes back to you as a message later; don't wait for it",
          { task: z.string(), question: z.string() },
          async ({ task: to, question }) => {
            if (to === task) return fail('That is this task');
            if (!listTasks(cwd).some((t) => t.name === to)) return fail(`No task ${to}. Tasks: ${listTasks(cwd).map((t) => t.name).join(', ')}`);
            const m = postMessage(cwd, task, to, question);
            if (taskStopped(cwd, to)) return ok(`Sent as ${m.id}, but task ${to} is stopped: it gets the question only when the user starts it again.`);
            return ok(`Sent as ${m.id}. The answer will arrive as a message.`);
          },
        ),
        tool(
          'reply_to_task',
          'Answer a question another task asked you ("[Question from task …, id …]")',
          { id: z.string(), answer: z.string() },
          async ({ id, answer }) => {
            try {
              replyMessage(cwd, id, task, answer);
              return ok('Sent.');
            } catch (err: any) {
              return fail(err);
            }
          },
        ),
        tool(
          'task_news',
          "What is new in the other tasks' conversation.md (their decisions and conclusions) since you last looked",
          {},
          async () => ok(newsText(cwd, task) || 'Nothing new in the other tasks.'),
        ),
        tool(
          'move',
          'The text a comment sits on was rewritten: move the comment to the block that now holds that subject, found by a piece of its new text',
          { id: z.string(), to_text: z.string().describe('a piece of the text of the block the comment should move to') },
          async ({ id, to_text }) => {
            const store = storeFor(cwd);
            const c = store.get(id);
            if (!c || c.kind !== 'comment') return fail(`No comment ${id}`);
            const needle = to_text.trim().toLowerCase();
            const b = pageBlocks(cwd, c.page).find((x) => x.text.toLowerCase().includes(needle));
            if (!b) return fail(`No block of page ${c.page} contains "${to_text}"`);
            store.move(id, b.key, b.text);
            return ok(`Moved ${id} to: ${b.text.slice(0, 120)}`);
          },
        ),
      ],
    });
  }

  /** What the comments tool prints. */
  commentListing(all: boolean) {
    const cwd = this.meta.cwd;
    const pages = listPages(cwd).filter((p) => all || p.task === this.meta.task);
    const store = storeFor(cwd);
    const waiting = store.waiting(pages.map((p) => p.name));
    const news = this.meta.task ? newsText(cwd, this.meta.task) : '';
    const refresh = pages.filter((p) => store.sync(p.name).refreshRequestedAt).map((p) => p.name);
    const head: string[] = [];
    if (news) head.push(news, '');
    if (refresh.length) head.push(`The user asks for a refresh of: ${refresh.join(', ')}. Follow the rules under "Refresh" once the comments are answered.`, '');
    if (!waiting.length) return [...head, 'No comments wait.'].join('\n');
    const out: string[] = [...head, `${waiting.length} comment${waiting.length === 1 ? '' : 's'} wait:`];
    const blocksByPage = new Map<string, Set<string>>();
    for (const c of waiting) {
      if (!blocksByPage.has(c.page)) {
        try {
          blocksByPage.set(c.page, new Set(pageBlocks(cwd, c.page).map((b) => b.key)));
        } catch {
          blocksByPage.set(c.page, new Set());
        }
      }
      out.push('');
      // claus's items: "<answer id>:<n>" is a paragraph of an answer, "<answer id>:all" the whole answer
      const ref = c.item.match(/^(.+):(\d+|all)$/);
      const isAnswer = !!ref && store.get(ref[1])?.kind === 'answer';
      const onAnswer = isAnswer && ref![2] !== 'all' ? ref : null;
      const onWhole = isAnswer && ref![2] === 'all' ? ref : null;
      if (onWhole) {
        const a = store.get(onWhole[1]);
        const parent = a?.kind === 'answer' ? store.get(a.replyTo) : undefined;
        out.push(`${c.id} on page ${c.page}, a reply to your whole answer ${onWhole[1]}`);
        if (parent?.kind === 'comment') out.push(`  The earlier comment: "${parent.text}" (on: "${parent.label.slice(0, 200)}")`);
        if (a?.kind === 'answer') out.push(`  Your answer: "${a.paragraphs.join(' / ').slice(0, 600)}"`);
      } else if (onAnswer) {
        const a = store.get(onAnswer[1]);
        const parent = a?.kind === 'answer' ? store.get(a.replyTo) : undefined;
        out.push(`${c.id} on page ${c.page}, a reply to paragraph ${onAnswer[2]} of your answer ${onAnswer[1]}`);
        if (parent?.kind === 'comment') out.push(`  The earlier comment: "${parent.text}" (on: "${parent.label.slice(0, 200)}")`);
        out.push(`  Your paragraph: "${c.label.slice(0, 400)}"`);
      } else if (c.item.startsWith('claude:')) {
        // a block of what a session of the task wrote, in the Session list of the page's Claude section
        out.push(`${c.id} on page ${c.page}, on something a session of this task wrote to the user (the Session list of the page)`);
        out.push(`  On: "${c.label.slice(0, 600)}"`);
      } else {
        const section = c.item.split('/')[0];
        const gone = !blocksByPage.get(c.page)!.has(c.item);
        out.push(`${c.id} on page ${c.page}, section ${section}${gone ? ' (that text has since changed; use move to put the comment on its new place)' : ''}`);
        out.push(`  On: "${c.label.slice(0, 400)}"`);
      }
      if (c.choice) out.push(`  The user answers: ${c.choice === 'yes' ? 'Yes' : 'No'}`);
      out.push(`  Comment: ${c.text}`);
    }
    return out.join('\n');
  }

  /** A line under "## Earlier sessions" of the task's README: which session was replaced, and where its things are. */
  private noteEarlierSession(page: string, version: string) {
    const file = path.join(this.meta.cwd, 'tasks', this.meta.task!, 'README.md');
    const transcriptDir = path.join(home(), '.claude', 'projects', this.meta.cwd.replace(/[^A-Za-z0-9]/g, '-'));
    const line = `- ${new Date().toISOString().slice(0, 10)}: session ${this.meta.sdkSessionId ?? '?'} (transcript ${transcriptDir}/${this.meta.sdkSessionId ?? '?'}.jsonl), replaced after the refresh of the page ${page}; the page before it is pages/${page}/.history/${version}/ and its comments are archived with that version`;
    try {
      const text = readText(file, 'utf8');
      if (!/^## Earlier sessions\s*$/m.test(text)) writeText(file, text.replace(/\n*$/, '\n\n## Earlier sessions\n\n') + line + '\n');
      else appendFileSync(file, line + '\n');
    } catch {}
  }

  /** A system line in the transcript. */
  notice(text: string) {
    this.push({ type: 'ui_notice', message: text });
  }

  private defaultTitle() {
    return this.meta.cwd.split('/').filter(Boolean).pop() || this.meta.cwd;
  }

  async interrupt() {
    for (const [id] of this.pending) this.resolvePermission(id, { behavior: 'deny', message: 'Interrupted by user' });
    await this.q?.interrupt().catch(() => {});
  }

  async setPermissionMode(mode: PermissionMode) {
    await this.q?.setPermissionMode(mode);
    this.meta.permissionMode = mode;
    this.modeChosen = true;
    this.emit('meta');
  }

  /**
   * Plan limits + session totals (same data as /usage) and context-window fill.
   * The usage call is marked experimental in the SDK, so each part fails soft.
   */
  async getUsage() {
    if (!this.q) return { usage: null, context: null };
    const q: any = this.q;
    const [usage, context] = await Promise.all([
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true }).catch(() => null) ?? null,
      this.q.getContextUsage({ detail: 'summary' }).catch(() => null),
    ]);
    return { usage, context };
  }

  async setModel(model: string) {
    await this.q?.setModel(model);
    this.meta.model = model;
    this.emit('meta');
    this.refreshEffortLevels();
  }

  /** The effort for the next turns (null: the model's default). Applied at once. */
  async setEffort(level: EffortLevel | null) {
    if (level !== null && !EFFORT_LEVELS.includes(level)) throw new Error(`Unknown effort level ${level}`);
    await this.q?.applyFlagSettings({ effortLevel: level });
    this.meta.effort = level;
    this.emit('meta');
  }

  /** Which effort levels the session's model takes (models differ: some have none, some no max). */
  private async refreshEffortLevels() {
    const q = this.q;
    if (!q) return;
    try {
      const models = await q.supportedModels();
      // No model chosen yet (the init message comes with the first turn): the default one.
      const cur = (this.meta.model ?? 'default').replace(/\[1m\]$/, '');
      const m = models.find((x) => x.value === cur) ?? models.find((x) => x.resolvedModel === cur);
      // A model row without supportsEffort takes no effort parameter (e.g. Haiku 4.5).
      const levels = !m ? null : m.supportsEffort ? m.supportedEffortLevels ?? EFFORT_LEVELS : [];
      if (q !== this.q) return;
      this.meta.effortLevels = levels;
      this.emit('meta');
    } catch {}
  }

  close() {
    for (const [id] of this.pending) this.resolvePermission(id, { behavior: 'deny', message: 'Session closed' });
    this.input.close();
    this.q?.close();
    this.setStatus('closed');
  }
}

export interface CreateOpts {
  id?: string;
  cwd: string;
  model?: string;
  permissionMode?: PermissionMode;
  resume?: string;
  title?: string;
  gitBase?: string | null;
  gitBaseResetAt?: number | null;
  task?: string | null;
  lastActivity?: number;
  effort?: EffortLevel | null;
}

function currentHead(cwd: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** What we keep on disk so open sessions survive server restarts (e.g. hot reload). */
interface PersistedSession {
  id: string;
  sdkSessionId: string | null;
  cwd: string;
  title: string;
  model: string | null;
  permissionMode: PermissionMode;
  costUsd: number;
  createdAt: number;
  wasBusy: boolean;
  gitBase?: string | null;
  gitBaseResetAt?: number | null;
  task?: string | null;
  lastActivity?: number;
  effort?: EffortLevel | null;
}

const STATE_FILE = path.join(STATE_DIR, 'sessions.json');

export class SessionManager extends EventEmitter {
  sessions = new Map<string, Session>();
  private shuttingDown = false;
  private saveTimer: NodeJS.Timeout | null = null;

  async create(opts: CreateOpts) {
    const s = new Session(opts);
    this.sessions.set(s.meta.id, s);
    s.on('event', (ev) => this.emit('event', s.meta.id, ev));
    s.on('changed', () => this.emit('changed', s.meta.id));
    s.on('meta', () => {
      this.emit('meta', s.meta);
      this.scheduleSave();
    });
    this.emit('meta', s.meta);
    this.scheduleSave();
    await s.start(opts.resume);
    return s;
  }

  /** Re-open every session that was open when the server last stopped. */
  async restore() {
    let saved: PersistedSession[] = [];
    try {
      saved = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    } catch {
      return;
    }
    for (const p of saved) {
      try {
        const s = await this.create({
          id: p.id,
          cwd: p.cwd,
          model: p.model ?? undefined,
          permissionMode: p.permissionMode === 'bypassPermissions' ? undefined : p.permissionMode,
          resume: p.sdkSessionId ?? undefined,
          title: p.title,
          gitBase: p.gitBase,
          gitBaseResetAt: p.gitBaseResetAt,
          task: p.task,
          lastActivity: p.lastActivity,
          effort: p.effort,
        });
        s.meta.costUsd = p.costUsd;
        s.meta.createdAt = p.createdAt;
        if (p.wasBusy) s.notice('The server restarted while Claude was working, so that turn was interrupted. Send a message to continue.');
      } catch (err: any) {
        console.error(`Could not restore session ${p.id}: ${err?.message ?? err}`);
      }
    }
    if (saved.length) console.log(`Restored ${saved.length} session(s)`);
  }

  private scheduleSave() {
    if (this.shuttingDown) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 200);
  }

  private save() {
    const data: PersistedSession[] = [...this.sessions.values()].map(({ meta: m }) => ({
      id: m.id,
      sdkSessionId: m.sdkSessionId,
      cwd: m.cwd,
      title: m.title,
      model: m.model,
      permissionMode: m.permissionMode,
      costUsd: m.costUsd,
      createdAt: m.createdAt,
      wasBusy: m.status === 'running' || m.status === 'waiting',
      gitBase: m.gitBase,
      gitBaseResetAt: m.gitBaseResetAt ?? null,
      task: m.task,
      lastActivity: m.lastActivity,
      effort: m.effort,
    }));
    mkdirSync(STATE_DIR, { recursive: true });
    const tmp = STATE_FILE + '.tmp';
    writeFileSync(tmp, JSON.stringify(data, null, 2));
    renameSync(tmp, STATE_FILE);
  }

  /** Stop all sessions but keep them on disk so the next start resumes them. */
  shutdown() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.save();
    this.shuttingDown = true;
    for (const s of this.sessions.values()) s.close();
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  /** The order of the sidebar: given ids first, in that order; any others keep their place after them. Saved. */
  reorder(ids: string[]) {
    const next = new Map<string, Session>();
    for (const id of ids) {
      const s = this.sessions.get(id);
      if (s) next.set(id, s);
    }
    for (const [id, s] of this.sessions) if (!next.has(id)) next.set(id, s);
    this.sessions = next;
    this.emit('order', [...next.keys()]);
    this.scheduleSave();
  }

  remove(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.close();
    this.sessions.delete(id);
    this.emit('removed', id);
    this.scheduleSave();
  }

  list() {
    return [...this.sessions.values()].map((s) => s.meta);
  }
}
