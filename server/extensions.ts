/**
 * Skills and MCP servers of a session: what is on disk and in the settings files,
 * joined with what the running Claude Code session actually loaded.
 *
 * Skills are folders with a SKILL.md, in ~/.claude/skills (user) and
 * <project>/.claude/skills (project). Turning one off or down is the `skillOverrides`
 * setting, in the user's settings or the project's settings.local.json.
 *
 * MCP servers are configured through the `claude mcp` command (it owns ~/.claude.json),
 * so adding and removing servers here does exactly what the terminal would.
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { claudeExecutable, STATE_DIR } from './paths.js';

const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');

// --- Settings files -----------------------------------------------------------

export type SettingsScope = 'user' | 'project' | 'local';

export function settingsFile(scope: SettingsScope, cwd: string) {
  if (scope === 'user') return path.join(CONFIG_DIR, 'settings.json');
  return path.join(cwd, '.claude', scope === 'project' ? 'settings.json' : 'settings.local.json');
}

function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err: any) {
    if (err?.code === 'ENOENT') return {};
    throw new Error(`Could not read ${file}: ${err?.message ?? err}`);
  }
}

/** Change one settings file, keeping every other key (written atomically). */
function editSettings(file: string, change: (s: any) => void) {
  const s = readJson(file);
  change(s);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.claus.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  renameSync(tmp, file);
}

// --- Skills -------------------------------------------------------------------

export type SkillState = 'on' | 'name-only' | 'user-invocable-only' | 'off';
const STATES: SkillState[] = ['on', 'name-only', 'user-invocable-only', 'off'];

export interface SkillInfo {
  name: string;
  description: string;
  scope: 'user' | 'project' | 'synced' | 'loaded'; // 'loaded': known only from the session (plugin, command, bundled)
  dir: string | null;
  file: string | null;
  editable: boolean;
  loaded: boolean | null; // in the running session's list (null: no session to ask)
  state: SkillState;
  stateFrom: SettingsScope | null; // the settings file that sets it (null: default on)
  argumentHint?: string;
}

interface LiveCommand {
  name: string;
  description: string;
  argumentHint?: string;
  builtin?: boolean;
}

/** Folders that hold skills for this project: user, synced, and the project's (cwd and its repository root). */
function skillRoots(cwd: string, root: string | null) {
  const roots: { dir: string; scope: 'user' | 'project' | 'synced' }[] = [
    { dir: path.join(CONFIG_DIR, 'skills'), scope: 'user' },
    { dir: path.join(CONFIG_DIR, 'skills', 'synced'), scope: 'synced' },
    { dir: path.join(cwd, '.claude', 'skills'), scope: 'project' },
  ];
  if (root && path.resolve(root) !== path.resolve(cwd)) roots.push({ dir: path.join(root, '.claude', 'skills'), scope: 'project' });
  return roots;
}

