// Refreshes templates.lock.json from engine/package-lock.json: the engine's version and sha512, and
// the commit its release tag names. A person runs it, reads the diff and commits it; the review and
// the check never change their own lock.
//
//   npm install --prefix engine --save-exact --ignore-scripts @adminiumjs/adminium@<version>
//   node scripts/update-lock.mjs --engine-commit <the release tag's 40-hex commit>
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { checkEngineLock, checkLock } from './lib/lock.mjs';

/** The new lock from the old one and the engine's package lock. */
export function refreshed(lock, packageLock, engineCommit) {
  const pinned = packageLock.packages['node_modules/@adminiumjs/adminium'];
  if (engineCommit === undefined && pinned.version !== lock.engine.version) throw new Error('the engine changed: pass --engine-commit <its release commit>');
  const next = { ...lock, engine: { ...lock.engine, version: pinned.version, integrity: pinned.integrity, commit: engineCommit ?? lock.engine.commit } };
  checkLock(next);
  checkEngineLock(next, packageLock);
  return next;
}

export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { 'engine-commit': { type: 'string' } } });
  const lock = JSON.parse(readFileSync('templates.lock.json', 'utf8'));
  const packageLock = JSON.parse(readFileSync('engine/package-lock.json', 'utf8'));
  const next = refreshed(lock, packageLock, values['engine-commit']);
  writeFileSync('templates.lock.json', `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const l = main();
    console.log(`✓ engine ${l.engine.version} (${l.engine.commit.slice(0, 12)})`);
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }
}
