import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readVtopFeed, vtopFeedEndpoint } from '../scripts/vtop-state.mjs';
import { vtopTimetableEndpoint } from '../scripts/vtop-timetable-state.mjs';
import { handleTimetableRequest, verifyTimetableAccount } from '../scripts/vtop-timetable-api.mjs';

function campusMapDirectoryFallback(): Plugin {
  return {
    name: 'campus-map-dir-fallback',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/campus-map' || req.url === '/campus-map/') {
          req.url = '/campus-map/index.html';
        }
        next();
      });
    },
  };
}

function localVtopFeed(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const path = req.url?.split('?')[0];
    if (path !== vtopFeedEndpoint && path !== vtopTimetableEndpoint) return next();

    const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '');
    const sameOrigin = !req.headers.origin || req.headers.origin === `http://${req.headers.host}`;
    const fetchSite = req.headers['sec-fetch-site'];
    if (!loopback || !localHost || !sameOrigin || (fetchSite && !['same-origin', 'none'].includes(String(fetchSite)))) {
      res.statusCode = 403;
      return res.end();
    }
    const timetable = path === vtopTimetableEndpoint;
    if (req.method !== 'GET' && !(timetable && req.method === 'POST')) {
      res.statusCode = 405;
      res.setHeader('Allow', timetable ? 'GET, POST' : 'GET');
      return res.end();
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const timetableLink = req.headers['x-vitsy-timetable-link'];
    const feed = timetable
      ? handleTimetableRequest(req.method, req.headers.authorization, fetch, timetableLink, req.headers.prefer === 'wait')
      : verifyTimetableAccount(req.headers.authorization, fetch).then(async ({ account, status }) =>
        account ? { status: 200, body: await readVtopFeed() } :
          { status, body: { state: 'not-connected', snapshot: null } });
    void feed.then(({ status, body }) => {
      if (res.destroyed) return;
      res.statusCode = status;
      res.end(JSON.stringify(body));
    }).catch(() => {
      if (res.destroyed) return;
      res.statusCode = 503;
      res.end(JSON.stringify({ state: 'unavailable', snapshot: null }));
    });
  };

  return {
    name: 'local-vtop-feed',
    configureServer(server) { server.middlewares.use(handler); },
    configurePreviewServer(server) { server.middlewares.use(handler); },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), campusMapDirectoryFallback(), localVtopFeed()],
  server: {
    port: 5173,
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(new URL('../shared/ns-options.ts', import.meta.url))] },
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/docs': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
