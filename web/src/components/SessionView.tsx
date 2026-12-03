import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { actions, useStore, useTranscript } from '../store';
import { BlockList } from './Blocks';
import { Composer } from './Composer';
import { Welcome } from './Crab';
import { PermissionPanel } from './PermissionPanel';
import { Meter, useContextPercent } from './Usage';
import { ChangesView } from './ChangesView';
import { FilesView } from './FilesView';
import { GitView } from './git/GitView';
import { PagesView } from './PagesView';
import { ExtensionsView } from './ExtensionsView';
import { ModelsChip, TaskSettingsDialog } from './TaskSettings';
import { getView, rememberedTab, rememberTab, setView } from '../viewState';

type Tab = 'chat' | 'pages' | 'files' | 'changes' | 'git';
const TABS: Tab[] = ['chat', 'pages', 'files', 'changes', 'git'];
/** The tab to open a session on: the URL's (after a refresh), else the one last open in it. */
function initialTab(id: string): Tab {
  const t = (getView('s') === id && getView('t')) || rememberedTab(id);
  return TABS.includes(t as Tab) ? (t as Tab) : 'chat';
}
import { Splitter, usePaneSize } from './Splitter';

const MODELS = ['', 'opus', 'sonnet', 'haiku', 'fable'];

export function SessionView({ id, onShowUsage }: { id: string; onShowUsage: () => void }) {
  const meta = useStore((s) => s.sessions[id]);
  const t = useTranscript(id);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [editingTitle, setEditingTitle] = useState(false);
  const ctxPct = useContextPercent(id);
  const [showSettings, setShowSettings] = useState(false);
  useEffect(() => {
    const open = (e: Event) => (e as CustomEvent).detail === id && setShowSettings(true);
    window.addEventListener('open-task-settings', open);
    return () => window.removeEventListener('open-task-settings', open);
  }, [id]);
  // Switching tabs is a transition: the clicked tab lights up at once (with a spinner while a
  // heavy tab such as Changes renders) and the page stays responsive meanwhile.
  const [tab, setTabNow] = useState<Tab>(() => initialTab(id));
  const [want, setWant] = useState<Tab>(tab);
  const wantRef = useRef<Tab>(tab);
  const [switching, startSwitch] = useTransition();
  const setTab = (v: Tab | ((t: Tab) => Tab)) => {
    const next = typeof v === 'function' ? v(wantRef.current) : v;
    wantRef.current = next;
    setWant(next);
    startSwitch(() => setTabNow(next));
  };
  const tabClass = (t: Tab) => [want === t && 'on', switching && want === t && 'loading'].filter(Boolean).join(' ');
  // Slash commands (/mcp, /skills, /git …) open tabs.
  const [changesRequest, setChangesRequest] = useState<{ path: string; at: number } | null>(null); // Diff from the Files tab
  // Skills & MCP is a dialog (opened by /skills, /mcp, Alt+E or the header button), not a tab
  const [extOpen, setExtOpen] = useState(false);
  const [extRequest, setExtRequest] = useState<{ panel: 'skills' | 'mcp'; at: number } | null>(null);
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.id !== id) return;
      if (d.tab === 'ext') {
        if (d.panel) setExtRequest({ panel: d.panel, at: Date.now() });
        setExtOpen(true);
        return;
      }
      if (!TABS.includes(d.tab)) return;
      if (d.tab === 'changes' && d.path) setChangesRequest({ path: d.path, at: Date.now() });
      setTab(d.tab);
    };
    window.addEventListener('open-tab', open);
    return () => window.removeEventListener('open-tab', open);
  }, [id]);
  // "Open in Files" (from the Changes tab): show that file in the Files tab.
  const [fileRequest, setFileRequest] = useState<{ path: string; at: number } | null>(null);
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.id !== id || !d.path) return;
      setFileRequest({ path: d.path, at: Date.now() });
      setTab('files');
    };
    window.addEventListener('open-file', open);
    return () => window.removeEventListener('open-file', open);
  }, [id]);
  // Side-by-side: show the open tab (git, changes, pages) next to the conversation.
  const [split, setSplitState] = useState(() => localStorage.getItem('sideBySide') === '1');
  const setSplit = (v: boolean) => {
    localStorage.setItem('sideBySide', v ? '1' : '0');
    setSplitState(v);
  };
  const side = usePaneSize('side', 760, 360, 1600);
  const changeCount = useStore((s) => s.changes[id]?.files?.length ?? 0);
  const pageCount = useStore((s) => s.pageLists[id]?.length ?? 0);
  const isTask = !!meta?.task;
  const isTaskRef = useRef(isTask);
  isTaskRef.current = isTask;
  useEffect(() => {
    if (isTask) actions.loadPages(id);
  }, [id, isTask]);

  const onScroll = () => {
    const el = scroller.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  useLayoutEffect(() => {
    if (stick.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  });

  // Messages out of view are skipped by the browser (content-visibility) and get their real height only
  // when they come near the screen, so the content can grow without a re-render: stay pinned to the bottom.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (stick.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [tab, split]);

  // (The view is mounted anew for every session, keyed by its id, so each starts from its own tab.)
  // Keep the open tab in the URL and in this browser tab's memory of the session
  useEffect(() => {
    rememberTab(id, tab);
    setView({ s: id, t: tab === 'chat' ? null : tab });
  }, [id, tab]);
  // Pages only exists for task sessions: a remembered "pages" falls back to the conversation
  useEffect(() => {
    if (meta && tab === 'pages' && !meta.task) setTab('chat');
  }, [meta?.task, tab]);

  // Alt+C toggles between conversation and changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setTab((t) => (t === 'changes' ? 'chat' : 'changes'));
      }
      if (e.altKey && e.key.toLowerCase() === 'p' && isTaskRef.current) {
        e.preventDefault();
        setTab((t) => (t === 'pages' ? 'chat' : 'pages'));
      }
      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        setSplitState((v) => {
          localStorage.setItem('sideBySide', v ? '0' : '1');
          return !v;
        });
      }
      if (e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExtOpen((o) => !o);
      }
      if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setTab((t) => (t === 'files' ? 'chat' : 'files'));
      }
      if (e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setTab((t) => (t === 'git' ? 'chat' : 'git'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Coming back to the conversation: jump to the latest message.
  useEffect(() => {
    if (tab === 'chat') stick.current = true;
  }, [tab]);

  if (!meta || !t) return null;
  const partial = t.partialBlocks();
  const working = meta.status === 'running' && !partial.length;

  return (
    <div className="session">
      <header className="session-head">
        {editingTitle ? (
          <input
            className="title-input"
            autoFocus
            defaultValue={meta.title}
            onBlur={(e) => {
              actions.rename(id, e.target.value);
              setEditingTitle(false);
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <h1 onDoubleClick={() => setEditingTitle(true)} title="Double-click to rename">
            {meta.title}
          </h1>
        )}
        {meta.task && (
          <span className="task-badge" title={`Task session: memory in ${meta.cwd}/tasks/${meta.task}/`}>
            task {meta.task}
          </span>
        )}
        <span className="dim small cwd">{meta.cwd}</span>
        <span className="spacer" />
        {meta.task && <ModelsChip meta={meta} onOpen={() => setShowSettings(true)} />}
        <select className="model" value={MODELS.includes(meta.model ?? '') ? meta.model ?? '' : meta.model ?? ''} onChange={(e) => actions.setModel(id, e.target.value)}>
          {!MODELS.includes(meta.model ?? '') && <option value={meta.model ?? ''}>{meta.model}</option>}
          {MODELS.map((m) => (
            <option key={m} value={m}>
              {m || 'default model'}
            </option>
          ))}
        </select>
        <button className="usage-btn" onClick={onShowUsage} title="Usage (Alt+U)">
          {ctxPct != null && (
            <span className="ctx-mini" title="Context window used">
              ctx {ctxPct}%
              <Meter percent={ctxPct} />
            </span>
          )}
          <span>${meta.costUsd.toFixed(3)}</span>
        </button>
        <span className={`status-pill ${meta.status}`}>{meta.status}</span>
        <button
          className="icon"
          title={meta.task ? 'Fresh session: replace the Claude session by a new one that starts from the task files' : 'Fresh session: start a new Claude conversation in this folder'}
          onClick={() => confirm(meta.task ? `Start a fresh session of task ${meta.task}? It reads tasks/${meta.task}/ and forgets this conversation.` : 'Start a new Claude conversation here? This one is forgotten (it stays in the transcript above).') && actions.fresh(id)}
        >
          ↻
        </button>
        <button
          className="icon"
          title="Close session"
          onClick={() => {
            if (confirm('Close this session? (It can be resumed later from history.)')) actions.close(id);
          }}
        >
          ✕
        </button>
      </header>
      <div className="tabs">
        <button className={want === 'chat' || split ? tabClass('chat') || 'on' : ''} onClick={() => setTab('chat')} title={split && tab !== 'chat' ? 'Close the side panel' : undefined}>
          Conversation
        </button>
        {meta.task && (
          <button className={tabClass('pages')} onClick={() => setTab('pages')} title="Pages (Alt+P)">
            Pages {pageCount > 0 && <span className="tab-count">{pageCount}</span>}
          </button>
        )}
        <button className={tabClass('files')} onClick={() => setTab('files')} title="Project files: read them and ask Claude about lines (Alt+F)">
          Files
        </button>
        <button className={tabClass('changes')} onClick={() => setTab('changes')}>
          Changes {changeCount > 0 && <span className="tab-count">{changeCount}</span>}
        </button>
        <button className={tabClass('git')} onClick={() => setTab('git')}>
          Git
        </button>
        <span className="spacer" />
        <button className="ext-open" onClick={() => setExtOpen(true)} title="Skills and MCP servers of this session (Alt+E, /skills, /mcp)">
          Skills & MCP
        </button>
        <button
          className={`split-toggle${split ? ' on' : ''}`}
          onClick={() => setSplit(!split)}
          title={split ? 'Side by side: other tabs open next to the conversation (Alt+S to turn off)' : 'Show other tabs next to the conversation (Alt+S)'}
        >
          ◫ Side by side
        </button>
      </div>
      {(() => {
        const chat = (
          <div className="transcript" ref={scroller} onScroll={onScroll}>
            {/* A new or /cleared session: greet until the first message */}
            {!t.blocks.length && !partial.length && meta.status !== 'running' && <Welcome />}
            <div className="transcript-body" ref={body}>
              <BlockList blocks={t.blocks} cwd={meta.cwd} />
              <BlockList blocks={partial} cwd={meta.cwd} />
              {working && <div className="working">✻ Working…</div>}
            </div>
          </div>
        );
        const other =
          tab === 'pages' && meta.task ? (
            <PagesView sessionId={id} task={meta.task ?? null} cwd={meta.cwd} />
          ) : tab === 'files' ? (
            <FilesView sessionId={id} cwd={meta.cwd} request={fileRequest} />
          ) : tab === 'changes' ? (
            <ChangesView sessionId={id} cwd={meta.cwd} request={changesRequest} />
          ) : tab === 'git' ? (
            <GitView sessionId={id} />
          ) : null;
        const perms = <PermissionPanel sessionId={id} requests={t.permissions} cwd={meta.cwd} />;
        // The message box belongs to the conversation: shown with it, hidden on the other tabs (its draft is kept)
        const composer = <Composer key={id} session={meta} />;
        if (!other)
          return (
            <>
              {chat}
              {perms}
              {composer}
            </>
          );
        if (!split)
          return (
            <>
              {other}
              {perms}
            </>
          );
        // Side by side: the prompt box and permission cards stay under the conversation pane
        return (
          <div className="split-view">
            <div className="split-main">
              {chat}
              {perms}
              {composer}
            </div>
            <Splitter size={side.size} setSize={side.setSize} reset={side.reset} invert />
            <div className="split-side" style={{ width: side.size }}>
              {other}
            </div>
          </div>
        );
      })()}
      {extOpen && (
        <ExtensionsDialog onClose={() => setExtOpen(false)}>
          <ExtensionsView sessionId={id} request={extRequest} busy={meta.status === 'running' || meta.status === 'waiting'} />
        </ExtensionsDialog>
      )}
      {showSettings && meta.task && <TaskSettingsDialog meta={meta} onClose={() => setShowSettings(false)} />}
    </div>
  );
}

/** The Skills & MCP dialog. Escape closes it, unless a dialog opened from inside it (a skill editor) is on top. */
function ExtensionsDialog({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || box.current?.querySelector('.modal-backdrop')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal ext-dialog" ref={box} onClick={(e) => e.stopPropagation()}>
        <div className="ext-dialog-head">
          <h2>Skills & MCP</h2>
          <button className="icon" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
