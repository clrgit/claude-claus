// Runs highlight.js off the main thread (see highlight.ts): a big file or diff no longer
// freezes the page while it is coloured.
import hljs from 'highlight.js/lib/common';
import dockerfile from 'highlight.js/lib/languages/dockerfile';

hljs.registerLanguage('dockerfile', dockerfile);

const MAX_CHARS = 600_000; // larger texts stay plain

const BY_NAME: Record<string, string> = { dockerfile: 'dockerfile', makefile: 'makefile', gnumakefile: 'makefile', '.bashrc': 'bash', '.zshrc': 'bash', '.profile': 'bash', '.bash_profile': 'bash', '.gitconfig': 'ini', '.editorconfig': 'ini' };
const BY_EXT: Record<string, string> = { vue: 'xml', svelte: 'xml', mjs: 'javascript', cjs: 'javascript', mts: 'typescript', cts: 'typescript', jsonc: 'json', json5: 'json', toml: 'ini', conf: 'ini', env: 'bash', zsh: 'bash', fish: 'bash', svg: 'xml', htm: 'xml' };

function languageFor(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : null;
  const lang = BY_NAME[name] ?? (name.startsWith('dockerfile') ? 'dockerfile' : ext ? BY_EXT[ext] ?? ext : null);
  return lang && hljs.getLanguage(lang) ? lang : null;
}

/** One HTML string per line; a span open at a line end is closed there and reopened on the next line. */
function highlightLines(path: string, text: string): string[] | null {
  if (text.length > MAX_CHARS) return null;
  const lang = languageFor(path);
  if (!lang) return null;
  const html = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
  const out: string[] = [];
  const open: string[] = [];
  let line = '';
  for (const part of html.split(/(<span[^>]*>|<\/span>|\n)/)) {
    if (!part) continue;
    if (part === '\n') {
      out.push(line + '</span>'.repeat(open.length));
      line = open.join('');
    } else if (part.startsWith('<span')) {
      open.push(part);
      line += part;
    } else if (part === '</span>') {
      open.pop();
      line += part;
    } else line += part;
  }
  out.push(line + '</span>'.repeat(open.length));
  return out;
}

self.onmessage = (e: MessageEvent<{ id: number; path: string; text: string }>) => {
  const { id, path, text } = e.data;
  let lines: string[] | null = null;
  try {
    lines = highlightLines(path, text);
  } catch {
    lines = null;
  }
  self.postMessage({ id, lines });
};
