// The pictures a template's listing on adminium.dev shows: the top of each page as a visitor on a
// sharp screen sees it, light and dark, 1920×1200 for the preview and 640×400 for the small ones.
// WebP, so a shelf of templates stays light; the review's own shots (shoot.mjs) are whole pages in PNG.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { ROOT } from './engine.mjs';
import { freePort, SCHEMES, settle, shotPlan, startPreview, walkDown } from './shoot.mjs';
import { startSiteFront } from './site-front.mjs';

/** The page's own size, and how much sharper the big picture is: 1280×800 → 1920×1200. */
export const LISTING = { width: 1280, height: 800, sharp: 1.5, small: 640 };

/** Which pictures a site's listing has: `{ page, scheme, path, src, thumb }`, the two as file names. The page for a wrong address is left out. */
export function listingPlan(site, base) {
  return shotPlan(site, base).plan
    .filter((one) => one.viewport.name === 'desktop' && one.lang === null && one.page !== site.notFound)
    .map((one) => {
      const name = one.file.replace(/-desktop-(light|dark)\.png$/, '-$1');
      return { page: one.page, scheme: one.scheme, path: one.path, src: `${name}.webp`, thumb: `${name}-t.webp` };
    });
}

/** The visible part of a page as WebP, `width` pixels wide. */
async function webp(cdp, width) {
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'webp',
    quality: 86,
    clip: { x: 0, y: 0, width: LISTING.width, height: LISTING.height, scale: width / LISTING.width },
  });
  return Buffer.from(data, 'base64');
}

/** Makes a template folder's listing pictures under `dir`; returns `{ listing }`, in the site's page order. */
export async function shootListing({ folder, dir, env = process.env }) {
  const site = JSON.parse(readFileSync(join(folder, 'site', 'site.json'), 'utf8'));
  const preview = startPreview(folder, await freePort(), { env });
  let front = null;
  let browser = null;
  try {
    const ready = await preview.ready;
    const origin = new URL(ready.url).origin;
    let base = origin;
    const probe = await fetch(ready.url, { redirect: 'manual' }).catch(() => null);
    if (probe?.status === 503) {
      front = await startSiteFront({ upstream: origin, appKey: ready.app });
      base = front.origin;
    }
    browser = await createRequire(join(ROOT, 'engine', 'package.json'))('playwright').chromium.launch();
    const listing = [];
    for (const scheme of SCHEMES) {
      const context = await browser.newContext({ viewport: { width: LISTING.width, height: LISTING.height }, deviceScaleFactor: LISTING.sharp, colorScheme: scheme, bypassCSP: true });
      for (const one of listingPlan(site, `/apps/${ready.app}/customer`).filter((p) => p.scheme === scheme)) {
        const page = await context.newPage();
        let asked = Date.now();
        page.on('request', () => {
          asked = Date.now();
        });
        await page.goto(`${base}${one.path}`, { waitUntil: 'load', timeout: 60_000 });
        await page.waitForSelector('#x-root *', { timeout: 20_000 });
        await settle(page, () => asked);
        await walkDown(page);
        await settle(page, () => asked);
        const cdp = await context.newCDPSession(page);
        writeFileSync(join(dir, one.src), await webp(cdp, LISTING.width * LISTING.sharp));
        writeFileSync(join(dir, one.thumb), await webp(cdp, LISTING.small));
        listing.push({ page: one.page, scheme, src: one.src, thumb: one.thumb });
        await page.close();
      }
      await context.close();
    }
    return { listing };
  } finally {
    await browser?.close().catch(() => undefined);
    await front?.close();
    await preview.stop();
  }
}
