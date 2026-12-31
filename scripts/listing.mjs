// Makes one template folder's listing pictures (scripts/lib/listing.mjs). Prints `{ listing }` as
// JSON. Run offline, as a step, as scripts/shoot.mjs is.
//   node scripts/listing.mjs <template folder> --out <dir>
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { shootListing } from './lib/listing.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' } } });
const dir = values.out ?? 'out/listing';
mkdirSync(dir, { recursive: true });
shootListing({ folder: positionals[0] ?? '.', dir }).then(
  (r) => console.log(JSON.stringify(r, null, 2)),
  (err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  },
);
