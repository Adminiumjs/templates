/**
 * The strict reader every uploaded package goes through, skins and templates alike, and the clean
 * re-pack the site stores in its place. The judges (`skin-package.mjs`, `template-package.mjs`) say
 * what a package may hold; this says how its bytes are read, so every later step reads a file this
 * code understood the same way:
 *
 *  - a gzip'd tar read as a stream, never held whole: the caps (`limits`) are the caller's;
 *  - every header's checksum verified; ustar names; a pax header may carry exactly one record,
 *    `path`, and nothing else; no `g`, GNU long-name or other headers; the archive must end with
 *    zero blocks, and nothing but zeros may follow them;
 *  - regular files and folders only: no links, devices or fifos (`not-a-file`);
 *  - each file's data is kept in memory up to `keptBytes` in all, unless the caller's `toDisk`
 *    says to stream it to a file instead (a template's pictures and fonts): then it never sits in
 *    memory whole, and `diskBytes` caps those files.
 *
 * The re-pack is deterministic: sorted, `package/` prefix, plain ustar, mode 0644, mtime 0, gzip
 * header zeroed, so the same files always give the same bytes and the same sha512.
 */
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, mkdtempSync, openSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip, gzipSync } from 'node:zlib';

export const BLOCK = 512;
/** How much of one entry is handled at a time while it streams. */
const CHUNK = 64 * 1024;

/** A refusal with the problem's key (`submit.error.<problem>` on the forms). */
export class ShapeError extends Error {
  constructor(problem) {
    super(problem);
    this.problem = problem;
  }
}
export const refuse = (problem) => {
  throw new ShapeError(problem);
};

const cString = (block, from, length) => {
  const slice = block.subarray(from, from + length);
  const end = slice.indexOf(0);
  return new TextDecoder('utf-8', { fatal: true }).decode(end === -1 ? slice : slice.subarray(0, end));
};

/** An octal header number (size, checksum); base-256 and anything else is refused. */
function octal(block, from, length) {
  const raw = cString(block, from, length).replace(/[ ]+$/, '').replace(/^ +/, '');
  if (!/^[0-7]*$/.test(raw)) refuse('not-tar');
  return raw === '' ? 0 : Number.parseInt(raw, 8);
}

function checksumOk(header) {
  const stored = octal(header, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum === stored;
}

/** A pax extended header: exactly one record, `path=<non-empty>`. */
function paxPath(data) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    refuse('not-tar');
  }
  const m = /^(\d+) path=([^\n]+)\n$/.exec(text);
  if (m === null || Number(m[1]) !== new TextEncoder().encode(text).length) refuse('not-tar');
  return m[2];
}

/**
 * A tar read block by block as its bytes arrive. Kept entries are `{ path, type, size, data }`;
 * streamed ones `{ path, type, size, file }` (a path in the reader's own temporary folder).
 */
class TarReader {
  constructor({ limits, toDisk }) {
    this.limits = limits;
    this.toDisk = toDisk;
    this.pending = [];
    this.pendingBytes = 0;
    this.state = 'header';
    this.entry = null;
    this.pax = undefined;
    this.entries = [];
    this.kept = 0;
    this.onDisk = 0;
    this.unpacked = 0;
    this.dir = undefined;
  }

  push(chunk) {
    this.unpacked += chunk.length;
    if (this.unpacked > this.limits.unpackedBytes) refuse('too-large-unpacked');
    if (this.state === 'end') {
      if (!chunk.every((b) => b === 0)) refuse('not-tar');
      return;
    }
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    for (;;) {
      if (this.state === 'end') break;
      const need = this.state === 'header' ? BLOCK : this.state === 'data' ? Math.min(this.entry.left, CHUNK) : this.entry.pad;
      if (need === 0) {
        this.advance();
        continue;
      }
      // Data streams: whatever has arrived of it is handled, up to one chunk.
      const take = this.state === 'data' ? Math.min(need, this.pendingBytes) : need;
      if (take === 0 || this.pendingBytes < take) break;
      this.step(this.take(take));
    }
    if (this.state === 'end' && this.pendingBytes > 0) {
      const rest = this.take(this.pendingBytes);
      if (!rest.every((b) => b === 0)) refuse('not-tar');
    }
  }

  take(n) {
    const all = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    this.pending = rest.length > 0 ? [rest] : [];
    this.pendingBytes = rest.length;
    return out;
  }

  /** Moves past a finished entry's data, then its padding. */
  advance() {
    if (this.state === 'data') {
      this.state = 'pad';
      return;
    }
    this.finishEntry();
  }

