import { useEffect, useMemo, useRef, useState } from 'react';
import { actions, extCall, useStore, type EffortLevel, type PermissionMode, type SessionMeta } from '../store';
import { allCommands, findCommand, parseCommand, suggestions, type SlashCommand } from '../commands';

interface Img {
  mediaType: string;
  data: string;
  url: string;
}

const MAX_EDGE = 2000;
const MAX_BYTES = 4.5 * 1024 * 1024;
const OK_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** Read an image file, downscaling if it is too large for the API. */
async function loadImage(file: File): Promise<Img> {
  const url = URL.createObjectURL(file);
  const el = new Image();
  await new Promise((res, rej) => {
    el.onload = res;
    el.onerror = rej;
    el.src = url;
  });
  const scale = Math.min(1, MAX_EDGE / Math.max(el.width, el.height));
  if (scale === 1 && file.size <= MAX_BYTES && OK_TYPES.includes(file.type)) {
    const data = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1]);
      r.readAsDataURL(file);
    });
    return { mediaType: file.type, data, url };
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(el.width * scale);
  canvas.height = Math.round(el.height * scale);
  canvas.getContext('2d')!.drawImage(el, 0, 0, canvas.width, canvas.height);
  let type = 'image/png';
  let dataUrl = canvas.toDataURL(type);
  if (dataUrl.length * 0.75 > MAX_BYTES) {
    type = 'image/jpeg';
    dataUrl = canvas.toDataURL(type, 0.85);
  }
  return { mediaType: type, data: dataUrl.split(',')[1], url: dataUrl };
}

export const MODES: { id: PermissionMode; label: string }[] = [
  { id: 'default', label: 'Ask before edits' },
  { id: 'acceptEdits', label: 'Accept edits' },
  { id: 'plan', label: 'Plan mode' },
  { id: 'auto', label: 'Auto' },
  { id: 'bypassPermissions', label: 'Bypass permissions' },
];
const CYCLE: PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];

// Images stay in memory (too big for localStorage); typed text is saved so it
// survives a page reload or tab crash.
const drafts = new Map<string, { text: string; images: Img[] }>();
const DRAFT_KEY = (id: string) => `draft:${id}`;

// Sent messages, per project folder like the Claude Code CLI, newest last. ↑ / ↓ step through them.
const HISTORY_KEY = (cwd: string) => `history:${cwd}`;
const HISTORY_MAX = 200;
function loadHistory(cwd: string): string[] {
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY_KEY(cwd)) ?? '[]');
    return Array.isArray(h) ? h : [];
  } catch {
    return [];
  }
}
function remember(cwd: string, t: string) {
  if (!t.trim()) return;
  const h = loadHistory(cwd).filter((x) => x !== t);
  h.push(t);
  localStorage.setItem(HISTORY_KEY(cwd), JSON.stringify(h.slice(-HISTORY_MAX)));
}

