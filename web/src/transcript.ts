// Turns the raw event stream for one session into renderable blocks.

export type ContentPart = { type: string; [k: string]: any };

export interface PermissionRequest {
  requestId: string;
  toolName: string;
  toolUseId?: string;
  input: Record<string, any>;
  suggestions?: any[];
  blockedPath?: string;
  decisionReason?: string;
  title?: string;
  description?: string;
}

export interface ToolResult {
  content: ContentPart[] | string;
  isError: boolean;
  structured?: any;
}

export type Block =
  | { kind: 'user'; key: string; content: ContentPart[] }
  | { kind: 'text'; key: string; text: string; streaming?: boolean }
  | { kind: 'thinking'; key: string; text: string; streaming?: boolean; redacted?: boolean }
  | {
      kind: 'tool';
      key: string;
      id: string;
      name: string;
      input: any;
      partialJson?: string;
      streaming?: boolean;
      result?: ToolResult;
      children: Block[];
      awaitingPermission?: boolean;
    }
  | { kind: 'result'; key: string; ok: boolean; subtype: string; durationMs?: number; costUsd?: number; turns?: number; text?: string }
  | { kind: 'system'; key: string; text: string }
  | { kind: 'error'; key: string; text: string };

export type ToolBlock = Extract<Block, { kind: 'tool' }>;

interface PartialEntry {
  index: number;
  type: string;
  text: string;
  name?: string;
  id?: string;
}

export class Transcript {
  blocks: Block[] = [];
  partial: PartialEntry[] = [];
  permissions: PermissionRequest[] = [];
  version = 0;
  private tools = new Map<string, ToolBlock>();
  private n = 0;
  private sawInit = false;

  private key() {
    return `b${this.n++}`;
  }

  /** Container (top level or a subagent's children) for a message. */
  private container(parentToolUseId: string | null | undefined): Block[] {
    if (parentToolUseId) {
      const t = this.tools.get(parentToolUseId);
      if (t) return t.children;
    }
    return this.blocks;
  }

  apply(ev: any) {
    this.version++;
    this.applyInner(ev);
    if (ev.type === 'stream_event') return;
    // New references so memoized components re-render.
    const parent = ev.parent_tool_use_id && this.tools.get(ev.parent_tool_use_id);
    if (parent) this.replaceTool({ ...parent, children: [...parent.children] });
    else this.blocks = [...this.blocks];
  }

  private applyInner(ev: any) {
    switch (ev.type) {
      case 'ui_clear': // /clear: start over, as in the CLI
        this.blocks = [];
        this.partial = [];
        this.permissions = [];
        this.tools.clear();
        this.sawInit = false;
        break;

      case 'ui_user':
        this.blocks.push({ kind: 'user', key: this.key(), content: ev.content });
        break;

      case 'stream_event':
        if (!ev.parent_tool_use_id) this.applyStream(ev.event);
        break;

      case 'assistant': {
        const content = ev.message?.content ?? [];
        const target = this.container(ev.parent_tool_use_id);
        for (const part of content) {
          if (!ev.parent_tool_use_id) this.partial.shift();
          this.addAssistantPart(target, part);
        }
        if (ev.error && !content.length) target.push({ kind: 'error', key: this.key(), text: String(ev.error) });
        break;
      }

      case 'user': {
        const content = ev.message?.content;
        const target = this.container(ev.parent_tool_use_id);
        if (typeof content === 'string') {
          if (!ev.parent_tool_use_id && !ev.isSynthetic && !ev.isMeta) target.push({ kind: 'user', key: this.key(), content: [{ type: 'text', text: content }] });
          break;
        }
        const plain: ContentPart[] = [];
        for (const part of content ?? []) {
          if (part.type === 'tool_result') {
            const t = this.tools.get(part.tool_use_id);
            if (t) {
              const nt: ToolBlock = {
                ...t,
                awaitingPermission: false,
                result: { content: part.content ?? '', isError: !!part.is_error, structured: ev.tool_use_result ?? ev.toolUseResult },
              };
              this.replaceTool(nt);
            }
          } else plain.push(part);
        }
        // Real user prompts (from history replay); skip synthetic/meta injections.
        if (plain.length && !ev.parent_tool_use_id && !ev.isSynthetic && !ev.isMeta) {
          target.push({ kind: 'user', key: this.key(), content: plain });
        }
        break;
      }

      case 'result': {
        this.partial = [];
        const ok = ev.subtype === 'success' && !ev.is_error;
        this.blocks.push({
          kind: 'result',
          key: this.key(),
          ok,
          subtype: ev.subtype,
          durationMs: ev.duration_ms,
          costUsd: ev.total_cost_usd,
          turns: ev.num_turns,
          text: ok ? undefined : ev.result || (ev.errors ?? []).join('\n') || ev.subtype,
        });
        break;
      }

      case 'system':
        if (ev.subtype === 'init') {
          if (this.sawInit) break;
          this.sawInit = true;
          this.blocks.push({ kind: 'system', key: this.key(), text: `Session ready · ${ev.model} · ${ev.cwd} · mode: ${ev.permissionMode}` });
        } else if (ev.subtype === 'compact_boundary') {
          this.blocks.push({ kind: 'system', key: this.key(), text: 'Conversation compacted' });
        } else if (ev.subtype === 'api_retry') {
          this.blocks.push({ kind: 'system', key: this.key(), text: `API retry ${ev.attempt ?? ''}${ev.error ? `: ${ev.error}` : ''}` });
        } else if (ev.subtype === 'local_command_output' && ev.content) {
          this.blocks.push({ kind: 'system', key: this.key(), text: String(ev.content) });
        }
        break;

      case 'permission_request': {
        this.permissions = [...this.permissions, ev];
        const t = ev.toolUseId && this.tools.get(ev.toolUseId);
        if (t) this.replaceTool({ ...t, awaitingPermission: true });
        break;
      }

      case 'permission_resolved': {
        const req = this.permissions.find((p) => p.requestId === ev.requestId);
        this.permissions = this.permissions.filter((p) => p.requestId !== ev.requestId);
        const t = req?.toolUseId && this.tools.get(req.toolUseId);
        if (t) this.replaceTool({ ...t, awaitingPermission: false });
        break;
      }

      case 'ui_notice':
        this.blocks.push({ kind: 'system', key: this.key(), text: ev.message });
        break;

      case 'ui_error':
        this.blocks.push({ kind: 'error', key: this.key(), text: ev.message });
        break;
    }
  }

