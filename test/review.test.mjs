import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { reviewFiles } from '../scripts/review.mjs';
import { cafeFiles, fakeRuns } from './helpers.mjs';

const dirs = () => {
  const d = mkdtempSync(join(tmpdir(), 'templates-review-'));
  return { work: join(d, 'work'), out: join(d, 'out') };
};

test('a folder is staged as its package, then re-encoded, checked and shot offline', async () => {
  const runs = fakeRuns();
  const { work, out } = dirs();
  const r = await reviewFiles(cafeFiles(), { slug: 'corner-cafe', work, out, runs, fetchBytes: async () => assert.fail('no fonts') });
  assert.deepEqual(runs.calls.map(([step]) => step), ['reencode', 'check', 'shoot']);
  const staged = runs.calls[0][1];
  const manifest = JSON.parse(readFileSync(join(staged, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, '0.0.0');
  assert.equal(manifest.key, 'template-corner-cafe');
  assert.equal(existsSync(join(staged, 'AUTHORS.txt')), false, 'kept out of the package');
  assert.equal(r.verdict, 'pass');
  assert.deepEqual(r.template, { key: 'template-corner-cafe', name: 'Corner Café', version: '0.0.0' });
  assert.deepEqual(r.pictures, { count: 1, changed: 1 });
  assert.deepEqual(r.shots, ['home-desktop-light.png']);
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')), r);
});

test('a folder the shape check refuses is reported, never handed to the engine', async () => {
  const files = cafeFiles();
  files.set('assets/pictures/logo.svg', Buffer.from('<svg/>'));
  const runs = fakeRuns();
  const r = await reviewFiles(files, { slug: 'corner-cafe', ...dirs(), runs });
  assert.deepEqual(runs.calls, []);
  assert.equal(r.verdict, 'changes');
  assert.equal(r.findings[0].code, 'shape');
  assert.match(r.findings[0].words, /picture/);
});

test('a folder with its own manifest is reported', async () => {
  const files = cafeFiles();
  files.set('manifest.json', Buffer.from('{}'));
  const r = await reviewFiles(files, { slug: 'corner-cafe', ...dirs(), runs: fakeRuns() });
  assert.equal(r.findings[0].code, 'folder');
});

test("the engine's and the shots' findings decide the verdict", async () => {
  const runs = fakeRuns({ shoot: { findings: [{ level: 'must-fix', code: 'axe', where: 'home [desktop light]', words: 'color-contrast (serious)' }] } });
  const r = await reviewFiles(cafeFiles(), { slug: 'corner-cafe', ...dirs(), runs });
  assert.equal(r.verdict, 'changes');
  assert.equal(r.findings[0].code, 'axe');
});

test('a step that stops is a finding, not a crash', async () => {
  const runs = { ...fakeRuns(), check: async () => ({ code: 1, stdout: '', stderr: 'boom' }) };
  const r = await reviewFiles(cafeFiles(), { slug: 'corner-cafe', ...dirs(), runs });
  assert.equal(r.findings[0].code, 'check-failed');
  assert.match(r.findings[0].words, /exit 1\): boom/);
});
