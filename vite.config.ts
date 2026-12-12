import { defineConfig, loadEnv, type Plugin } from 'vite';
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Local development only: the app posts its data here after every change, and it is written to
// statements/backup/ (git-ignored, never published), so a wiped browser can be restored from the file.
function devBackup(): Plugin {
  return {
    name: 'dev-backup',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!(req.url || '').split('?')[0].endsWith('/__backup')) return next();
        if (req.method === 'GET') { // a wiped browser fetches its data back from the file
          const file = join(server.config.root, 'statements', 'backup', 'ledger-data.json');
          if (!existsSync(file)) { res.statusCode = 404; res.end(); return; }
          res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(readFileSync(file));
          return;
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        let body = '';
        req.on('data', c => { body += c; if (body.length > 50e6) req.destroy(); });
        req.on('end', () => {
          try {
            const d = JSON.parse(body);
            if (d?.version !== 1 || !Array.isArray(d.transactions) || d.sample) { res.statusCode = 204; res.end(); return; }
            const dir = join(server.config.root, 'statements', 'backup');
            mkdirSync(dir, { recursive: true });
            const file = join(dir, 'ledger-data.json');
            // Keep one copy per day as well, so a bad change can be undone.
            const day = join(dir, `ledger-data-${new Date().toISOString().slice(0, 10)}.json`);
            if (existsSync(file) && !existsSync(day)) copyFileSync(file, day);
            writeFileSync(file, JSON.stringify(d));
            res.statusCode = 204; res.end();
          } catch { res.statusCode = 400; res.end(); }
        });
      });
    },
  };
}
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Served from the path /NIS/ on GitHub Pages: the suite, with NFI as its first app.
// The service worker stores the whole app on the device, so it opens without internet.
export default defineConfig(({ mode }) => {
  // NEXUS-01 runs on a gateway of its own. Its address is private and comes from .env.local (git-ignored).
  // In development the browser may not call it directly, so the dev server passes the requests on.
  const gateway = loadEnv(mode, process.cwd(), 'NEXUS_').NEXUS_GATEWAY;
  return {
  base: '/NIS/',
  plugins: [
    devBackup(),
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'nexus-01.webp'],
      manifest: {
        name: 'NIS – Nexium Intelligence Suite',
        short_name: 'NIS',
        description: 'Nexium Intelligence Suite: NFI, the financial app, with the assistant NEXUS-01.',
        start_url: '/NIS/',
        scope: '/NIS/',
        display: 'standalone',
        background_color: '#0C1017',
        theme_color: '#0C1017',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts', expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
  // statements/ holds private bank files for local tests only: not watched (Windows locks them while copying).
  server: {
    port: 5181, strictPort: true, watch: { ignored: ['**/statements/**'] },
    proxy: gateway ? { '/NIS/__nexus': { target: gateway, changeOrigin: true, rewrite: p => p.replace(/^\/NIS\/__nexus/, '') } } : undefined,
  },
  };
});
