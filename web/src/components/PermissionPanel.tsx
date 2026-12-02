import { useState } from 'react';
import type { PermissionRequest } from '../transcript';
import { actions } from '../store';
import { DiffView } from './DiffView';
import { Markdown, editHunks } from './Blocks';

export function PermissionPanel({ sessionId, requests, cwd }: { sessionId: string; requests: PermissionRequest[]; cwd: string }) {
  if (!requests.length) return null;
  return (
    <div className="perm-stack">
      {requests.map((r) => (
        <PermissionCard key={r.requestId} sessionId={sessionId} req={r} cwd={cwd} />
      ))}
    </div>
  );
}

function describeSuggestion(s: any): string {
  if (s.type === 'addRules')
    return s.rules.map((r: any) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)).join(', ');
  if (s.type === 'setMode') return `switch to ${s.mode}`;
  if (s.type === 'addDirectories') return `access to ${s.directories.join(', ')}`;
  return s.type;
}

function PermissionCard({ sessionId, req, cwd }: { sessionId: string; req: PermissionRequest; cwd: string }) {
  const [feedback, setFeedback] = useState('');
  const decide = (d: Parameters<typeof actions.permission>[2]) => actions.permission(sessionId, req.requestId, d);

  if (req.toolName === 'AskUserQuestion') return <AskQuestionCard req={req} decide={decide} />;

  if (req.toolName === 'ExitPlanMode') {
    return (
      <div className="perm-card">
        <div className="perm-title">Claude has a plan</div>
        <div className="perm-preview plan">
          <Markdown text={req.input.plan ?? ''} />
        </div>
        <div className="perm-actions">
          <button
            className="primary"
            onClick={() => {
              decide({ behavior: 'allow' });
              actions.setMode(sessionId, 'acceptEdits');
            }}
          >
            Approve, auto-accept edits
          </button>
          <button
            onClick={() => {
              decide({ behavior: 'allow' });
              actions.setMode(sessionId, 'default');
            }}
          >
            Approve, review each edit
          </button>
          <input placeholder="Or tell Claude what to change…" value={feedback} onChange={(e) => setFeedback(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && feedback && decide({ behavior: 'deny', message: feedback })} />
          <button onClick={() => decide({ behavior: 'deny', message: feedback || 'Keep planning.' })}>Keep planning</button>
        </div>
      </div>
    );
  }

  const i = req.input;
  const hunks = ['Edit', 'Write', 'MultiEdit'].includes(req.toolName) ? editHunks(req.toolName, i) : null;
  const relPath = (p: string) => (p?.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p);

  return (
    <div className="perm-card">
      <div className="perm-title">
        {req.title ?? (
          <>
            Allow <b>{req.toolName}</b>?
          </>
        )}
      </div>
      {req.description && <div className="dim small">{req.description}</div>}
      {req.decisionReason && <div className="dim small">{req.decisionReason}</div>}
      {req.blockedPath && <div className="dim small">Path outside allowed dirs: {req.blockedPath}</div>}
      <div className="perm-preview">
        {hunks ? (
          <DiffView hunks={hunks} path={relPath(i.file_path)} />
        ) : req.toolName === 'Bash' ? (
          <>
            <pre className="cmd">$ {i.command}</pre>
            {i.description && <div className="dim small">{i.description}</div>}
          </>
        ) : (
          <pre className="json">{JSON.stringify(i, null, 2)}</pre>
        )}
      </div>
      <div className="perm-actions">
        <button className="primary" onClick={() => decide({ behavior: 'allow' })} autoFocus>
          Allow
        </button>
        {req.suggestions?.length ? (
          <button onClick={() => decide({ behavior: 'allow', always: true })} title={req.suggestions.map(describeSuggestion).join('; ')}>
            Always allow <span className="dim small">{req.suggestions.map(describeSuggestion).join('; ').slice(0, 60)}</span>
          </button>
        ) : null}
        <input
          placeholder="Deny with feedback for Claude…"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && decide({ behavior: 'deny', message: feedback || undefined })}
        />
        <button className="danger" onClick={() => decide({ behavior: 'deny', message: feedback || undefined })}>
          Deny
        </button>
      </div>
    </div>
  );
}

function AskQuestionCard({ req, decide }: { req: PermissionRequest; decide: (d: any) => void }) {
  const questions: any[] = req.input.questions ?? [];
  const [sel, setSel] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});

  const toggle = (q: any, label: string) => {
    const cur = sel[q.question] ?? [];
    const next = q.multiSelect ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : [label];
    setSel({ ...sel, [q.question]: next });
  };

  const submit = () => {
    const answers: Record<string, string> = {};
    for (const q of questions) {
      const parts = [...(sel[q.question] ?? [])];
      if (other[q.question]?.trim()) parts.push(other[q.question].trim());
      answers[q.question] = parts.join(', ') || '[No preference]';
    }
    decide({ behavior: 'allow', updatedInput: { ...req.input, answers } });
  };

  return (
    <div className="perm-card">
      <div className="perm-title">Claude is asking</div>
      {questions.map((q) => (
        <div key={q.question} className="question">
          <div className="q-head">
            <span className="badge">{q.header}</span> {q.question}
          </div>
          <div className="q-options">
            {q.options.map((o: any) => (
              <label key={o.label} className={`q-option${(sel[q.question] ?? []).includes(o.label) ? ' selected' : ''}`}>
                <input type={q.multiSelect ? 'checkbox' : 'radio'} name={q.question} checked={(sel[q.question] ?? []).includes(o.label)} onChange={() => toggle(q, o.label)} />
                <div>
                  <div>{o.label}</div>
                  <div className="dim small">{o.description}</div>
                  {o.preview && (sel[q.question] ?? []).includes(o.label) && <pre className="q-preview">{o.preview}</pre>}
                </div>
              </label>
            ))}
            <input placeholder="Other…" value={other[q.question] ?? ''} onChange={(e) => setOther({ ...other, [q.question]: e.target.value })} />
          </div>
        </div>
      ))}
      <div className="perm-actions">
        <button className="primary" onClick={submit}>
          Submit answers
        </button>
        <button onClick={() => decide({ behavior: 'deny', message: 'The user declined to answer.' })}>Skip</button>
      </div>
    </div>
  );
}
