// The template's site, drawn: `adminium template preview` started as a child of this process (so in
// the same network namespace: loopback is per namespace), then Playwright on every page of the site
// in three sizes, light and dark, and once in Arabic when the site has it; axe on each page in every
// frame. A serious or critical axe violation must be fixed.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { cleanEnv, ENGINE, ROOT } from './engine.mjs';
import { startSiteFront } from './site-front.mjs';

export const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'tablet', width: 834, height: 1112 },
  { name: 'phone', width: 390, height: 844 },
];
export const SCHEMES = ['light', 'dark'];
const PREVIEW_WAIT_MS = 180_000;
const URL_RE = /http:\/\/127\.0\.0\.1:(\d+)\/apps\/([a-z][a-z0-9-]{0,63})\/customer\//;
const SERIOUS = new Set(['serious', 'critical']);

/** Every element of a page, depth first. */
function* nodesIn(list) {
  for (const node of Array.isArray(list) ? list : []) {
    yield node;
    yield* nodesIn(node?.children);
  }
}

/** The path of a page of the site after its base, as the visitor bundle addresses it. */
export function pagePath(site, base, id) {
  if (id === (site.home ?? site.pages?.[0]?.id)) return `${base}/`;
  const page = (site.pages ?? []).find((one) => one.id === id);
  if (page === undefined) return null;
  return `${base}/${String(page.address).split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * What to shoot: each page in each size and scheme, then each page in Arabic (desktop, light) when
 * Arabic is one of the site's languages. A page for one row (it holds a `row` element) has no
 * address of its own to show, so it is left out, and said.
 */
export function shotPlan(site, base) {
  const plan = [];
  const skipped = [];
  const names = new Set();
  const nameOf = (id) => {
    let name = String(id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'page';
    for (let n = 2; names.has(name); n += 1) name = `${name}-${n}`;
    names.add(name);
    return name;
  };
  const pages = [];
  for (const page of Array.isArray(site?.pages) ? site.pages : []) {
    if ([...nodesIn(page.sections)].some((node) => node?.kind === 'row')) {
      skipped.push(page.id);
      continue;
    }
    pages.push({ id: page.id, name: nameOf(page.id), path: pagePath(site, base, page.id) });
  }
  for (const p of pages) {
    for (const viewport of VIEWPORTS) {
      for (const scheme of SCHEMES) plan.push({ page: p.id, path: p.path, viewport, scheme, lang: null, axe: viewport.name === 'desktop', file: `${p.name}-${viewport.name}-${scheme}.png` });
    }
  }
  if (Array.isArray(site?.languages) && site.languages.includes('ar')) {
    for (const p of pages) plan.push({ page: p.id, path: `${p.path}?lang=ar`, viewport: VIEWPORTS[0], scheme: 'light', lang: 'ar', axe: true, file: `${p.name}-desktop-light-ar.png` });
  }
  return { plan, skipped };
}

/** axe's violations on one page as findings: only the serious and critical ones must be fixed. */
export function axeFindings(violations, where) {
  return (violations ?? [])
    .filter((v) => SERIOUS.has(v?.impact))
    .map((v) => {
      const nodes = Array.isArray(v.nodes) ? v.nodes : [];
      const first = nodes[0]?.target?.flat?.().join(' ') ?? '';
      return { level: 'must-fix', code: 'axe', where, words: `${v.id} (${v.impact}): ${v.help}; ${nodes.length} element(s)${first === '' ? '' : `, first ${first}`}` };
    });
}

/** A free loopback port, in this namespace. */
export function freePort() {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
}

/** Starts the preview child and waits for its customer address. */
export function startPreview(folder, port, { env = process.env, engine = ENGINE, waitMs = PREVIEW_WAIT_MS } = {}) {
  const child = spawn(process.execPath, [engine, 'template', 'preview', folder, '--port', String(port)], {
    env: cleanEnv(env, { ADMINIUM_EXPERIMENTAL_SITES: 'on' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  const stopped = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })));
  const ready = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(Object.assign(new Error(`the preview gave no address in ${waitMs / 1000} s`), { code: -1, out, err })), waitMs);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const m = URL_RE.exec(out);
      if (m !== null) {
        clearTimeout(timer);
        done({ url: m[0], app: m[2] });
      }
    });
    child.stderr.on('data', (chunk) => {
      err += chunk;
    });
    stopped.then(({ code }) => {
      clearTimeout(timer);
      fail(Object.assign(new Error(`the preview stopped (exit ${code})`), { code, out, err }));
    });
  });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const late = setTimeout(() => child.kill('SIGKILL'), 30_000);
    await stopped;
    clearTimeout(late);
  };
  return { ready, stop, child };
}

/** Down the page and back up: a picture further down loads only once it comes near, and stays an empty frame until then. */
export async function walkDown(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight) {
      scrollTo({ top: y, behavior: 'instant' });
      await new Promise((done) => setTimeout(done, 120));
    }
    scrollTo({ top: 0, behavior: 'instant' });
  });
}

/**
 * Rows and pictures arrive after the page: wait until it has asked for nothing for a moment, its
 * pictures are in and its fonts ready, ten seconds at most. (Playwright's own "network idle" never
 * comes while the site's form waits on its door.)
 */
export async function settle(page, lastAsked, quietMs = 700, maxMs = 10_000) {
  const until = Date.now() + maxMs;
  while (Date.now() < until && Date.now() - lastAsked() < quietMs) await page.waitForTimeout(100);
  await page.waitForFunction(() => [...document.images].every((img) => img.complete), undefined, { timeout: Math.max(1000, until - Date.now()) }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
}

const engineRequire = () => createRequire(join(ROOT, 'engine', 'package.json'));

/** axe in every frame of a page: its violations, each frame's own. */
export async function axeOn(page, source) {
  const out = [];
  for (const frame of page.frames()) {
    try {
      await frame.evaluate(`${source}\n;undefined`);
      const result = await frame.evaluate(() => globalThis.axe.run(document, { iframes: false, resultTypes: ['violations'] }));
      out.push(...result.violations);
    } catch {
      // A frame gone or not drawn yet has nothing to check.
    }
  }
  return out;
}

/**
 * Shoots a template folder: `{ shots, findings }`, the PNGs under `shotsDir`.
 * @param {{ folder: string, shotsDir: string, port?: number, env?: object, launch?: Function, axeSource?: string }} o
 */
export async function shoot({ folder, shotsDir, port, env = process.env, launch, axeSource }) {
  const findings = [];
  const shots = [];
  const site = JSON.parse(readFileSync(join(folder, 'site', 'site.json'), 'utf8'));
  const preview = startPreview(folder, port ?? (await freePort()), { env });
  let ready;
  try {
    ready = await preview.ready;
  } catch (e) {
    await preview.stop();
    const said = `${e.err ?? ''}\n${e.out ?? ''}`.trim().split('\n').slice(-3).join(' ').slice(0, 400);
    if (e.code === 2) return { shots, findings: [{ level: 'note', code: 'not-previewed', where: 'site', words: `the preview shows a template only once nothing must be fixed: ${said}` }] };
    return { shots, findings: [{ level: 'must-fix', code: 'preview-failed', where: 'site', words: `${e.message}: ${said}` }] };
  }
  let front = null;
  let browser = null;
  try {
    const origin = new URL(ready.url).origin;
    let base = origin;
    const probe = await fetch(ready.url, { redirect: 'manual' }).catch(() => null);
    if (probe?.status === 503) {
      front = await startSiteFront({ upstream: origin, appKey: ready.app });
      base = front.origin;
    }
    const { plan, skipped } = shotPlan(site, `/apps/${ready.app}/customer`);
    for (const id of skipped) findings.push({ level: 'note', code: 'page-not-shot', where: `site/site.json › ${id}`, words: 'is a page for one row: it has no address of its own to show' });
    const req = engineRequire();
    const source = axeSource ?? readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');
    browser = await (launch ?? (() => req('playwright').chromium.launch()))();
    for (const one of plan) {
      const where = `${one.path} (${one.viewport.name}, ${one.scheme}${one.lang === null ? '' : `, ${one.lang}`})`;
      const context = await browser.newContext({ viewport: { width: one.viewport.width, height: one.viewport.height }, colorScheme: one.scheme, bypassCSP: true, ...(one.lang === null ? {} : { locale: one.lang }) });
      try {
        const page = await context.newPage();
        let asked = Date.now();
        page.on('request', () => {
          asked = Date.now();
        });
        await page.goto(`${base}${one.path}`, { waitUntil: 'load', timeout: 60_000 });
        const drawn = await page.waitForSelector('#x-root *', { timeout: 20_000 }).then(() => true, () => false);
        if (!drawn) {
          findings.push({ level: 'must-fix', code: 'page-blank', where, words: 'the page drew nothing' });
          continue;
        }
        await settle(page, () => asked);
        await walkDown(page);
        await settle(page, () => asked);
        await page.screenshot({ path: join(shotsDir, one.file), fullPage: true });
        shots.push(one.file);
        if (one.axe) findings.push(...axeFindings(await axeOn(page, source), where));
      } catch (e) {
        findings.push({ level: 'must-fix', code: 'shot-failed', where, words: String(e?.message ?? e).split('\n')[0].slice(0, 300) });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await front?.close();
    await preview.stop();
  }
  return { shots, findings };
}
