// Writes test/fixtures/shared.json: the sha256 of each file this repository shares, word for word,
// with Adminiumjs/templates-check (the other repository's test reads the same list). Run it after
// changing one of them, then copy the file and the list to the other repository.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

export const SHARED = [
  'engine/package.json',
  'engine/package-lock.json',
  'scripts/lib/engine.mjs',
  'scripts/lib/lock.mjs',
  'scripts/lib/package-reader.mjs',
  'scripts/lib/reencode.mjs',
  'scripts/lib/report.mjs',
  'scripts/lib/shoot.mjs',
  'scripts/lib/site-front.mjs',
  'scripts/lib/template-package.mjs',
  'scripts/lib/upstream.mjs',
  'scripts/offline.sh',
  'scripts/reencode.mjs',
  'scripts/shoot.mjs',
  'scripts/update-lock.mjs',
  'scripts/verify-lock.mjs',
];

const pins = Object.fromEntries(SHARED.map((p) => [p, createHash('sha256').update(readFileSync(p)).digest('hex')]));
writeFileSync('test/fixtures/shared.json', `${JSON.stringify(pins, null, 2)}\n`);
console.log(`✓ ${SHARED.length} shared files pinned`);
