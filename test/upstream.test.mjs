import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { clearedFonts, withCleared } from '../scripts/lib/cleared-fonts.mjs';
import { compareFonts, parseSources, sourceOf, tarFile, upstreamBytes } from '../scripts/lib/upstream.mjs';
import { bytesFrom, tgz } from './helpers.mjs';

const TGZ = 'https://registry.npmjs.org/@fontsource/inter/-/inter-5.2.8.tgz';
const font = Buffer.from('wOF2 the upstream bytes');

test('SOURCES.txt: a file and its address a line, comments and blanks skipped', () => {
  const m = parseSources('# fonts\n\ninter.woff2 https://x.example/a.woff2\r\n  bad line with three\n');
  assert.deepEqual([...m], [['inter.woff2', 'https://x.example/a.woff2']]);
});

test('a font is named as the engine names it: bare, under fonts/, or by its whole path', () => {
  const s = parseSources('a.woff2 A\nfonts/b.woff2 B\nsite/fonts/c.woff2 C\n');
  assert.equal(sourceOf(s, 'site/fonts/a.woff2'), 'A');
  assert.equal(sourceOf(s, 'site/fonts/b.woff2'), 'B');
  assert.equal(sourceOf(s, 'site/fonts/c.woff2'), 'C');
  assert.equal(sourceOf(s, 'site/fonts/d.woff2'), null);
});

test('a file is read out of a registry tarball by its path', () => {
  const t = tgz({ 'package/files/inter-latin-400.woff2': font, 'package/package.json': '{}' });
  assert.deepEqual(tarFile(t, 'package/files/inter-latin-400.woff2'), font);
  assert.equal(tarFile(t, 'package/files/none.woff2'), null);
});

test('the tarball form is fetched from registry.npmjs.org only, and https only', async () => {
  const table = { [TGZ]: tgz({ 'package/files/a.woff2': font }) };
  assert.deepEqual(await upstreamBytes(`${TGZ}#package/files/a.woff2`, bytesFrom(table)), font);
  await assert.rejects(upstreamBytes('https://evil.example/x.tgz#package/files/a.woff2', bytesFrom(table)), /registry\.npmjs\.org only/);
  await assert.rejects(upstreamBytes('http://registry.npmjs.org/x.tgz#a', bytesFrom(table)), /not https/);
  await assert.rejects(upstreamBytes(`${TGZ}#package/files/b.woff2`, bytesFrom(table)), /is not in/);
  await assert.rejects(upstreamBytes('not an address', bytesFrom(table)), /is not an address/);
  const url = 'https://cdn.example/fonts/a.woff2';
  assert.deepEqual(await upstreamBytes(url, bytesFrom({ [url]: font })), font);
});

test('each site font: same, different, or not compared, with the reason', async () => {
  const table = { [TGZ]: tgz({ 'package/files/a.woff2': font, 'package/files/b.woff2': 'other' }) };
  const files = new Map([
    ['site/fonts/SOURCES.txt', Buffer.from(`a.woff2 ${TGZ}#package/files/a.woff2\nb.woff2 ${TGZ}#package/files/b.woff2\nc.woff2 https://gone.example/c.woff2\n`)],
    ['site/fonts/a.woff2', font],
    ['site/fonts/b.woff2', font],
    ['site/fonts/c.woff2', font],
    ['site/fonts/d.woff2', font],
    ['site/fonts/OFL.txt', Buffer.from('ofl')],
    ['assets/pictures/x.woff2', font],
  ]);
  const out = await compareFonts(files, { fetchBytes: bytesFrom(table) });
  assert.deepEqual(out.map((o) => [o.file, o.same]), [['site/fonts/a.woff2', true], ['site/fonts/b.woff2', false], ['site/fonts/c.woff2', null], ['site/fonts/d.woff2', null]]);
  assert.match(out[2].why, /couldn't be compared/);
  assert.match(out[3].why, /isn't named in site\/fonts\/SOURCES\.txt/);
  assert.deepEqual(await compareFonts(new Map()), []);
});

test('a font a maintainer cleared passes by its exact bytes and source, and only by both', async () => {
  const source = 'https://up.example/A%5Bwght%5D.ttf';
  const cleared = [{ sha256: createHash('sha256').update(font).digest('hex'), source, checked: '2026-12-31' }];
  const site = (bytes, from) => new Map([['site/fonts/SOURCES.txt', Buffer.from(`a.woff2 ${from}\n`)], ['site/fonts/a.woff2', bytes]]);
  const fetchBytes = bytesFrom({ [source]: 'the variable ttf', 'https://up.example/b.ttf': 'another' });
  const same = async (files) => withCleared(await compareFonts(files, { fetchBytes }), files, cleared)[0].same;
  assert.equal(await same(site(font, source)), true);
  assert.equal(await same(site(Buffer.from('wOF2 other bytes'), source)), false);
  assert.equal(await same(site(font, 'https://up.example/b.ttf')), false);
});

test('every cleared font names its bytes, its OFL source, the day and what was compared', () => {
  for (const c of clearedFonts()) {
    assert.match(c.sha256, /^[0-9a-f]{64}$/, c.file);
    assert.match(c.source, /^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/main\/ofl\//, c.file);
    assert.match(c.checked, /^\d{4}-\d\d-\d\d$/, c.file);
    assert.ok(c.how.length > 40, c.file);
  }
});
