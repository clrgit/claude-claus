import { useEffect, useRef, useState } from 'react';
import { actions, useStore } from './store';
import { SessionView } from './components/SessionView';
import { NewSession } from './components/NewSession';
import { ExpandAllContext } from './components/Blocks';
import { PlanBars, UsagePanel } from './components/Usage';
import { Splitter, usePaneSize } from './components/Splitter';
import { ContextMenu, type MenuItem } from './components/ContextMenu';
import type { SessionMeta } from './store';
import { useTheme, type ThemeSetting } from './theme';
import { useFileIconsSetting } from './components/FileIcon';
import { Crab } from './components/Crab';

export function App() {
  const order = useStore((s) => s.order);
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const unread = useStore((s) => s.unread);
  const connected = useStore((s) => s.connected);
  const error = useStore((s) => s.error);
  const [showNew, setShowNew] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const sidebar = usePaneSize('sidebar', 270, 180, 520);
  const [theme, setTheme] = useTheme();
  const [fileIcons, setFileIcons] = useFileIconsSetting();
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const flash = (text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 1800);
  };
  const orderRef = useRef(order);
  orderRef.current = order;
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  // Drag to reorder: the session being dragged, and where it would land
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const drop = () => {
    if (!drag?.over || drag.over === drag.id) return setDrag(null);
    const next = order.filter((x) => x !== drag.id);
    next.splice(next.indexOf(drag.over) + (drag.after ? 1 : 0), 0, drag.id);
    actions.reorder(next);
    setDrag(null);
  };

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'o') {
        e.preventDefault();
        setExpandAll((x) => !x);
      }
      // Alt+Shift+1..9 switches sessions: Chrome and Brave on Linux keep Alt+1..9 for
      // their own tabs, and a page never sees those. Alt+1..9 still works where it gets
      // through (Firefox, an installed app window). e.code, as Shift makes "1" into "!".
      const digit = e.code.match(/^(?:Digit|Numpad)([1-9])$/)?.[1];
      if (e.altKey && !e.ctrlKey && !e.metaKey && digit) {
        e.preventDefault();
        const id = orderRef.current[Number(digit) - 1];
        if (id) actions.select(id);
      }
      // Alt+[ / Alt+] go to the previous / next session.
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        e.preventDefault();
        const order = orderRef.current;
        if (order.length) {
          const i = order.indexOf(activeRef.current ?? '');
          const step = e.code === 'BracketLeft' ? -1 : 1;
          actions.select(order[(i + step + order.length) % order.length]);
        }
      }
      // Alt+Shift+↑/↓ moves the open session in the sidebar.
      if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && activeRef.current) {
        e.preventDefault();
        actions.move(activeRef.current, e.key === 'ArrowUp' ? -1 : 1);
      }
      if (e.altKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        setShowUsage((x) => !x);
      }
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setShowNew(true);
      }
    };
    const openUsage = () => setShowUsage(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('open-usage', openUsage);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('open-usage', openUsage);
    };
  }, []);

  // Plan limits also move when you use Claude elsewhere, so refresh periodically.
  useEffect(() => {
    if (!activeId) return;
    const t = setInterval(() => actions.refreshUsage(activeId), 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [activeId]);

  return (
    <ExpandAllContext.Provider value={expandAll}>
      <div className="app">
        <aside className="sidebar" style={{ width: sidebar.size }}>
          <div className="sidebar-head">
            <span className="brand"><Crab /> Claude Sessions <span className="version">v{__APP_VERSION__}</span></span>
            <span className={`conn ${connected ? 'on' : 'off'}`} title={connected ? 'Connected' : 'Disconnected'} />
          </div>
          <button className="primary new-btn" onClick={() => setShowNew(true)}>
            + New session <span className="dim small">Alt+N</span>
          </button>
          <nav>
            {order.map((id, i) => {
              const s = sessions[id];
              if (!s) return null;
              return (
                <button
                  key={id}
                  className={`session-item${id === activeId ? ' active' : ''}${menu?.id === id ? ' menu-open' : ''}${drag?.id === id ? ' dragging' : ''}${
                    drag && drag.over === id && drag.id !== id ? (drag.after ? ' drop-after' : ' drop-before') : ''
                  }`}
                  title="Drag to reorder (or Alt+Shift+↑/↓) · Alt+Shift+1…9 or Alt+[ / Alt+] switch sessions"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', id);
                    setDrag({ id });
                  }}
                  onDragOver={(e) => {
                    if (!drag) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const r = e.currentTarget.getBoundingClientRect();
                    const after = e.clientY > r.top + r.height / 2;
                    if (drag.over !== id || drag.after !== after) setDrag({ ...drag, over: id, after });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    drop();
                  }}
                  onDragEnd={() => setDrag(null)}
                  onClick={() => actions.select(id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ x: e.clientX, y: e.clientY, id });
                  }}
                >
                  <span className={`status-dot ${s.status}`} />
                  <span className="session-item-text">
                    <span className="session-title">
                      {s.task && <span className="task-badge">{s.task}</span>}
                      {s.title}
                    </span>
                    <span className="dim small">{s.cwd.replace(/^\/home\/[^/]+/, '~')}</span>
                  </span>
                  {unread[id] && <span className="unread" />}
                  {i < 9 && (
                    <span className="dim small kbd" title={`Alt+Shift+${i + 1}`}>
                      ⇧⌥{i + 1}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <PlanBars onOpen={() => setShowUsage(true)} />
          <div className="sidebar-foot dim small">
            <div className="theme-switch" role="radiogroup" aria-label="Colour theme">
              {(
                [
                  ['system', '◐', 'Follow the system'],
                  ['light', '☀', 'Light'],
                  ['dark', '☾', 'Dark'],
                ] as [ThemeSetting, string, string][]
              ).map(([v, icon, label]) => (
                <button key={v} role="radio" aria-checked={theme === v} className={theme === v ? 'on' : ''} title={label} onClick={() => setTheme(v)}>
                  <span className="theme-icon">{icon}</span> {v === 'system' ? 'Auto' : label}
                </button>
              ))}
            </div>
            <label>
              <input type="checkbox" checked={expandAll} onChange={(e) => setExpandAll(e.target.checked)} /> Expand all (Ctrl+O)
            </label>
            <label title="Icons by file type in the Files, Changes and Git lists">
              <input type="checkbox" checked={fileIcons} onChange={(e) => setFileIcons(e.target.checked)} /> File icons
            </label>
          </div>
        </aside>
        <Splitter {...sidebar} />
        <main>
          {error && (
            <div className="toast" onClick={actions.clearError}>
              {error}
            </div>
          )}
          {activeId && sessions[activeId] ? (
            <SessionView key={activeId} id={activeId} onShowUsage={() => setShowUsage(true)} />
          ) : (
            <div className="empty">
              <p>No session selected.</p>
              <button className="primary" onClick={() => setShowNew(true)}>
                Start a session
              </button>
            </div>
          )}
        </main>
        {showNew && <NewSession onClose={() => setShowNew(false)} />}
        {menu && sessions[menu.id] && <ContextMenu x={menu.x} y={menu.y} items={sessionMenu(sessions[menu.id], flash)} onClose={() => setMenu(null)} />}
        {toast && <div className="toast info">{toast}</div>}
        {showUsage && <UsagePanel sessionId={activeId} onClose={() => setShowUsage(false)} />}
      </div>
    </ExpandAllContext.Provider>
  );
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The right-click menu of a session in the sidebar. */
function sessionMenu(s: SessionMeta, flash: (t: string) => void): MenuItem[] {
  const busy = s.status === 'running' || s.status === 'waiting';
  return [
    { label: 'Open', onClick: () => actions.select(s.id) },
    { label: 'Move to top', hint: 'or drag', onClick: () => actions.move(s.id, 'top') },
    {
      label: 'Rename…',
      onClick: () => {
        const t = prompt('Session name', s.title);
        if (t && t.trim()) actions.rename(s.id, t.trim());
      },
    },
    ...(s.task
      ? [
          {
            label: 'Task settings…',
            hint: 'models',
            onClick: () => {
              actions.select(s.id);
              // The session view opens the dialog once it shows this session.
              setTimeout(() => window.dispatchEvent(new CustomEvent('open-task-settings', { detail: s.id })), 60);
            },
          },
        ]
      : []),
    'separator',
    {
      label: 'Fresh session',
      title: s.task ? `A new Claude session that starts from tasks/${s.task}/` : 'A new Claude conversation in this folder',
      onClick: () => confirm(s.task ? `Start a fresh session of task ${s.task}? It reads tasks/${s.task}/ and forgets this conversation.` : 'Start a new Claude conversation here?') && actions.fresh(s.id),
    },
    { label: 'Stop', hint: 'Esc', disabled: !busy, onClick: () => actions.interrupt(s.id) },
    { label: 'New session in this folder', onClick: () => actions.create({ cwd: s.cwd, permissionMode: s.permissionMode }) },
    'separator',
    {
      label: 'Copy resume command',
      disabled: !s.sdkSessionId,
      title: 'cd into the folder and continue this conversation in a terminal with claude --resume',
      onClick: async () => {
        await copy(`cd ${shq(s.cwd)} && claude --resume ${s.sdkSessionId}`);
        flash('Resume command copied');
      },
    },
    {
      label: 'Copy folder path',
      onClick: async () => {
        await copy(s.cwd);
        flash('Folder path copied');
      },
    },
    'separator',
    { label: 'Close session', danger: true, onClick: () => confirm('Close this session? (It can be resumed later from history.)') && actions.close(s.id) },
  ];
}