/** name and description from a SKILL.md's front matter (a small YAML subset: key: value, folded lines). */
export function frontMatter(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const out: Record<string, string> = {};
  let key: string | null = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (kv) {
      key = kv[1];
      const v = kv[2].trim();
      out[key] = /^[>|][-+]?$/.test(v) ? '' : v.replace(/^(['"])(.*)\1$/, '$2');
    } else if (key && /^\s+\S/.test(line)) out[key] = `${out[key]} ${line.trim()}`.trim();
  }
  return out;
}

function overrides(cwd: string) {
  const by: Record<string, { state: SkillState; from: SettingsScope }> = {};
  // Later wins: user < project < local, as Claude Code merges settings.
  for (const scope of ['user', 'project', 'local'] as SettingsScope[]) {
    let s: any;
    try {
      s = readJson(settingsFile(scope, cwd));
    } catch {
      continue;
    }
    for (const [k, v] of Object.entries<any>(s?.skillOverrides ?? {})) if (STATES.includes(v)) by[k] = { state: v, from: scope };
  }
  return by;
}

export function listSkills(cwd: string, root: string | null, live: LiveCommand[] | null): SkillInfo[] {
  const ov = overrides(cwd);
  const liveNames = new Set((live ?? []).filter((c) => !c.builtin).map((c) => c.name));
  const out: SkillInfo[] = [];
  const seen = new Set<string>();
  for (const r of skillRoots(cwd, root)) {
    let entries: string[] = [];
    try {
      entries = readdirSync(r.dir);
    } catch {
      continue;
    }
    for (const e of entries.sort()) {
      if (e.startsWith('.') || (r.scope === 'user' && e === 'synced')) continue;
      const dir = path.join(r.dir, e);
      const file = path.join(dir, 'SKILL.md');
      if (!existsSync(file) || seen.has(dir)) continue;
      seen.add(dir);
      let fm: Record<string, string> = {};
      try {
        fm = frontMatter(readFileSync(file, 'utf8'));
      } catch {}
      const name = fm.name || e;
      const o = ov[name];
      out.push({
        name,
        description: fm.description ?? '',
        scope: r.scope,
        dir,
        file,
        editable: r.scope !== 'synced',
        loaded: live ? liveNames.has(name) : null,
        state: o?.state ?? 'on',
        stateFrom: o?.from ?? null,
        argumentHint: fm['argument-hint'],
      });
    }
  }
  // What the session has that is not a skill folder we know: plugin skills, commands, bundled skills.
  const known = new Set(out.map((s) => s.name));
  for (const c of live ?? []) {
    if (c.builtin || known.has(c.name)) continue;
    known.add(c.name);
    const o = ov[c.name];
    out.push({ name: c.name, description: c.description, scope: 'loaded', dir: null, file: null, editable: false, loaded: true, state: o?.state ?? 'on', stateFrom: o?.from ?? null, argumentHint: c.argumentHint || undefined });
  }
  // Overrides for skills that exist nowhere any more still show, so they can be cleared.
  for (const [name, o] of Object.entries(ov)) {
    if (known.has(name)) continue;
    out.push({ name, description: '', scope: 'loaded', dir: null, file: null, editable: false, loaded: live ? false : null, state: o.state, stateFrom: o.from });
  }
  return out;
}

/**
 * Set the override of a skill in the user's settings (all projects) or this project's
 * settings.local.json. 'on' clears it, unless a file it outranks sets something else.
 * Returns a note when a file that outranks the chosen one still decides.
 */
export function setSkillState(cwd: string, name: string, state: SkillState, scope: 'user' | 'local') {
  if (!STATES.includes(state)) throw new Error(`Unknown skill state ${state}`);
  if (!name || name.length > 200) throw new Error('Bad skill name');
  const get = (s: SettingsScope): SkillState | undefined => {
    try {
      return readJson(settingsFile(s, cwd))?.skillOverrides?.[name];
    } catch {
      return undefined;
    }
  };
  // Settings merge user < project < local.
  const below = scope === 'local' ? [get('user'), get('project')] : [];
  const explicit = state !== 'on' || below.some((v) => v && v !== 'on');
  const file = settingsFile(scope, cwd);
  if (explicit || get(scope) !== undefined)
    editSettings(file, (j) => {
      const o = { ...(j.skillOverrides ?? {}) };
      if (explicit) o[name] = state;
      else delete o[name];
      if (Object.keys(o).length) j.skillOverrides = o;
      else delete j.skillOverrides;
    });
  if (scope === 'user') {
    const above = get('local') ?? get('project');
    if (above && above !== state) return `This project's settings set ${name} to "${above}", which wins here.`;
  }
  return null;
}

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function createSkill(cwd: string, root: string | null, o: { scope: 'user' | 'project'; name: string; description: string; body?: string }) {
  const name = String(o.name ?? '').trim();
  if (!SKILL_NAME.test(name)) throw new Error('Skill names are lower case letters, digits and dashes (up to 64)');
  const description = String(o.description ?? '').replace(/\s+/g, ' ').trim();
  if (!description) throw new Error('A skill needs a description: Claude reads it to decide when to use the skill');
  const base = o.scope === 'user' ? path.join(CONFIG_DIR, 'skills') : path.join(root ?? cwd, '.claude', 'skills');
  const dir = path.join(base, name);
  if (existsSync(dir)) throw new Error(`${dir} already exists`);
  mkdirSync(dir, { recursive: true });
  const body = (o.body ?? '').trim() || `# ${name}\n\nInstructions for Claude go here.`;
  const file = path.join(dir, 'SKILL.md');
  writeFileSync(file, `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`);
  return file;
}

/** The skill folder a path belongs to, if it is an editable skill of this project or the user. */
function skillDirOf(cwd: string, root: string | null, p: string) {
  const real = (x: string) => {
    try {
      return realpathSync(x);
    } catch {
      return path.resolve(x);
    }
  };
  const target = real(p);
  for (const r of skillRoots(cwd, root)) {
    if (r.scope === 'synced') continue;
    const base = real(r.dir);
    const rel = path.relative(base, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const first = rel.split(path.sep)[0];
    if (first.startsWith('.') || (r.scope === 'user' && first === 'synced')) continue;
    return path.join(base, first);
  }
  return null;
}

export function readSkill(cwd: string, root: string | null, file: string) {
  const dir = skillDirOf(cwd, root, file);
  if (!dir || path.basename(file) !== 'SKILL.md') throw new Error('Not a skill file of this project or user');
  const files = listFiles(dir);
  return { file, content: readFileSync(file, 'utf8'), files };
}

function listFiles(dir: string, prefix = '', depth = 0): string[] {
  if (depth > 3) return [];
  let out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out = out.concat(listFiles(path.join(dir, e.name), rel, depth + 1));
    else out.push(rel);
    if (out.length > 200) break;
  }
  return out;
}

export function saveSkill(cwd: string, root: string | null, file: string, content: string) {
  const dir = skillDirOf(cwd, root, file);
  if (!dir || path.basename(file) !== 'SKILL.md') throw new Error('Not a skill file of this project or user');
  if (!/^---\r?\n[\s\S]*?\r?\n---/.test(content)) throw new Error('A SKILL.md starts with front matter between --- lines (name, description)');
  if (!frontMatter(content).description) throw new Error('The front matter needs a description');
  writeFileSync(file, content);
}

/** Move a skill folder out of the way (to claus's trash), so it can be put back by hand. */
export function deleteSkill(cwd: string, root: string | null, dir: string) {
  const d = skillDirOf(cwd, root, dir);
  if (!d || path.resolve(d) !== path.resolve(realpathSync(dir))) throw new Error('Not a skill folder of this project or user');
  const trash = path.join(STATE_DIR, 'trash', 'skills');
  mkdirSync(trash, { recursive: true });
  const to = path.join(trash, `${new Date().toISOString().replace(/[:.]/g, '-')}-${path.basename(d)}`);
  try {
    renameSync(d, to);
  } catch (err: any) {
    if (err?.code !== 'EXDEV') throw err;
    // Another file system: copy, then remove.
    spawnSync('cp', ['-a', d, to]);
    if (!existsSync(path.join(to, 'SKILL.md'))) throw new Error(`Could not move ${d} to ${to}`);
    spawnSync('rm', ['-rf', d]);
  }
  return to;
}

// --- MCP servers ----------------------------------------------------------------

export interface McpServerView {
  name: string;
  status: string; // connected | failed | needs-auth | pending | disabled | not-loaded
  scope: string | null; // user | project | local | dynamic | claudeai | managed | plugin | sdk …
  source: string | null;
  serverInfo?: { name: string; version: string };
  error?: string;
  config?: any; // secrets masked
  tools: { name: string; description?: string; readOnly?: boolean; destructive?: boolean }[];
  removable: boolean; // configured in a scope `claude mcp remove` can change
  approval?: 'pending' | 'approved' | 'rejected'; // .mcp.json servers
}

const MASK = '••••••';
function maskConfig(c: any) {
  if (!c || typeof c !== 'object') return c;
  const out: any = { ...c };
  for (const k of ['env', 'headers']) {
    if (out[k] && typeof out[k] === 'object') out[k] = Object.fromEntries(Object.keys(out[k]).map((x) => [x, MASK]));
  }
  if (typeof out.url === 'string') out.url = out.url.replace(/([?&](?:key|token|api[_-]?key|secret|auth)[^=]*=)[^&]+/gi, `$1${MASK}`);
  if (Array.isArray(out.args)) out.args = out.args.map((a: unknown) => (typeof a === 'string' && /^(sk-|ghp_|xox[bp]-|Bearer )/.test(a) ? MASK : a));
  return out;
}

/** The project's .mcp.json servers, and whether this project approved them. */
function projectMcp(cwd: string) {
  const file = path.join(cwd, '.mcp.json');
  let servers: Record<string, any> = {};
  try {
    servers = readJson(file)?.mcpServers ?? {};
  } catch {}
  const merged: any = {};
  for (const scope of ['user', 'project', 'local'] as SettingsScope[]) {
    let s: any;
    try {
      s = readJson(settingsFile(scope, cwd));
    } catch {
      continue;
    }
    for (const k of ['enableAllProjectMcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers']) if (k in s) merged[k] = s[k];
  }
  const approval = (name: string): McpServerView['approval'] =>
    (merged.disabledMcpjsonServers ?? []).includes(name) ? 'rejected' : merged.enableAllProjectMcpServers || (merged.enabledMcpjsonServers ?? []).includes(name) ? 'approved' : 'pending';
  return { file, servers, approval };
}

export function listMcp(cwd: string, live: any[] | null): McpServerView[] {
  const proj = projectMcp(cwd);
  const out: McpServerView[] = (live ?? []).map((s) => ({
    name: s.name,
    status: s.status,
    scope: s.scope ?? null,
    source: s.source ?? s.scope ?? null,
    serverInfo: s.serverInfo,
    error: s.error,
    config: maskConfig(s.config),
    tools: (s.tools ?? []).map((t: any) => ({ name: t.name, description: t.description, readOnly: t.annotations?.readOnly, destructive: t.annotations?.destructive })),
    removable: ['user', 'project', 'local'].includes(s.scope ?? s.source),
    approval: (s.scope ?? s.source) === 'project' && proj.servers[s.name] ? proj.approval(s.name) : undefined,
  }));
  // .mcp.json servers the session does not have (not approved yet, or added since it started).
  for (const [name, config] of Object.entries(proj.servers)) {
    if (out.some((s) => s.name === name)) continue;
    out.push({ name, status: 'not-loaded', scope: 'project', source: 'project', config: maskConfig(config), tools: [], removable: true, approval: proj.approval(name) });
  }
  return out;
}

/** Approve or reject a project (.mcp.json) server for this project only (settings.local.json). */
export function setMcpApproval(cwd: string, name: string, approve: boolean) {
  editSettings(settingsFile('local', cwd), (j) => {
    const en = new Set<string>(j.enabledMcpjsonServers ?? []);
    const dis = new Set<string>(j.disabledMcpjsonServers ?? []);
    (approve ? en : dis).add(name);
    (approve ? dis : en).delete(name);
    j.enabledMcpjsonServers = [...en];
    j.disabledMcpjsonServers = [...dis];
    if (!j.enabledMcpjsonServers.length) delete j.enabledMcpjsonServers;
    if (!j.disabledMcpjsonServers.length) delete j.disabledMcpjsonServers;
  });
}

function findClaude() {
  const c = claudeExecutable();
  if (c) return c;
  throw new Error('The claude command was not found (set CLAUS_CLAUDE to its path)');
}

function runClaude(cwd: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    execFile(findClaude(), args, { cwd, timeout: 30_000, maxBuffer: 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || stdout || err.message).toString().trim()));
      else resolve((stdout || stderr).toString().trim());
    });
  });
}

