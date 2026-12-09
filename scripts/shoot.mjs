// Shoots one template folder: its preview, every page in three sizes, light and dark, axe on each.
// Prints `{ shots, findings }` as JSON. Run offline, as a step: the preview and the browser share
// this process's network namespace.
//   node scripts/shoot.mjs <template folder> --shots <dir> [--port <n>]
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { shoot } from './lib/shoot.mjs';

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { shots: { type: 'string' }, port: { type: 'string' } } });
  const shotsDir = values.shots ?? 'out/shots';
  mkdirSync(shotsDir, { recursive: true });
  const port = values.port === undefined ? undefined : Number(values.port);
  shoot({ folder: positionals[0] ?? '.', shotsDir, port }).then(
    (r) => console.log(JSON.stringify(r, null, 2)),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
