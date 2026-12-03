import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { actions, gitCall, useStore } from '../../store';
import { DiffView } from '../DiffView';
import { layoutGraph, LANE_COLORS } from './graph';
import { CommandPreview, CommitList, Dialog, FullDiff, hunkPatch, Seg, timeAgo, useHunks } from './ui';
import { Splitter, usePaneSize } from '../Splitter';
import { FileIcon } from '../FileIcon';
import { getView, rememberedGitPanel, rememberGitPanel, setView } from '../../viewState';

type Panel = 'files' | 'branches' | 'log' | 'tags';
type Sel = { kind: 'file'; path: string } | { kind: 'branch'; name: string; remote: boolean } | { kind: 'commit'; sha: string } | { kind: 'tag'; name: string } | null;

interface Ctx {
  id: string;
  ov: any;
  run: (label: string, action: any, opts?: { quiet?: boolean }) => Promise<boolean>;
  busy: string | null;
  setDialog: (d: ReactNode) => void;
  select: (s: Sel, panel?: Panel) => void;
  reload: () => void;
}

const PREFIXES = ['feat', 'fix', 'refactor', 'chore', 'docs', 'test', 'perf'];

/** "feat/new-header" → "feat: new header" */
function messageFromBranch(branch: string) {
  const [kind, ...rest] = branch.split('/');
  const name = (rest.join(' ') || kind).replace(/[-_]+/g, ' ');
  const prefix = { feature: 'feat', feat: 'feat', fix: 'fix', bugfix: 'fix', hotfix: 'fix', chore: 'chore', refactor: 'refactor', docs: 'docs', perf: 'perf', test: 'test' }[kind];
  return prefix && rest.length ? `${prefix}: ${name}` : name;
}

export function GitView({ sessionId }: { sessionId: string }) {
  const [ov, setOv] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [opError, setOpError] = useState<{ label: string; message: string; failedStep?: string; completed?: string[] } | null>(null);
  const [panel, setPanelState] = useState<Panel>(() => {
    const g = (getView('g') ?? rememberedGitPanel(sessionId)) as Panel | null;
    return g && ['files', 'branches', 'log', 'tags'].includes(g) ? g : 'files';
  });
  const setPanel = (p: Panel) => {
    setPanelState(p);
    rememberGitPanel(sessionId, p);
    setView({ g: p === 'files' ? null : p });
  };
  // Shown again (or for another session): put its panel back in the URL
  useEffect(() => setView({ g: panel === 'files' ? null : panel }), [sessionId]);
  const [sel, setSel] = useState<Sel>(null);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const version = useStore((s) => s.gitVersion);
  const loading = useRef(false);
  const leftPane = usePaneSize('gitLeft', 380, 260, 900);

  const reload = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      setOv(await gitCall(sessionId, 'overview'));
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e.message);
    } finally {
      loading.current = false;
    }
  }, [sessionId]);

  useEffect(() => {
    setOv(null);
    setSel(null);
  }, [sessionId]);
  useEffect(() => {
    reload();
  }, [reload, version]);
  // Pick up changes made outside the app (terminal, editor).
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 5000);
    window.addEventListener('focus', reload);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);

  const run = useCallback(
    async (label: string, action: any) => {
      setBusy(label);
      setOpError(null);
      try {
        await gitCall(sessionId, 'op', { action });
        return true;
      } catch (e: any) {
        setOpError({ label, message: e.message, failedStep: e.failedStep, completed: e.completed });
        return false;
      } finally {
        setBusy(null);
        reload();
      }
    },
    [sessionId, reload],
  );

  const select = useCallback((s: Sel, p?: Panel) => {
    if (p) setPanel(p);
    setSel(s);
  }, []);

  const ctx: Ctx = { id: sessionId, ov, run, busy, setDialog, select, reload };
  const showKeys = useCallback(() => setDialog(<ShortcutsDialog panel={panel} onClose={() => setDialog(null)} />), [panel]);

  // Keyboard: 1-4 panels, f/p/P remote ops, ? the list of shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey || dialog) return;
      const panels: Panel[] = ['files', 'branches', 'log', 'tags'];
      if (/^[1-4]$/.test(e.key)) setPanel(panels[+e.key - 1]);
      else if (e.key === 'f') run('Fetch', { op: 'fetch' });
      else if (e.key === 'p') run('Pull', { op: 'pull' });
      else if (e.key === 'P') run('Push', { op: 'push' });
      else if (e.key === '?') {
        e.preventDefault();
        showKeys();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, dialog, showKeys]);

  if (loadError) return <div className="git-empty error-line">{loadError}</div>;
  if (!ov) return <div className="git-empty dim">Loading repository…</div>;
  if (ov.notRepo)
    return (
      <div className="git-empty dim">
        <p>{ov.cwd} is not inside a git repository.</p>
      </div>
    );

  return (
    <div className="git">
      <TopBar ctx={ctx} onKeys={showKeys} />
      <KeyPrompt id={sessionId} root={ov.root} />
      <OperationBar ctx={ctx} />
      {ov.pipeline ? <PipelineStrip ctx={ctx} /> : <NoPipeline ctx={ctx} />}
      {opError && (
        <div className="git-error">
          <div>
            <b>{opError.label} failed</b>
            {opError.failedStep && <span> at “{opError.failedStep}”</span>}
            {opError.completed?.length ? <span className="dim small"> (done: {opError.completed.join(' → ')})</span> : null}
          </div>
          <pre>{opError.message}</pre>
          <button className="link" onClick={() => setOpError(null)}>
            Dismiss
          </button>
        </div>
      )}
      <div className="git-main">
        <div className="git-left" style={{ width: leftPane.size }}>
          <div className="git-tabs">
            {(
              [
                ['files', `Files${ov.status.files.length ? ` ${ov.status.files.length}` : ''}`],
                ['branches', 'Branches'],
                ['log', 'Log'],
                ['tags', 'Tags'],
              ] as [Panel, string][]
            ).map(([p, label], i) => (
              <button key={p} className={panel === p ? 'on' : ''} onClick={() => setPanel(p)} title={`${i + 1}`}>
                {label}
              </button>
            ))}
          </div>
          {panel === 'files' && <FilesPanel ctx={ctx} sel={sel} />}
          {panel === 'branches' && <BranchesPanel ctx={ctx} sel={sel} />}
          {panel === 'log' && <LogPanel ctx={ctx} sel={sel} />}
          {panel === 'tags' && <TagsPanel ctx={ctx} sel={sel} />}
        </div>
        <Splitter {...leftPane} />
        <div className="git-right">
          {sel?.kind === 'file' && <FileDetail ctx={ctx} path={sel.path} />}
          {sel?.kind === 'branch' && <BranchDetail ctx={ctx} name={sel.name} remote={sel.remote} />}
          {sel?.kind === 'commit' && <CommitDetail ctx={ctx} sha={sel.sha} />}
          {sel?.kind === 'tag' && <TagDetail ctx={ctx} name={sel.name} />}
          {!sel && <div className="git-empty dim small">Select a file, branch, commit or tag.</div>}
        </div>
      </div>
      <CommandLog root={ov.root} />
      {dialog}
    </div>
  );
}

// --- Top bar -------------------------------------------------------------------

const GIT_KEYS: { title: string; panel?: Panel; keys: [string, string][] }[] = [
  {
    title: 'Anywhere in Git',
    keys: [
      ['1 2 3 4', 'Files, Branches, Log, Tags'],
      ['f', 'Fetch all remotes'],
      ['p', 'Pull'],
      ['P', 'Push'],
      ['?', 'This list'],
    ],
  },
  {
    title: 'Files',
    panel: 'files',
    keys: [
      ['j  ↓', 'Next file'],
      ['k  ↑', 'Previous file'],
      ['Space', 'Stage or unstage the file (or the selected files)'],
      ['Ctrl+click', 'Add or remove a file from the selection'],
      ['Shift+click', 'Select a range of files'],
      ['a', 'Stage all'],
      ['c', 'Write the commit message'],
      ['Ctrl+Enter', 'Commit (in the message box)'],
    ],
  },
  { title: 'Branches', panel: 'branches', keys: [['n', 'New branch from the selected one']] },
  {
    title: 'Log',
    panel: 'log',
    keys: [
      ['j  ↓', 'Next commit'],
      ['k  ↑', 'Previous commit'],
    ],
  },
  {
    title: 'Session',
    keys: [
      ['Alt+G', 'Git tab ↔ conversation'],
      ['Alt+C', 'Changes tab ↔ conversation'],
      ['Alt+S', 'Side by side'],
      ['Alt+E', 'Skills & MCP'],
      ['Alt+U', 'Usage'],
      ['Alt+Shift+1…9', 'Switch session'],
      ['Alt+[  Alt+]', 'Previous / next session'],
      ['Esc', 'Close a dialog'],
    ],
  },
];

