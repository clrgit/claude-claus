/**
 * Small file-type icons for file lists, in the spirit of JetBrains IDEs: a coloured badge with a
 * short label per language, a few drawn glyphs for non-code files, and open/closed folders.
 *
 * They can be turned off (sidebar footer). That's a class on <html>, so it applies everywhere at
 * once without re-rendering the lists.
 */
import { useState } from 'react';

const PREF = 'fileIcons';
const applyFileIcons = (on: boolean) => document.documentElement.classList.toggle('no-file-icons', !on);
applyFileIcons(localStorage.getItem(PREF) !== 'off');

export function useFileIconsSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => localStorage.getItem(PREF) !== 'off');
  return [
    on,
    (v) => {
      v ? localStorage.removeItem(PREF) : localStorage.setItem(PREF, 'off');
      applyFileIcons(v);
      setOn(v);
    },
  ];
}

type Icon = { label: string; bg: string; fg?: string } | { glyph: Glyph; color: string };
type Glyph = 'shield' | 'react' | 'image' | 'lock' | 'gear' | 'git' | 'text' | 'file' | 'bolt' | 'info' | 'key' | 'db' | 'braces' | 'terminal';

const badge = (label: string, bg: string, fg = '#fff'): Icon => ({ label, bg, fg });
const glyph = (g: Glyph, color: string): Icon => ({ glyph: g, color });

const BY_EXT: Record<string, Icon> = {
  ts: badge('TS', '#3178c6'),
  mts: badge('TS', '#3178c6'),
  cts: badge('TS', '#3178c6'),
  tsx: glyph('react', '#4a9ee8'),
  jsx: glyph('react', '#61dafb'),
  js: badge('JS', '#e8c53a', '#1b1b1b'),
  mjs: badge('JS', '#e8c53a', '#1b1b1b'),
  cjs: badge('JS', '#e8c53a', '#1b1b1b'),
  json: glyph('braces', '#9aa3ad'),
  jsonc: glyph('braces', '#9aa3ad'),
  md: badge('M↓', '#4d8fb8'),
  mdx: badge('M↓', '#4d8fb8'),
  css: glyph('shield', '#3d8fd6'),
  scss: badge('S', '#cd6799'),
  sass: badge('S', '#cd6799'),
  less: badge('L', '#2a4d80'),
  html: badge('<>', '#e05a2f'),
  htm: badge('<>', '#e05a2f'),
  xml: badge('<>', '#b06c2a'),
  vue: badge('V', '#41b883'),
  svelte: badge('S', '#ff3e00'),
  py: badge('Py', '#3776ab'),
  go: badge('Go', '#00add8'),
  rs: badge('Rs', '#c46a3a'),
  java: badge('J', '#e76f00'),
  kt: badge('K', '#a97bff'),
  c: badge('C', '#5c6bc0'),
  h: badge('H', '#7e57c2'),
  cpp: badge('C+', '#5c6bc0'),
  hpp: badge('H+', '#7e57c2'),
  cs: badge('C#', '#68217a'),
  rb: badge('Rb', '#cc342d'),
  php: badge('P', '#777bb4'),
  swift: badge('Sw', '#f05138'),
  lua: badge('Lu', '#2c2d72'),
  sql: glyph('db', '#d08a3c'),
  db: glyph('db', '#d08a3c'),
  sqlite: glyph('db', '#d08a3c'),
  sh: glyph('terminal', '#89c552'),
  bash: glyph('terminal', '#89c552'),
  zsh: glyph('terminal', '#89c552'),
  fish: glyph('terminal', '#89c552'),
  ps1: glyph('terminal', '#3a7bd5'),
  yml: badge('Y', '#cc3e44'),
  yaml: badge('Y', '#cc3e44'),
  toml: glyph('gear', '#9c6b4e'),
  ini: glyph('gear', '#8a96a3'),
  conf: glyph('gear', '#8a96a3'),
  cfg: glyph('gear', '#8a96a3'),
  env: glyph('text', '#9aa3ad'),
  lock: glyph('lock', '#8a96a3'),
  png: glyph('image', '#5a8fe0'),
  jpg: glyph('image', '#5a8fe0'),
  jpeg: glyph('image', '#5a8fe0'),
  gif: glyph('image', '#5a8fe0'),
  webp: glyph('image', '#5a8fe0'),
  ico: glyph('image', '#5a8fe0'),
  bmp: glyph('image', '#5a8fe0'),
  svg: glyph('image', '#5a8fe0'),
  txt: glyph('text', '#8a96a3'),
  log: glyph('text', '#8a96a3'),
  csv: badge('CSV', '#3f9d5a'),
  tsv: badge('TSV', '#3f9d5a'),
  pdf: badge('PDF', '#d0402f'),
};

