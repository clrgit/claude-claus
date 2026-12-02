import { useEffect } from 'react';
import { actions, useStore, type PlanLimit } from '../store';

const fmtTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n));
const fmtUsd = (n: number) => `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
const fmtDuration = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

function fmtReset(ts: number | null) {
  if (!ts) return '';
  const d = new Date(ts);
  const mins = Math.round((ts - Date.now()) / 60000);
  if (mins <= 0) return 'resetting';
  if (mins < 60) return `resets in ${mins}m`;
  if (mins < 24 * 60) return `resets in ${Math.floor(mins / 60)}h ${mins % 60}m`;
  return `resets ${d.toLocaleDateString(undefined, { weekday: 'short' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

const level = (pct: number) => (pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : 'ok');

export function Meter({ percent, cls }: { percent: number; cls?: string }) {
  return (
    <div className={`meter ${cls ?? level(percent)}`}>
      <div style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </div>
  );
}

function LimitRow({ l, compact }: { l: PlanLimit; compact?: boolean }) {
  return (
    <div className={`limit${compact ? ' compact' : ''}`}>
      <div className="limit-head">
        <span>{l.label}</span>
        <span className={`limit-pct ${level(l.percent)}`}>{Math.round(l.percent)}%</span>
      </div>
      <Meter percent={l.percent} />
      {!compact && <div className="dim small">{fmtReset(l.resetsAt)}</div>}
    </div>
  );
}

/** Compact plan-limit bars for the sidebar. */
export function PlanBars({ onOpen }: { onOpen: () => void }) {
  const plan = useStore((s) => s.plan);
  if (!plan?.limits.length) return null;
  // Every limit, also per-model ones at 0% (e.g. Fable's weekly limit, which task sessions plan with).
  const main = plan.limits;
  const short = (label: string) =>
    label
      .replace('Current session (5h)', 'Session')
      .replace('Weekly · all models', 'Weekly')
      .replace(/^Weekly · (.+)$/, '$1 weekly');
  return (
    <button className="plan-bars" onClick={onOpen} title="Show usage">
      {main.map((l) => (
        <div key={l.key} className="plan-bar">
          <div className="plan-bar-head">
            <span title={l.label}>{short(l.label)}</span>
            <span className="dim">
              {Math.round(l.percent)}% · {fmtReset(l.resetsAt).replace('resets ', '')}
            </span>
          </div>
          <Meter percent={l.percent} />
        </div>
      ))}
    </button>
  );
}

const CTX_COLORS: Record<string, string> = {
  system_prompt: '#8b8d98',
  system_tools: '#a78bfa',
  mcp_tools: '#38bdf8',
  mcp_instructions: '#22d3ee',
  custom_agents: '#f472b6',
  memory_files: '#fbbf24',
  skills: '#fb923c',
  messages: '#d97757',
};
const ctxColor = (c: any, i: number) =>
  CTX_COLORS[c.id] ?? CTX_COLORS[String(c.name).toLowerCase().replace(/[^a-z]+/g, '_')] ?? ['#4ade80', '#60a5fa', '#e879f9', '#facc15'][i % 4];

/** Context-window fill as a percentage, for the session header. */
export function useContextPercent(id: string) {
  return useStore((s) => s.usage[id]?.context?.percentage as number | undefined);
}

export function UsagePanel({ sessionId, onClose }: { sessionId: string | null; onClose: () => void }) {
  const plan = useStore((s) => s.plan);
  const u = useStore((s) => (sessionId ? s.usage[sessionId] : undefined));
  const meta = useStore((s) => (sessionId ? s.sessions[sessionId] : undefined));

  useEffect(() => {
    if (sessionId) actions.refreshUsage(sessionId);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionId]);

  const sess = u?.usage?.session;
  const ctx = u?.context;
  const models: [string, any][] = Object.entries(sess?.model_usage ?? {});
  const used = (ctx?.categories ?? []).filter((c: any) => c.kind === 'used');
  const buffer = (ctx?.categories ?? []).find((c: any) => c.kind === 'buffer');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal usage-modal" onClick={(e) => e.stopPropagation()}>
        <div className="usage-title">
          <h2>Usage</h2>
          <span className="spacer" />
          {sessionId && (
            <button className="link" onClick={() => actions.refreshUsage(sessionId)}>
              Refresh
            </button>
          )}
          <button className="icon" onClick={onClose}>
            ✕
          </button>
        </div>

        <section>
          <h3>
            Plan limits{plan?.subscription && <span className="badge">{plan.subscription}</span>}
          </h3>
          {plan?.limits.length ? (
            plan.limits.map((l) => <LimitRow key={l.key} l={l} />)
          ) : (
            <div className="dim small">{sessionId ? 'No plan limits (API key or loading…)' : 'Start a session to load usage.'}</div>
          )}
          {plan?.breakdown && (
            <div className="breakdown">
              <div className="dim small">Where this week's usage went</div>
              {plan.breakdown.map((r: any) => (
                <div key={r.key} className="breakdown-row">
                  <span>{r.display_name}</span>
                  <Meter percent={r.percent} cls="neutral" />
                  <span className="dim small">{r.percent}%</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {sessionId && (
          <section>
            <h3>This session {meta && <span className="dim small">· {meta.title}</span>}</h3>
            {sess ? (
              <>
                <div className="stat-grid">
                  <div>
                    <div className="stat">{fmtUsd(sess.total_cost_usd)}</div>
                    <div className="dim small">cost (API pricing)</div>
                  </div>
                  <div>
                    <div className="stat">{fmtDuration(sess.total_api_duration_ms)}</div>
                    <div className="dim small">API time</div>
                  </div>
                  <div>
                    <div className="stat">
                      <span className="add">+{sess.total_lines_added}</span> <span className="del">−{sess.total_lines_removed}</span>
                    </div>
                    <div className="dim small">lines changed</div>
                  </div>
                </div>
                {models.length > 0 && (
                  <table className="usage-table">
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th>Input</th>
                        <th>Output</th>
                        <th>Cache read</th>
                        <th>Cache write</th>
                        <th>Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map(([name, m]) => (
                        <tr key={name}>
                          <td>{name.replace(/^claude-/, '')}</td>
                          <td>{fmtTokens(m.inputTokens)}</td>
                          <td>
                            {fmtTokens(m.outputTokens)}
                            {m.thinkingTokens ? <span className="dim small"> ({fmtTokens(m.thinkingTokens)} thinking)</span> : null}
                          </td>
                          <td>{fmtTokens(m.cacheReadInputTokens)}</td>
                          <td>{fmtTokens(m.cacheCreationInputTokens)}</td>
                          <td>{fmtUsd(m.costUSD)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : (
              <div className="dim small">No usage yet.</div>
            )}
          </section>
        )}

        {ctx && (
          <section>
            <h3>
              Context window{' '}
              <span className="dim small">
                · {fmtTokens(ctx.totalTokens)} / {fmtTokens(ctx.maxTokens)} ({ctx.percentage}%)
              </span>
            </h3>
            <div className="ctx-bar">
              {used.map((c: any, i: number) => (
                <div key={c.name} style={{ width: `${(c.tokens / ctx.maxTokens) * 100}%`, background: ctxColor(c, i) }} title={`${c.name}: ${fmtTokens(c.tokens)}`} />
              ))}
              {buffer && <div className="ctx-buffer" style={{ width: `${(buffer.tokens / ctx.maxTokens) * 100}%`, marginLeft: 'auto' }} title={`${buffer.name}: ${fmtTokens(buffer.tokens)}`} />}
            </div>
            <div className="ctx-legend">
              {(ctx.categories ?? [])
                .filter((c: any) => c.kind !== 'free' && c.tokens > 0)
                .map((c: any) => (
                  <div key={c.name} className={`ctx-item ${c.kind}`}>
                    <span className="swatch" style={{ background: c.kind === 'used' ? ctxColor(c, used.indexOf(c)) : 'transparent' }} />
                    <span>{c.name}</span>
                    <span className="dim">{fmtTokens(c.tokens)}</span>
                    {c.kind !== 'used' && <span className="dim small">({c.kind === 'deferred' ? 'loaded on demand' : 'reserved'})</span>}
                  </div>
                ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
