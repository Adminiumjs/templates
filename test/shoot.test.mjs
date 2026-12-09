import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { axeFindings, pagePath, shotPlan } from '../scripts/lib/shoot.mjs';
import { sitePage, startSiteFront } from '../scripts/lib/site-front.mjs';

const site = {
  home: 'home',
  languages: ['en', 'ar'],
  pages: [
    { id: 'home', address: '', sections: [{ kind: 'section', children: [{ kind: 'heading' }] }] },
    { id: 'About us', address: 'about/us', sections: [] },
    { id: 'dish', address: 'menu', sections: [{ kind: 'section', children: [{ kind: 'row' }] }] },
  ],
};

test('pages are addressed as the visitor bundle addresses them', () => {
  assert.equal(pagePath(site, '/apps/a/customer', 'home'), '/apps/a/customer/');
  assert.equal(pagePath(site, '/apps/a/customer', 'About us'), '/apps/a/customer/about/us');
  assert.equal(pagePath(site, '/apps/a/customer', 'none'), null);
});

test('each page in three sizes, light and dark; Arabic once more; a row page left out', () => {
  const { plan, skipped } = shotPlan(site, '/apps/a/customer');
  assert.deepEqual(skipped, ['dish']);
  assert.equal(plan.length, 2 * 3 * 2 + 2);
  assert.deepEqual(plan.slice(0, 6).map((p) => p.file), ['home-desktop-light.png', 'home-desktop-dark.png', 'home-tablet-light.png', 'home-tablet-dark.png', 'home-phone-light.png', 'home-phone-dark.png']);
  assert.deepEqual(plan.filter((p) => p.lang === 'ar').map((p) => [p.file, p.path]), [['home-desktop-light-ar.png', '/apps/a/customer/?lang=ar'], ['about-us-desktop-light-ar.png', '/apps/a/customer/about/us?lang=ar']]);
  assert.deepEqual(plan.filter((p) => p.axe).map((p) => p.file), ['home-desktop-light.png', 'home-desktop-dark.png', 'about-us-desktop-light.png', 'about-us-desktop-dark.png', 'home-desktop-light-ar.png', 'about-us-desktop-light-ar.png']);
  assert.deepEqual(plan.find((p) => p.viewport.name === 'tablet').viewport, { name: 'tablet', width: 834, height: 1112 });
  assert.deepEqual(plan.find((p) => p.viewport.name === 'phone').viewport, { name: 'phone', width: 390, height: 844 });
  assert.equal(shotPlan({ pages: [{ id: 'home', address: '' }] }, '/b').plan.length, 6);
});

test('only serious and critical axe violations must be fixed', () => {
  const out = axeFindings([
    { id: 'color-contrast', impact: 'serious', help: 'Contrast', nodes: [{ target: ['#x-root h1'] }] },
    { id: 'region', impact: 'moderate', help: 'Regions', nodes: [] },
    { id: 'image-alt', impact: 'critical', help: 'Alt text', nodes: [] },
  ], 'home');
  assert.deepEqual(out.map((f) => [f.level, f.code, f.where]), [['must-fix', 'axe', 'home'], ['must-fix', 'axe', 'home']]);
  assert.match(out[0].words, /color-contrast \(serious\): Contrast; 1 element\(s\), first #x-root h1/);
});

test("the front serves the site's page with its metas, the bundle's files, and passes the rest on", async () => {
  const dashboard = mkdtempSync(join(tmpdir(), 'templates-front-'));
  mkdirSync(join(dashboard, 'x', 'assets'), { recursive: true });
  writeFileSync(join(dashboard, 'x', 'index.html'), '<html><head><title>x</title></head><body><div id="x-root"></div></body></html>');
  writeFileSync(join(dashboard, 'x', 'assets', 'a.js'), 'void 0');
  const seen = [];
  const upstream = createServer((req, res) => {
    seen.push([req.method, req.url, req.headers.connection]);
    res.writeHead(404, { 'content-type': 'application/json', connection: 'keep-alive' });
    res.end('{"state":"unavailable"}');
  });
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done));
  const front = await startSiteFront({ upstream: `http://127.0.0.1:${upstream.address().port}`, appKey: 'corner-cafe', dashboard });
  try {
    const page = await fetch(`${front.origin}/apps/corner-cafe/customer/about`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<meta name="adminium-site" content="corner-cafe"><meta name="adminium-site-base" content="\/apps\/corner-cafe\/customer"><\/head>/);
    const js = await fetch(`${front.origin}/x/assets/a.js`);
    assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(await js.text(), 'void 0');
    assert.equal((await fetch(`${front.origin}/x/assets/..%2f..%2findex.html`)).status, 404, 'nothing outside the bundle');
    const api = await fetch(`${front.origin}/x/sites/api/corner-cafe/forms/contact`, { signal: AbortSignal.timeout(5000) });
    assert.equal(api.status, 404);
    assert.equal(await api.text(), '{"state":"unavailable"}');
    assert.ok(seen.some(([m, u]) => m === 'GET' && u === '/x/sites/api/corner-cafe/forms/contact'));
  } finally {
    await front.close();
    upstream.closeAllConnections();
    await new Promise((done) => upstream.close(done));
  }
  assert.equal(sitePage('<head></head>', 'a"b'), '<head><meta name="adminium-site" content="a&quot;b"><meta name="adminium-site-base" content="/apps/a&quot;b/customer"></head>');
  assert.throws(() => startSiteFront({ upstream: 'http://127.0.0.1:1', appKey: '../x', dashboard }), /not an app key/);
});
