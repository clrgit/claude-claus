/**
 * Slash commands typed in the composer. Some are handled by the UI (they change the
 * session, or open a tab or panel); everything else is sent to Claude Code as typed,
 * which runs its own commands (/goal, /compact, /init, /effort …) and skills.
 */
import { actions, extCall, type PermissionMode, type SessionMeta } from './store';

export interface SlashCommand {
  name: string;
  aliases?: string[];
  args?: string; // hint, e.g. "<name>"
  argRequired?: boolean;
  argOptions?: string[]; // completions for the argument
  help: string;
  source: 'ui' | 'claude' | 'skill';
  run?: (arg: string, s: SessionMeta) => void; // only UI commands
}

const openTab = (id: string, tab: string, panel?: string) => window.dispatchEvent(new CustomEvent('open-tab', { detail: { id, tab, panel } }));

const MODES: PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'];

export const UI_COMMANDS: SlashCommand[] = [
  {
    name: 'clear',
    aliases: ['reset', 'new'],
    help: 'Clear the conversation and start a fresh one (it stays in claude --resume)',
    source: 'ui',
    run: (_a, s) => actions.fresh(s.id, true),
  },
  {
    name: 'model',
    args: '[model]',
    argOptions: ['opus', 'sonnet', 'haiku', 'fable'],
    help: 'Switch the model of this session',
    source: 'ui',
    run: (a, s) => actions.setModel(s.id, a),
  },
  {
    name: 'mode',
    args: '[mode]',
    argOptions: MODES,
    help: 'Permission mode: default, acceptEdits, plan, auto, bypassPermissions',
    source: 'ui',
    run: (a, s) => {
      const m = MODES.find((x) => x.toLowerCase() === a.toLowerCase());
      if (m) actions.setMode(s.id, m);
    },
  },
  {
    name: 'effort',
    args: '[level]',
    argOptions: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    help: 'How hard Claude thinks: low … max, or auto (the model default)',
    source: 'ui',
    run: (a, s) => {
      const v = a.toLowerCase();
      if (v === 'auto' || v === 'default') actions.setEffort(s.id, null);
      else if (['low', 'medium', 'high', 'xhigh', 'max'].includes(v)) actions.setEffort(s.id, v as any);
    },
  },
  { name: 'plan', help: 'Switch to plan mode (Shift+Tab cycles modes)', source: 'ui', run: (_a, s) => actions.setMode(s.id, 'plan') },
  { name: 'rename', aliases: ['name'], args: '<title>', argRequired: true, help: 'Rename this session', source: 'ui', run: (a, s) => actions.rename(s.id, a) },
  { name: 'usage', aliases: ['cost', 'stats'], help: 'Plan limits, tokens and cost', source: 'ui', run: () => window.dispatchEvent(new CustomEvent('open-usage')) },
  { name: 'context', help: 'What fills the context window', source: 'ui', run: () => window.dispatchEvent(new CustomEvent('open-usage')) },
  { name: 'mcp', help: 'MCP servers of this session', source: 'ui', run: (_a, s) => openTab(s.id, 'ext', 'mcp') },
  { name: 'skills', aliases: ['skill'], help: 'Skills of this session', source: 'ui', run: (_a, s) => openTab(s.id, 'ext', 'skills') },
  { name: 'files', aliases: ['file'], help: 'Project files: read them and ask Claude about lines', source: 'ui', run: (_a, s) => openTab(s.id, 'files') },
  { name: 'changes', aliases: ['diff'], help: 'Files changed since the session started', source: 'ui', run: (_a, s) => openTab(s.id, 'changes') },
  { name: 'git', help: 'The Git tab', source: 'ui', run: (_a, s) => openTab(s.id, 'git') },
  {
    name: 'reload',
    help: 'Restart Claude Code and resume this conversation (reads MCP servers and settings again)',
    source: 'ui',
    run: (_a, s) => {
      extCall(s.id, 'reload').catch((e) => alert(e.message));
    },
  },
  { name: 'stop', help: 'Interrupt Claude (Esc)', source: 'ui', run: (_a, s) => actions.interrupt(s.id) },
];

