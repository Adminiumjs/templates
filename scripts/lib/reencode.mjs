// The picture re-encoder, shared word for word by Adminiumjs/templates and Adminiumjs/templates-check.
//
// Every picture a template carries (under seeds/ and assets/pictures/) is decoded and encoded again
// with sharp, on a GitHub runner, inside the offline network namespace; never on the website's
// server. What comes out is a picture the browser draws from pixels this code made, with nothing a
// camera or an editor wrote beside them:
//
//   - the same format out as in: PNG lossless, JPEG at quality 90 (mozjpeg off), WebP at quality
//     90, GIF with every frame kept; a JPEG is turned upright first, since its orientation tag goes;
//   - all metadata dropped (sharp keeps none unless asked);
//   - more than 8192 pixels on a side, or more than 500 frames, is refused before it is decoded;
//   - the result is at most 5 MiB, else the picture must be fixed;
//   - a picture that does not decode must be fixed (`picture-unreadable`).
//
// Then every 64-hex sha256 of an old picture written in a seeds/*.json file is replaced by the new
// picture's, as the engine's own `stripPictures` does at pack, so a sample row still names its file.
// The same input always gives the same bytes (sharp and libvips are pinned in engine/).
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_SIDE = 8192;
export const MAX_FRAMES = 500;
export const MAX_BYTES = 5 * 1024 * 1024;
const PICTURE_RE = /\.(png|jpe?g|webp|gif)$/i;
const HASH_RE = /\b[a-f0-9]{64}\b/g;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** sharp from the pinned engine folder, loaded only when a picture is re-encoded. */
export function loadSharp(root = ROOT) {
  return createRequire(join(root, 'engine', 'package.json'))('sharp');
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Whether a package path is one of a template's pictures. */
export const isPicture = (path) => (path.startsWith('seeds/') || path.startsWith('assets/pictures/')) && PICTURE_RE.test(path);

/** A picture's type by its first bytes: png, jpeg, webp, gif, or null. */
export function typeOf(bytes) {
  const b = Buffer.from(bytes);
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  return null;
}

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * One picture, encoded again: `{ bytes }`, or `{ finding }` saying why it must be fixed.
 * @param {Buffer} bytes
 * @param {string} where its path, for the finding
 */
export async function reencodeOne(bytes, where, sharp = loadSharp()) {
  const type = typeOf(bytes);
  const unreadable = (why) => ({ finding: { level: 'must-fix', code: 'picture-unreadable', where, words: `can't be read as a picture: ${why}` } });
  if (type === null) return unreadable('it is not a PNG, JPEG, WebP or GIF by its bytes');
  const animated = type === 'gif' || type === 'webp';
  let meta;
  try {
    meta = await sharp(bytes, { animated, limitInputPixels: false, failOn: 'error' }).metadata();
  } catch (err) {
    return unreadable(String(err?.message ?? err).split('\n')[0].slice(0, 200));
  }
  const frames = meta.pages ?? 1;
  const width = meta.width ?? 0;
  const height = meta.pageHeight ?? (frames > 1 ? Math.round((meta.height ?? 0) / frames) : meta.height ?? 0);
  if (width < 1 || height < 1) return unreadable('it has no size');
  if (width > MAX_SIDE || height > MAX_SIDE) {
    return { finding: { level: 'must-fix', code: 'picture-dimensions', where, words: `is ${width}×${height} pixels; a template's picture is at most ${MAX_SIDE} on a side` } };
  }
  if (frames > MAX_FRAMES) return { finding: { level: 'must-fix', code: 'picture-frames', where, words: `has ${frames} frames; a template's picture has at most ${MAX_FRAMES}` } };
  let out;
  try {
    let image = sharp(bytes, { animated, limitInputPixels: width * height * frames, failOn: 'error' });
    if (type === 'jpeg') image = image.rotate();
    if (type === 'png') image = image.png({ compressionLevel: 9, adaptiveFiltering: false, palette: false });
    else if (type === 'jpeg') image = image.jpeg({ quality: 90, mozjpeg: false });
    else if (type === 'webp') image = image.webp({ quality: 90 });
    else image = image.gif();
    out = await image.toBuffer();
  } catch (err) {
    return unreadable(String(err?.message ?? err).split('\n')[0].slice(0, 200));
  }
  if (out.length > MAX_BYTES) return { finding: { level: 'must-fix', code: 'picture-too-large', where, words: `is ${mb(out.length)} once encoded again; a template's picture may be ${mb(MAX_BYTES)}` } };
  return { bytes: out };
}

/**
 * Every picture of a package's files (a Map of path → bytes, `manifest.json` included or not),
 * encoded again. Returns the new files, the pictures it changed, how many there are, and the
 * findings. A picture that must be fixed is left as it was.
 */
export async function reencodeFiles(files, { sharp = loadSharp() } = {}) {
  const next = new Map(files);
  const moved = new Map();
  const changed = [];
  const findings = [];
  let count = 0;
  for (const path of [...files.keys()].sort()) {
    if (!isPicture(path)) continue;
    count += 1;
    const old = Buffer.from(files.get(path));
    const got = await reencodeOne(old, path, sharp);
    if (got.finding !== undefined) {
      findings.push(got.finding);
      continue;
    }
    if (got.bytes.equals(old)) continue;
    next.set(path, got.bytes);
    moved.set(sha256(old), sha256(got.bytes));
    changed.push(path);
  }
  if (moved.size > 0) {
    for (const [path, bytes] of next) {
      if (!path.startsWith('seeds/') || !path.endsWith('.json')) continue;
      const text = Buffer.from(bytes).toString('utf8');
      const swapped = text.replace(HASH_RE, (hash) => moved.get(hash) ?? hash);
      if (swapped !== text) next.set(path, Buffer.from(swapped, 'utf8'));
    }
  }
  return { files: next, count, changed, findings };
}
