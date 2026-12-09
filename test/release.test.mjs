import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { readPackageEntries } from '../scripts/lib/package-reader.mjs';
import { creditOf, KEPT_OUT, keyOf, nameOf, nextVersion, packRelease, shapeCheck, stagePackage, templateManifest, withRow } from '../scripts/lib/release.mjs';
import { LIMITS } from '../scripts/lib/template-package.mjs';
import { cafeFiles } from './helpers.mjs';

const lock = JSON.parse(readFileSync('templates.lock.json', 'utf8'));

test('versions follow the ledger: 1.0.0, then patch + 1 of the newest', () => {
  const ledger = { releases: [{ key: 'template-a', version: '1.0.9' }, { key: 'template-a', version: '1.0.10' }, { key: 'template-b', version: '4.0.0' }] };
  assert.equal(nextVersion(ledger, 'template-a'), '1.0.11');
  assert.equal(nextVersion(ledger, 'template-c'), '1.0.0');
  assert.equal(nextVersion(undefined, 'x'), '1.0.0');
});

test('the credit is the first line naming someone; the name is the app\'s', () => {
  assert.equal(creditOf('# authors\nAda Lovelace <https://ada.example>\nVersion 1.0.1 by Ada'), 'Ada Lovelace');
  assert.equal(creditOf('Sent through adminium.dev\n'), null);
  assert.equal(nameOf({ name: 'Corner Café' }, 'x'), 'Corner Café');
  assert.equal(nameOf({ name: { key: 'n', fallback: 'Harbour Bakery' } }, 'x'), 'Harbour Bakery');
  assert.equal(nameOf({ name: 'A'.repeat(90) }, 'x').length, 60);
  assert.equal(nameOf({}, 'corner-cafe'), 'corner-cafe');
});

test('the manifest: an add-on in the template category, by Adminium, on the lock\'s floor', () => {
  const m = templateManifest({ slug: 'corner-cafe', name: 'Corner Café', credit: 'Ada', version: '1.0.0', floor: '0.3.95', seeds: true, pictures: false });
  assert.deepEqual(m, {
    kind: 'add-on',
    manifestVersion: 1,
    key: 'template-corner-cafe',
    name: 'Corner Café',
    version: '1.0.0',
    publisher: { id: 'adminium', name: 'Adminium' },
    license: 'MIT',
    description: { key: 'description', fallback: 'Corner Café, a site to start from, by Ada.' },
    categories: ['template'],
    compatibility: { minAdminiumVersion: '0.3.95' },
    addOn: { attaches: [{ app: '*' }], connect: { kind: 'none' }, template: { app: 'app', site: 'site', seeds: 'seeds' } },
  });
});

test('a staged folder: manifest.json made, AUTHORS.txt and the like kept out, package.json for the ledger only', async () => {
  const files = cafeFiles();
  files.set('README.md', Buffer.from('# Corner Café\n'));
  const s = stagePackage({ slug: 'corner-cafe', files, version: '1.0.0', lock });
  assert.equal(s.key, keyOf('corner-cafe'));
  assert.equal(s.manifest.description.fallback, 'Corner Café, a site to start from, by Corner Café sample.');
  assert.deepEqual(s.manifest.addOn.template, { app: 'app', site: 'site', seeds: 'seeds', pictures: 'assets/pictures' });
  assert.deepEqual(s.packageJson, { name: '@adminiumjs/add-on-template-corner-cafe', version: '1.0.0', description: s.manifest.description.fallback, license: 'MIT', private: true });
  for (const kept of KEPT_OUT) assert.equal(s.files.has(kept), false, kept);
  assert.equal(s.files.has('package.json'), false);
  assert.deepEqual(JSON.parse(s.files.get('manifest.json')), s.manifest);
  assert.equal(files.has('manifest.json'), false, 'the folder is left as it is');
  const shape = await shapeCheck(s.files);
  assert.equal(shape.ok, true, shape.problem);
  assert.equal(shape.facts.key, 'template-corner-cafe');
  assert.equal(shape.facts.pictures, 1);
});

test('a folder with its own manifest, or without an app, is refused', () => {
  const withManifest = cafeFiles();
  withManifest.set('manifest.json', Buffer.from('{}'));
  assert.throws(() => stagePackage({ slug: 'corner-cafe', files: withManifest, version: '1.0.0', lock }), /carries none/);
  const noApp = cafeFiles();
  noApp.delete('app/app.json');
  assert.throws(() => stagePackage({ slug: 'corner-cafe', files: noApp, version: '1.0.0', lock }), /no app\/app\.json/);
  assert.throws(() => stagePackage({ slug: 'Corner', files: cafeFiles(), version: '1.0.0', lock }), /not a slug/);
});

test('the shape check refuses what the website refuses', async () => {
  const s = stagePackage({ slug: 'corner-cafe', files: cafeFiles(), version: '1.0.0', lock });
  s.files.set('assets/pictures/logo.svg', Buffer.from('<svg/>'));
  assert.deepEqual(await shapeCheck(s.files), { ok: false, problem: 'picture' });
  assert.equal(LIMITS.pictureBytes, 5 * 1024 * 1024);
});

test('a release is packed the same every time, every path under package/', async () => {
  const s = stagePackage({ slug: 'corner-cafe', files: cafeFiles(), version: '1.0.0', lock });
  const a = packRelease(s.files);
  const b = packRelease(stagePackage({ slug: 'corner-cafe', files: cafeFiles(), version: '1.0.0', lock }).files);
  assert.equal(a.integrity, b.integrity);
  assert.ok(a.bytes.equals(b.bytes));
  assert.equal(a.fileCount, s.files.size);
  const { entries } = await readPackageEntries(a.bytes, { limits: { packageBytes: 1e8, unpackedBytes: 1e8, keptBytes: 1e8, entries: 1000 } });
  assert.ok(entries.every((e) => e.path.startsWith('package/')));
  assert.deepEqual(entries.map((e) => e.path), [...s.files.keys()].sort().map((p) => `package/${p}`));
});

test('the ledger gains one row, never the same version twice', () => {
  const s = stagePackage({ slug: 'corner-cafe', files: cafeFiles(), version: '1.0.0', lock });
  const r = { ...s, ...packRelease(s.files) };
  const next = withRow({ schemaVersion: 1, releases: [] }, r, '2026-12-09T00:00:00.000Z', { shots: ['https://s.example/a.png'] });
  assert.deepEqual(next.releases[0], { name: '@adminiumjs/add-on-template-corner-cafe', key: 'template-corner-cafe', version: '1.0.0', integrity: r.integrity, fileCount: r.fileCount, publishedAt: '2026-12-09T00:00:00.000Z', shots: ['https://s.example/a.png'] });
  assert.throws(() => withRow(next, r, 'x'), /in the ledger already/);
});