const PAGES: SlashCommand = { name: 'pages', help: "The task's pages", source: 'ui', run: (_a, s) => openTab(s.id, 'pages') };

// Claude Code commands that make no sense here (terminal-only), or that the UI does itself.
const HIDDEN = new Set(['color', 'focus', 'heapdump', 'workflow-launch-exec', 'extra-usage', 'agents', 'design-consent', 'design-revoke', 'exit', 'quit', 'terminal-setup', 'vim', 'theme', 'resume', 'continue']);

/** The UI's commands, then what the session offers (built-in commands and skills). */
export function allCommands(s: SessionMeta, live: { name: string; description: string; argumentHint?: string; aliases?: string[]; builtin?: boolean }[]) {
  const ui = s.task ? [...UI_COMMANDS, PAGES] : UI_COMMANDS;
  const taken = new Set(ui.flatMap((c) => [c.name, ...(c.aliases ?? [])]));
  const rest: SlashCommand[] = [];
  for (const c of live) {
    if (taken.has(c.name) || HIDDEN.has(c.name) || c.name.startsWith('_')) continue;
    taken.add(c.name);
    rest.push({
      name: c.name,
      aliases: c.aliases?.filter((a) => !taken.has(a)),
      args: c.argumentHint || undefined,
      argOptions: c.name === 'fast' ? ['on', 'off'] : c.name === 'advisor' ? ['fable', 'opus', 'sonnet', 'off'] : undefined,
      help: c.description.split('\n')[0],
      source: c.builtin ? 'claude' : 'skill',
    });
  }
  // Built-in commands before skills, each group by name.
  rest.sort((a, b) => (a.source === b.source ? a.name.localeCompare(b.name) : a.source === 'claude' ? -1 : 1));
  return [...ui, ...rest];
}

export function findCommand(cmds: SlashCommand[], name: string) {
  const n = name.toLowerCase();
  return cmds.find((c) => c.name === n || c.aliases?.includes(n));
}

/** "/name rest" → [name, rest]; null when the text is not a command. */
export function parseCommand(text: string): [string, string] | null {
  const m = text.trim().match(/^\/([\w:.-]+)(?:\s+([\s\S]*))?$/);
  return m ? [m[1], (m[2] ?? '').trim()] : null;
}

/** What the menu shows for the text typed so far. */
export function suggestions(cmds: SlashCommand[], text: string): { items: { cmd: SlashCommand; value: string; label: string; help: string }[]; phase: 'name' | 'arg' } | null {
  const name = text.match(/^\/([\w:.-]*)$/);
  if (name) {
    const q = name[1].toLowerCase();
    const score = (c: SlashCommand) => {
      const names = [c.name, ...(c.aliases ?? [])];
      if (names.some((n) => n === q)) return 0;
      if (names.some((n) => n.startsWith(q))) return 1;
      if (names.some((n) => n.split(/[:-]/).some((part) => part.startsWith(q)))) return 2;
      if (q.length > 1 && c.help.toLowerCase().includes(q)) return 3;
      return -1;
    };
    const items = cmds
      .map((c) => ({ c, s: score(c) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .map(({ c }) => ({ cmd: c, value: `/${c.name}`, label: `/${c.name}`, help: c.help }));
    return { items, phase: 'name' };
  }
  const arg = text.match(/^\/([\w:.-]+) (\S*)$/);
  if (arg) {
    const cmd = findCommand(cmds, arg[1]);
    if (!cmd?.argOptions) return null;
    const q = arg[2].toLowerCase();
    const items = cmd.argOptions.filter((o) => o.toLowerCase().startsWith(q)).map((o) => ({ cmd, value: `/${arg[1]} ${o}`, label: o, help: '' }));
    return { items, phase: 'arg' };
  }
  return null;
}