/** ? in the Git tab: every keyboard shortcut, the open panel's first. */
function ShortcutsDialog({ panel, onClose }: { panel: Panel; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '?') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} actions={<button onClick={onClose}>Close</button>}>
      <div className="dim small">Single keys work when no text box has the focus.</div>
      <div className="keys-grid">
        {GIT_KEYS.map((g) => (
          <section key={g.title} className={g.panel === panel ? 'current' : ''}>
            <h3>
              {g.title}
              {g.panel === panel && <span className="dim small"> · open now</span>}
            </h3>
            {g.keys.map(([k, what]) => (
              <div key={k} className="keys-row">
                <span className="keys">
                  {k.split(/\s+/).map((x) => (
                    <kbd key={x}>{x}</kbd>
                  ))}
                </span>
                <span>{what}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}

function TopBar({ ctx, onKeys }: { ctx: Ctx; onKeys: () => void }) {
  const { ov, run, busy } = ctx;
  const st = ov.status;
  const conflicts = st.files.filter((f: any) => f.conflicted).length;
  return (
    <div className="git-top">
      <span className="git-branch" title={st.head ?? ''}>
        ⎇ {st.branch ?? `detached @ ${st.head?.slice(0, 7)}`}
      </span>
      {st.upstream ? (
        <span className="dim small" title={`Tracking ${st.upstream}`}>
          {st.upstream} {st.ahead > 0 && <span className="ahead">↑{st.ahead}</span>} {st.behind > 0 && <span className="behind">↓{st.behind}</span>}
          {!st.ahead && !st.behind && '✓'}
        </span>
      ) : (
        st.branch && <span className="dim small">not pushed</span>
      )}
      <span className="spacer" />
      {busy && <span className="git-busy">⟳ {busy}…</span>}
      {busy && <CancelRunning id={ctx.id} root={ov.root} />}
      <button onClick={() => run('Fetch', { op: 'fetch' })} disabled={!!busy} title="Fetch all remotes (f)">
        Fetch
      </button>
      <button onClick={() => run('Pull', { op: 'pull' })} disabled={!!busy || !st.upstream} title="Pull (p)">
        Pull{st.behind ? ` ↓${st.behind}` : ''}
      </button>
      <button onClick={() => run('Push', { op: 'push' })} disabled={!!busy || !st.branch || !ov.remotes.length} title="Push (P)">
        Push{st.ahead ? ` ↑${st.ahead}` : ''}
      </button>
      <button onClick={() => ctx.setDialog(<NewBranchDialog ctx={ctx} />)} disabled={!!busy} title="Create a branch (n in the Branches panel)">
        + New branch
      </button>
      <button onClick={() => run('Stash', { op: 'stash' })} disabled={!!busy || !st.files.length} title="Stash all changes">
        Stash
      </button>
      {st.stashCount > 0 && (
        <button onClick={() => run('Pop stash', { op: 'stashPop' })} disabled={!!busy}>
          Pop ({st.stashCount})
        </button>
      )}
      <button className="git-keys-btn" onClick={onKeys} title="Keyboard shortcuts (?)">
        ⌨ ?
      </button>
    </div>
  );
}

/** Merge / rebase / cherry-pick in progress: conflicts and continue / skip / abort. */
function OperationBar({ ctx }: { ctx: Ctx }) {
  const st = ctx.ov.status;
  if (!st.operation) return null;
  const conflicts = st.files.filter((f: any) => f.conflicted).length;
  const label = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' }[st.operation as string];
  return (
    <div className={`op-bar${conflicts ? ' conflicts' : ''}`}>
      <div>
        <b>{label} in progress</b>
        <span className="dim small">
          {' '}
          {conflicts
            ? `· ${conflicts} file${conflicts > 1 ? 's' : ''} with conflicts. Resolve them in Files, then continue.`
            : '· No conflicts left. Continue to finish.'}
        </span>
      </div>
      <span className="spacer" />
      <button className="primary" disabled={conflicts > 0 || !!ctx.busy} onClick={() => ctx.run(`Continue ${st.operation}`, { op: 'continue' })}>
        Continue
      </button>
      {st.operation === 'rebase' && (
        <button disabled={!!ctx.busy} onClick={() => ctx.run('Skip commit', { op: 'skip' })}>
          Skip commit
        </button>
      )}
      <button className="danger" disabled={!!ctx.busy} onClick={() => confirm(`Abort the ${st.operation} and go back to how things were before it?`) && ctx.run(`Abort ${st.operation}`, { op: 'abort' })}>
        Abort
      </button>
    </div>
  );
}

/** Shown while ssh waits for a security key (YubiKey) touch or PIN. */
function KeyPrompt({ id, root }: { id: string; root: string }) {
  const prompts = useStore((s) => s.gitPrompts).filter((p) => p.repo === root);
  if (!prompts.length) return null;
  const p = prompts[prompts.length - 1];
  return (
    <div className={`key-prompt ${p.kind}`}>
      <span className="key-icon">🔑</span>
      <div>
        <div className="key-title">{p.kind === 'touch' ? 'Touch your security key' : p.kind === 'pin' ? 'Enter your security key PIN' : 'Your security key is needed'}</div>
        <div className="dim small">
          {p.command} is waiting{p.kind === 'pin' ? ' (a PIN dialog opened on your desktop)' : ''}. {p.text}
        </div>
      </div>
      <span className="spacer" />
      <button onClick={() => gitCall(id, 'cancel', { logId: p.logId })}>Cancel</button>
    </div>
  );
}

function CancelRunning({ id, root }: { id: string; root: string }) {
  const runningEntry = useStore((s) => s.gitLog).filter((e) => e.repo === root && e.code === null).pop();
  if (!runningEntry || !['fetch', 'pull', 'push'].includes(runningEntry.args[0])) return null;
  return (
    <button className="link" onClick={() => gitCall(id, 'cancel', { logId: runningEntry.id })}>
      Cancel
    </button>
  );
}

// --- Pipeline ------------------------------------------------------------------

function NoPipeline({ ctx }: { ctx: Ctx }) {
  const local = ctx.ov.branches.filter((b: any) => !b.remote).map((b: any) => b.name);
  if (local.length < 2) return null;
  return (
    <div className="pipeline none">
      <span className="dim small">No promotion pipeline detected.</span>
      <button className="link" onClick={() => ctx.setDialog(<PipelineSetup ctx={ctx} />)}>
        Set up dev → stage → main
      </button>
    </div>
  );
}

function PipelineSetup({ ctx }: { ctx: Ctx }) {
  const [names, setNames] = useState<string>(ctx.ov.pipeline?.names.join(' ') ?? 'dev stage main');
  const close = () => ctx.setDialog(null);
  return (
    <Dialog
      title="Promotion pipeline"
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            onClick={async () => {
              await gitCall(ctx.id, 'setPipeline', { names: names.split(/\s+/).filter(Boolean) });
              close();
              ctx.reload();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <p className="small dim">Branches from integration to production, in order. Stored in this repository's local git config (claudeweb.pipeline).</p>
      <input value={names} onChange={(e) => setNames(e.target.value)} autoFocus />
    </Dialog>
  );
}

function PipelineStrip({ ctx }: { ctx: Ctx }) {
  const p = ctx.ov.pipeline;
  const current = ctx.ov.status.branch;
  const first = p.names[0];
  const last = p.names[p.names.length - 1];
  const onFeature = current && !p.names.includes(current);
  return (
    <div className="pipeline">
      {p.stages.map((s: any, i: number) => (
        <div key={s.name} className="pipeline-seg">
          <div className={`stage${s.name === current ? ' current' : ''}${!s.exists ? ' missing' : ''}`} title={s.subject}>
            <div className="stage-name">{s.name}</div>
            <div className="dim small">
              {s.sha ?? 'missing'}
              {s.ahead > 0 && <span className="ahead"> ↑{s.ahead}</span>}
              {s.behind > 0 && <span className="behind"> ↓{s.behind}</span>}
            </div>
          </div>
          {i < p.hops.length && <Hop ctx={ctx} hop={p.hops[i]} />}
        </div>
      ))}
      <span className="spacer" />
      <div className="pipeline-actions">
        {p.needsBackMerge > 0 && (
          <button className="warn-btn" onClick={() => ctx.setDialog(<BackMergeDialog ctx={ctx} />)} title={`${last} has commits ${first} lacks`}>
            ⚠ Back-merge {last} → {first} ({p.needsBackMerge})
          </button>
        )}
        {onFeature && (
          <button className="primary" onClick={() => ctx.setDialog(<LandDialog ctx={ctx} branch={current} />)}>
            Land {current} → {first}
          </button>
        )}
        <button onClick={() => ctx.setDialog(<StartBranchDialog ctx={ctx} kind="feature" />)}>New feature</button>
        <button onClick={() => ctx.setDialog(<StartBranchDialog ctx={ctx} kind="hotfix" />)}>New hotfix</button>
        <button onClick={() => ctx.setDialog(<TagDialog ctx={ctx} />)}>Tag version</button>
        <button className="link small" title="Pipeline settings" onClick={() => ctx.setDialog(<PipelineSetup ctx={ctx} />)}>
          Pipeline…
        </button>
      </div>
    </div>
  );
}

function Hop({ ctx, hop }: { ctx: Ctx; hop: any }) {
  const blocked = hop.diverged > 0;
  return (
    <div className={`hop${blocked ? ' blocked' : ''}`}>
      <div className="hop-line" />
      <button
        className={hop.pending > 0 && !blocked ? 'primary small-btn' : 'small-btn'}
        disabled={!hop.pending && !blocked}
        onClick={() => ctx.setDialog(<PromoteDialog ctx={ctx} from={hop.from} to={hop.to} />)}
        title={blocked ? `${hop.to} has ${hop.diverged} commit(s) not in ${hop.from}: a fast-forward is impossible` : `${hop.pending} commit(s) to promote`}
      >
        {blocked ? `⚠ ${hop.diverged} only on ${hop.to}` : hop.pending > 0 ? `Promote ${hop.pending} →` : 'in sync'}
      </button>
      <div className="hop-line" />
    </div>
  );
}

function useLog(id: string, params: Record<string, unknown> | null) {
  const [commits, setCommits] = useState<any[] | null>(null);
  const key = JSON.stringify(params);
  const version = useStore((s) => s.gitVersion);
  useEffect(() => {
    if (!params) return;
    let live = true;
    gitCall(id, 'log', params)
      .then((c) => live && setCommits(c))
      .catch(() => live && setCommits([]));
    return () => {
      live = false;
    };
  }, [id, key, version]);
  return commits;
}

function PromoteDialog({ ctx, from, to }: { ctx: Ctx; from: string; to: string }) {
  const pending = useLog(ctx.id, { range: `${to}..${from}`, limit: 200 });
  const diverged = useLog(ctx.id, { range: `${from}..${to}`, limit: 50 });
  const close = () => ctx.setDialog(null);
  const blocked = (diverged?.length ?? 0) > 0;
  const hasRemote = ctx.ov.remotes.includes('origin');
  return (
    <Dialog
      wide
      title={
        <>
          Promote {from} → {to}
        </>
      }
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          {blocked ? (
            <button className="primary" onClick={() => ctx.setDialog(<BackMergeDialog ctx={ctx} from={to} />)}>
              Merge {to} back into {ctx.ov.pipeline.names[0]} first…
            </button>
          ) : (
            <button
              className="primary"
              disabled={!pending?.length}
              onClick={async () => {
                close();
                await ctx.run(`Promote ${from} → ${to}`, { op: 'promote', from, to });
              }}
            >
              Fast-forward {to}
              {hasRemote ? ' & push' : ''}
            </button>
          )}
        </>
      }
    >
      {blocked ? (
        <>
          <div className="warn-box">
            <b>
              {to} has {diverged!.length} commit(s) that {from} doesn't
            </b>
            , so it can't fast-forward. This usually means something landed on {to} outside the normal flow (like a hotfix). Merge it back into{' '}
            {ctx.ov.pipeline.names[0]} first, then promote again.
          </div>
          <CommitList commits={diverged} />
        </>
      ) : (
        <>
          <div className="small dim">These commits will go live on {to}:</div>
          <CommitList commits={pending} empty={`${to} is already up to date with ${from}.`} />
        </>
      )}
      <CommandPreview
        commands={[
          ...(hasRemote ? ['git fetch origin --prune --tags'] : []),
          `git switch ${to}`,
          ...(hasRemote ? [`git merge --ff-only origin/${to}`] : []),
          `git merge --ff-only ${from}`,
          ...(hasRemote ? [`git push origin ${to}`] : []),
          `git switch ${ctx.ov.status.branch ?? from}`,
        ]}
      />
    </Dialog>
  );
}

function BackMergeDialog({ ctx, from }: { ctx: Ctx; from?: string }) {
  const p = ctx.ov.pipeline;
  const src = from ?? p.names[p.names.length - 1];
  const into = p.names[0];
  const missing = useLog(ctx.id, { range: `${into}..${src}`, limit: 50 });
  const hotfixes = ctx.ov.branches.filter((b: any) => !b.remote && b.name.startsWith('hotfix/'));
  const [del, setDel] = useState<string>(hotfixes[0]?.name ?? '');
  const close = () => ctx.setDialog(null);
  return (
    <Dialog
      wide
      title={`Merge ${src} back into ${into}`}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            onClick={async () => {
              close();
              await ctx.run(`Back-merge ${src} → ${into}`, { op: 'backMerge', from: src, into, deleteBranch: del || undefined });
            }}
          >
            Merge & push
          </button>
        </>
      }
    >
      <div className="small dim">
        {into} is missing these commits from {src}. The merge commit on {into} is expected: it puts {src} back into {into}'s history so the next promotion fast-forwards.
      </div>
      <CommitList commits={missing} empty="Nothing to merge back." />
      {hotfixes.length > 0 && (
        <label className="inline-field">
          Also delete hotfix branch
          <select value={del} onChange={(e) => setDel(e.target.value)}>
            <option value="">(none)</option>
            {hotfixes.map((h: any) => (
              <option key={h.name}>{h.name}</option>
            ))}
          </select>
        </label>
      )}
      <CommandPreview
        commands={[`git switch ${into}`, `git pull --ff-only origin ${into}`, `git merge --no-ff ${src}`, `git push origin ${into}`, ...(del ? [`git branch -d ${del}`, `git push origin --delete ${del}`] : [])]}
      />
    </Dialog>
  );
}

function LandDialog({ ctx, branch }: { ctx: Ctx; branch: string }) {
  const p = ctx.ov.pipeline;
  const locals = ctx.ov.branches.filter((b: any) => !b.remote && b.name !== branch).map((b: any) => b.name);
  const [into, setInto] = useState<string>(p?.names[0] ?? locals[0]);
  const [mode, setMode] = useState<'squash' | 'merge'>('squash');
  const [message, setMessage] = useState(messageFromBranch(branch));
  const [push, setPush] = useState(true);
  const [deleteBranch, setDeleteBranch] = useState(true);
  const commits = useLog(ctx.id, { range: `${into}..${branch}`, limit: 100 });
  const close = () => ctx.setDialog(null);
  const dirty = ctx.ov.status.files.some((f: any) => !f.untracked);
  const hasRemote = ctx.ov.remotes.includes('origin');
  const remoteExists = ctx.ov.branches.some((b: any) => b.remote && b.name === `origin/${branch}`);
  return (
    <Dialog
      wide
      title={`Land ${branch}`}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            disabled={!message.trim() || dirty || !commits?.length}
            onClick={async () => {
              close();
              await ctx.run(`Land ${branch} → ${into}`, { op: 'land', branch, into, mode, message, push, deleteBranch });
            }}
          >
            {mode === 'squash' ? 'Squash' : 'Merge'} into {into}
          </button>
        </>
      }
    >
      {dirty && <div className="warn-box">You have uncommitted changes. Commit or stash them first.</div>}
      <div className="row-fields">
        <label className="inline-field">
          Into
          <select value={into} onChange={(e) => setInto(e.target.value)}>
            {locals.map((b: string) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <Seg
          value={mode}
          onChange={setMode}
          options={[
            ['squash', 'Squash (one commit)'],
            ['merge', 'Merge commit (keep history)'],
          ]}
        />
      </div>
      <MessageField value={message} onChange={setMessage} />
      <div className="small dim">
        {commits?.length ?? '…'} commit(s) on {branch} not yet in {into}:
      </div>
      <CommitList commits={commits} empty={`Nothing to land: ${into} already contains ${branch}.`} />
      <div className="checks">
        {hasRemote && (
          <label>
            <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} /> Push {into}
          </label>
        )}
        <label>
          <input type="checkbox" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} /> Delete {branch}
          {remoteExists ? ' (local + origin)' : ''}
        </label>
      </div>
      <CommandPreview
        commands={[
          `git switch ${into}`,
          ...(hasRemote ? [`git pull --ff-only origin ${into}`] : []),
          ...(mode === 'squash' ? [`git merge --squash ${branch}`, `git commit -m "${message.split('\n')[0]}"`] : [`git merge --no-ff -m "${message.split('\n')[0]}" ${branch}`]),
          ...(push && hasRemote ? [`git push origin ${into}`] : []),
          ...(deleteBranch ? [`git branch ${mode === 'squash' ? '-D' : '-d'} ${branch}`, ...(remoteExists ? [`git push origin --delete ${branch}`] : [])] : []),
        ]}
      />
    </Dialog>
  );
}

/** A commit message is kept as one string; the field shows it as a title line and a description. */
function splitMessage(m: string) {
  const i = m.indexOf('\n');
  return i < 0 ? { title: m, body: '' } : { title: m.slice(0, i), body: m.slice(i + 1).replace(/^\n/, '') };
}
const joinMessage = (title: string, body: string) => (body ? `${title}\n\n${body}` : title);

function MessageField({ value, onChange, rows = 3, bodyHeight }: { value: string; onChange: (v: string) => void; rows?: number; bodyHeight?: number }) {
  const { title, body } = splitMessage(value);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const setPrefix = (p: string) => onChange(joinMessage(title.replace(/^(\w+)(\(.*?\))?!?:\s*/, '').replace(/^/, `${p}: `), body));
  return (
    <div className="msg-field">
      <div className="prefix-chips">
        {PREFIXES.map((p) => (
          <button key={p} className={`chip${title.startsWith(p + ':') || title.startsWith(p + '(') ? ' active' : ''}`} onClick={() => setPrefix(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className="msg-title-row">
        <input
          className="msg-title"
          value={title}
          onChange={(e) => onChange(joinMessage(e.target.value, body))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
          onPaste={(e) => {
            // A pasted multi-line message fills both fields
            const text = e.clipboardData.getData('text');
            if (!text.includes('\n')) return;
            e.preventDefault();
            const el = e.currentTarget;
            const merged = title.slice(0, el.selectionStart ?? title.length) + text + title.slice(el.selectionEnd ?? title.length);
            const pasted = splitMessage(merged.replace(/\r\n/g, '\n'));
            onChange(joinMessage(pasted.title, [pasted.body, body].filter(Boolean).join('\n')));
          }}
          placeholder="feat: describe the change"
        />
        {title.length > 50 && (
          <span className={`msg-title-len${title.length > 72 ? ' long' : ''}`} title="Keep the title short: about 50 characters, at most 72">
            {title.length}
          </span>
        )}
      </div>
      <textarea
        ref={bodyRef}
        rows={rows}
        style={bodyHeight ? { height: bodyHeight } : undefined}
        value={body}
        onChange={(e) => onChange(joinMessage(title, e.target.value))}
        placeholder="Description (optional): why the change was made"
      />
    </div>
  );
}

function StartBranchDialog({ ctx, kind }: { ctx: Ctx; kind: 'feature' | 'hotfix' }) {
  const p = ctx.ov.pipeline;
  const base = kind === 'hotfix' ? p.names[p.names.length - 1] : p.names[0];
  const [name, setName] = useState(kind === 'hotfix' ? 'hotfix/' : 'feat/');
  const close = () => ctx.setDialog(null);
  const hasRemote = ctx.ov.remotes.includes('origin');
  const valid = /^[\w.-]+(\/[\w.-]+)*$/.test(name) && !name.endsWith('/');
  const go = async () => {
    if (!valid) return;
    close();
    await ctx.run(`New ${kind} ${name}`, { op: 'startBranch', name, base, fromRemote: kind === 'hotfix' });
  };
  return (
    <Dialog
      title={kind === 'hotfix' ? 'New hotfix' : 'New feature branch'}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!valid} onClick={go}>
            Create & switch
          </button>
        </>
      }
    >
      <div className="small dim">
        {kind === 'hotfix'
          ? `Branches from ${hasRemote ? 'origin/' : ''}${base} so it doesn't carry unreleased work from ${p.names[0]}.`
          : `Branches from an up-to-date ${base}.`}
      </div>
      {kind === 'feature' && (
        <div className="prefix-chips">
          {['feat/', 'fix/', 'refactor/', 'chore/'].map((pre) => (
            <button key={pre} className="chip" onClick={() => setName(pre + name.replace(/^[^/]*\//, ''))}>
              {pre}
            </button>
          ))}
        </div>
      )}
      <input value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && go()} />
      <CommandPreview
        commands={
          kind === 'hotfix'
            ? [...(hasRemote ? ['git fetch origin --prune'] : []), `git switch -c ${name} ${hasRemote ? 'origin/' : ''}${base}`]
            : [...(hasRemote ? ['git fetch origin --prune', `git switch ${base}`, `git pull --ff-only origin ${base}`] : []), `git switch -c ${name} ${base}`]
        }
      />
    </Dialog>
  );
}

function nextVersion(tags: any[]) {
  const semver = tags.map((t) => t.name).find((n: string) => /^v?\d+\.\d+\.\d+$/.test(n));
  if (!semver) return '1.0.0';
  const v = semver.startsWith('v') ? 'v' : '';
  const [a, b, c] = semver.replace(/^v/, '').split('.').map(Number);
  return `${v}${a}.${b}.${c + 1}`;
}

function bumpPatch(v: string) {
  const m = v.match(/^(v?)(\d+)\.(\d+)\.(\d+)$/);
  return m ? `${m[1]}${m[2]}.${m[3]}.${+m[4] + 1}` : null;
}

function TagDialog({ ctx, at }: { ctx: Ctx; at?: string }) {
  const p = ctx.ov.pipeline;
  const [name, setName] = useState(nextVersion(ctx.ov.tags));
  const [message, setMessage] = useState('');
  const [push, setPush] = useState(true);
  const [files, setFiles] = useState<{ path: string; version: string }[]>([]);
  const [bump, setBump] = useState<string[]>([]);
  useEffect(() => {
    if (at) return;
    gitCall(ctx.id, 'versionInfo').then((f: any[]) => {
      setFiles(f);
      setBump(f.map((x) => x.path));
      // Prefer the version file over tags for the suggestion (it's the source of truth).
      const next = f[0] && bumpPatch(f[0].version);
      if (next) setName(next);
    });
  }, [at]);
  const toggleBump = (f: string) => setBump(bump.includes(f) ? bump.filter((x) => x !== f) : [...bump, f]);
  const ref = at ?? ctx.ov.status.branch ?? 'HEAD';
  const close = () => ctx.setDialog(null);
  const offIntegration = !at && p && ctx.ov.status.branch !== p.names[0] && !ctx.ov.status.branch?.startsWith('hotfix/');
  const go = async () => {
    close();
    await ctx.run(bump.length ? `Release ${name}` : `Tag ${name}`, { op: 'release', name, message: message || name, ref: at, push, bump });
  };
  const branch = ctx.ov.status.branch;
  return (
    <Dialog
      title="Tag a version"
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!name.trim()} onClick={go}>
            {bump.length ? 'Bump, commit & tag' : 'Create tag'}
            {push ? ' & push' : ''}
          </button>
        </>
      }
    >
      {offIntegration && (
        <div className="warn-box">
          You're on {ctx.ov.status.branch}. Version tags normally go on {p.names[0]} (or a hotfix branch), otherwise promotions stop fast-forwarding.
        </div>
      )}
      <div className="small dim">
        Annotated tag at {at ? at.slice(0, 7) : ref}. Latest tag: {ctx.ov.tags[0]?.name ?? 'none'}.
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Message (default: ${name})`} onKeyDown={(e) => e.key === 'Enter' && go()} />
      <div className="checks">
        {files.map((f) => (
          <label key={f.path}>
            <input type="checkbox" checked={bump.includes(f.path)} onChange={() => toggleBump(f.path)} /> Bump {f.path} ({f.version} → {name.replace(/^v/, '')})
          </label>
        ))}
        <label>
          <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} /> Push
        </label>
      </div>
      <CommandPreview
        commands={[
          ...(bump.length ? [`# set "version": "${name.replace(/^v/, '')}" in ${bump.join(', ')}`, `git add ${bump.join(' ')}`, `git commit -m "Bump version to ${name.replace(/^v/, '')}"`] : []),
          `git tag -a ${name} -m "${message || name}"${at ? ' ' + at.slice(0, 7) : ''}`,
          ...(push ? [bump.length && branch ? `git push origin ${branch} --follow-tags` : `git push origin ${name}`] : []),
        ]}
      />
    </Dialog>
  );
}

// --- Files ---------------------------------------------------------------------

function FilesPanel({ ctx, sel }: { ctx: Ctx; sel: Sel }) {
  const files: any[] = ctx.ov.status.files;
  const conflicts = files.filter((f) => f.conflicted);
  const staged = files.filter((f) => f.staged && !f.conflicted);
  const unstaged = files.filter((f) => f.unstaged && !f.conflicted);
  const selected = sel?.kind === 'file' ? sel.path : null;

  // Several files picked with Ctrl/Shift+click, all in one group (staged or unstaged), to stage or
  // unstage together. `anchor` is where a Shift+click range starts.
  const [multi, setMulti] = useState<{ side: 'staged' | 'unstaged'; paths: string[]; anchor: string } | null>(null);
  const sideList = (side: 'staged' | 'unstaged') => (side === 'staged' ? staged : unstaged);
  // Only the picked files still in their group (staging moves them to the other one).
  const picked = multi ? multi.paths.filter((p) => sideList(multi.side).some((f) => f.path === p)) : [];
  const multiSide = picked.length > 1 ? multi!.side : null;
  /** The files an action on `path` in `side` applies to: the whole selection when `path` is part of it. */
  const targets = (side: string, path: string) => (multiSide === side && picked.includes(path) ? picked : [path]);
  const stageOrUnstage = (side: 'staged' | 'unstaged', paths: string[]) => {
    const op = side === 'staged' ? 'unstage' : 'stage';
    ctx.run(`${op === 'stage' ? 'Stage' : 'Unstage'}${paths.length > 1 ? ` ${paths.length} files` : ''}`, { op, paths });
    setMulti(null);
  };
  const click = (e: React.MouseEvent, f: any, side: 'staged' | 'unstaged' | 'conflict') => {
    ctx.select({ kind: 'file', path: f.path });
    if (side === 'conflict') return setMulti(null);
    const add = e.ctrlKey || e.metaKey;
    const same = multi?.side === side;
    if (e.shiftKey && same) {
      const list = sideList(side).map((x) => x.path);
      const a = list.indexOf(multi!.anchor);
      const b = list.indexOf(f.path);
      if (a >= 0 && b >= 0) {
        const range = list.slice(Math.min(a, b), Math.max(a, b) + 1);
        setMulti({ side, anchor: multi!.anchor, paths: add ? [...new Set([...picked, ...range])] : range });
        return;
      }
    }
    if (add && same) {
      const paths = picked.includes(f.path) ? picked.filter((p) => p !== f.path) : [...picked, f.path];
      setMulti({ side, anchor: f.path, paths });
      return;
    }
    // A plain click, or the first pick in another group, starts a new selection here.
    if (add && !same && selected && sideList(side).some((x) => x.path === selected) && selected !== f.path)
      setMulti({ side, anchor: f.path, paths: [selected, f.path] });
    else setMulti({ side, anchor: f.path, paths: [f.path] });
  };

  // Keep a file selected while there are changes.
  useEffect(() => {
    if (!files.length) {
      if (selected) ctx.select(null);
    } else if (!selected || !files.some((f) => f.path === selected)) ctx.select({ kind: 'file', path: files[0].path });
  }, [files.map((f) => f.path).join('\n')]);

  // space: stage/unstage selected, j/k: move, d: discard
  useEffect(() => {
    const order = [...conflicts, ...staged, ...unstaged.filter((f) => !f.staged)];
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-backdrop')) return;
      const idx = order.findIndex((f) => f.path === selected);
      if ((e.key === 'j' || e.key === 'ArrowDown') && order.length) {
        e.preventDefault();
        ctx.select({ kind: 'file', path: order[Math.min(idx + 1, order.length - 1)].path });
      } else if ((e.key === 'k' || e.key === 'ArrowUp') && order.length) {
        e.preventDefault();
        ctx.select({ kind: 'file', path: order[Math.max(idx - 1, 0)].path });
      } else if (e.key === ' ' && multiSide && picked.includes(selected ?? '')) {
        e.preventDefault();
        stageOrUnstage(multiSide, picked);
      } else if (e.key === ' ' && selected) {
        e.preventDefault();
        const f = files.find((x) => x.path === selected);
        if (f) ctx.run(f.unstaged ? 'Stage' : 'Unstage', { op: f.unstaged ? 'stage' : 'unstage', paths: [f.path] });
      } else if (e.key === 'a') {
        ctx.run('Stage all', { op: 'stageAll' });
      } else if (e.key === 'c') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('.commit-box .msg-title')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const discard = (paths: string[]) =>
    ctx.setDialog(
      <Dialog
        title="Discard changes?"
        onClose={() => ctx.setDialog(null)}
        actions={
          <>
            <button onClick={() => ctx.setDialog(null)}>Cancel</button>
            <button
              className="danger"
              onClick={() => {
                ctx.setDialog(null);
                ctx.run('Discard', { op: 'discard', paths });
              }}
            >
              Discard
            </button>
          </>
        }
      >
        <div>This permanently throws away the unstaged changes in:</div>
        <div className="cmd-preview">{paths.join('\n')}</div>
      </Dialog>,
    );

  // A render helper, not a component: a component defined in here would be a new type on every
  // render, so React would replace the row's element and a double-click would never register.
  const row = (f: any, side: 'staged' | 'unstaged' | 'conflict', key: string) => {
    const letter = side === 'staged' ? f.index : side === 'conflict' ? 'U' : f.untracked ? '?' : f.worktree;
    const slash = f.path.lastIndexOf('/');
    // Double-click stages a change, or unstages a staged one (conflicts are resolved in their view)
    const toggle = side === 'conflict' ? null : side === 'staged' ? 'unstage' : 'stage';
    return (
      <div
        key={key}
        className={`file-row${selected === f.path ? ' active' : ''}${multiSide === side && picked.includes(f.path) ? ' picked' : ''}`}
        onClick={(e) => click(e, f, side)}
        onDoubleClick={(e) => {
          if (!toggle || side === 'conflict' || (e.target as HTMLElement).closest('button')) return;
          window.getSelection()?.removeAllRanges();
          stageOrUnstage(side, targets(side, f.path));
        }}
      >
        <span className={`fs fs-${letter === '?' ? 'u' : letter}`}>{letter}</span>
        <FileIcon name={f.path.slice(slash + 1)} />
        <span className="file-row-name" title={toggle ? `${f.path}\nDouble-click to ${toggle}` : f.path}>
          {f.path.slice(slash + 1)}
          {slash > 0 && <span className="dim small"> {f.path.slice(0, slash)}</span>}
        </span>
        <span className="file-row-actions">
          {side === 'unstaged' && (
            <button className="icon" title="Discard changes" onClick={(e) => (e.stopPropagation(), discard(targets(side, f.path)))}>
              ↺
            </button>
          )}
          <button
            className="icon"
            title={side === 'staged' ? 'Unstage (space)' : 'Stage (space)'}
            onClick={(e) => {
              e.stopPropagation();
              if (side === 'conflict') return ctx.run('Stage', { op: 'stage', paths: [f.path] });
              stageOrUnstage(side, targets(side, f.path));
            }}
          >
            {side === 'staged' ? '−' : '+'}
          </button>
        </span>
      </div>
    );
  };

  return (
    <div className="files-panel">
      <div className="file-groups">
        {!files.length && <div className="git-empty dim small">Working tree clean.</div>}
        {conflicts.length > 0 && (
          <div className="file-group">
            <div className="file-group-head conflict">Merge conflicts</div>
            {conflicts.map((f) => (
              row(f, 'conflict', f.path)
            ))}
          </div>
        )}
        {staged.length > 0 && (
          <div className="file-group">
            <div className="file-group-head">
              Staged <span className="dim">{staged.length}</span>
              {multiSide === 'staged' && (
                <button className="link" onClick={() => stageOrUnstage('staged', picked)}>
                  Unstage {picked.length} selected
                </button>
              )}
              <button className="link" onClick={() => ctx.run('Unstage all', { op: 'unstageAll' })}>
                Unstage all
              </button>
            </div>
            {staged.map((f) => (
              row(f, 'staged', 's' + f.path)
            ))}
          </div>
        )}
        {unstaged.length > 0 && (
          <div className="file-group">
            <div className="file-group-head">
              Changes <span className="dim">{unstaged.length}</span>
              {multiSide === 'unstaged' && (
                <button className="link" onClick={() => stageOrUnstage('unstaged', picked)}>
                  Stage {picked.length} selected
                </button>
              )}
              <button className="link" onClick={() => discard(unstaged.map((f) => f.path))}>
                Discard all
              </button>
              <button className="link" onClick={() => ctx.run('Stage all', { op: 'stageAll' })}>
                Stage all
              </button>
            </div>
            {unstaged.map((f) => (
              row(f, 'unstaged', 'u' + f.path)
            ))}
          </div>
        )}
      </div>
      <CommitBox ctx={ctx} stagedCount={staged.length} unstagedCount={unstaged.length} />
    </div>
  );
}

const commitDrafts = new Map<string, string>();

function CommitBox({ ctx, stagedCount, unstagedCount }: { ctx: Ctx; stagedCount: number; unstagedCount: number }) {
  const key = ctx.ov.root;
  const [message, setMessageState] = useState(() => commitDrafts.get(key) ?? localStorage.getItem(`commitMsg:${key}`) ?? '');
  const setMessage = (m: string) => {
    commitDrafts.set(key, m);
    m ? localStorage.setItem(`commitMsg:${key}`, m) : localStorage.removeItem(`commitMsg:${key}`);
    setMessageState(m);
  };
  const [amend, setAmend] = useState(false);
  // Height of the description box, dragged from the handle above the commit box
  const bodyHeight = usePaneSize('commitBody', 60, 32, 480);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestErr, setSuggestErr] = useState<string | null>(null);
  const p = ctx.ov.pipeline;
  const branch = ctx.ov.status.branch;
  const protectedBranch = p && branch && p.names.slice(1).includes(branch);
  const canCommit = (stagedCount > 0 || amend) && (message.trim() || amend) && !ctx.busy;

  const commit = async (andPush = false) => {
    if (!canCommit) return;
    if (protectedBranch && !confirm(`You're about to commit directly to ${branch}. Your workflow says never to do that (changes should come through ${p.names[0]}). Commit anyway?`)) return;
    const ok = await ctx.run(amend ? 'Amend commit' : 'Commit', { op: 'commit', message, amend });
    if (ok) {
      setMessage('');
      setAmend(false);
      if (andPush) await ctx.run('Push', { op: 'push', forceWithLease: amend });
    }
  };

  const suggest = async () => {
    setSuggesting(true);
    setSuggestErr(null);
    try {
      const r = await gitCall<{ message: string }>(ctx.id, 'suggest');
      setMessage(r.message);
    } catch (e: any) {
      setSuggestErr(e.message);
    } finally {
      setSuggesting(false);
    }
  };

  return (
    <>
      <Splitter dir="y" size={bodyHeight.size} setSize={bodyHeight.setSize} reset={bodyHeight.reset} invert />
      <div className="commit-box">
        {protectedBranch && <div className="warn-box small">On {branch}: commits should land on {p.names[0]} and be promoted.</div>}
        <MessageField value={message} onChange={setMessage} bodyHeight={bodyHeight.size} />
        {suggestErr && <div className="error-line small">{suggestErr}</div>}
        <div className="commit-actions">
          <button onClick={suggest} disabled={suggesting || !stagedCount} title="Have Claude write a message from the staged diff">
            {suggesting ? 'Writing…' : '✨ Suggest'}
          </button>
          <label className="small">
            <input type="checkbox" checked={amend} onChange={(e) => setAmend(e.target.checked)} /> Amend
          </label>
          <span className="spacer" />
          <button disabled={!canCommit || !ctx.ov.remotes.length} onClick={() => commit(true)} title="Commit, then push">
            Commit & push
          </button>
          <button
            className="primary"
            disabled={!canCommit}
            onClick={() => commit()}
            title={!stagedCount && unstagedCount ? 'Stage files first (space / a)' : 'Commit (Ctrl+Enter)'}
            onKeyDown={() => {}}
          >
            Commit{stagedCount ? ` ${stagedCount}` : ''}
          </button>
        </div>
        <CommitShortcut onCommit={() => commit()} />
      </div>
    </>
  );
}

function CommitShortcut({ onCommit }: { onCommit: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && (e.target as HTMLElement)?.closest('.commit-box')) {
        e.preventDefault();
        onCommit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return null;
}

function FileDetail({ ctx, path }: { ctx: Ctx; path: string }) {
  const f = ctx.ov.status.files.find((x: any) => x.path === path);
  const both = f?.staged && f?.unstaged && !f.untracked;
  const [mode, setMode] = useState<'worktree' | 'staged'>(f?.unstaged ? 'worktree' : 'staged');
  const [view, setView] = useState<'full' | 'hunks'>(() => (localStorage.getItem('gitFileView') as any) ?? 'full');
  const [data, setData] = useState<any>(null);
  const version = useStore((s) => s.gitVersion);
  const effMode = f && !both ? (f.unstaged ? 'worktree' : 'staged') : mode;

  useEffect(() => {
    let live = true;
    gitCall(ctx.id, 'file', { path, mode: effMode, oldPath: f?.origPath }).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [ctx.id, path, effMode, version, ctx.ov]);

  const setV = (v: 'full' | 'hunks') => {
    localStorage.setItem('gitFileView', v);
    setView(v);
  };
  if (!f) return <div className="git-empty dim small">File is no longer changed.</div>;
  if (f.conflicted) return <ConflictView ctx={ctx} path={path} />;

  return (
    <div className="git-detail">
      <div className="file-diff-bar">
        <span className="file-diff-path">{path}</span>
        {f.origPath && <span className="dim small">(renamed from {f.origPath})</span>}
        <span className="spacer" />
        {both && (
          <Seg
            value={mode}
            onChange={setMode}
            options={[
              ['worktree', 'Unstaged'],
              ['staged', 'Staged'],
            ]}
          />
        )}
        <Seg
          value={view}
          onChange={setV}
          options={[
            ['full', 'Full file'],
            ['hunks', 'Hunks'],
          ]}
        />
      </div>
      <div className="file-diff-body">
        {view === 'full' || f.untracked || f.conflicted || data?.image || data?.original == null || data?.current == null ? (
          <FullDiff data={data} full={view === 'full'} />
        ) : (
          <HunkList ctx={ctx} data={data} staged={effMode === 'staged'} />
        )}
      </div>
    </div>
  );
}

type Chunk = { kind: 'text'; text: string } | { kind: 'conflict'; ours: string; base: string | null; theirs: string; oursLabel: string; theirsLabel: string };

/** Split a file with <<<<<<< / ======= / >>>>>>> markers into plain text and conflict chunks. */
function parseConflicts(text: string): Chunk[] {
  const lines = text.split(/(?<=\n)/);
  const out: Chunk[] = [];
  let buf = '';
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('<<<<<<<')) {
      if (buf) out.push({ kind: 'text', text: buf });
      buf = '';
      const oursLabel = l.slice(7).trim();
      let ours = '';
      let base: string | null = null;
      let theirs = '';
      let theirsLabel = '';
      let part: 'ours' | 'base' | 'theirs' = 'ours';
      i++;
      while (i < lines.length && !lines[i].startsWith('>>>>>>>')) {
        const x = lines[i];
        if (x.startsWith('|||||||')) {
          part = 'base';
          base = '';
        } else if (x.startsWith('=======')) part = 'theirs';
        else if (part === 'ours') ours += x;
        else if (part === 'base') base += x;
        else theirs += x;
        i++;
      }
      theirsLabel = (lines[i] ?? '').slice(7).trim();
      out.push({ kind: 'conflict', ours, base, theirs, oursLabel, theirsLabel });
      i++;
    } else {
      buf += l;
      i++;
    }
  }
  if (buf) out.push({ kind: 'text', text: buf });
  return out;
}

function ConflictView({ ctx, path }: { ctx: Ctx; path: string }) {
  const [text, setText] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<number, string>>({});
  const version = useStore((s) => s.gitVersion);
  useEffect(() => {
    gitCall(ctx.id, 'file', { path, mode: 'worktree' }).then((d) => setText(d.current ?? ''));
    setChoices({});
  }, [ctx.id, path, version]);
  const chunks = useMemo(() => (text == null ? [] : parseConflicts(text)), [text]);
  const conflicts = chunks.map((c, i) => [c, i] as const).filter(([c]) => c.kind === 'conflict');
  const unresolved = conflicts.filter(([, i]) => choices[i] == null).length;
  const op = ctx.ov.status.operation;
  // In a rebase "ours" is the branch being rebased onto, so name the sides plainly.
  const oursName = op === 'rebase' ? 'upstream' : 'current';
  const theirsName = op === 'rebase' ? 'your commit' : 'incoming';

  const save = () => {
    const content = chunks.map((c, i) => (c.kind === 'text' ? c.text : choices[i])).join('');
    ctx.run(`Resolve ${path}`, { op: 'writeFile', path, content, stage: true });
  };
  const askClaude = () => {
    actions.send(
      ctx.id,
      `Please resolve the ${op ?? 'merge'} conflicts in ${path}. Keep the intent of both sides where they don't contradict each other, remove all conflict markers, and then run \`git add ${path}\`. Don't commit or continue the ${op ?? 'merge'}; I'll do that.`,
      [],
    );
  };

  if (text == null) return <div className="git-empty dim small">Loading…</div>;
  return (
    <div className="git-detail">
      <div className="file-diff-bar">
        <span className="file-diff-path">⚠ {path}</span>
        <span className="dim small">
          {conflicts.length} conflict{conflicts.length === 1 ? '' : 's'}
          {unresolved ? `, ${unresolved} unresolved` : ', all chosen'}
        </span>
        <span className="spacer" />
        <button onClick={() => ctx.run(`Take ${oursName}`, { op: 'takeSide', paths: [path], side: 'ours' })}>Use {oursName} for all</button>
        <button onClick={() => ctx.run(`Take ${theirsName}`, { op: 'takeSide', paths: [path], side: 'theirs' })}>Use {theirsName} for all</button>
        <button onClick={askClaude} title="Send a message to Claude in this session asking it to resolve the file">
          Ask Claude
        </button>
        <button className="primary" disabled={unresolved > 0 && conflicts.length > 0} onClick={save}>
          Save & mark resolved
        </button>
      </div>
      <div className="file-diff-body conflict-body">
        {!conflicts.length && (
          <div className="warn-box">
            No conflict markers left in this file (perhaps it was fixed in an editor).{' '}
            <button className="link" onClick={() => ctx.run('Mark resolved', { op: 'stage', paths: [path] })}>
              Mark resolved
            </button>
          </div>
        )}
        {chunks.map((c, i) =>
          c.kind === 'text' ? (
            <pre key={i} className="conflict-ctx">
              {c.text.length > 600 ? c.text.slice(0, 200) + '\n  ⋯\n' + c.text.slice(-300) : c.text}
            </pre>
          ) : (
            <div key={i} className={`conflict${choices[i] != null ? ' chosen' : ''}`}>
              {choices[i] != null ? (
                <>
                  <div className="conflict-head">
                    <span className="ok-text">✓ Resolved</span>
                    <span className="spacer" />
                    <button className="link" onClick={() => setChoices(({ [i]: _, ...rest }) => rest)}>
                      Change
                    </button>
                  </div>
                  <textarea className="conflict-edit" value={choices[i]} onChange={(e) => setChoices({ ...choices, [i]: e.target.value })} rows={Math.min(14, choices[i].split('\n').length + 1)} />
                </>
              ) : (
                <>
                  <div className="conflict-sides">
                    <div className="side ours">
                      <div className="conflict-head">
                        <b>{oursName}</b> <span className="dim small">{c.oursLabel}</span>
                        <span className="spacer" />
                        <button className="small-btn" onClick={() => setChoices({ ...choices, [i]: c.ours })}>
                          Use this
                        </button>
                      </div>
                      <pre>{c.ours || '(nothing)'}</pre>
                    </div>
                    <div className="side theirs">
                      <div className="conflict-head">
                        <b>{theirsName}</b> <span className="dim small">{c.theirsLabel}</span>
                        <span className="spacer" />
                        <button className="small-btn" onClick={() => setChoices({ ...choices, [i]: c.theirs })}>
                          Use this
                        </button>
                      </div>
                      <pre>{c.theirs || '(nothing)'}</pre>
                    </div>
                  </div>
                  <div className="conflict-both">
                    <button className="small-btn" onClick={() => setChoices({ ...choices, [i]: c.ours + c.theirs })}>
                      Both ({oursName} first)
                    </button>
                    <button className="small-btn" onClick={() => setChoices({ ...choices, [i]: c.theirs + c.ours })}>
                      Both ({theirsName} first)
                    </button>
                    <button className="small-btn" onClick={() => setChoices({ ...choices, [i]: c.ours })}>
                      Edit…
                    </button>
                  </div>
                </>
              )}
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** Diff split into hunks, each with its own stage/unstage button. */
function HunkList({ ctx, data, staged }: { ctx: Ctx; data: any; staged: boolean }) {
  const hunks = useHunks(data.original, data.current, data.path, false);
  if (!hunks) return null;
  if (!hunks.length) return <div className="dim small">No changes.</div>;
  return (
    <div className="hunks">
      {hunks.map((h, i) => (
        <div key={`${h.oldStart}-${h.newStart}-${i}`} className="hunk">
          <div className="hunk-bar">
            <span className="dim small">
              Lines {h.newStart}–{h.newStart + Math.max(h.newLines - 1, 0)}
            </span>
            <span className="spacer" />
            <button
              className="small-btn"
              onClick={() => ctx.run(staged ? 'Unstage hunk' : 'Stage hunk', { op: staged ? 'unstageHunk' : 'stageHunk', path: data.path, patch: hunkPatch(data.path, h) })}
            >
              {staged ? 'Unstage hunk' : 'Stage hunk'}
            </button>
          </div>
          <DiffView hunks={[h]} file={data.path} maxRows={2000} />
        </div>
      ))}
    </div>
  );
}

// --- Branches ------------------------------------------------------------------

function BranchesPanel({ ctx, sel }: { ctx: Ctx; sel: Sel }) {
  const [showRemote, setShowRemote] = useState(false);
  const [filter, setFilter] = useState('');
  const all: any[] = ctx.ov.branches;
  const f = filter.toLowerCase();
  const local = all.filter((b) => !b.remote && b.name.toLowerCase().includes(f)).sort((a, b) => Number(b.current) - Number(a.current) || b.date - a.date);
  const remote = all.filter((b) => b.remote && b.name.toLowerCase().includes(f)).sort((a, b) => b.date - a.date);
  const pipe: string[] = ctx.ov.pipeline?.names ?? [];
  const selName = sel?.kind === 'branch' ? sel.name : null;

  const row = (b: any) => (
    <div key={(b.remote ? 'r:' : 'l:') + b.name} className={`branch-row${selName === b.name ? ' active' : ''}`} onClick={() => ctx.select({ kind: 'branch', name: b.name, remote: b.remote })} onDoubleClick={() => !b.current && ctx.run(`Checkout ${b.name}`, { op: 'checkout', branch: b.name, remote: b.remote })}>
      <span className="branch-mark">{b.current ? '●' : pipe.includes(b.name) ? '◆' : ''}</span>
      <span className="branch-name">{b.name}</span>
      <span className="branch-meta">
        {b.gone && <span className="dim small">gone</span>}
        {b.ahead > 0 && <span className="ahead">↑{b.ahead}</span>}
        {b.behind > 0 && <span className="behind">↓{b.behind}</span>}
        <span className="dim small">{timeAgo(b.date)}</span>
      </span>
    </div>
  );

  return (
    <div className="list-panel">
      <div className="panel-tools">
        <input className="panel-filter" placeholder="Filter branches…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="small-btn primary" onClick={() => ctx.setDialog(<NewBranchDialog ctx={ctx} from={selName ?? undefined} />)} title="Create a branch (n)">
          + New
        </button>
      </div>
      <NewBranchKey ctx={ctx} from={selName ?? undefined} />
      <div className="list-scroll">
        {local.map(row)}
        <div className="file-group-head clickable" onClick={() => setShowRemote(!showRemote)}>
          {showRemote ? '▾' : '▸'} Remote <span className="dim">{remote.length}</span>
        </div>
        {showRemote && remote.map(row)}
      </div>
      <div className="panel-foot dim small">Double-click to check out · ● current · ◆ pipeline</div>
    </div>
  );
}

function BranchDetail({ ctx, name, remote }: { ctx: Ctx; name: string; remote: boolean }) {
  const b = ctx.ov.branches.find((x: any) => x.name === name && x.remote === remote);
  const p = ctx.ov.pipeline;
  const current = ctx.ov.status.branch;
  const inPipeline = p?.names.includes(name);
  const integ = p?.names[0];
  const unlanded = useLog(ctx.id, integ && !inPipeline && !remote ? { range: `${integ}..${name}`, limit: 100 } : null);
  const recent = useLog(ctx.id, { ref: remote ? name : name, limit: 40 });
  if (!b) return <div className="git-empty dim small">Branch not found.</div>;

  const del = () => ctx.setDialog(<DeleteBranchDialog ctx={ctx} name={name} />);
  const merge = () => ctx.setDialog(<MergeDialog ctx={ctx} branch={name} />);

  return (
    <div className="git-detail padded">
      <div className="detail-head">
        <h3>
          {b.current && '● '}
          {name}
        </h3>
        <div className="dim small">
          {b.upstream ? (
            <>
              tracks {b.upstream} {b.ahead > 0 && <span className="ahead">↑{b.ahead}</span>} {b.behind > 0 && <span className="behind">↓{b.behind}</span>}
              {b.gone && ' (gone on remote)'}
            </>
          ) : remote ? (
            'remote branch'
          ) : (
            'no upstream'
          )}
          {' · '}
          {b.sha} · {timeAgo(b.date)}
        </div>
      </div>
      <div className="detail-actions">
        {!b.current && (
          <button className="primary" onClick={() => ctx.run(`Checkout ${name}`, { op: 'checkout', branch: name, remote })}>
            Check out
          </button>
        )}
        {!remote && !inPipeline && p && (
          <button className={b.current ? 'primary' : ''} onClick={() => ctx.setDialog(<LandDialog ctx={ctx} branch={name} />)}>
            Land → {integ}
          </button>
        )}
        {!b.current && current && (
          <button onClick={merge}>
            Merge into {current}…
          </button>
        )}
        {!b.current && current && (
          <button
            onClick={() =>
              confirm(`Rebase ${current} onto ${name}?\n\nThis rewrites ${current}'s commits on top of ${name}. If ${current} was already pushed, you'll need to force-push afterwards.`) &&
              ctx.run(`Rebase ${current} onto ${name}`, { op: 'rebase', onto: name })
            }
          >
            Rebase {current} onto this
          </button>
        )}
        {!remote && (
          <button onClick={() => ctx.run(`Push ${name}`, { op: 'push', branch: name })} disabled={!ctx.ov.remotes.length}>
            Push
          </button>
        )}
        {!remote && !b.current && !inPipeline && (
          <button className="danger" onClick={del}>
            Delete…
          </button>
        )}
        {!remote && (
          <button
            onClick={() => {
              const to = prompt('Rename branch to', name);
              if (to && to !== name) ctx.run('Rename branch', { op: 'renameBranch', from: name, to });
            }}
          >
            Rename
          </button>
        )}
      </div>
      {unlanded && (
        <>
          <h4>
            Not yet in {integ} <span className="dim">({unlanded.length})</span>
          </h4>
          <CommitList commits={unlanded} empty={`Everything on ${name} is already in ${integ}.`} onPick={(sha) => ctx.select({ kind: 'commit', sha }, 'log')} />
        </>
      )}
      <h4>Recent commits</h4>
      <CommitList commits={recent} onPick={(sha) => ctx.select({ kind: 'commit', sha }, 'log')} />
    </div>
  );
}

/** n in the Branches panel: a new branch (from the selected one). */
function NewBranchKey({ ctx, from }: { ctx: Ctx; from?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' && !document.querySelector('.modal-backdrop')) {
        e.preventDefault();
        ctx.setDialog(<NewBranchDialog ctx={ctx} from={from} />);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return null;
}

function NewBranchDialog({ ctx, from }: { ctx: Ctx; from?: string }) {
  const current = ctx.ov.status.branch as string | null;
  const branches: any[] = ctx.ov.branches;
  const [name, setName] = useState('');
  const [base, setBase] = useState<string>(from ?? current ?? 'HEAD');
  const [checkout, setCheckout] = useState(true);
  const close = () => ctx.setDialog(null);
  const valid = /^[\w.-]+(\/[\w.-]+)*$/.test(name) && !name.endsWith('.lock') && !branches.some((b) => !b.remote && b.name === name);
  const exists = branches.some((b) => !b.remote && b.name === name);
  const fromArg = base === current || base === 'HEAD' ? '' : ` ${base}`;
  const remote = branches.some((b) => b.remote && b.name === base);
  const command = checkout ? `git switch -c ${name || '<name>'}${fromArg}${remote ? ' --no-track' : ''}` : `git branch ${name || '<name>'}${fromArg}${remote ? ' --no-track' : ''}`;
  const dirty = ctx.ov.status.files.length > 0;
  const go = async () => {
    if (!valid) return;
    close();
    await ctx.run(`New branch ${name}`, { op: 'createBranch', name, from: base === current || base === 'HEAD' ? undefined : base, checkout });
  };
  return (
    <Dialog
      title="New branch"
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!valid} onClick={go}>
            {checkout ? 'Create & switch' : 'Create'}
          </button>
        </>
      }
    >
      <div className="prefix-chips">
        {['feat/', 'fix/', 'refactor/', 'chore/', 'docs/', 'hotfix/'].map((pre) => (
          <button key={pre} className="chip" onClick={() => setName(pre + name.replace(/^[^/]*\//, ''))}>
            {pre}
          </button>
        ))}
      </div>
      <input value={name} onChange={(e) => setName(e.target.value.replace(/\s+/g, '-'))} placeholder="feat/my-change" autoFocus onKeyDown={(e) => e.key === 'Enter' && go()} />
      {exists && <div className="error-line small">A branch {name} exists already</div>}
      <label className="inline-field">
        From
        <select value={base} onChange={(e) => setBase(e.target.value)}>
          {current ? <option value={current}>{current} (current)</option> : <option value="HEAD">HEAD (detached)</option>}
          <optgroup label="Local">
            {branches
              .filter((b) => !b.remote && b.name !== current)
              .map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
          </optgroup>
          <optgroup label="Remote">
            {branches
              .filter((b) => b.remote)
              .map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
          </optgroup>
        </select>
      </label>
      <div className="checks">
        <label>
          <input type="checkbox" checked={checkout} onChange={(e) => setCheckout(e.target.checked)} /> Switch to it
        </label>
      </div>
      {checkout && dirty && <div className="small dim">Your uncommitted changes come along to the new branch.</div>}
      <CommandPreview commands={[command]} />
    </Dialog>
  );
}

function MergeDialog({ ctx, branch }: { ctx: Ctx; branch: string }) {
  const into = ctx.ov.status.branch;
  const [mode, setMode] = useState<'no-ff' | 'ff-only' | 'squash' | 'default'>('no-ff');
  const [message, setMessage] = useState(`Merge ${branch} into ${into}`);
  const commits = useLog(ctx.id, { range: `${into}..${branch}`, limit: 100 });
  const close = () => ctx.setDialog(null);
  return (
    <Dialog
      wide
      title={`Merge ${branch} into ${into}`}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            onClick={async () => {
              close();
              await ctx.run(`Merge ${branch}`, { op: 'merge', branch, mode, message: mode === 'no-ff' || mode === 'default' ? message : undefined });
            }}
          >
            Merge
          </button>
        </>
      }
    >
      <Seg
        value={mode}
        onChange={setMode}
        options={[
          ['no-ff', '--no-ff'],
          ['ff-only', '--ff-only'],
          ['squash', '--squash'],
          ['default', 'default'],
        ]}
      />
      {(mode === 'no-ff' || mode === 'default') && <input value={message} onChange={(e) => setMessage(e.target.value)} />}
      {mode === 'squash' && <div className="small dim">Stages the combined changes without committing; commit them from the Files panel.</div>}
      <CommitList commits={commits} empty="Nothing to merge." />
    </Dialog>
  );
}

function DeleteBranchDialog({ ctx, name }: { ctx: Ctx; name: string }) {
  const remoteExists = ctx.ov.branches.some((b: any) => b.remote && b.name === `origin/${name}`);
  const p = ctx.ov.pipeline;
  const unmerged = useLog(ctx.id, p ? { range: `${p.names[0]}..${name}`, limit: 20 } : { range: `HEAD..${name}`, limit: 20 });
  const [remote, setRemote] = useState(remoteExists);
  const [force, setForce] = useState(false);
  const close = () => ctx.setDialog(null);
  return (
    <Dialog
      title={`Delete ${name}?`}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button
            className="danger"
            onClick={async () => {
              close();
              ctx.select(null);
              await ctx.run(`Delete ${name}`, { op: 'deleteBranch', name, force, remote });
            }}
          >
            Delete
          </button>
        </>
      }
    >
      {unmerged && unmerged.length > 0 && (
        <div className="warn-box">
          {unmerged.length} commit(s) aren't in {p?.names[0] ?? 'HEAD'} (normal after a squash landing). Deleting needs force (-D).
        </div>
      )}
      <div className="checks">
        <label>
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Force (-D)
        </label>
        {remoteExists && (
          <label>
            <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} /> Also delete origin/{name}
          </label>
        )}
      </div>
      <CommandPreview commands={[`git branch ${force ? '-D' : '-d'} ${name}`, ...(remote ? [`git push origin --delete ${name}`] : [])]} />
    </Dialog>
  );
}

// --- Log -------------------------------------------------------------------------

const ROW_H = 26;
const LANE_W = 12;

function LogPanel({ ctx, sel }: { ctx: Ctx; sel: Sel }) {
  const [all, setAll] = useState(true);
  const [limit, setLimit] = useState(300);
  const commits = useLog(ctx.id, { all, limit });
  const rows = useMemo(() => (commits ? layoutGraph(commits) : []), [commits]);
  const selSha = sel?.kind === 'commit' ? sel.sha : null;
  const maxW = Math.min(8, Math.max(1, ...rows.map((r) => r.width)));

  useEffect(() => {
    if (selSha && commits && !commits.some((c) => c.sha === selSha)) return;
    if (!selSha && commits?.length) ctx.select({ kind: 'commit', sha: commits[0].sha });
  }, [commits]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (!commits || tag === 'TEXTAREA' || tag === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-backdrop')) return;
      const idx = commits.findIndex((c) => c.sha === selSha);
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        ctx.select({ kind: 'commit', sha: commits[Math.min(idx + 1, commits.length - 1)].sha });
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        ctx.select({ kind: 'commit', sha: commits[Math.max(idx - 1, 0)].sha });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    document.querySelector('.log-row.active')?.scrollIntoView({ block: 'nearest' });
  }, [selSha]);

  return (
    <div className="list-panel">
      <div className="panel-tools">
        <label className="small">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All branches
        </label>
      </div>
      <div className="list-scroll log-list">
        {!commits && <div className="dim small">Loading…</div>}
        {commits?.map((c, i) => {
          const r = rows[i];
          return (
            <div key={c.sha} className={`log-row${selSha === c.sha ? ' active' : ''}`} onClick={() => ctx.select({ kind: 'commit', sha: c.sha })} style={{ height: ROW_H }}>
              <GraphCell row={r} width={maxW} merge={c.parents.length > 1} />
              <div className="log-text">
                {c.refs.map((ref: string) => (
                  <RefBadge key={ref} r={ref} />
                ))}
                <span className="log-subject">{c.subject}</span>
              </div>
            </div>
          );
        })}
        {commits && commits.length >= limit && (
          <button className="link" onClick={() => setLimit(limit + 300)}>
            Load more
          </button>
        )}
      </div>
    </div>
  );
}

function RefBadge({ r }: { r: string }) {
  const head = r.startsWith('HEAD -> ');
  const name = r.replace('HEAD -> ', '');
  const tag = name.startsWith('tag: ');
  const remote = !tag && name.includes('/') && /^(origin|upstream)\//.test(name);
  return <span className={`ref ${tag ? 'tag' : remote ? 'remote' : 'local'}${head ? ' head' : ''}`}>{tag ? '🏷 ' + name.slice(5) : name}</span>;
}

function GraphCell({ row, width, merge }: { row: ReturnType<typeof layoutGraph>[number]; width: number; merge: boolean }) {
  const w = width * LANE_W + 6;
  const x = (l: number) => Math.min(l, width - 1) * LANE_W + LANE_W / 2 + 2;
  const mid = ROW_H / 2;
  const color = (l: number) => LANE_COLORS[l % LANE_COLORS.length];
  return (
    <svg width={w} height={ROW_H} className="graph-cell">
      {row.edges.map((e, i) => {
        if (e.kind === 'pass') return <line key={i} x1={x(e.from)} y1={0} x2={x(e.to)} y2={ROW_H} stroke={color(e.from)} strokeWidth={1.6} />;
        if (e.kind === 'in')
          return <path key={i} d={`M${x(e.from)} 0 C${x(e.from)} ${mid * 0.6} ${x(e.to)} ${mid * 0.4} ${x(e.to)} ${mid}`} stroke={color(e.from)} strokeWidth={1.6} fill="none" />;
        return <path key={i} d={`M${x(e.from)} ${mid} C${x(e.from)} ${mid + mid * 0.6} ${x(e.to)} ${mid + mid * 0.4} ${x(e.to)} ${ROW_H}`} stroke={color(e.to)} strokeWidth={1.6} fill="none" />;
      })}
      <circle cx={x(row.lane)} cy={mid} r={merge ? 3 : 4} fill={merge ? 'var(--bg)' : color(row.lane)} stroke={color(row.lane)} strokeWidth={merge ? 2 : 0} />
    </svg>
  );
}

function CommitDetail({ ctx, sha }: { ctx: Ctx; sha: string }) {
  const filesPane = usePaneSize('commitFiles', 240, 140, 700);
  const [d, setD] = useState<any>(null);
  const [file, setFile] = useState<string | null>(null);
  const [fileData, setFileData] = useState<any>(null);
  const [full, setFull] = useState(() => localStorage.getItem('commitFull') !== '0');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    setD(null);
    setFile(null);
    gitCall(ctx.id, 'commit', { sha }).then((x) => {
      if (!live) return;
      setD(x);
      setFile(x.files[0]?.path ?? null);
    });
    return () => {
      live = false;
    };
  }, [ctx.id, sha]);

  useEffect(() => {
    if (!file || !d) return;
    let live = true;
    setFileData(null);
    const f = d.files.find((x: any) => x.path === file);
    gitCall(ctx.id, 'file', { path: file, mode: 'commit', sha, oldPath: f?.oldPath }).then((x) => live && setFileData(x));
    return () => {
      live = false;
    };
  }, [file, d]);

  if (!d) return <div className="git-empty dim small">Loading…</div>;
  const [subject, ...body] = d.message.split('\n');
  const current = ctx.ov.status.branch;

  const reset = () => ctx.setDialog(<ResetDialog ctx={ctx} sha={sha} />);

  return (
    <div className="git-detail commit-detail">
      <div className="commit-head padded">
        <h3>{subject}</h3>
        {body.join('\n').trim() && <pre className="commit-body">{body.join('\n').trim()}</pre>}
        <div className="dim small">
          {d.author} · {new Date(d.authorDate).toLocaleString()} ·{' '}
          <code
            className="clickable"
            title="Copy full SHA"
            onClick={() => {
              navigator.clipboard?.writeText(d.sha);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {d.sha.slice(0, 10)}
          </code>
          {copied && ' copied'}
          {d.parents.length > 1 && ` · merge of ${d.parents.map((p: string) => p.slice(0, 7)).join(' + ')}`}
        </div>
        {d.refs.length > 0 && (
          <div>
            {d.refs.map((r: string) => (
              <RefBadge key={r} r={r} />
            ))}
          </div>
        )}
        <div className="detail-actions">
          <button
            onClick={() => {
              const name = prompt('New branch name (created at this commit)', 'feat/');
              if (name) ctx.run(`Branch ${name}`, { op: 'createBranch', name, from: sha });
            }}
          >
            Branch here
          </button>
          <button onClick={() => ctx.setDialog(<TagDialog ctx={ctx} at={sha} />)}>Tag here</button>
          {current && (
            <>
              <button onClick={() => confirm(`Cherry-pick ${sha.slice(0, 7)} onto ${current}?`) && ctx.run('Cherry-pick', { op: 'cherryPick', sha })}>Cherry-pick</button>
              <button onClick={() => confirm(`Create a commit on ${current} that reverts ${sha.slice(0, 7)}?`) && ctx.run('Revert', { op: 'revert', sha })}>Revert</button>
              <button onClick={reset}>Reset {current} here…</button>
              <button onClick={() => ctx.setDialog(<RebaseDialog ctx={ctx} from={sha} />)} title="Rewrite this commit and everything after it on the current branch">
                Interactive rebase from here…
              </button>
            </>
          )}
        </div>
      </div>
      <div className="commit-split">
        <div className="commit-files" style={{ width: filesPane.size }}>
          {d.files.map((f: any) => (
            <div key={f.path} className={`file-row${file === f.path ? ' active' : ''}`} onClick={() => setFile(f.path)} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
              <span className={`fs fs-${f.status}`}>{f.status}</span>
              <FileIcon name={f.path.split('/').pop() ?? ''} />
              <span className="file-row-name">{f.path.split('/').pop()}</span>
              <span className="change-counts">
                {f.binary ? (
                  <span className="dim">bin</span>
                ) : (
                  <>
                    <span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
        <Splitter {...filesPane} />
        <div className="commit-file-diff">
          {file && (
            <>
              <div className="file-diff-bar">
                <span className="file-diff-path">{file}</span>
                <span className="spacer" />
                <Seg
                  value={full ? 'full' : 'changes'}
                  onChange={(v) => {
                    localStorage.setItem('commitFull', v === 'full' ? '1' : '0');
                    setFull(v === 'full');
                  }}
                  options={[
                    ['full', 'Full file'],
                    ['changes', 'Changes only'],
                  ]}
                />
              </div>
              <div className="file-diff-body">
                <FullDiff data={fileData} full={full} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const ACTIONS = ['pick', 'reword', 'squash', 'fixup', 'drop'] as const;
const ACTION_HELP: Record<string, string> = {
  pick: 'keep',
  reword: 'keep, new message',
  squash: 'merge into previous, combine messages',
  fixup: 'merge into previous, drop this message',
  drop: 'remove',
};

function RebaseDialog({ ctx, from }: { ctx: Ctx; from: string }) {
  const [plan, setPlan] = useState<any>(null);
  const [items, setItems] = useState<{ sha: string; short: string; subject: string; action: string; message: string; pushed: boolean; merge: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const close = () => ctx.setDialog(null);

  useEffect(() => {
    // Include the chosen commit: rebase from its parent (or from the root).
    gitCall(ctx.id, 'log', { range: `${from}^`, limit: 1 })
      .then((c: any[]) => {
        const b = c.length ? `${from}^` : null;
        setBase(b);
        return gitCall(ctx.id, 'rebasePlan', { base: b });
      })
      .then((p) => {
        setPlan(p);
        setItems(p.commits.map((c: any) => ({ sha: c.sha, short: c.short, subject: c.subject, action: 'pick', message: c.subject, pushed: c.pushed, merge: c.merge })));
      })
      .catch((e) => setError(e.message));
  }, [from]);

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
  };
  const set = (i: number, patch: any) => setItems(items.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const hasMerges = items.some((i) => i.merge);
  const pushed = items.filter((i) => i.pushed).length;
  const firstBad = items.length > 0 && (items[0].action === 'squash' || items[0].action === 'fixup');
  const unchanged = items.every((it, i) => it.action === 'pick' && plan?.commits[i]?.sha === it.sha);
  const branch = ctx.ov.status.branch;

  const go = async () => {
    close();
    const ok = await ctx.run('Interactive rebase', {
      op: 'interactiveRebase',
      base,
      todo: items.map((i) => ({ action: i.action, sha: i.sha, message: i.action === 'reword' ? i.message : undefined })),
    });
    if (ok && pushed && confirm(`${pushed} of these commits were already pushed. Force-push ${branch} now (--force-with-lease)?`)) {
      await ctx.run('Force push', { op: 'push', forceWithLease: true });
    }
  };

  return (
    <Dialog
      wide
      title={`Interactive rebase of ${branch}`}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!items.length || hasMerges || firstBad || unchanged || ctx.ov.status.operation} onClick={go}>
            Rewrite {items.length} commit{items.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      {error && <div className="error-line">{error}</div>}
      {!plan && !error && <div className="dim small">Loading…</div>}
      {hasMerges && <div className="warn-box">This range contains merge commits, which interactive rebase would flatten. Pick a later starting commit.</div>}
      {pushed > 0 && (
        <div className="warn-box">
          {pushed} of these commits are already on {plan?.upstream}. Rewriting them means force-pushing, which affects anyone else using this branch.
          {ctx.ov.pipeline?.names.includes(branch) ? ` ${branch} is a pipeline branch: rewriting it is almost certainly wrong.` : ''}
        </div>
      )}
      {firstBad && <div className="warn-box">The first (oldest) commit can't be squashed or fixed up: there's nothing before it in the list.</div>}
      <div className="dim small">Oldest first. Reorder with the arrows; squash/fixup fold a commit into the one above it.</div>
      <div className="rebase-list">
        {items.map((it, i) => (
          <div key={it.sha} className={`rebase-row ${it.action}`}>
            <div className="rebase-move">
              <button className="icon" onClick={() => move(i, -1)} disabled={i === 0}>
                ▲
              </button>
              <button className="icon" onClick={() => move(i, 1)} disabled={i === items.length - 1}>
                ▼
              </button>
            </div>
            <select value={it.action} onChange={(e) => set(i, { action: e.target.value })} title={ACTION_HELP[it.action]}>
              {ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <code>{it.short}</code>
            {it.action === 'reword' ? (
              <input className="rebase-msg" value={it.message} onChange={(e) => set(i, { message: e.target.value })} autoFocus />
            ) : (
              <span className="rebase-subject">{it.subject}</span>
            )}
            {it.pushed && <span className="badge" title="Already pushed">pushed</span>}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function ResetDialog({ ctx, sha }: { ctx: Ctx; sha: string }) {
  const [mode, setMode] = useState<'soft' | 'mixed' | 'hard'>('mixed');
  const close = () => ctx.setDialog(null);
  const branch = ctx.ov.status.branch;
  const lost = useLog(ctx.id, { range: `${sha}..HEAD`, limit: 50 });
  return (
    <Dialog
      title={`Reset ${branch} to ${sha.slice(0, 7)}`}
      onClose={close}
      actions={
        <>
          <button onClick={close}>Cancel</button>
          <button
            className={mode === 'hard' ? 'danger' : 'primary'}
            onClick={async () => {
              close();
              await ctx.run(`Reset (${mode})`, { op: 'resetTo', sha, mode });
            }}
          >
            Reset --{mode}
          </button>
        </>
      }
    >
      <Seg
        value={mode}
        onChange={setMode}
        options={[
          ['soft', 'soft: keep changes staged'],
          ['mixed', 'mixed: keep changes unstaged'],
          ['hard', 'hard: discard everything'],
        ]}
      />
      {mode === 'hard' && <div className="warn-box">--hard throws away all uncommitted changes and these commits' changes from the working tree.</div>}
      <div className="small dim">Commits that will no longer be on {branch}:</div>
      <CommitList commits={lost} empty="None." />
    </Dialog>
  );
}

// --- Tags ----------------------------------------------------------------------

function TagsPanel({ ctx, sel }: { ctx: Ctx; sel: Sel }) {
  const tags: any[] = ctx.ov.tags;
  const selName = sel?.kind === 'tag' ? sel.name : null;
  return (
    <div className="list-panel">
      <div className="panel-tools">
        <button className="small-btn" onClick={() => ctx.setDialog(<TagDialog ctx={ctx} />)}>
          + Tag version
        </button>
      </div>
      <div className="list-scroll">
        {!tags.length && <div className="dim small git-empty">No tags yet.</div>}
        {tags.map((t) => (
          <div key={t.name} className={`branch-row${selName === t.name ? ' active' : ''}`} onClick={() => ctx.select({ kind: 'tag', name: t.name })}>
            <span className="branch-mark">🏷</span>
            <span className="branch-name">{t.name}</span>
            <span className="branch-meta dim small">{timeAgo(t.date)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TagDetail({ ctx, name }: { ctx: Ctx; name: string }) {
  const tags: any[] = ctx.ov.tags;
  const idx = tags.findIndex((t) => t.name === name);
  const t = tags[idx];
  const prev = tags[idx + 1];
  const notes = useLog(ctx.id, prev ? { range: `${prev.name}..${name}`, limit: 300 } : { ref: name, limit: 100 });
  const p = ctx.ov.pipeline;
  const branchesHere = (p?.stages ?? []).filter((s: any) => s.sha && t && s.sha === t.sha).map((s: any) => s.name);
  const groups = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const c of notes ?? []) {
      const m = c.subject.match(/^(\w+)(\(.*?\))?!?:/);
      const k = m && PREFIXES.includes(m[1]) ? m[1] : 'other';
      (g[k] ??= []).push(c);
    }
    return g;
  }, [notes]);
  if (!t) return null;
  return (
    <div className="git-detail padded">
      <div className="detail-head">
        <h3>🏷 {name}</h3>
        <div className="dim small">
          {t.subject} · {t.sha} · {new Date(t.date).toLocaleString()}
          {branchesHere.length > 0 && ` · ${branchesHere.join(', ')} is here`}
        </div>
      </div>
      <div className="detail-actions">
        <button onClick={() => ctx.select({ kind: 'commit', sha: t.sha }, 'log')}>Show commit</button>
      </div>
      <h4>
        Release notes {prev ? `since ${prev.name}` : ''} <span className="dim">({notes?.length ?? '…'} commits)</span>
      </h4>
      {[...PREFIXES, 'other']
        .filter((k) => groups[k]?.length)
        .map((k) => (
          <div key={k} className="notes-group">
            <div className="notes-head">{k}</div>
            <CommitList commits={groups[k]} onPick={(sha) => ctx.select({ kind: 'commit', sha }, 'log')} />
          </div>
        ))}
    </div>
  );
}

// --- Command log -----------------------------------------------------------------

function CommandLog({ root }: { root: string }) {
  const logPane = usePaneSize('cmdlog', 220, 80, 800);
  const entries = useStore((s) => s.gitLog).filter((e) => e.repo === root);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const last = entries[entries.length - 1];
  const scroller = useRef<HTMLDivElement>(null);

  // Pop open when something fails.
  useEffect(() => {
    if (last && last.code !== null && last.code !== 0) {
      setOpen(true);
      setExpanded(last.id);
    }
  }, [last?.id, last?.code]);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [entries.length, open]);

  return (
    <div className={`cmdlog${open ? ' open' : ''}`}>
      {open && <Splitter dir="y" invert {...logPane} />}
      <div className="cmdlog-head" onClick={() => setOpen(!open)}>
        <span>{open ? '▾' : '▸'} Command log</span>
        {last && (
          <span className={`cmdlog-last ${last.code === null ? 'running' : last.code ? 'fail' : 'ok'}`}>
            $ {last.program ?? 'git'} {last.args.join(' ')}
          </span>
        )}
      </div>
      {open && (
        <div className="cmdlog-body" ref={scroller} style={{ height: `min(${logPane.size}px, 45vh)`, maxHeight: 'none' }}>
          {!entries.length && <div className="dim small">Git commands run from here will show up in this log.</div>}
          {entries.map((e) => (
            <div key={e.id} className="cmdlog-entry">
              <div className="cmdlog-line" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
                <span className={`cmdlog-code ${e.code === null ? 'running' : e.code ? 'fail' : 'ok'}`}>{e.code === null ? '…' : e.code ? '✗' : '✓'}</span>
                <span className="cmdlog-cmd">
                  {e.program ?? 'git'} {e.args.map((a) => (/\s/.test(a) ? JSON.stringify(a.length > 120 ? a.slice(0, 120) + '…' : a) : a)).join(' ')}
                </span>
                {e.step && <span className="dim small">{e.step}</span>}
                <span className="dim small">{e.durationMs != null ? `${e.durationMs}ms` : ''}</span>
              </div>
              {expanded === e.id && e.output && <pre className="cmdlog-out">{e.output}</pre>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
