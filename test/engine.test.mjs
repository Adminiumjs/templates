import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { cleanEnv, commandOf, OFFLINE, readFolder, runsLocal, stepOf, writeFiles } from '../scripts/lib/engine.mjs';

test('the local switch runs without the namespace, and is refused on CI', () => {
  assert.equal(runsLocal({}), false);
  assert.equal(runsLocal({ TEMPLATES_LOCAL_RUN: '1' }), true);
  assert.equal(runsLocal({ TEMPLATES_LOCAL_RUN: 'yes' }), false);
  assert.throws(() => runsLocal({ TEMPLATES_LOCAL_RUN: '1', CI: 'true' }), /refused on CI/);
  assert.throws(() => runsLocal({ TEMPLATES_LOCAL_RUN: '1', GITHUB_ACTIONS: 'true' }), /refused on CI/);
  assert.equal(commandOf('/s.mjs', ['a'], {})[0], OFFLINE);
  assert.deepEqual(commandOf('/s.mjs', ['a'], { TEMPLATES_LOCAL_RUN: '1' }), [process.execPath, ['/s.mjs', 'a']]);
});

test('a step gets no token from the run', () => {
  const env = cleanEnv({ PATH: '/bin', GITHUB_TOKEN: 't', R2_SECRET_ACCESS_KEY: 's', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'o', HOME: '/h' }, { ADMINIUM_EXPERIMENTAL_SITES: 'on' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', ADMINIUM_EXPERIMENTAL_SITES: 'on' });
});

test('offline.sh runs in a namespace of its own, and refuses wherever it cannot make one', () => {
  const sh = readFileSync(OFFLINE, 'utf8');
  assert.match(sh, /unshare --net --/);
  assert.match(sh, /ip link set lo up/);
  assert.match(sh, /not running without them" >&2\n {2}exit 3/);
});

test('exit 0 and 2 are answers; anything else is a finding', () => {
  assert.deepEqual(stepOf('check', { code: 2, stdout: '✓\n{"verdict":"changes"}', stderr: '' }), { verdict: 'changes' });
  assert.equal(stepOf('check', { code: 1, stdout: '', stderr: 'x' }).findings[0].code, 'check-failed');
  assert.equal(stepOf('check', { code: 0, stdout: 'no json', stderr: '' }).findings[0].code, 'check-failed');
});

test('files are written inside their folder only, never over another', () => {
  const dir = mkdtempSync(join(tmpdir(), 'templates-write-'));
  writeFiles(join(dir, 'a'), new Map([['x/y.json', Buffer.from('{}')]]));
  assert.deepEqual([...readFolder(join(dir, 'a')).keys()], ['x/y.json']);
  assert.throws(() => writeFiles(join(dir, 'a'), new Map([['../b.json', Buffer.from('')]])), /leaves the folder/);
  assert.throws(() => writeFiles(join(dir, 'a'), new Map([['x/y.json', Buffer.from('')]])), /EEXIST/);
});
