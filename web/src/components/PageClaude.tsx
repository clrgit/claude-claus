// The section "Claude" at the end of a page (as in claus): Session, to talk to the session of
// the page's task and read what it said (also in its earlier sessions), and Activity, what it
// did last.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { actions, useStore, useTranscript, type Exchange } from '../store';
import type { Block, ToolBlock } from '../transcript';
import { Markdown, toolSummary } from './Blocks';
import { CommentsCtx, Thread } from './Comments';

/** The last tool calls, newest first, including those of subagents (the worker). */
function activity(blocks: Block[], limit = 25): { tool: ToolBlock; depth: number }[] {
  const out: { tool: ToolBlock; depth: number }[] = [];
  const walk = (bs: Block[], depth: number) => {
    for (const b of bs)
      if (b.kind === 'tool') {
        out.push({ tool: b, depth });
        walk(b.children, depth + 1);
      }
  };
  walk(blocks, 0);
  return out.slice(-limit).reverse();
}

const stamp = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** The comment item of a block of what the session wrote: claude:<entry>:<n>. */
export const claudeItem = (entry: string, n: number) => `claude:${entry}:${n}`;

/** The section belongs to the page's task (as in claus): its open session, whichever tab shows the page. */
export function ClaudeSection({ viewerId, task, page, said, frozen = false, syncs = 0 }: { viewerId: string; task: string; page: string; said: Record<string, boolean>; frozen?: boolean; syncs?: number }) {
  const cwd = useStore((s) => s.sessions[viewerId]?.cwd);
  const sessionId = useStore((s) => {
    const open = s.order.map((id) => s.sessions[id]).filter((m) => m && m.task === task && m.cwd === cwd && m.status !== 'closed' && m.status !== 'error');
    return open.length ? open[open.length - 1].id : null;
  });
  const t = useTranscript(sessionId);
  const meta = useStore((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const liveEx = useStore((s) => s.exchanges[`${cwd}\n${task}`]);
  const [text, setText] = useState('');
  const liveAct = useMemo(() => activity(t?.blocks ?? []), [t?.version]);

  // The exchanges are read from the transcripts: at once, and again a moment after the session wrote something.
  useEffect(() => {
    if (frozen && liveEx) return;
    const h = setTimeout(() => actions.loadExchanges(viewerId, task), liveEx ? 1500 : 0);
    return () => clearTimeout(h);
  }, [viewerId, task, t?.version, meta?.status, frozen, syncs]);

  // In manual mode the section stands still with the page (claus): it takes in what changed only on Sync.
  const shown = useRef<{ syncs: number; ex: Exchange[] | undefined; act: ReturnType<typeof activity> } | null>(null);
  if (!frozen) shown.current = null;
  else if (!shown.current || shown.current.syncs !== syncs || (!shown.current.ex && liveEx)) shown.current = { syncs, ex: liveEx, act: liveAct };
  const ex = (frozen ? shown.current?.ex : liveEx) ?? [];
  const act = (frozen ? shown.current?.act : liveAct) ?? [];
  const busy = meta?.status === 'running' || meta?.status === 'waiting';

  // The two newest entries are open, the others closed, unless opened or closed by hand.
  const isOpen = (e: Exchange, i: number) => said[e.key] ?? i < 2;
  const openCount = ex.filter(isOpen).length;

  const send = () => {
    if (!text.trim()) return;
    if (sessionId) actions.send(sessionId, text.trim(), []);
    else actions.sendToTask(viewerId, task, text.trim());
    setText('');
  };

  return (
    <section className="page-sec page-claude" id="pg-claude">
      <h2 className="cm-ui">
        <span className="num">✻</span>Claude
        <span className={`status-pill ${meta?.status ?? ''}`}>{meta?.status ?? 'no session'}</span>
      </h2>
      <h3 id="pg-claude-session" className="cm-ui">
        Session
      </h3>
      <div className="pc-box cm-ui">
        <textarea
          rows={2}
          value={text}
          placeholder={sessionId ? `Message the session of task ${task}… (Ctrl+Enter sends)` : `No session of task ${task} is open: a message starts one… (Ctrl+Enter sends)`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button className="primary" disabled={!text.trim()} onClick={send}>
          Send
        </button>
      </div>
      {busy && <div className="working small cm-ui">✻ Working…</div>}
      <div className="pc-count dim small cm-ui">
        {ex.length ? `${ex.length} exchange${ex.length === 1 ? '' : 's'}, ${openCount} open, newest first` : 'Nothing said yet in a session of this task'}
      </div>
      {ex.map((e, i) => (
        <Entry
          key={e.key}
          e={e}
          open={isOpen(e, i)}
          byHand={e.key in said}
          earlier={!!meta?.sdkSessionId && e.session !== meta.sdkSessionId}
          onToggle={() => actions.setSaidOpen(viewerId, page, { [e.key]: !isOpen(e, i) })}
          onCloseOlder={() => actions.setSaidOpen(viewerId, page, Object.fromEntries(ex.slice(i).map((x) => [x.key, false])))}
        />
      ))}
      <h3 id="pg-claude-activity" className="cm-ui">
        Activity
      </h3>
      {act.length ? (
        <div className="pc-activity cm-ui">
          {act.map(({ tool, depth }) => (
            <div key={tool.key} className="pc-act" style={{ paddingLeft: 8 + depth * 16 }}>
              <span className={`dot ${tool.result ? (tool.result.isError ? 'error' : 'ok') : 'running'}`}>●</span>
              <span className="tool-name">{tool.name.replace(/^mcp__pages__/, '')}</span>
              <span className="pc-act-sum">{toolSummary(tool, meta?.cwd)}</span>
              {depth > 0 && <span className="dim small">subagent</span>}
            </div>
          ))}
        </div>
      ) : (
        <div className="dim small cm-ui">{sessionId ? 'No tool calls yet' : 'No session of the task is open'}</div>
      )}
    </section>
  );
}

function Entry({ e, open, byHand, earlier, onToggle, onCloseOlder }: { e: Exchange; open: boolean; byHand: boolean; earlier: boolean; onToggle: () => void; onCloseOlder: () => void }) {
  const ctx = useContext(CommentsCtx);
  return (
    <div className={`pc-exchange${open ? ' open' : ''}`}>
      <div className="pc-line cm-ui" role="button" onClick={onToggle} title={`${open ? 'Close' : 'Open'} this entry${byHand ? ' (set by hand)' : ''}`}>
        <span className="chev">{open ? '▾' : '▸'}</span>
        <span className="pc-when dim small">{stamp(e.at)}</span>
        <span className="pc-said">{e.said.split('\n')[0]}</span>
        {earlier && <span className="dim small">earlier session</span>}
        {e.tools > 0 && (
          <span className="dim small">
            {e.tools} tool call{e.tools === 1 ? '' : 's'}
          </span>
        )}
        <button
          className="pc-close-older"
          title="Close this entry and every older one"
          onClick={(ev) => {
            ev.stopPropagation();
            onCloseOlder();
          }}
        >
          ✓✓
        </button>
      </div>
      {open && (
        <div className="pc-body">
          <div className="pc-input cm-ui">{e.said}</div>
          {e.replies.length ? (
            e.replies.map((r, n) => (
              <div key={n} className="pc-reply">
                <div
                  className="pc-reply-text"
                  title={ctx?.readonly ? '' : 'Click to comment on this'}
                  onClick={(ev) => {
                    if ((ev.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
                    if (ctx && !ctx.readonly) ctx.openBox(claudeItem(e.key, n), r);
                  }}
                >
                  <Markdown text={r} />
                </div>
                <Thread item={claudeItem(e.key, n)} />
              </div>
            ))
          ) : (
            <div className="dim small">(no text yet)</div>
          )}
        </div>
      )}
    </div>
  );
}