export function Composer({ session }: { session: SessionMeta }) {
  const id = session.id;
  const [text, setText] = useState(() => drafts.get(id)?.text ?? localStorage.getItem(DRAFT_KEY(id)) ?? '');
  const [images, setImages] = useState<Img[]>(() => drafts.get(id)?.images ?? []);
  const [dragging, setDragging] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = session.status === 'running' || session.status === 'waiting';
  // Where we are in the history: -1 is the text being written (kept in `draft` while browsing).
  const hist = useRef<{ idx: number; draft: string; entries: string[] }>({ idx: -1, draft: '', entries: [] });
  useEffect(() => {
    hist.current = { idx: -1, draft: '', entries: [] };
  }, [id]);

  useEffect(() => {
    drafts.set(id, { text, images });
    if (text) localStorage.setItem(DRAFT_KEY(id), text);
    else localStorage.removeItem(DRAFT_KEY(id));
  }, [id, text, images]);

  useEffect(() => {
    ta.current?.focus();
  }, [id]);

  // Auto-grow textarea.
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 320) + 'px';
  }, [text]);

  const addFiles = async (files: Iterable<File>) => {
    const imgs = await Promise.all([...files].filter((f) => f.type.startsWith('image/')).map(loadImage));
    if (imgs.length) setImages((cur) => [...cur, ...imgs]);
  };

  // Slash commands: the session's list (built-in commands and skills), fetched when "/" is first typed.
  const extVersion = useStore((st) => st.extVersion);
  const [live, setLive] = useState<any[] | null>(null);
  const wantsCommands = text.startsWith('/');
  useEffect(() => setLive(null), [id, extVersion, session.sdkSessionId]);
  useEffect(() => {
    if (!wantsCommands || live) return;
    extCall<{ commands: any[] }>(id, 'commands')
      .then((r) => setLive(r.commands))
      .catch(() => setLive([]));
  }, [wantsCommands, live, id]);
  const cmds = useMemo(() => allCommands(session, live ?? []), [session, live]);
  const [sel, setSel] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null); // Esc hides the menu for this text
  const menu = dismissed === text ? null : suggestions(cmds, text);
  const items = menu?.items ?? [];
  useEffect(() => setSel(0), [text]);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menuRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  /** Run the text if it is a UI command; false when it is not (it then goes to Claude as typed). */
  const runLocal = (t: string) => {
    const parsed = parseCommand(t);
    const cmd = parsed && findCommand(cmds, parsed[0]);
    if (!parsed || !cmd?.run) return false;
    if (cmd.argRequired && !parsed[1]) {
      setText(`/${cmd.name} `);
      return true;
    }
    if (cmd.argOptions && !parsed[1]) {
      setText(`/${parsed[0]} `); // show the choices
      return true;
    }
    cmd.run(parsed[1], session);
    remember(session.cwd, t.trim());
    hist.current.idx = -1;
    setText('');
    return true;
  };

  /** Take a menu item: complete the text, and run it when nothing more is needed. */
  const pick = (it: { cmd: SlashCommand; value: string }, run: boolean) => {
    // A command with choices or a required argument is completed first, so the choices show.
    const needsArg = menu?.phase === 'name' && (it.cmd.argRequired || !!it.cmd.argOptions);
    if (!run || needsArg) {
      setText(it.value + (menu?.phase === 'name' && it.cmd.args ? ' ' : ''));
      ta.current?.focus();
      return;
    }
    if (!runLocal(it.value)) {
      actions.send(id, it.value, []);
      remember(session.cwd, it.value);
      hist.current.idx = -1;
      setText('');
    }
  };

  const submit = () => {
    if (!images.length && runLocal(text)) return;
    if (!text.trim() && !images.length) return;
    actions.send(id, text.trim(), images.map(({ mediaType, data }) => ({ mediaType, data })));
    remember(session.cwd, text.trim());
    hist.current.idx = -1;
    setText('');
    setImages([]);
  };

  /** ↑ / ↓ through the sent messages, when the caret is on the first / last line. True when handled. */
  const browse = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return false;
    const el = e.currentTarget;
    if (el.selectionStart !== el.selectionEnd) return false;
    const h = hist.current;
    const up = e.key === 'ArrowUp';
    if (up ? text.lastIndexOf('\n', el.selectionStart - 1) !== -1 : text.indexOf('\n', el.selectionStart) !== -1) return false;
    if (h.idx === -1) {
      if (!up) return false;
      h.entries = loadHistory(session.cwd);
      h.draft = text;
    }
    const next = h.idx === -1 ? h.entries.length - 1 : h.idx + (up ? -1 : 1);
    if (next < 0) return true; // at the oldest: stay
    e.preventDefault();
    const value = next >= h.entries.length ? h.draft : h.entries[next];
    h.idx = next >= h.entries.length ? -1 : next;
    setText(value);
    setDismissed(value); // no slash-command menu over a recalled message
    requestAnimationFrame(() => {
      const t = ta.current;
      if (t) t.selectionStart = t.selectionEnd = up ? 0 : t.value.length;
    });
    return true;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!items.length && browse(e)) return;
    if (items.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setSel((x) => (x + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    } else if (items.length && e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      pick(items[sel], false);
    } else if (items.length && e.key === 'Escape') {
      e.preventDefault();
      setDismissed(text);
    } else if (items.length && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && items[sel].value !== text.trim()) {
      // The highlighted command, unless exactly that was typed (then Enter sends the text as is).
      e.preventDefault();
      pick(items[sel], true);
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && busy) {
      e.preventDefault();
      actions.interrupt(id);
    } else if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      const idx = CYCLE.indexOf(session.permissionMode);
      actions.setMode(id, CYCLE[(idx + 1) % CYCLE.length]);
    }
  };

  return (
    <div
      className={`composer${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      {images.length > 0 && (
        <div className="attachments">
          {images.map((img, i) => (
            <div key={i} className="attachment">
              <img src={img.url} />
              <button onClick={() => setImages(images.filter((_, k) => k !== i))}>×</button>
            </div>
          ))}
        </div>
      )}
      {menu && (items.length > 0 || (menu.phase === 'name' && !live)) && (
        <div className="slash-menu" ref={menuRef}>
          {!live && <div className="dim small slash-loading">Loading the session's commands…</div>}
          {items.slice(0, 60).map((it, i) => (
            <button
              key={`${it.cmd.source}:${it.value}`}
              className={i === sel ? 'on' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setSel(i)}
              onClick={() => pick(it, true)}
            >
              <code>{it.label}</code>
              {menu.phase === 'name' && it.cmd.args && <span className="dim small">{it.cmd.args}</span>}
              <span className="slash-help dim">{it.help}</span>
              {menu.phase === 'name' && <span className={`slash-src ${it.cmd.source}`}>{it.cmd.source === 'ui' ? 'here' : it.cmd.source === 'claude' ? 'Claude Code' : 'skill'}</span>}
            </button>
          ))}
          <div className="dim small slash-foot">↑↓ choose · Tab completes · Enter runs · Esc closes</div>
        </div>
      )}
      <textarea
        ref={ta}
        value={text}
        rows={1}
        placeholder={busy ? 'Claude is working… (messages are queued; Esc to interrupt)' : 'Message Claude… (paste or drop images, Shift+Tab cycles mode)'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          const files = [...e.clipboardData.items].filter((it) => it.kind === 'file').map((it) => it.getAsFile()!).filter(Boolean);
          if (files.some((f) => f.type.startsWith('image/'))) {
            e.preventDefault();
            addFiles(files);
          }
        }}
      />
      <div className="composer-bar">
        <select value={session.permissionMode} onChange={(e) => actions.setMode(id, e.target.value as PermissionMode)} className={`mode mode-${session.permissionMode}`}>
          {MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <button className="icon attach-btn" title="Attach images (or paste / drop them)" aria-label="Attach images" onClick={() => fileInput.current?.click()}>
          <ImagePlusIcon />
        </button>
        <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
        <span className="spacer" />
        <EffortSelect session={session} />
        {busy && (
          <button className="danger" onClick={() => actions.interrupt(id)}>
            Stop (Esc)
          </button>
        )}
        <button className="primary" onClick={submit} disabled={!text.trim() && !images.length}>
          Send
        </button>
      </div>
    </div>
  );
}

/** A picture frame with a plus: drawn in the text colour, so it follows the theme. */
function ImagePlusIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
      <path d="M16 5h6M19 2v6" />
    </svg>
  );
}

const EFFORTS: { id: EffortLevel; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra high' },
  { id: 'max', label: 'Max' },
];

/** How hard Claude thinks on the next turns. Hidden for a model without effort levels. */
function EffortSelect({ session }: { session: SessionMeta }) {
  const levels = session.effortLevels;
  if (levels && !levels.length) return null;
  const current = session.effort ?? '';
  const shown = EFFORTS.filter((e) => !levels || levels.includes(e.id) || e.id === current);
  const unsupported = !!current && !!levels && !levels.includes(current as EffortLevel);
  return (
    <label
      className={`effort-select${current ? ` effort-${current}` : ''}`}
      title={
        unsupported
          ? `This model has no "${current}" effort: it runs at the nearest level it has`
          : 'Effort: how hard Claude thinks on the next turns (/effort). Higher is slower and uses more of your limits'
      }
    >
      <EffortIcon level={current} />
      <select value={current} onChange={(e) => actions.setEffort(session.id, (e.target.value || null) as EffortLevel | null)}>
        <option value="">Auto effort</option>
        {shown.map((e) => (
          <option key={e.id} value={e.id}>
            {e.label} effort{levels && !levels.includes(e.id) ? ' (not on this model)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Four bars, filled up to the level (all outlined for auto). */
function EffortIcon({ level }: { level: string }) {
  const n = { low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }[level] ?? 0;
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={1 + i * 3.8} y={11 - i * 3} width="2.6" height={4 + i * 3} rx="0.8" fill={i < n ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1" opacity={i < n ? 1 : 0.45} />
      ))}
    </svg>
  );
}
