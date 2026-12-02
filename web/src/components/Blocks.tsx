import { memo, useState, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Block, ToolBlock, ContentPart } from '../transcript';
import { DiffView, hunksFromStrings, type Hunk } from './DiffView';

/** Global "expand everything" switch (Ctrl+O), like the terminal's verbose transcript. */
export const ExpandAllContext = createContext(false);

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
});

export function BlockList({ blocks, cwd }: { blocks: Block[]; cwd?: string }) {
  return (
    <>
      {blocks.map((b) => (
        <BlockView key={b.key} block={b} cwd={cwd} />
      ))}
    </>
  );
}

export const BlockView = memo(function BlockView({ block, cwd }: { block: Block; cwd?: string }) {
  switch (block.kind) {
    case 'user':
      return <UserBlock content={block.content} />;
    case 'text':
      return (
        <div className={`assistant-text${block.streaming ? ' streaming' : ''}`}>
          <Markdown text={block.text} />
        </div>
      );
    case 'thinking':
      return <ThinkingBlock text={block.text} streaming={block.streaming} redacted={block.redacted} />;
    case 'tool':
      return <ToolCard block={block} cwd={cwd} />;
    case 'result':
      return (
        <div className={`turn-result${block.ok ? '' : ' err'}`}>
          {block.ok ? '✓' : '✗'} {block.ok ? 'Done' : block.subtype}
          {block.durationMs != null && ` · ${(block.durationMs / 1000).toFixed(1)}s`}
          {block.turns != null && ` · ${block.turns} turn${block.turns === 1 ? '' : 's'}`}
          {block.costUsd != null && ` · $${block.costUsd.toFixed(4)}`}
          {block.text && <div className="result-text">{block.text}</div>}
        </div>
      );
    case 'system':
      return <div className="system-line">{block.text}</div>;
    case 'error':
      return <div className="error-line">⚠ {block.text}</div>;
  }
});

function UserBlock({ content }: { content: ContentPart[] }) {
  return (
    <div className="user-msg">
      {content.map((p, i) =>
        p.type === 'text' ? (
          <div key={i} className="user-text">
            {p.text}
          </div>
        ) : p.type === 'image' ? (
          <ImageThumb key={i} src={imgSrc(p)} />
        ) : null,
      )}
    </div>
  );
}

const imgSrc = (p: ContentPart) => (p.source?.type === 'base64' ? `data:${p.source.media_type};base64,${p.source.data}` : p.source?.url);

export function ImageThumb({ src }: { src: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img className="thumb" src={src} onClick={() => setOpen(true)} />
      {/* Portalled: messages use content-visibility, whose containment would trap a fixed overlay inside the message */}
      {open &&
        createPortal(
          <div className="lightbox" onClick={() => setOpen(false)}>
            <img src={src} />
          </div>,
          document.body,
        )}
    </>
  );
}

