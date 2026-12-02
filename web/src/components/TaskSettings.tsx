import { useEffect, useState } from 'react';
import { actions, useStore, type SessionMeta, type TaskSettingsInfo } from '../store';

const MODELS = ['fable', 'opus', 'sonnet', 'haiku'];
export const shortModel = (m?: string | null) => (m ? m.replace(/^claude-/, '').replace(/-\d{8}$/, '') : '?');

const SOURCE: Record<string, string> = { task: 'this task', project: 'project', default: 'default' };

/** "plan fable · work opus": which model thinks and decides, which does the grunt work. */
export function ModelsChip({ meta, onOpen }: { meta: SessionMeta; onOpen: () => void }) {
  return (
    <button className="models-chip" onClick={onOpen} title="Task settings: the model of the session (plans, talks to you, decides) and of its worker agent (does the grunt work), from claus.json">
      <span className="dim">plan</span> <b>{shortModel(meta.model)}</b> <span className="dim">· work</span> <b>{shortModel(meta.workerModel)}</b>
    </button>
  );
}

function ModelSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const opts = MODELS.includes(value) || !value ? MODELS : [value, ...MODELS];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {opts.map((m) => (
        <option key={m} value={m}>
          {m}
        </option>
      ))}
    </select>
  );
}

export function TaskSettingsDialog({ meta, onClose }: { meta: SessionMeta; onClose: () => void }) {
  const info: TaskSettingsInfo | undefined = useStore((s) => s.taskSettings[meta.id]);
  const [scope, setScope] = useState<'task' | 'project'>('task');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Set<string>>(new Set());

  useEffect(() => actions.loadTaskSettings(meta.id), [meta.id]);
  useEffect(() => {
    if (!info) return;
    setVals({
      userModel: info.values.userModel ?? shortModel(meta.model),
      workerModel: info.values.workerModel,
      contextLimit: String(info.values.contextLimit),
      idleHours: String(info.values.idleHours),
    });
    setTouched(new Set());
  }, [info]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const set = (k: string, v: string) => {
    setVals({ ...vals, [k]: v });
    setTouched(new Set(touched).add(k));
  };
  const save = (restart: boolean) => {
    const values: Record<string, string | number | null> = {};
    for (const k of touched) values[k] = k === 'contextLimit' || k === 'idleHours' ? Number(vals[k]) : vals[k];
    actions.saveTaskSettings(meta.id, scope, values, restart);
    onClose();
  };
  const workerChanged = touched.has('workerModel') && vals.workerModel !== info?.values.workerModel;

  // A render helper (not a component), so inputs keep their focus while typing.
  const row = (k: keyof TaskSettingsInfo['sources'], label: string, help: string, children: React.ReactNode) => (
    <div className="ts-row">
      <div>
        <div className="ts-label">{label}</div>
        <div className="dim small">{help}</div>
      </div>
      <div className="ts-field">
        {children}
        {info && (
          <span className={`ts-source ${touched.has(k) ? 'changed' : info.sources[k]}`} title={touched.has(k) ? 'Changed, not saved yet' : `From ${SOURCE[info.sources[k]]}${info.sources[k] === 'default' ? '' : ' (claus.json)'}`}>
            {touched.has(k) ? 'changed' : SOURCE[info.sources[k]]}
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal git-dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Task settings: {meta.task}</h2>
        {!info ? (
          <div className="dim small">Loading…</div>
        ) : (
          <>
            <div className="dim small">
              Stored in <code>{info.file.replace(/^\/home\/[^/]+/, '~')}</code>
              {info.exists ? '' : ' (made when you save)'}, the same file and keys as claus. A task's value beats the project's.
            </div>
            {row('userModel', "Session model (plans)", "Talks to you, plans, designs and decides", <ModelSelect value={vals.userModel ?? ''} onChange={(v) => set('userModel', v)} />)}
            {row('workerModel', "Worker model (does the work)", "Runs commands and tests, reads code, writes patches", <ModelSelect value={vals.workerModel ?? ''} onChange={(v) => set('workerModel', v)} />)}
            {row('contextLimit', "Context limit (tokens)", Number(vals.contextLimit) < 100000 ? "Claude Code compacts at 100000 at the least: a smaller value (as claus.json may hold) is used as 100000" : "The session is compacted at about this size", <input type="number" min={100000} step={10000} value={vals.contextLimit ?? ''} onChange={(e) => set('contextLimit', e.target.value)} />)}
            {row('idleHours', "Idle hours", "After this long unused, the next message starts a fresh session", <input type="number" min={0.1} step={1} value={vals.idleHours ?? ''} onChange={(e) => set('idleHours', e.target.value)} />)}
            <div className="checks">
              <span className="dim small">Save for:</span>
              <label>
                <input type="radio" checked={scope === 'task'} onChange={() => setScope('task')} /> this task ({meta.task})
              </label>
              <label>
                <input type="radio" checked={scope === 'project'} onChange={() => setScope('project')} /> the whole project
              </label>
            </div>
            {workerChanged && <div className="warn-box small">The worker model is set when a session starts: use "Save & fresh session" to use it now.</div>}
          </>
        )}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button disabled={!touched.size} onClick={() => save(false)} title="The session model changes right away; the rest applies to the next fresh session">
            Save
          </button>
          <button className="primary" disabled={!touched.size} onClick={() => save(true)} title="Save, then start a fresh session from the task files with these settings">
            Save & fresh session
          </button>
        </div>
      </div>
    </div>
  );
}