const BY_NAME: Record<string, Icon> = {
  'package.json': badge('npm', '#cb3837'),
  'package-lock.json': glyph('lock', '#cb3837'),
  'yarn.lock': glyph('lock', '#2c8ebb'),
  'pnpm-lock.yaml': glyph('lock', '#f69220'),
  'bun.lockb': glyph('lock', '#d8b48a'),
  'tsconfig.json': badge('TS', '#3178c6'),
  dockerfile: badge('D', '#2496ed'),
  'docker-compose.yml': badge('D', '#2496ed'),
  'docker-compose.yaml': badge('D', '#2496ed'),
  makefile: glyph('terminal', '#6d8086'),
  license: glyph('key', '#d4a72c'),
  'license.md': glyph('key', '#d4a72c'),
  'license.txt': glyph('key', '#d4a72c'),
  'readme.md': glyph('info', '#4d8fb8'),
  readme: glyph('info', '#4d8fb8'),
  'claude.md': badge('✻', '#d97757'),
  '.gitignore': glyph('git', '#f14e32'),
  '.gitattributes': glyph('git', '#f14e32'),
  '.gitmodules': glyph('git', '#f14e32'),
  '.editorconfig': glyph('text', '#9aa3ad'),
  '.npmrc': glyph('gear', '#cb3837'),
  '.nvmrc': glyph('gear', '#8cc84b'),
};

function iconFor(name: string): Icon {
  const lower = name.toLowerCase();
  if (BY_NAME[lower]) return BY_NAME[lower];
  if (/^(vite|vitest)\.config\./.test(lower)) return glyph('bolt', '#bd34fe');
  if (/^\.env(\.|$)/.test(lower)) return glyph('text', '#9aa3ad');
  if (/^\.(eslint|prettier)rc/.test(lower) || /^(eslint|prettier)\.config\./.test(lower)) return glyph('gear', lower.includes('eslint') ? '#7a6fd6' : '#56b3b4');
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(lower)) return badge('T', '#3f9d5a');
  if (lower.endsWith('.d.ts')) return badge('D', '#3178c6');
  const dot = lower.lastIndexOf('.');
  return (dot > 0 && BY_EXT[lower.slice(dot + 1)]) || glyph('text', '#9aa3ad');
}