  private addAssistantPart(target: Block[], part: any) {
    if (part.type === 'text') {
      if (part.text?.trim()) target.push({ kind: 'text', key: this.key(), text: part.text });
    } else if (part.type === 'thinking') {
      target.push({ kind: 'thinking', key: this.key(), text: part.thinking ?? '' });
    } else if (part.type === 'redacted_thinking') {
      target.push({ kind: 'thinking', key: this.key(), text: '', redacted: true });
    } else if (part.type === 'tool_use' || part.type === 'server_tool_use' || part.type === 'mcp_tool_use') {
      const block: ToolBlock = { kind: 'tool', key: this.key(), id: part.id, name: part.name, input: part.input ?? {}, children: [] };
      if (this.permissions.some((p) => p.toolUseId === part.id)) block.awaitingPermission = true;
      this.tools.set(part.id, block);
      target.push(block);
    }
  }

  /** Swap a tool block for a new object (so React memo notices) wherever it lives. */
  private replaceTool(nt: ToolBlock) {
    this.tools.set(nt.id, nt);
    const swap = (arr: Block[]): boolean => {
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (b.kind === 'tool') {
          if (b.id === nt.id) {
            arr[i] = nt;
            return true;
          }
          if (b.children.length && swap(b.children)) {
            arr[i] = { ...b, children: [...b.children] };
            this.tools.set(b.id, arr[i] as ToolBlock);
            return true;
          }
        }
      }
      return false;
    };
    swap(this.blocks);
    this.blocks = [...this.blocks];
  }

  private applyStream(e: any) {
    switch (e.type) {
      case 'message_start':
        this.partial = [];
        break;
      case 'content_block_start': {
        const b = e.content_block ?? {};
        this.partial = [
          ...this.partial,
          { index: e.index, type: b.type, text: b.text ?? b.thinking ?? '', name: b.name, id: b.id },
        ];
        break;
      }
      case 'content_block_delta': {
        const d = e.delta ?? {};
        const add = d.text ?? d.thinking ?? d.partial_json ?? '';
        if (!add) break;
        this.partial = this.partial.map((p) => (p.index === e.index ? { ...p, text: p.text + add } : p));
        break;
      }
      case 'message_stop':
        break;
    }
  }

  /** Streaming blocks not yet finalized, rendered after the committed ones. */
  partialBlocks(): Block[] {
    return this.partial.map((p, i) => {
      const key = `p${i}`;
      if (p.type === 'thinking') return { kind: 'thinking', key, text: p.text, streaming: true };
      if (p.type === 'tool_use' || p.type === 'server_tool_use')
        return { kind: 'tool', key, id: p.id ?? key, name: p.name ?? 'tool', input: {}, partialJson: p.text, streaming: true, children: [] };
      return { kind: 'text', key, text: p.text, streaming: true };
    });
  }
}
