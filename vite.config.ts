import { defineConfig, createLogger } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

// While the API server is (re)starting (at launch, and on every server edit under
// `tsx watch`) the proxy can't connect and the page simply retries. Show one short
// line for that instead of a stack trace; other errors are logged as usual.
const logger = createLogger();
const logError = logger.error;
let lastNote = 0;
logger.error = (msg, opts) => {
  if (/proxy (socket )?error/.test(msg) && /ECONNREFUSED|ECONNRESET/.test(msg)) {
    if (Date.now() - lastNote > 5000) logger.info('  (API server not up yet; the page will reconnect)', { timestamp: true });
    lastNote = Date.now();
    return;
  }
  logError(msg, opts);
};

const API = `127.0.0.1:${process.env.API_PORT ?? 4317}`;
// Not Vite's usual 5173, which other projects take; WEB_PORT overrides it.
const WEB_PORT = Number(process.env.WEB_PORT ?? 5317);

// The app's version, shown in the sidebar header
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  root: 'web',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react()],
  customLogger: logger,
  // Stable file names (no content hash): the rpm (qrpm.yml) lists every installed file by name.
  // The server sends them with ETags, so a browser revalidates instead of keeping an old copy.
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    rolldownOptions: { output: { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' } },
  },
  worker: { format: 'es', rolldownOptions: { output: { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js' } } },
  server: {
    port: WEB_PORT,
    strictPort: true, // fail when taken, rather than moving to a port nobody expects
    proxy: {
      '/api': `http://${API}`,
      '/ws': { target: `ws://${API}`, ws: true },
    },
  },
});