const GLYPHS: Record<Glyph, (c: string) => React.ReactNode> = {
  shield: (c) => (
    <g>
      <path d="M2.2 1.5h11.6l-1.1 11.3L8 14.5l-4.7-1.7z" fill={c} />
      <path d="M5.2 4.5h5.6l-.2 2.4H6.8m3.8 0-.3 3.4L8 11l-2.3-.7-.1-1.3" fill="none" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round" />
    </g>
  ),
  react: (c) => (
    <g fill="none" stroke={c} strokeWidth="1">
      <ellipse cx="8" cy="8" rx="6.5" ry="2.6" />
      <ellipse cx="8" cy="8" rx="6.5" ry="2.6" transform="rotate(60 8 8)" />
      <ellipse cx="8" cy="8" rx="6.5" ry="2.6" transform="rotate(120 8 8)" />
      <circle cx="8" cy="8" r="1.3" fill={c} stroke="none" />
    </g>
  ),
  image: (c) => (
    <g>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke={c} strokeWidth="1.2" />
      <circle cx="5.5" cy="6" r="1.3" fill={c} />
      <path d="M2.5 12.5 6.5 8.5l2.5 2.5 2-2 3 3z" fill={c} />
    </g>
  ),
  lock: (c) => (
    <g>
      <path d="M5 7V5.2a3 3 0 0 1 6 0V7" fill="none" stroke={c} strokeWidth="1.3" />
      <rect x="3" y="7" width="10" height="7.5" rx="1.5" fill={c} />
    </g>
  ),
  gear: (c) => (
    <g fill="none" stroke={c} strokeWidth="1.3">
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4 5 11M11 5l1.4-1.4" strokeLinecap="round" />
    </g>
  ),
  git: (c) => (
    <g>
      <rect x="2.3" y="2.3" width="11.4" height="11.4" rx="1.8" transform="rotate(45 8 8)" fill={c} />
      <path d="M6 5v6M6 7.5h2.5a1.5 1.5 0 0 1 1.5 1.5v0" fill="none" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="6" cy="5" r="0.9" fill="#fff" />
      <circle cx="6" cy="11" r="0.9" fill="#fff" />
      <circle cx="10" cy="9.5" r="0.9" fill="#fff" />
    </g>
  ),
  text: (c) => (
    <path d="M2.5 4h11M2.5 7h11M2.5 10h11M2.5 13h7" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" />
  ),
  file: (c) => (
    <g fill="none" stroke={c} strokeWidth="1.1" strokeLinejoin="round">
      <path d="M3.5 1.5h6l3 3v10h-9z" />
      <path d="M9.5 1.5v3h3" />
    </g>
  ),
  bolt: (c) => <path d="M9.5 1 3.5 9h4l-1 6 6-8h-4z" fill={c} />,
  info: (c) => (
    <g>
      <circle cx="8" cy="8" r="6.5" fill={c} />
      <path d="M8 7.2v4" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="4.8" r="0.95" fill="#fff" />
    </g>
  ),
  key: (c) => (
    <g fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round">
      <circle cx="5" cy="8" r="2.8" />
      <path d="M7.8 8h6.2M12 8v2.2M10 8v1.6" />
    </g>
  ),
  db: (c) => (
    <g fill="none" stroke={c} strokeWidth="1.2">
      <ellipse cx="8" cy="3.8" rx="5" ry="2" />
      <path d="M3 3.8v8.4c0 1.1 2.2 2 5 2s5-.9 5-2V3.8M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </g>
  ),
  braces: (c) => (
    <path
      d="M5.5 2C4 2 4 3 4 4.5S3.5 7.5 2.5 8c1 .5 1.5 1.5 1.5 3S4 14 5.5 14M10.5 2C12 2 12 3 12 4.5s.5 3 1.5 3.5c-1 .5-1.5 1.5-1.5 3s0 3-1.5 3"
      fill="none"
      stroke={c}
      strokeWidth="1.3"
      strokeLinecap="round"
    />
  ),
  terminal: (c) => (
    <g>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill={c} />
      <path d="m4.5 6 2 2-2 2M8 10.5h3.5" fill="none" stroke="#1b1b1b" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  ),
};

export function FileIcon({ name }: { name: string }) {
  const icon = iconFor(name);
  return (
    <svg className="file-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {'label' in icon ? (
        <>
          <rect x="1" y="1.5" width="14" height="13" rx="2.5" fill={icon.bg} />
          <text
            x="8"
            y="8.4"
            textAnchor="middle"
            dominantBaseline="middle"
            fill={icon.fg}
            fontSize={icon.label.length >= 3 ? 5.6 : icon.label.length === 2 ? 7 : 9}
            fontWeight="700"
            fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif"
          >
            {icon.label}
          </text>
        </>
      ) : (
        GLYPHS[icon.glyph](icon.color)
      )}
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg className="file-icon folder" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1.8 3.8a1 1 0 0 1 1-1h3.4l1.6 1.7h5.4a1 1 0 0 1 1 1v6.8a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

/** The thin chevron before a folder: points right when closed, down when open. */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={`tree-chevron${open ? ' open' : ''}`} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="m4.5 2.5 3.5 3.5-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
