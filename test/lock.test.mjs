import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { checkEngineLock, checkLock, floorOf, readLock } from '../scripts/lib/lock.mjs';
import { refreshed } from '../scripts/update-lock.mjs';

const lock = () => JSON.parse(readFileSync('templates.lock.json', 'utf8'));
const packageLock = () => JSON.parse(readFileSync('engine/package-lock.json', 'utf8'));

test('the lock pins engine 0.4.19, by the v0.4.19 commit and its npm sha512, and nothing else', () => {
  const l = readLock('templates.lock.json');
  assert.equal(l.engine.version, '0.4.19');
  assert.equal(l.engine.commit, '33800e94d5efacbeb30cd8a35e28520cf8c05100');
  assert.equal(l.engine.integrity, 'sha512-iupKF8CtOOCHVple7Rzfbzkp58NzBunzy+2QT6dTusMDbw1C0HhZRK6NkS/upqj53tLnnvpSPIVR3BUhsfC7Zw==');
  assert.deepEqual(Object.keys(l).sort(), ['engine', 'format', 'note']);
  checkEngineLock(l, packageLock());
  assert.equal(floorOf(l), '0.4.19');
  assert.equal(floorOf({ engine: { version: '0.3.96-rc.1' } }), '0.3.96');
});

test('engine/package.json pins every package it names exactly', () => {
  const pkg = JSON.parse(readFileSync('engine/package.json', 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@adminiumjs/adminium', 'axe-core', 'playwright', 'sharp']);
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, name);
    assert.equal(packageLock().packages[`node_modules/${name}`].version, version, name);
  }
});

test('a lock with a bad pin, or an app pinned, is refused', () => {
  const bad = (edit) => {
    const l = lock();
    edit(l);
    return () => checkLock(l);
  };
  assert.throws(bad((l) => (l.format = 'adminium-skins-lock/1')), /format/);
  assert.throws(bad((l) => (l.engine.commit = 'main')), /40-hex commit/);
  assert.throws(bad((l) => (l.engine.integrity = 'sha1-x')), /sha512/);
  assert.throws(bad((l) => (l.apps = {})), /pins only the engine/);
  assert.throws(() => checkEngineLock({ engine: { version: '9.9.9', integrity: 'x' } }, packageLock()), /another @adminiumjs\/adminium/);
});

test('a refresh takes the engine from its package lock, and asks for the commit when it moves', () => {
  const pl = packageLock();
  assert.deepEqual(refreshed(lock(), pl), lock());
  const moved = structuredClone(pl);
  moved.packages['node_modules/@adminiumjs/adminium'].version = '0.3.96';
  assert.throws(() => refreshed(lock(), moved), /--engine-commit/);
  assert.equal(refreshed(lock(), moved, 'a'.repeat(40)).engine.version, '0.3.96');
});