function ThinkingBlock({ text, streaming, redacted }: { text: string; streaming?: boolean; redacted?: boolean }) {
  const expandAll = useContext(ExpandAllContext);
  const [open, setOpen] = useState(false);
  const shown = open || expandAll || streaming;
  if (redacted) return <div className="thinking collapsed">✻ Thinking (redacted)</div>;
  if (!text.trim() && !streaming) return null;
  return (
    <div className={`thinking${shown ? '' : ' collapsed'}`}>
      <div className="thinking-head" onClick={() => setOpen(!open)}>
        ✻ {streaming ? 'Thinking…' : 'Thinking'} <span className="chev">{shown ? '▾' : '▸'}</span>
      </div>
      {shown && <div className="thinking-body">{text}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tool cards

const rel = (p: string | undefined, cwd?: string) => (p && cwd && p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p ?? '');

function resultText(r: ToolBlock['result']): string {
  if (!r) return '';
  if (typeof r.content === 'string') return r.content;
  return r.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
}
function resultImages(r: ToolBlock['result']): ContentPart[] {
  if (!r || typeof r.content === 'string') return [];
  return r.content.filter((c) => c.type === 'image');
}

export function toolSummary(b: ToolBlock, cwd?: string): string {
  const i = b.input ?? {};
  switch (b.name) {
    case 'Bash':
      return i.command ?? '';
    case 'Read':
      return rel(i.file_path, cwd) + (i.offset ? ` (from line ${i.offset})` : '');
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit':
      return rel(i.file_path ?? i.notebook_path, cwd);
    case 'Glob':
      return i.pattern + (i.path ? ` in ${rel(i.path, cwd)}` : '');
    case 'Grep':
      return `"${i.pattern}"` + (i.path ? ` in ${rel(i.path, cwd)}` : '') + (i.glob ? ` (${i.glob})` : '');
    case 'WebFetch':
      return i.url ?? '';
    case 'WebSearch':
      return i.query ?? '';
    case 'Agent':
    case 'Task':
      return `${i.subagent_type ? `[${i.subagent_type}] ` : ''}${i.description ?? ''}`;
    case 'TodoWrite':
      return `${(i.todos ?? []).length} items`;
    case 'Skill':
      return i.skill ?? '';
    case 'ToolSearch':
      return i.query ?? '';
    default: {
      const s = JSON.stringify(i);
      return s.length > 120 ? s.slice(0, 120) + '…' : s;
    }
  }
}

/** Diff hunks for file-editing tools: prefer the real patch from the tool result. */
export function editHunks(name: string, input: any, structured?: any): Hunk[] | null {
  if (structured?.structuredPatch?.length) return structured.structuredPatch;
  const path = input?.file_path ?? '';
  if (name === 'Edit') return hunksFromStrings(path, input.old_string ?? '', input.new_string ?? '');
  if (name === 'MultiEdit') return (input.edits ?? []).flatMap((e: any) => hunksFromStrings(path, e.old_string ?? '', e.new_string ?? ''));
  if (name === 'Write') {
    if (structured?.type === 'update' && structured.originalFile != null)
      return hunksFromStrings(path, structured.originalFile, input.content ?? '');
    return hunksFromStrings(path, '', input.content ?? '', 0);
  }
  return null;
}

const DIFF_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);

export const ToolCard = memo(function ToolCard({ block, cwd }: { block: ToolBlock; cwd?: string }) {
  const expandAll = useContext(ExpandAllContext);
  const isDiff = DIFF_TOOLS.has(block.name);
  const isAgent = block.name === 'Agent' || block.name === 'Task';
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? (expandAll || isDiff || block.name === 'TodoWrite' || block.result?.isError || false);
  const status = block.streaming ? 'streaming' : block.awaitingPermission ? 'waiting' : !block.result ? 'running' : block.result.isError ? 'error' : 'ok';

  return (
    <div className={`tool tool-${status}`}>
      <div className="tool-head" onClick={() => setOpen(!expanded)}>
        <span className={`dot ${status}`}>●</span>
        <span className="tool-name">{block.name}</span>
        <span className="tool-summary">{block.streaming ? '' : toolSummary(block, cwd)}</span>
        {status === 'waiting' && <span className="badge warn">awaiting approval</span>}
        <span className="chev">{expanded ? '▾' : '▸'}</span>
      </div>
      {block.streaming && block.partialJson && <pre className="tool-partial">{block.partialJson}</pre>}
      {expanded && !block.streaming && <ToolBody block={block} cwd={cwd} />}
      {!expanded && !block.streaming && <ToolPeek block={block} />}
      {isAgent && block.children.length > 0 && (
        <div className="subagent">
          <BlockList blocks={expanded ? block.children : block.children.slice(-3)} cwd={cwd} />
          {!expanded && block.children.length > 3 && <div className="system-line">… {block.children.length - 3} earlier steps</div>}
        </div>
      )}
    </div>
  );
});

/** One-line peek at the result while collapsed (like the terminal's ⎿ line). */
function ToolPeek({ block }: { block: ToolBlock }) {
  if (!block.result) return null;
  const txt = resultText(block.result).trim();
  if (!txt) return null;
  const lines = txt.split('\n');
  return (
    <div className="tool-peek">
      ⎿ {lines[0].slice(0, 160)}
      {lines.length > 1 && <span className="dim"> (+{lines.length - 1} lines)</span>}
    </div>
  );
}

function ToolBody({ block, cwd }: { block: ToolBlock; cwd?: string }) {
  const i = block.input ?? {};
  const r = block.result;
  const out = resultText(r);
  const imgs = resultImages(r);

  if (DIFF_TOOLS.has(block.name)) {
    const hunks = editHunks(block.name, i, r?.structured);
    return (
      <div className="tool-body">
        {hunks && <DiffView hunks={hunks} path={rel(i.file_path, cwd)} />}
        {r?.isError && <pre className="tool-out err">{out}</pre>}
      </div>
    );
  }

  if (block.name === 'TodoWrite') {
    return (
      <div className="tool-body todos">
        {(i.todos ?? []).map((t: any, k: number) => (
          <div key={k} className={`todo ${t.status}`}>
            {t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '◐' : '☐'} {t.status === 'in_progress' ? t.activeForm ?? t.content : t.content}
          </div>
        ))}
      </div>
    );
  }

  if (block.name === 'Bash') {
    return (
      <div className="tool-body">
        <pre className="cmd">$ {i.command}</pre>
        {i.description && <div className="dim small">{i.description}</div>}
        {r && <OutputPre text={out} err={r.isError} />}
      </div>
    );
  }

  if (block.name === 'Agent' || block.name === 'Task') {
    return (
      <div className="tool-body">
        <details>
          <summary className="dim small">Prompt</summary>
          <Markdown text={i.prompt ?? ''} />
        </details>
        {r && (
          <div className="agent-result">
            <Markdown text={out} />
          </div>
        )}
      </div>
    );
  }

  if (block.name === 'ExitPlanMode') {
    return (
      <div className="tool-body plan">
        <Markdown text={i.plan ?? ''} />
        {r && <OutputPre text={out} err={r.isError} />}
      </div>
    );
  }

  return (
    <div className="tool-body">
      <pre className="json">{JSON.stringify(i, null, 2)}</pre>
      {imgs.map((p, k) => (
        <ImageThumb key={k} src={imgSrc(p)} />
      ))}
      {r && <OutputPre text={out} err={r.isError} />}
    </div>
  );
}

function OutputPre({ text, err }: { text: string; err?: boolean }) {
  const [full, setFull] = useState(false);
  const lines = text.split('\n');
  const LIMIT = 40;
  const shown = full ? text : lines.slice(0, LIMIT).join('\n');
  if (!text) return <div className="dim small">(no output)</div>;
  return (
    <div>
      <pre className={`tool-out${err ? ' err' : ''}`}>{shown}</pre>
      {lines.length > LIMIT && !full && (
        <button className="link" onClick={() => setFull(true)}>
          Show all {lines.length} lines
        </button>
      )}
    </div>
  );
}
