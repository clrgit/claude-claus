// The tasks of the project at a glance, as claus's index page: the state of each task's
// session, its pages with what waits on them, its last change, its talk with other tasks,
// and stop/start. Read again every 15 seconds while shown, and when pages change.
import { useEffect, useState } from 'react';
import { actions, useStore, type TaskOverview, type TokenCounts } from '../store';
import { timeAgo } from './git/ui';

const STATE: Record<string, [string, string]> = {
  running: ['part', 'The session of the task is working on a turn'],
  waiting: ['part', 'The session waits for you: a permission or a question in its conversation'],
  starting: ['part', 'The session is starting'],
  idle: ['ok', 'The task has an open session: what waits on its pages is handed to it'],
  none: ['miss', 'No session of the task is open: one is started when something waits on its pages, or open one in New session'],
  stopped: ['idle', 'The task is stopped: nothing reaches its session until it is started again'],
};

const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const sum = (c: TokenCounts) => c.input + c.cacheWrite + c.cacheRead + c.output;
const split = (c: TokenCounts) => `${tok(sum(c))} (in ${tok(c.input)}, cache write ${tok(c.cacheWrite)}, cache read ${tok(c.cacheRead)}, out ${tok(c.output)}; ${c.calls} calls)`;

/** Tokens of the task over its sessions and their workers (claus's usage figures), by role and model in the mouse-over. */
function Tokens({ t }: { t: TaskOverview }) {
  const u = t.usage;
  if (!u.all.calls) return <span className="dim small">none</span>;
  const help = [
    `Last 7 days: ${split(u.week)}`,
    `All: ${split(u.all)}`,
    '',
    ...u.rows.map((r) => `${r.role === 'session' ? 'Session' : 'Workers'} · ${r.model}: 7 days ${tok(sum(r.week))}, all ${tok(sum(r.all))}, out ${tok(r.all.output)}`),
    ...(u.latest ? ['', `Newest session: context ${tok(u.latest.context)} at its latest call, ${u.latest.calls} calls`] : []),
    '',
    'Counted from the transcripts of the task\'s sessions on this machine (current and earlier) and their workers',
  ].join('\n');
  return (
    <span title={help}>
      <span className="ov-num">{tok(sum(u.week))}</span> <span className="dim small">7d</span> · <span className="ov-num">{tok(sum(u.all))}</span> <span className="dim small">all</span>
      {u.latest && <div className="dim small">context {tok(u.latest.context)} · {u.latest.calls} calls</div>}
    </span>
  );
}

const stampOf = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function TasksOverview({ sessionId, cwd, onOpenPage }: { sessionId: string; cwd: string; onOpenPage: (name: string) => void }) {
  const tasks = useStore((s) => s.tasksOverview[cwd]);
  useEffect(() => {
    actions.loadTasksOverview(sessionId);
    const t = setInterval(() => actions.loadTasksOverview(sessionId), 15_000);
    return () => clearInterval(t);
  }, [sessionId]);

  if (!tasks) return <div className="page-doc dim">Loading…</div>;
  return (
    <div className="page-doc tasks-overview">
      <div className="eyebrow">{cwd.split('/').pop()}</div>
      <h1>Tasks</h1>
      {!tasks.length && <p className="dim">No tasks yet: start a task session in New session.</p>}
      {tasks.length > 0 && (
        <table className="ov-table">
          <thead>
            <tr>
              <th>Task</th>
              <th>Session</th>
              <th>Pages</th>
              <th title="Tokens of the task's sessions and their workers, last 7 days and all">Tokens</th>
              <th>Last change</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <Row key={t.name} sessionId={sessionId} t={t} onOpenPage={onOpenPage} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Row({ sessionId, t, onOpenPage }: { sessionId: string; t: TaskOverview; onOpenPage: (name: string) => void }) {
  const [talk, setTalk] = useState(false);
  const state = t.session ? (t.session.status === 'closed' || t.session.status === 'error' ? 'none' : t.session.status) : t.stopped ? 'stopped' : 'none';
  const [cls, help] = STATE[state] ?? ['idle', state];
  return (
    <>
      <tr className={t.stopped ? 'stopped' : undefined}>
        <td>
          <b>{t.name}</b>
          {t.description && <div className="dim small">{t.description}</div>}
        </td>
        <td>
          <span className={`ov-chip ${cls}`} title={help}>
            {state}
          </span>
          {t.session && state !== 'stopped' && t.stopped && (
            <span className="ov-chip idle" title={STATE.stopped[1]}>
              stopped
            </span>
          )}
          {t.session && (
            <button className="link small" title="Switch to this session" onClick={() => actions.select(t.session!.id)}>
              {t.session.sdkSessionId?.slice(0, 8) ?? 'open'}
            </button>
          )}
          {t.session && <div className="dim small">active {timeAgo(t.session.lastActivity)}</div>}
        </td>
        <td>
          {t.pages.map((p) => (
            <div key={p.name} className="ov-page">
              <button className="link" onClick={() => onOpenPage(p.name)} title={p.name}>
                {p.title}
              </button>
              {p.waiting > 0 && (
                <span className="ov-chip part" title="Comments handed to Claude and not answered yet">
                  {p.waiting} waiting
                </span>
              )}
              {p.held > 0 && (
                <span className="ov-chip idle" title={p.manual ? 'Comments kept back in manual mode until Send' : 'Comments that go to Claude when they have been still for a moment'}>
                  {p.held} held back
                </span>
              )}
              {p.refresh && (
                <span className="ov-chip part" title="A refresh of the page is asked for">
                  refresh asked
                </span>
              )}
              {p.manual && (
                <span className="ov-chip idle" title="The page is in manual mode: comments reach Claude and changes reach the page only at Sync or Send">
                  manual
                </span>
              )}
            </div>
          ))}
          {!t.pages.length && <span className="dim small">no pages</span>}
        </td>
        <td className="ov-when">
          <Tokens t={t} />
        </td>
        <td className="ov-when">
          {t.changedAt ? (
            <span title={`${timeAgo(t.changedAt)}: ${t.changedWhat}`}>{stampOf(t.changedAt)}</span>
          ) : null}
          {t.messages.length > 0 && (
            <div>
              <button className="link small" onClick={() => setTalk(!talk)} title="Questions between this task and the others (ask_task / reply_to_task)">
                {talk ? '▾' : '▸'} {t.messages.length} with other tasks
                {t.questions > 0 ? ` · ${t.questions} to hand over` : ''}
              </button>
            </div>
          )}
        </td>
        <td>
          <button
            className="link ov-run"
            title={t.stopped ? 'Start the task: what waits on its pages reaches its session again' : 'Stop the task: nothing reaches its session until it is started again. A session of it you talk to directly is left as it is'}
            onClick={() => actions.setTaskStopped(sessionId, t.name, !t.stopped)}
          >
            {t.stopped ? 'start' : 'stop'}
          </button>
        </td>
      </tr>
      {talk && (
        <tr className="ov-talk">
          <td colSpan={6}>
            {t.messages.map((m) => (
              <div key={m.id} className="ov-msg">
                <div>
                  <span className="dim small">
                    {stampOf(m.at)} · {m.from} → {m.to}
                    {!m.delivered && ' · not handed over yet'}
                  </span>
                  <div>{m.text}</div>
                </div>
                {m.reply ? (
                  <div className="ov-reply">
                    <span className="dim small">
                      {stampOf(m.reply.at)} · {m.to} answered
                    </span>
                    <div>{m.reply.text}</div>
                  </div>
                ) : (
                  <div className="dim small ov-reply">no answer yet</div>
                )}
              </div>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}