  step(bytes) {
    if (this.state === 'data') {
      const e = this.entry;
      if (e.fd !== undefined) writeSync(e.fd, bytes);
      else e.parts.push(Buffer.from(bytes));
      e.left -= bytes.length;
      return;
    }
    if (this.state === 'pad') {
      this.entry.pad = 0;
      return;
    }
    if (bytes.every((b) => b === 0)) {
      if (this.pax !== undefined) refuse('not-tar');
      this.state = 'end';
      return;
    }
    if (!checksumOk(bytes)) refuse('not-tar');
    const size = octal(bytes, 124, 12);
    const flag = bytes[156] === 0 ? '0' : String.fromCharCode(bytes[156]);
    const magic = cString(bytes, 257, 6);
    const name = cString(bytes, 0, 100);
    const prefix = magic === 'ustar' ? cString(bytes, 345, 155) : '';
    if (!['0', '5', 'x'].includes(flag)) refuse(['1', '2', '3', '4', '6', '7'].includes(flag) ? 'not-a-file' : 'not-tar');
    if (flag === 'x' && size > 4096) refuse('not-tar');
    const header = { type: flag, path: prefix === '' ? name : `${prefix}/${name}` };
    if (flag === '5' || size === 0) {
      if (flag === 'x') refuse('not-tar');
      this.add(header, { size: 0, data: Buffer.alloc(0) });
      return;
    }
    if (this.entries.length >= this.limits.entries) refuse('not-tar');
    const path = flag === 'x' ? null : (this.pax ?? header.path);
    const disk = flag !== 'x' && this.toDisk !== undefined && this.toDisk(path, size);
    if (disk) {
      if (this.onDisk + size > this.limits.diskBytes) refuse('too-large-unpacked');
      this.onDisk += size;
      this.dir ??= mkdtempSync(join(tmpdir(), 'adminium-package-'));
      const file = join(this.dir, String(this.entries.length));
      this.entry = { header, size, left: size, pad: (BLOCK - (size % BLOCK)) % BLOCK, file, fd: openSync(file, 'wx', 0o600) };
    } else {
      // Every kept file's data is kept, so one larger than what may be kept is refused before it is read.
      if (flag !== 'x' && this.kept + size > this.limits.keptBytes) refuse('too-large-unpacked');
      this.entry = { header, size, left: size, pad: (BLOCK - (size % BLOCK)) % BLOCK, parts: [] };
    }
    this.state = 'data';
  }

  finishEntry() {
    const { header, size, file, fd, parts } = this.entry;
    this.entry = null;
    this.state = 'header';
    if (fd !== undefined) {
      closeSync(fd);
      this.add(header, { size, file });
      return;
    }
    const data = Buffer.concat(parts);
    if (header.type === 'x') {
      if (this.pax !== undefined) refuse('not-tar');
      this.pax = paxPath(data);
      return;
    }
    this.add(header, { size, data });
  }

  add(header, body) {
    const path = this.pax ?? header.path;
    this.pax = undefined;
    if (this.entries.length >= this.limits.entries) refuse('not-tar');
    if (body.data !== undefined) {
      this.kept += body.data.length;
      if (this.kept > this.limits.keptBytes) refuse('too-large-unpacked');
    }
    this.entries.push({ path, type: header.type, ...body });
  }

  finish() {
    if (this.state !== 'end') refuse('not-tar');
    return this.entries;
  }

  close() {
    if (this.entry?.fd !== undefined) closeSync(this.entry.fd);
  }
}

async function* rawChunks(input, maxBytes) {
  let total = 0;
  let first = true;
  const chunks = input instanceof Uint8Array ? [input] : input;
  for await (const c of chunks) {
    const chunk = c instanceof Uint8Array ? c : new Uint8Array(c);
    if (chunk.length === 0) continue;
    if (first && (chunk[0] !== 0x1f || (chunk.length > 1 && chunk[1] !== 0x8b))) refuse('not-gzip');
    first = false;
    total += chunk.length;
    if (total > maxBytes) refuse('size');
    yield chunk;
  }
  if (first) refuse('size');
}

/**
 * Every entry of a gzip'd tar stream, read strictly. Throws a ShapeError.
 *
 * @param {Uint8Array | AsyncIterable<Uint8Array>} input
 * @param {{ limits: { packageBytes: number, unpackedBytes: number, keptBytes: number, entries: number, diskBytes?: number },
 *           toDisk?: (path: string, size: number) => boolean }} options
 * @returns {Promise<{ entries: Array<{ path: string, type: string, size: number, data?: Buffer, file?: string }>, dir: string | undefined }>}
 *   `dir` holds the streamed files: the caller removes it with {@link removeDir}.
 */
