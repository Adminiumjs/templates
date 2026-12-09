import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fromNameStatus, guardFiles } from '../scripts/lib/guard.mjs';

const files = (...names) => names.map((filename) => ({ filename, status: 'added' }));

test('one template folder passes, and names its slug', () => {
  const r = guardFiles(files('templates/corner-cafe/app/app.json', 'templates/corner-cafe/site/site.json'));
  assert.deepEqual(r, { ok: true, slug: 'corner-cafe', problems: [] });
});

test('anything outside the folder, a second folder, or a bad slug fails', () => {
  assert.match(guardFiles(files('templates/corner-cafe/app/app.json', '.github/workflows/review.yml')).problems[0], /outside/);
  assert.match(guardFiles(files('templates/README.md')).problems[0], /outside/);
  const two = guardFiles(files('templates/corner-cafe/app/app.json', 'templates/bakery/app/app.json'));
  assert.equal(two.ok, false);
  assert.equal(two.slug, null);
  assert.match(two.problems.join('\n'), /changes 2: bakery, corner-cafe/);
  assert.match(guardFiles(files('templates/Corner_Cafe/app/app.json')).problems[0], /not a slug/);
  assert.match(guardFiles(files(`templates/${'a'.repeat(41)}/app/app.json`)).problems[0], /not a slug/);
  assert.match(guardFiles(files('templates/corner-cafe/.hidden/x.json')).problems[0], /hidden/);
  assert.match(guardFiles([]).problems[0], /no file/);
});

test('a folder never carries its own manifest.json or package.json', () => {
  assert.match(guardFiles(files('templates/corner-cafe/manifest.json')).problems[0], /carries no manifest\.json/);
  assert.match(guardFiles(files('templates/corner-cafe/package.json')).problems[0], /carries no package\.json/);
  assert.equal(guardFiles(files('templates/corner-cafe/app/manifest.json')).problems.some((p) => /carries no/.test(p)), false, 'only at the folder top');
});

test("a rename out of another author's folder counts both paths", () => {
  const r = guardFiles([{ filename: 'templates/mine/app/app.json', previous_filename: 'templates/theirs/app/app.json', status: 'renamed' }]);
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /mine, theirs/);
});

test('git name-status lines read like the API', () => {
  assert.deepEqual(fromNameStatus('A\ttemplates/a/app/app.json\nR100\told.txt\tnew.txt\n'), [
    { filename: 'templates/a/app/app.json', status: 'A' },
    { filename: 'new.txt', previous_filename: 'old.txt', status: 'renamed' },
  ]);
});
