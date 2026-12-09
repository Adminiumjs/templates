// Re-encodes every picture of one template folder in place (scripts/lib/reencode.mjs), then prints
// what it did as JSON: `{ count, changed, findings }`. Run offline, as a step.
//   node scripts/reencode.mjs <template folder>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { readFolder } from './lib/engine.mjs';
import { reencodeFiles } from './lib/reencode.mjs';

export async function reencodeFolder(folder) {
  const before = readFolder(folder);
  const { files, count, changed, findings } = await reencodeFiles(before);
  for (const [path, bytes] of files) if (bytes !== before.get(path)) writeFileSync(join(folder, ...path.split('/')), bytes);
  return { count, changed, findings };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  reencodeFolder(process.argv[2] ?? '.').then(
    (r) => console.log(JSON.stringify(r, null, 2)),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