const MCP_NAME = /^[A-Za-z0-9_-]{1,64}$/;

export interface McpAdd {
  name: string;
  scope: 'local' | 'user' | 'project';
  type: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

export async function addMcp(cwd: string, a: McpAdd) {
  if (!MCP_NAME.test(a.name ?? '')) throw new Error('Server names are letters, digits, - and _');
  if (!['local', 'user', 'project'].includes(a.scope)) throw new Error(`Unknown scope ${a.scope}`);
  let config: any;
  if (a.type === 'stdio') {
    if (!a.command?.trim()) throw new Error('A stdio server needs a command');
    config = { type: 'stdio', command: a.command.trim(), args: (a.args ?? []).filter((x) => x !== ''), ...(a.env && Object.keys(a.env).length ? { env: a.env } : {}) };
  } else if (a.type === 'http' || a.type === 'sse') {
    if (!/^https?:\/\//.test(a.url ?? '')) throw new Error('The URL must start with http:// or https://');
    config = { type: a.type, url: a.url, ...(a.headers && Object.keys(a.headers).length ? { headers: a.headers } : {}) };
  } else throw new Error(`Unknown server type ${a.type}`);
  // `--` so a name can never be read as an option.
  return runClaude(cwd, ['mcp', 'add-json', '--scope', a.scope, '--', a.name, JSON.stringify(config)]);
}

export async function removeMcp(cwd: string, name: string, scope: string) {
  if (!MCP_NAME.test(name ?? '')) throw new Error('Bad server name');
  if (!['local', 'user', 'project'].includes(scope)) throw new Error(`Servers of scope ${scope} are not configured here`);
  return runClaude(cwd, ['mcp', 'remove', '--scope', scope, '--', name]);
}

// --- Permission mode ----------------------------------------------------------------

const MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'];
const ESCALATING = ['bypassPermissions', 'auto', 'acceptEdits'];

/**
 * The mode a session starts in when none is given, as Claude Code picks it (and `claude`
 * in a terminal): permissions.defaultMode from the settings, else auto. A project's
 * committed settings may not escalate it. Only a prediction for the UI: Claude Code
 * decides (it falls back to default where auto mode is unavailable), and its init
 * message then says which mode it is in.
 */
export function defaultPermissionMode(cwd: string): string {
  const managed = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode/managed-settings.json' : '/etc/claude-code/managed-settings.json';
  const tiers: [string, string][] = [
    ['managed', managed],
    ['local', settingsFile('local', cwd)],
    ['project', settingsFile('project', cwd)],
    ['user', settingsFile('user', cwd)],
  ];
  for (const [tier, file] of tiers) {
    let mode: unknown;
    try {
      mode = readJson(file)?.permissions?.defaultMode;
    } catch {
      continue;
    }
    if (typeof mode !== 'string' || !MODES.includes(mode)) continue;
    if (tier === 'project' && ESCALATING.includes(mode)) continue;
    return mode;
  }
  return 'auto';
}

