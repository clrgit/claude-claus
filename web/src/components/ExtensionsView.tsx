import { useCallback, useEffect, useMemo, useState } from 'react';
import { extCall, useStore } from '../store';

type SkillState = 'on' | 'name-only' | 'user-invocable-only' | 'off';

interface SkillInfo {
  name: string;
  description: string;
  scope: 'user' | 'project' | 'synced' | 'loaded';
  dir: string | null;
  file: string | null;
  editable: boolean;
  loaded: boolean | null;
  state: SkillState;
  stateFrom: 'user' | 'project' | 'local' | null;
  argumentHint?: string;
}

interface McpServerView {
  name: string;
  status: string;
  scope: string | null;
  source: string | null;
  serverInfo?: { name: string; version: string };
  error?: string;
  config?: any;
  tools: { name: string; description?: string; readOnly?: boolean; destructive?: boolean }[];
  removable: boolean;
  approval?: 'pending' | 'approved' | 'rejected';
}

interface Listing {
  cwd: string;
  root: string | null;
  running: boolean;
  skills: SkillInfo[];
  mcp: McpServerView[];
}

const STATE_LABEL: Record<SkillState, string> = {
  on: 'On',
  'name-only': 'Name only',
  'user-invocable-only': 'Only via /name',
  off: 'Off',
};
const STATE_HELP = 'On: Claude sees the skill and its description. Name only: listed without its description (saves context). Only via /name: hidden from Claude, you can still type /name. Off: hidden from both.';

const SCOPE_TITLE: Record<SkillInfo['scope'], string> = {
  project: 'Project skills',
  user: 'Your skills (all projects)',
  synced: 'Synced from claude.ai',
  loaded: 'Plugins, commands and others',
};

const STATUS_DOT: Record<string, string> = { connected: 'idle', failed: 'error', 'needs-auth': 'waiting', pending: 'starting' };
const tilde = (p: string) => p.replace(/^\/home\/[^/]+/, '~');

export function ExtensionsView({ sessionId, busy: sessionBusy, request }: { sessionId: string; busy: boolean; request?: { panel: 'skills' | 'mcp'; at: number } | null }) {
  const extVersion = useStore((s) => s.extVersion);
  const [panel, setPanel] = useState<'skills' | 'mcp'>(() => (localStorage.getItem('extPanel') === 'mcp' ? 'mcp' : 'skills'));
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);

  const load = useCallback(() => {
    extCall<Listing>(sessionId, 'list')
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [sessionId]);
  useEffect(load, [load, extVersion]);
  useEffect(() => localStorage.setItem('extPanel', panel), [panel]);
  useEffect(() => {
    if (request) setPanel(request.panel);
  }, [request]);

  /** Run a request, show its error or note, then reload the lists. */
  const run = async (label: string, q: string, params: Record<string, unknown> = {}) => {
    setWorking(label);
    setError(null);
    setNote(null);
    try {
      const r = await extCall<any>(sessionId, q, params);
      if (r?.needsReload) setNeedsReload(true);
      if (r?.note) setNote(r.note);
      if (r?.movedTo) setNote(`Moved to ${tilde(r.movedTo)} (move it back to restore it).`);
      if (q === 'reload') setNeedsReload(false);
      return r;
    } catch (e: any) {
      setError(e.message);
      throw e;
    } finally {
      setWorking(null);
      // A reload restarts the session: give it a moment before asking it again.
      setTimeout(load, q === 'reload' ? 1500 : 0);
    }
  };

  return (
    <div className="ext">
      <div className="ext-bar">
        <div className="seg">
          <button className={panel === 'skills' ? 'on' : ''} onClick={() => setPanel('skills')}>
            Skills {data && <span className="tab-count">{data.skills.length}</span>}
          </button>
          <button className={panel === 'mcp' ? 'on' : ''} onClick={() => setPanel('mcp')}>
            MCP servers {data && <span className="tab-count">{data.mcp.length}</span>}
          </button>
        </div>
        {working && <span className="dim small">{working}…</span>}
        <span className="spacer" />
        <button onClick={load} title="Read the lists again">
          Refresh
        </button>
        <button
          disabled={sessionBusy || !!working}
          onClick={() => run('Reloading the session', 'reload').catch(() => {})}
          title={sessionBusy ? 'Claude is working: wait for the turn to end' : 'Restart Claude Code and resume this conversation, so it reads MCP servers, skills and settings again'}
        >
          ↻ Reload session
        </button>
      </div>
      {needsReload && (
        <div className="warn-box small ext-banner">
          The MCP configuration changed. The session picks it up when it reloads (the conversation is kept).
          <button className="primary" disabled={sessionBusy || !!working} onClick={() => run('Reloading the session', 'reload').catch(() => {})}>
            Reload now
          </button>
        </div>
      )}
      {error && (
        <div className="ext-error small" onClick={() => setError(null)} title="Click to dismiss">
          {error}
        </div>
      )}
      {note && (
        <div className="ext-note small" onClick={() => setNote(null)} title="Click to dismiss">
          {note}
        </div>
      )}
      {data && !data.running && <div className="dim small ext-banner">The session is not running, so this shows the files and settings only.</div>}
      {!data ? (
        <div className="dim small ext-body">Loading…</div>
      ) : panel === 'skills' ? (
        <SkillsPanel sessionId={sessionId} data={data} run={run} working={!!working} />
      ) : (
        <McpPanel data={data} run={run} working={!!working} />
      )}
    </div>
  );
}

