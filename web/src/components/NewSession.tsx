import { useEffect, useState } from 'react';
import { actions, type PermissionMode } from '../store';
import { MODES } from './Composer';
import { FolderPicker } from './FolderPicker';

interface HistoryItem {
  sessionId: string;
  summary: string;
  customTitle?: string;
  firstPrompt?: string;
  lastModified: number;
  cwd?: string;
  gitBranch?: string;
}

const RECENT_KEY = 'recentDirs';

export function NewSession({ onClose }: { onClose: () => void }) {
  const recent: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
  const [cwd, setCwd] = useState(recent[0] ?? '~');
  const [model, setModel] = useState('');
  // '': let Claude Code pick, as the CLI does (permissions.defaultMode, else auto).
  const [mode, setMode] = useState<PermissionMode | ''>('');
  const [defaultMode, setDefaultMode] = useState<PermissionMode>('auto');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [picking, setPicking] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [showBrowser, setShowBrowser] = useState(false);
  const [tasks, setTasks] = useState<{ name: string; description: string; pages: string[]; stopped?: boolean }[]>([]);
  const [task, setTask] = useState('');
  const [taskModels, setTaskModels] = useState<any>(null);
  useEffect(() => {
    if (!task) return setTaskModels(null);
    const ctl = new AbortController();
    fetch(`/api/tasks?dir=${encodeURIComponent(cwd)}&task=${encodeURIComponent(task)}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((d) => setTaskModels(d.settings))
      .catch(() => {});
    return () => ctl.abort();
  }, [cwd, task]);

  // Opens the OS folder dialog on the machine running the server.
  const pickNative = async () => {
    setPicking(true);
    setNativeError(null);
    try {
      const r = await fetch('/api/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start: cwd }),
      });
      const d = await r.json();
      if (d.path) setCwd(d.path);
      else if (d.error) {
        setNativeError(d.error);
        if (r.status === 501) setShowBrowser(true);
      }
    } catch (e: any) {
      setNativeError(String(e?.message ?? e));
    } finally {
      setPicking(false);
    }
  };

  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/tasks?dir=${encodeURIComponent(cwd)}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((d) => {
        setTasks(d.tasks ?? []);
        if (d.defaultMode) setDefaultMode(d.defaultMode);
      })
      .catch(() => setTasks([]));
    const h = setTimeout(() => {
      fetch(`/api/history?dir=${encodeURIComponent(cwd)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d) => setHistory(Array.isArray(d) ? d : []))
        .catch(() => setHistory([]));
    }, 250);
    return () => {
      ctl.abort();
      clearTimeout(h);
    };
  }, [cwd]);

  const start = async (resume?: string, title?: string) => {
    const dir = cwd.replace(/\/+$/, '') || '/';
    localStorage.setItem(RECENT_KEY, JSON.stringify([dir, ...recent.filter((r) => r !== dir)].slice(0, 10)));
    onClose();
    await actions.create({ cwd: dir, model: model || undefined, permissionMode: mode || undefined, resume, title, task: task.trim() || undefined });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>New session</h2>
        <div className="field-label">Working directory</div>
        {recent.length > 0 && (
          <div className="recent">
            <span className="dim small">Recent:</span>
            {recent.map((r) => (
              <button key={r} className={`chip${r === cwd ? ' active' : ''}`} title={r} onClick={() => setCwd(r)}>
                {r.split('/').pop() || '/'}
              </button>
            ))}
          </div>
        )}
        <div className="folder-row">
          <button className="folder-path" title={cwd} onClick={pickNative} disabled={picking}>
            <span>📁</span>
            <span className="folder-path-text">{cwd.replace(/^\/home\/[^/]+/, '~')}</span>
          </button>
          <button className="primary" onClick={pickNative} disabled={picking} autoFocus>
            {picking ? 'Waiting for dialog…' : 'Choose folder…'}
          </button>
        </div>
        {nativeError && <div className="error-line small">{nativeError}</div>}
        <button className="link browse-toggle" onClick={() => setShowBrowser(!showBrowser)}>
          {showBrowser ? 'Hide in-page browser' : 'Browse in page instead'}
        </button>
        {showBrowser && <FolderPicker value={cwd} onChange={setCwd} onConfirm={() => start()} />}
        <div className="task-field">
          <div className="field-label">Task (optional)</div>
          <div className="small dim">
            A task session keeps its memory in <code>tasks/NAME/</code> of the project (README, conversation), hands grunt work to a worker agent, and can be restarted fresh from those files.
          </div>
          <div className="recent">
            <button className={`chip${!task ? ' active' : ''}`} onClick={() => setTask('')}>
              no task
            </button>
            {tasks.map((t) => (
              <button key={t.name} className={`chip${task === t.name ? ' active' : ''}${t.stopped ? ' stopped' : ''}`} title={t.stopped ? `${t.description} (stopped)` : t.description} onClick={() => setTask(t.name)}>
                {t.stopped ? '■ ' : ''}
                {t.name}
                {t.pages.length ? ` · ${t.pages.length} page${t.pages.length > 1 ? 's' : ''}` : ''}
              </button>
            ))}
            <input
              className="task-input"
              placeholder="new task name…"
              value={tasks.some((t) => t.name === task) ? '' : task}
              onChange={(e) => setTask(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
            />
          </div>
          {task && tasks.find((t) => t.name === task)?.description && <div className="small dim">{tasks.find((t) => t.name === task)!.description}</div>}
          {task && tasks.find((t) => t.name === task)?.stopped && <div className="small dim">The task is stopped; opening a session of it starts it again.</div>}
          {task && !tasks.some((t) => t.name === task) && <div className="small dim">A new task: tasks/{task}/ will be created with README.md and conversation.md.</div>}
          {task && taskModels && (
            <div className="small task-models">
              Plans with <b>{model || taskModels.values.userModel || 'the default model'}</b>
              <span className="dim"> ({model ? 'picked below' : taskModels.sources.userModel === 'default' ? 'default' : `claus.json, ${taskModels.sources.userModel}`})</span>
              {' · '}works with <b>{taskModels.values.workerModel}</b>
              <span className="dim"> ({taskModels.sources.workerModel === 'default' ? 'default' : `claus.json, ${taskModels.sources.workerModel}`})</span>
              <span className="dim"> · change them later from the session header</span>
            </div>
          )}
        </div>
        <div className="row">
          <label>
            Model
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              <option value="">Default</option>
              <option value="opus">Opus</option>
              <option value="sonnet">Sonnet</option>
              <option value="haiku">Haiku</option>
              <option value="fable">Fable</option>
            </select>
          </label>
          <label>
            Permission mode
            <select value={mode} onChange={(e) => setMode(e.target.value as PermissionMode | '')}>
              <option value="" title="Claude Code picks the mode as the CLI does: permissions.defaultMode from your settings, else Auto">
                As in the CLI: {MODES.find((m) => m.id === defaultMode)?.label ?? defaultMode}
              </option>
              {MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="modal-actions">
          <span className="dim small selected-path" title={cwd}>
            {cwd.replace(/^\/home\/[^/]+/, '~')}
          </span>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => start()}>
            Start new session
          </button>
        </div>
        {history.length > 0 && (
          <div className="history">
            <h3>Resume a previous session in this directory</h3>
            {history.slice(0, 30).map((h) => (
              <button key={h.sessionId} className="history-item" onClick={() => start(h.sessionId, h.customTitle || h.summary)}>
                <div>{h.customTitle || h.summary || h.firstPrompt || h.sessionId}</div>
                <div className="dim small">
                  {new Date(h.lastModified).toLocaleString()}
                  {h.gitBranch && ` · ${h.gitBranch}`}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
