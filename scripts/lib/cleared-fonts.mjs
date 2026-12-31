// Fonts a maintainer cleared by hand. A font whose maker publishes no static woff2 has no upstream
// file to equal, so upstream.mjs finds it different. A maintainer compares such a file with its
// upstream source and lists its sha256 in fonts-cleared.json; those exact bytes, with that exact
// source, then pass.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** The list: `{ file, sha256, source, checked, how }`. */
export const clearedFonts = (path = new URL('../../fonts-cleared.json', import.meta.url)) => JSON.parse(readFileSync(path, 'utf8')).fonts;

/** `compareFonts`' findings, with each cleared font passed. `files` holds the package's paths. */
export function withCleared(compared, files, cleared = clearedFonts()) {
  return compared.map((c) => {
    if (c.same === true || c.source === null) return c;
    const sha256 = createHash('sha256').update(files.get(c.file)).digest('hex');
    const ok = cleared.find((f) => f.sha256 === sha256 && f.source === c.source);
    return ok === undefined ? c : { ...c, same: true, why: `cleared by a maintainer on ${ok.checked} (fonts-cleared.json)` };
  });
}
