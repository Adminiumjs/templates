// Small builders for the tests: a gzipped ustar archive, a fake fetch, the café fixture's files and
// fake offline steps.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { readFolder } from '../scripts/lib/engine.mjs';

function header(name, size) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write('0', 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

/** A .tgz of `{ path: Buffer|string }`. */
export function tgz(entries) {
  const parts = [];
  for (const [name, body] of Object.entries(entries)) {
    const data = Buffer.from(body);
    parts.push(header(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

/** fetchBytes(url, max) over a table of url → bytes; a missing url answers like a 404. */
export const bytesFrom = (table, seen = []) => async (url, max) => {
  seen.push(url);
  if (!(url in table)) throw new Error(`${url} answered HTTP 404`);
  const b = Buffer.from(table[url]);
  if (b.length > max) throw new Error(`${url} is over ${max} bytes`);
  return b;
};

export const FIXTURE = new URL('./fixtures/corner-cafe', import.meta.url).pathname;

/** The café fixture folder's files, as a template folder in this repository holds them. */
export const cafeFiles = () => readFolder(FIXTURE);

const answer = (value, code = 0) => ({ code, stdout: `✓ done\n${JSON.stringify(value)}`, stderr: '' });

/**
 * Offline steps that run nothing: the re-encoder marks each picture's bytes changed (an extra byte),
 * the check answers `check`, the shoot writes one PNG. `calls` records what ran.
 */
export function fakeRuns({ check = { verdict: 'pass', findings: [], languages: ['en'], incomplete: [] }, shoot = { findings: [] }, calls = [] } = {}) {
  return {
    calls,
    reencode: async (dir) => {
      calls.push(['reencode', dir]);
      const files = readFolder(dir);
      const changed = [];
      for (const [path, bytes] of files) {
        if (!/\.(png|jpe?g|webp|gif)$/.test(path)) continue;
        writeFileSync(join(dir, path), Buffer.concat([bytes, Buffer.from([0])]));
        changed.push(path);
      }
      return answer({ count: changed.length, changed, findings: [] });
    },
    check: async (dir) => {
      calls.push(['check', dir]);
      return answer(check, check.verdict === 'pass' ? 0 : 2);
    },
    shoot: async (dir, shots) => {
      calls.push(['shoot', dir, shots]);
      writeFileSync(join(shots, 'home-desktop-light.png'), 'png');
      return answer({ shots: ['home-desktop-light.png'], ...shoot });
    },
  };
}
