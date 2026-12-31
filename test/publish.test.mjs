import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { build, changesAFolder, foldersToPublish, inTurns, listingShots } from '../scripts/publish.mjs';
import { readPackageEntries } from '../scripts/lib/package-reader.mjs';
import { cafeFiles, fakeRuns } from './helpers.mjs';

const lock = JSON.parse(readFileSync('templates.lock.json', 'utf8'));

function repo(files = cafeFiles()) {
  const root = mkdtempSync(join(tmpdir(), 'templates-publish-'));
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(root, 'templates/corner-cafe', path)), { recursive: true });
    writeFileSync(join(root, 'templates/corner-cafe', path), bytes);
  }
  return root;
}

test('changed folders and never-released ones are published; removed ones and other files are not', () => {
  const present = ['templates/corner-cafe/app/app.json', 'templates/bakery/app/app.json', 'templates/harbour/app/app.json', 'templates/README.md'];
  const changed = ['templates/corner-cafe/site/site.json', 'templates/gone/app/app.json', 'templates/README.md'];
  const ledger = { releases: [{ key: 'template-bakery', version: '1.0.0' }, { key: 'template-corner-cafe', version: '1.0.2' }] };
  assert.deepEqual(foldersToPublish({ changed, present, ledger }), ['corner-cafe', 'harbour']);
  assert.equal(changesAFolder(['templates/README.md', 'README.md']), false);
  assert.equal(changesAFolder(['templates/a/AUTHORS.txt']), true);
});

test('every package is built before any upload: next version, pictures re-encoded, checked, packed', async () => {
  const root = repo();
  const ledger = { releases: [{ key: 'template-corner-cafe', version: '1.0.2' }] };
  const runs = fakeRuns();
  const [r] = await build({ slugs: ['corner-cafe'], root, ledger, lock, work: join(root, 'work'), runs, fetchBytes: async () => assert.fail('no fonts') });
  assert.equal(r.version, '1.0.3');
  assert.deepEqual(runs.calls.map(([step]) => step), ['reencode', 'check']);
  assert.deepEqual(r.pictures, { count: 1, changed: 1 });
  const { entries } = await readPackageEntries(r.bytes, { limits: { packageBytes: 1e8, unpackedBytes: 1e8, keptBytes: 1e8, entries: 1000 } });
  const paths = entries.map((e) => e.path);
  assert.ok(paths.includes('package/manifest.json'));
  assert.ok(!paths.includes('package/AUTHORS.txt') && !paths.includes('package/package.json'));
  const hero = entries.find((e) => e.path === 'package/assets/pictures/hero.png');
  assert.ok(Buffer.from(hero.data).equals(Buffer.concat([cafeFiles().get('assets/pictures/hero.png'), Buffer.from([0])])), 'the release carries the re-encoded picture');
  const manifest = JSON.parse(Buffer.from(entries.find((e) => e.path === 'package/manifest.json').data));
  assert.equal(manifest.version, '1.0.3');
  assert.equal(manifest.compatibility.minAdminiumVersion, '0.4.27');
});

test('a folder the check fails, or the shape check refuses, is not published', async () => {
  const failing = fakeRuns({ check: { verdict: 'changes', findings: [{ level: 'must-fix', code: 'real-address', where: 'seeds/sample.json', words: 'a real address' }] } });
  await assert.rejects(build({ slugs: ['corner-cafe'], root: repo(), ledger: { releases: [] }, lock, runs: failing, work: mkdtempSync(join(tmpdir(), 'w-')) }), /must be fixed before it is published:\n {2}real-address/);
  const files = cafeFiles();
  files.set('site/notes.md', Buffer.from('x'));
  await assert.rejects(build({ slugs: ['corner-cafe'], root: repo(files), ledger: { releases: [] }, lock, runs: fakeRuns(), work: mkdtempSync(join(tmpdir(), 'w-')) }), /shape check/);
});

test('listing shots come from the released bytes and go under the release', async () => {
  const root = repo();
  const [r] = await build({ slugs: ['corner-cafe'], root, ledger: { releases: [] }, lock, runs: fakeRuns(), work: join(root, 'work') });
  const runs = fakeRuns();
  const put = [];
  const urls = await listingShots(r, {
    work: join(root, 'work2'),
    cfg: { base: 'https://shots.example' },
    runs,
    log: () => {},
    putImpl: async (cfg, key, png, opts) => {
      put.push([key, String(png), opts.cacheControl]);
      return `${cfg.base}/${key}`;
    },
  });
  assert.equal(JSON.parse(readFileSync(join(runs.calls[0][1], 'manifest.json'), 'utf8')).version, '1.0.0');
  assert.deepEqual(urls, ['https://shots.example/templates/template-corner-cafe/1.0.0/home-desktop-light.png']);
  assert.deepEqual(put, [['templates/template-corner-cafe/1.0.0/home-desktop-light.png', 'png', 'public, max-age=31536000, immutable']]);
});

test('several at a time, never more than the width; a failure starts no new one and lets the others finish', async () => {
  let now = 0;
  let most = 0;
  const done = [];
  const job = async (n) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 5));
    now -= 1;
    if (n === 'bad') throw new Error('bad');
    done.push(n);
  };
  await inTurns([1, 2, 3, 4, 5], 2, job);
  assert.deepEqual([done, most], [[1, 2, 3, 4, 5], 2]);
  done.length = 0;
  await assert.rejects(inTurns(['bad', 2, 3, 4], 2, job), /bad/);
  assert.deepEqual(done, [2]);
});
