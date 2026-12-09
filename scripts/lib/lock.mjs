// templates.lock.json: what the review and the check run on. A template needs no app package, so
// the lock pins the engine alone, twice: its npm package by sha512 (engine/package-lock.json,
// installed with `npm ci`) and the release tag's commit, for the record.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const LOCK_FORMAT = 'adminium-templates-lock/1';
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA512_RE = /^sha512-[A-Za-z0-9+/]{86}==$/;

export function readLock(path) {
  return checkLock(JSON.parse(readFileSync(path, 'utf8')));
}

/** The lock, or throws what is wrong with it. */
export function checkLock(lock) {
  if (lock?.format !== LOCK_FORMAT) throw new Error(`templates.lock.json: format is not ${LOCK_FORMAT}`);
  const e = lock.engine;
  if (e?.package !== '@adminiumjs/adminium' || !VERSION_RE.test(e.version ?? '') || !/^[0-9a-f]{40}$/.test(e.commit ?? '') || !SHA512_RE.test(e.integrity ?? '')) {
    throw new Error('templates.lock.json: the engine needs package, version, a 40-hex commit and its sha512');
  }
  const extra = Object.keys(lock).filter((k) => !['format', 'note', 'engine'].includes(k));
  if (extra.length > 0) throw new Error(`templates.lock.json: pins only the engine, not ${extra.join(', ')}`);
  return lock;
}

/** The engine's pin in engine/package-lock.json must be the lock's. */
export function checkEngineLock(lock, packageLock) {
  const pinned = packageLock?.packages?.['node_modules/@adminiumjs/adminium'];
  if (pinned?.version !== lock.engine.version || pinned?.integrity !== lock.engine.integrity) {
    throw new Error('engine/package-lock.json pins another @adminiumjs/adminium than templates.lock.json');
  }
}

/** The lowest Adminium a release made on this engine may claim: its version without a pre-release tail. */
export const floorOf = (lock) => lock.engine.version.replace(/-.*$/, '');

export const sha512Of = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