export async function readPackageEntries(input, { limits, toDisk }) {
  const raw = Readable.from(rawChunks(input, limits.packageBytes));
  const gunzip = createGunzip();
  raw.on('error', (err) => gunzip.destroy(err));
  raw.pipe(gunzip);
  const tar = new TarReader({ limits: { diskBytes: 0, ...limits }, toDisk });
  try {
    for await (const chunk of gunzip) tar.push(chunk);
    return { entries: tar.finish(), dir: tar.dir };
  } catch (err) {
    tar.close();
    removeDir(tar.dir);
    if (err instanceof ShapeError) throw err;
    if (err instanceof TypeError) refuse('not-tar');
    refuse('not-gzip');
  } finally {
    raw.destroy();
    gunzip.destroy();
  }
}

/** Removes a reader's temporary folder (nothing when there is none). */
export function removeDir(dir) {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
}

/**
 * An entry's path, checked: no absolute path, no `..`, `.` or empty segment, no control
 * character, no backslash. The `package/` prefix is taken off. Throws `bad-path`.
 */
export function cleanPath(raw) {
  const path = raw.replace(/\/+$/, '');
  if (path === '' || path.startsWith('/') || path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)
    || path.split('/').some((s) => s === '..' || s === '.' || s === '')) refuse('bad-path');
  return path.startsWith('package/') ? path.slice('package/'.length) : path;
}

// ── the clean re-pack ──────────────────────────────────────────────────────────────────────

export function ustarHeader(path, size) {
  const h = Buffer.alloc(BLOCK);
  const bytes = Buffer.from(path, 'utf8');
  let name = path;
  let prefix = '';
  if (bytes.length > 100) {
    const cut = path.lastIndexOf('/', path.length - 1);
    for (let at = path.indexOf('/'); at !== -1 && at <= cut; at = path.indexOf('/', at + 1)) {
      const p = path.slice(0, at);
      const n = path.slice(at + 1);
      if (Buffer.byteLength(p) <= 155 && Buffer.byteLength(n) <= 100) {
        prefix = p;
        name = n;
        break;
      }
    }
    if (prefix === '') throw new Error(`path too long to pack: ${path}`);
  }
  h.write(name, 0, 'utf8');
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('0', 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  h.write(prefix, 345, 'utf8');
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

/** gzip's own header carries mtime and OS bytes; zeroed, so a re-pack is byte for byte stable. */
function stableGzipHeader(gz) {
  gz.writeUInt32LE(0, 4);
  gz[9] = 0xff;
  return gz;
}

/** A deterministic `package/`-prefixed tar.gz of the files (sorted, mtime 0), in memory. */
export function repack(files) {
  const parts = [];
  for (const path of [...files.keys()].sort()) {
    const data = files.get(path);
    parts.push(ustarHeader(`package/${path}`, data.length), data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return new Uint8Array(stableGzipHeader(gzipSync(Buffer.concat(parts), { level: 9 })));
}

/**
 * The same re-pack, written to `out` as it is made: each file is `{ data }` (bytes) or `{ file, size }`
 * (on disk, streamed). Returns its size and sha512. The bytes equal what {@link repack} makes of the
 * same files.
 */
export async function repackToFile(files, out) {
  const paths = [...files.keys()].sort();
  async function* tar() {
    for (const path of paths) {
      const f = files.get(path);
      const size = f.data !== undefined ? f.data.length : f.size;
      yield ustarHeader(`package/${path}`, size);
      if (f.data !== undefined) yield f.data;
      else for await (const chunk of createReadStream(f.file)) yield chunk;
      const pad = (BLOCK - (size % BLOCK)) % BLOCK;
      if (pad > 0) yield Buffer.alloc(pad);
    }
    yield Buffer.alloc(BLOCK * 2);
  }
  // Collected in parts, the gzip header zeroed on its first bytes, then written out.
  const hash = createHash('sha512');
  const fd = openSync(out, 'wx', 0o600);
  let bytes = 0;
  let head = Buffer.alloc(0);
  const write = (buf) => {
    hash.update(buf);
    writeSync(fd, buf);
    bytes += buf.length;
  };
  try {
    await pipeline(Readable.from(tar()), createGzip({ level: 9 }), async (gz) => {
      for await (const chunk of gz) {
        if (head !== null) {
          head = Buffer.concat([head, chunk]);
          if (head.length < 10) continue;
          write(stableGzipHeader(head));
          head = null;
        } else {
          write(Buffer.from(chunk));
        }
      }
      if (head !== null && head.length > 0) write(head);
    });
  } finally {
    closeSync(fd);
  }
  return { bytes, sha512: `sha512-${hash.digest('base64')}` };
}

export const sha512Of = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
