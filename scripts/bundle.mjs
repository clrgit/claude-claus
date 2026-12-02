#!/usr/bin/env node
// Build the installable tree in dist/, which the rpm (packaging/qrpm.yml) installs as /usr/share/claus:
//
//   dist/server/index.mjs        the server and its dependencies in one file (esbuild)
//   dist/server/task-rules.md    the rules a task session is given
//   dist/web/                    the UI (vite build, run first by `npm run dist`)
//   dist/bin/claus.mjs           the claus command
//
// No node_modules are needed at run time: only Node.js, and Claude Code itself (the installed
// `claude`, which the package does not carry). See server/paths.ts for how the server finds them.
//   node scripts/bundle.mjs
import { build } from 'esbuild';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

rmSync(path.join(DIST, 'server'), { recursive: true, force: true });
rmSync(path.join(DIST, 'bin'), { recursive: true, force: true });
mkdirSync(path.join(DIST, 'server'), { recursive: true });
mkdirSync(path.join(DIST, 'bin'), { recursive: true });

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// The rpm's version (packaging/qrpm.yml) and package.json's must be the same
const qrpmVersion = readFileSync(path.join(ROOT, 'packaging/qrpm.yml'), 'utf8').match(/^version:\s*(\S+)/m)?.[1];
if (qrpmVersion !== pkg.version) {
  console.error(`The version in packaging/qrpm.yml (${qrpmVersion}) is not the one in package.json (${pkg.version}): make them the same`);
  process.exit(1);
}
await build({
  entryPoints: [path.join(ROOT, 'server/index.ts')],
  outfile: path.join(DIST, 'server/index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  define: {
    'process.env.CLAUS_LAYOUT': '"bundle"',
  },
  // CommonJS dependencies (express) call require() for Node's own modules
  banner: { js: "import { createRequire as __cwRequire } from 'node:module'; const require = __cwRequire(import.meta.url);" },
  logLevel: 'warning',
});
copyFileSync(path.join(ROOT, 'server/task-rules.md'), path.join(DIST, 'server/task-rules.md'));
copyFileSync(path.join(ROOT, 'bin/claus.mjs'), path.join(DIST, 'bin/claus.mjs'));
chmodSync(path.join(DIST, 'bin/claus.mjs'), 0o755);

if (!existsSync(path.join(DIST, 'web/index.html'))) console.warn('dist/web is missing: run `npm run build` (or `npm run dist`, which does both)');

// Every file of dist/ must be listed in packaging/qrpm.yml, and every dist/ file it lists must be there
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const built = ['server', 'web', 'bin'].flatMap((d) => (existsSync(path.join(DIST, d)) ? walk(path.join(DIST, d)) : [])).map((f) => path.relative(ROOT, f));
const listed = [...readFileSync(path.join(ROOT, 'packaging/qrpm.yml'), 'utf8').matchAll(/^\s*-\s+(?:file:\s*)?(dist\/\S+)/gm)].map((m) => m[1]);
const unlisted = built.filter((f) => !listed.includes(f));
const missing = listed.filter((f) => !built.includes(f));
if (unlisted.length || missing.length) {
  if (unlisted.length) console.error(`Built but not in packaging/qrpm.yml (add them): ${unlisted.join(', ')}`);
  if (missing.length) console.error(`In packaging/qrpm.yml but not built: ${missing.join(', ')}`);
  process.exit(1);
}
console.log(`dist/ ready (claude-claus ${pkg.version})`);