type Run = (label: string, q: string, params?: Record<string, unknown>) => Promise<any>;

// --- Skills -------------------------------------------------------------------

function SkillsPanel({ sessionId, data, run, working }: { sessionId: string; data: Listing; run: Run; working: boolean }) {
  const [filter, setFilter] = useState('');
  const [overrideScope, setOverrideScope] = useState<'local' | 'user'>(() => (localStorage.getItem('skillOverrideScope') === 'user' ? 'user' : 'local'));
  const [editing, setEditing] = useState<SkillInfo | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => localStorage.setItem('skillOverrideScope', overrideScope), [overrideScope]);

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const shown = data.skills.filter((s) => !f || s.name.toLowerCase().includes(f) || s.description.toLowerCase().includes(f));
    return (['project', 'user', 'synced', 'loaded'] as const).map((scope) => ({ scope, skills: shown.filter((s) => s.scope === scope) })).filter((g) => g.skills.length);
  }, [data.skills, filter]);

  return (
    <div className="ext-body">
      <div className="ext-tools">
        <input className="ext-filter" placeholder="Filter skills" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="checks" title="Where a changed On / Off setting is saved (skillOverrides)">
          <span className="dim small">Settings apply to:</span>
          <label>
            <input type="radio" checked={overrideScope === 'local'} onChange={() => setOverrideScope('local')} /> this project
          </label>
          <label>
            <input type="radio" checked={overrideScope === 'user'} onChange={() => setOverrideScope('user')} /> all projects
          </label>
        </span>
        <span className="spacer" />
        <button className="primary" onClick={() => setCreating(true)}>
          + New skill
        </button>
      </div>
      {!groups.length && <div className="dim small">{filter ? 'No skill matches.' : 'No skills yet. Make one with + New skill.'}</div>}
      {groups.map((g) => (
        <section key={g.scope} className="ext-group">
          <h3>
            {SCOPE_TITLE[g.scope]} <span className="dim small">{g.skills.length}</span>
          </h3>
          {g.skills.map((s) => (
            <div key={`${s.scope}:${s.dir ?? s.name}`} className={`ext-row${s.state === 'off' ? ' off' : ''}`}>
              <div className="ext-main">
                <div className="ext-name">
                  <code>/{s.name}</code>
                  {s.argumentHint && <span className="dim small"> {s.argumentHint}</span>}
                  {s.loaded === false && s.state !== 'off' && s.scope !== 'loaded' && (
                    <span className="chip part" title="The running session does not list it: reload the session, or check the SKILL.md front matter">
                      not loaded
                    </span>
                  )}
                  {s.loaded === false && s.scope === 'loaded' && (
                    <span className="chip miss" title="Only an override remains for this name">
                      not found
                    </span>
                  )}
                  {s.stateFrom && (
                    <span className="dim small" title={`Set in the ${s.stateFrom} settings`}>
                      · {s.stateFrom === 'local' ? 'this project' : s.stateFrom === 'user' ? 'all projects' : 'project settings'}
                    </span>
                  )}
                </div>
                {s.description && <div className="ext-desc dim small">{s.description}</div>}
                {s.dir && <div className="ext-path dim small">{tilde(s.dir)}</div>}
              </div>
              <div className="ext-actions">
                <select
                  value={s.state}
                  disabled={working}
                  title={STATE_HELP}
                  onChange={(e) => run(`Setting ${s.name}`, 'skillState', { name: s.name, state: e.target.value, scope: overrideScope }).catch(() => {})}
                >
                  {(Object.keys(STATE_LABEL) as SkillState[]).map((k) => (
                    <option key={k} value={k}>
                      {STATE_LABEL[k]}
                    </option>
                  ))}
                </select>
                {s.editable && s.file && <button onClick={() => setEditing(s)}>Edit</button>}
                {s.editable && s.dir && (
                  <button
                    className="danger"
                    disabled={working}
                    onClick={() => confirm(`Delete the skill ${s.name}?\n\n${s.dir} is moved to claus's trash folder, so it can be restored by hand.`) && run(`Deleting ${s.name}`, 'skillDelete', { dir: s.dir }).catch(() => {})}
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
      ))}
      {editing && <SkillEditor sessionId={sessionId} skill={editing} run={run} onClose={() => setEditing(null)} />}
      {creating && <NewSkill data={data} run={run} onClose={() => setCreating(false)} />}
    </div>
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function SkillEditor({ sessionId, skill, run, onClose }: { sessionId: string; skill: SkillInfo; run: Run; onClose: () => void }) {
  const [content, setContent] = useState<string | null>(null);
  const [original, setOriginal] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const close = useCallback(() => {
    if (content !== null && content !== original && !confirm('Discard your changes to this skill?')) return;
    onClose();
  }, [content, original, onClose]);
  useEscape(close);
  useEffect(() => {
    extCall<{ content: string; files: string[] }>(sessionId, 'skillRead', { file: skill.file })
      .then((r) => {
        setContent(r.content);
        setOriginal(r.content);
        setFiles(r.files);
      })
      .catch((e) => setErr(e.message));
  }, [sessionId, skill.file]);
  const save = async () => {
    try {
      await run(`Saving ${skill.name}`, 'skillSave', { file: skill.file, content });
      onClose();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal ext-editor" onClick={(e) => e.stopPropagation()}>
        <h2>
          Skill <code>{skill.name}</code>
        </h2>
        <div className="dim small">{tilde(skill.file!)}</div>
        {files.length > 1 && <div className="dim small">Also in its folder: {files.filter((f) => f !== 'SKILL.md').join(', ')}</div>}
        {err && <div className="ext-error small">{err}</div>}
        {content === null ? (
          <div className="dim small">Loading…</div>
        ) : (
          <textarea
            className="ext-textarea"
            spellCheck={false}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                e.preventDefault();
                save();
              }
            }}
          />
        )}
        <div className="modal-actions">
          <span className="dim small">Ctrl+S saves</span>
          <span className="spacer" />
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={content === null || content === original} onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function NewSkill({ data, run, onClose }: { data: Listing; run: Run; onClose: () => void }) {
  const [scope, setScope] = useState<'project' | 'user'>('project');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEscape(onClose);
  const validName = /^[a-z0-9][a-z0-9-]{0,63}$/.test(name);
  const where = scope === 'user' ? '~/.claude/skills' : `${tilde(data.root ?? data.cwd)}/.claude/skills`;
  const create = async () => {
    try {
      await run(`Making ${name}`, 'skillCreate', { scope, name, description, body });
      onClose();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal ext-editor" onClick={(e) => e.stopPropagation()}>
        <h2>New skill</h2>
        <div className="checks">
          <span className="dim small">For:</span>
          <label>
            <input type="radio" checked={scope === 'project'} onChange={() => setScope('project')} /> this project
          </label>
          <label>
            <input type="radio" checked={scope === 'user'} onChange={() => setScope('user')} /> all my projects
          </label>
        </div>
        <label>
          Name (you type it as /name)
          <input autoFocus value={name} placeholder="e.g. release-notes" onChange={(e) => setName(e.target.value.toLowerCase().replace(/[\s_]+/g, '-'))} />
        </label>
        <div className="dim small">
          Made as <code>{where}/{name || 'NAME'}/SKILL.md</code>
          {name && !validName && <span className="err"> · lower case letters, digits and dashes</span>}
        </div>
        <label>
          Description (Claude reads this to decide when to use it)
          <textarea rows={2} value={description} placeholder="What it does, and when to use it" onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label>
          Instructions (Markdown)
          <textarea className="ext-textarea short" spellCheck={false} value={body} placeholder={`# ${name || 'name'}\n\nSteps Claude should follow…`} onChange={(e) => setBody(e.target.value)} />
        </label>
        {err && <div className="ext-error small">{err}</div>}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!validName || !description.trim()} onClick={create}>
            Make skill
          </button>
        </div>
      </div>
    </div>
  );
}

// --- MCP servers ----------------------------------------------------------------

function describeConfig(c: any) {
  if (!c) return '';
  if (c.url) return `${c.type ?? 'http'} ${c.url}`;
  if (c.command) return [c.command, ...(c.args ?? [])].join(' ');
  return c.type ?? '';
}

function McpPanel({ data, run, working }: { data: Listing; run: Run; working: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const toggleOpen = (n: string) => {
    const next = new Set(open);
    next.has(n) ? next.delete(n) : next.add(n);
    setOpen(next);
  };
  return (
    <div className="ext-body">
      <div className="ext-tools">
        <span className="dim small">Servers from your settings, the project's .mcp.json, plugins and claude.ai, as this session sees them.</span>
        <span className="spacer" />
        <button className="primary" onClick={() => setAdding(true)}>
          + Add server
        </button>
      </div>
      {!data.mcp.length && <div className="dim small">No MCP servers.</div>}
      {data.mcp.map((m) => {
        const live = data.running && m.status !== 'not-loaded';
        const scope = m.scope ?? m.source;
        return (
          <div key={m.name} className={`ext-row${m.status === 'disabled' ? ' off' : ''}`}>
            <div className="ext-main">
              <div className="ext-name">
                <span className={`status-dot ${STATUS_DOT[m.status] ?? ''}`} />
                <b>{m.name}</b>
                <span className="dim small">{m.status === 'not-loaded' ? 'not loaded' : m.status}</span>
                {scope && <span className="mcp-scope small">{scope}</span>}
                {m.serverInfo && (
                  <span className="dim small">
                    {m.serverInfo.name} {m.serverInfo.version}
                  </span>
                )}
                {m.approval === 'pending' && <span className="chip part">needs approval</span>}
                {m.approval === 'rejected' && <span className="chip miss">rejected</span>}
              </div>
              {describeConfig(m.config) && <div className="ext-path dim small">{describeConfig(m.config)}</div>}
              {m.config?.env && <div className="ext-path dim small">env: {Object.keys(m.config.env).join(', ')}</div>}
              {m.error && <div className="ext-error-inline small">{m.error}</div>}
              {m.status === 'needs-auth' && (
                <div className="dim small">
                  Sign in from a terminal: <code>claude mcp login {m.name}</code>, then Reconnect.
                </div>
              )}
              {m.tools.length > 0 && (
                <button className="link small" onClick={() => toggleOpen(m.name)}>
                  {open.has(m.name) ? '▾' : '▸'} {m.tools.length} tool{m.tools.length === 1 ? '' : 's'}
                </button>
              )}
              {open.has(m.name) && (
                <ul className="mcp-tools">
                  {m.tools.map((t) => (
                    <li key={t.name}>
                      <code>{t.name}</code>
                      {t.readOnly && <span className="chip ok">read-only</span>}
                      {t.destructive && <span className="chip miss">destructive</span>}
                      {t.description && <span className="dim small"> {t.description.split('\n')[0].slice(0, 200)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="ext-actions">
              {m.approval && m.approval !== 'approved' && (
                <button disabled={working} onClick={() => run(`Approving ${m.name}`, 'mcpApprove', { name: m.name, approve: true }).catch(() => {})} title="Allow this .mcp.json server in this project (settings.local.json)">
                  Approve
                </button>
              )}
              {m.approval === 'approved' && m.scope === 'project' && (
                <button disabled={working} onClick={() => run(`Rejecting ${m.name}`, 'mcpApprove', { name: m.name, approve: false }).catch(() => {})} title="Do not use this .mcp.json server in this project">
                  Reject
                </button>
              )}
              {live && m.source !== 'sdk' && (
                <button disabled={working} onClick={() => run(`${m.status === 'disabled' ? 'Enabling' : 'Disabling'} ${m.name}`, 'mcpToggle', { name: m.name, enabled: m.status === 'disabled' }).catch(() => {})}>
                  {m.status === 'disabled' ? 'Enable' : 'Disable'}
                </button>
              )}
              {live && m.status !== 'disabled' && m.source !== 'sdk' && (
                <button disabled={working} onClick={() => run(`Reconnecting ${m.name}`, 'mcpReconnect', { name: m.name }).catch(() => {})}>
                  Reconnect
                </button>
              )}
              {m.removable && scope && (
                <button
                  className="danger"
                  disabled={working}
                  onClick={() =>
                    confirm(`Remove the MCP server ${m.name} from the ${scope} configuration?${scope === 'project' ? '\n\nThis edits .mcp.json, which is shared with everyone on the project.' : ''}`) &&
                    run(`Removing ${m.name}`, 'mcpRemove', { name: m.name, scope }).catch(() => {})
                  }
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        );
      })}
      {adding && <AddMcp data={data} run={run} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** KEY=VALUE lines into an object. */
function parsePairs(text: string, sep: '=' | ':') {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(sep);
    if (i <= 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

/** A command line into words: spaces split, quotes group. */
function splitArgs(s: string) {
  const out: string[] = [];
  for (const m of s.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2] ?? m[3]);
  return out;
}

function AddMcp({ data, run, onClose }: { data: Listing; run: Run; onClose: () => void }) {
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'local' | 'project' | 'user'>('local');
  const [type, setType] = useState<'stdio' | 'http' | 'sse'>('stdio');
  const [commandLine, setCommandLine] = useState('');
  const [url, setUrl] = useState('');
  const [pairs, setPairs] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEscape(onClose);
  const add = async () => {
    const words = splitArgs(commandLine);
    const server =
      type === 'stdio'
        ? { name, scope, type, command: words[0], args: words.slice(1), env: parsePairs(pairs, '=') }
        : { name, scope, type, url: url.trim(), headers: parsePairs(pairs, ':') };
    try {
      await run(`Adding ${name}`, 'mcpAdd', { server });
      onClose();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const ok = /^[A-Za-z0-9_-]{1,64}$/.test(name) && (type === 'stdio' ? !!commandLine.trim() : /^https?:\/\//.test(url.trim()));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Add MCP server</h2>
        <div className="row">
          <label>
            Name
            <input autoFocus value={name} placeholder="e.g. github" onChange={(e) => setName(e.target.value.replace(/\s+/g, '-'))} />
          </label>
          <label>
            Type
            <select value={type} onChange={(e) => setType(e.target.value as any)}>
              <option value="stdio">stdio (a program)</option>
              <option value="http">http</option>
              <option value="sse">sse</option>
            </select>
          </label>
        </div>
        <label>
          Saved for
          <select value={scope} onChange={(e) => setScope(e.target.value as any)}>
            <option value="local">this project, only me (~/.claude.json)</option>
            <option value="project">this project, everyone ({tilde(data.cwd)}/.mcp.json)</option>
            <option value="user">all my projects (~/.claude.json)</option>
          </select>
        </label>
        {type === 'stdio' ? (
          <label>
            Command
            <input value={commandLine} placeholder="npx -y @modelcontextprotocol/server-filesystem ~/notes" onChange={(e) => setCommandLine(e.target.value)} />
          </label>
        ) : (
          <label>
            URL
            <input value={url} placeholder="https://example.com/mcp" onChange={(e) => setUrl(e.target.value)} />
          </label>
        )}
        <label>
          {type === 'stdio' ? 'Environment (KEY=value, one per line)' : 'Headers (Name: value, one per line)'}
          <textarea rows={3} spellCheck={false} value={pairs} placeholder={type === 'stdio' ? 'API_KEY=…' : 'Authorization: Bearer …'} onChange={(e) => setPairs(e.target.value)} />
        </label>
        {scope === 'project' && <div className="warn-box small">.mcp.json is usually committed: don't put secrets in it. Others are asked to approve the server.</div>}
        <div className="dim small">
          Saved with <code>claude mcp add-json</code>, as from a terminal. Reload the session to connect it.
        </div>
        {err && <div className="ext-error small">{err}</div>}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!ok} onClick={add}>
            Add server
          </button>
        </div>
      </div>
    </div>
  );
}
