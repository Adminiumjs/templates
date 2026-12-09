// A loopback front for the preview's site pages, used only while the engine does not serve them.
//
// Engine 0.3.95's `template preview` starts its throwaway server without the dashboard build, so a
// site page there answers 503 "Not built" while the site's own door (/x/sites/api/…) answers. This
// front serves what the server would: the visitor bundle's page (x/index.html, from the pinned
// engine's own bundle) with the two metas that say which site it draws and where its addresses
// start (as the engine's sites/serve.ts writes them), the bundle's files under /x/assets/, and
// passes every other request to the preview as it is. shoot.mjs uses it only when the preview's own
// page answers 503, so an engine that serves its site is shot directly.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

import { ROOT } from './engine.mjs';

export const DASHBOARD = join(ROOT, 'engine/node_modules/@adminiumjs/adminium/dashboard');
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.map': 'application/json', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

/** Headers that belong to one connection, never passed on (RFC 9110 7.6.1). */
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade']);
const passed = (headers) => Object.fromEntries(Object.entries(headers).filter(([k]) => !HOP.has(k.toLowerCase())));

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The site page the server would send for an app: the bundle's page with its two metas. */
export function sitePage(html, appKey) {
  const metas = `<meta name="adminium-site" content="${escapeHtml(appKey)}"><meta name="adminium-site-base" content="${escapeHtml(`/apps/${appKey}/customer`)}">`;
  return html.replace(/<\/head>/i, () => `${metas}</head>`);
}

/** Starts the front on a free loopback port: `{ origin, close }`. */
export function startSiteFront({ upstream, appKey, dashboard = DASHBOARD }) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(appKey)) throw new Error(`"${appKey}" is not an app key`);
  const page = sitePage(readFileSync(join(dashboard, 'x', 'index.html'), 'utf8'), appKey);
  const files = resolve(dashboard, 'x');
  const prefix = `/apps/${appKey}/customer`;
  const target = new URL(upstream);
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (reading && (path.startsWith('/x/assets/') || path === '/x/embed.js')) {
      const file = resolve(files, `.${decodeURIComponent(path.slice(2))}`);
      if (file.startsWith(files + sep) && existsSync(file) && statSync(file).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
        if (req.method === 'HEAD') return res.end();
        return createReadStream(file).pipe(res);
      }
    }
    if (reading && (path === prefix || path.startsWith(`${prefix}/`))) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : page);
    }
    const out = httpRequest({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...passed(req.headers), host: target.host } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, passed(answer.headers));
      answer.pipe(res);
    });
    out.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(out);
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      done({ origin: `http://127.0.0.1:${port}`, close: () => new Promise((closed) => {
        server.closeAllConnections();
        server.close(() => closed());
      }) });
    });
  });
}
