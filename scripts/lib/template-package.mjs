/**
 * The shape check of an uploaded template package. It runs on the upload before anything is
 * stored, and again in the accept script. It is NOT the template review (the engine's
 * `reviewTemplate`, `adminium template check --catalog`), which judges the template itself and runs
 * in the private check workflow. This only makes sure the file is a template package laid out as
 * the engine packs one, and nothing else, so the file every later step reads is one this code
 * understood the same way:
 *
 *  - read by the shared strict reader (package-reader.mjs) with a template's own caps: at most
 *    20 MB packed, 600 entries, 8 MB of JSON and text kept in memory. Pictures and fonts are
 *    streamed to a temporary folder and never held whole (24 MB of them at most), so a template's
 *    pictures never raise what a skin may keep;
 *  - only the four folders a template package has, each with the files it may hold:
 *      app/              app.json, the part files a template may carry, tables/*.json, pages/*.json
 *      site/             site.json and fonts/ (WOFF2 faces and their licence texts)
 *      seeds/            sample rows (JSON) and the pictures they add
 *      assets/pictures/  spots.json, CREDITS.json and the pictures
 *    plus `manifest.json` and a README, LICENSE or AUTHORS.txt. Roles, the deployment's parts and
 *    anything named like code (hooks, actions, a build, built screens) are refused whole, wherever
 *    they sit; so is the site's published copy;
 *  - pictures by their first bytes, PNG, JPEG, WebP or GIF only (never SVG), each at most 5 MiB
 *    and 16 MiB in all; fonts WOFF2 by their first bytes;
 *  - every JSON file parses; `manifest.json` is an add-on with key `template-<slug>`, an exact
 *    version, category `template` and the `template` block naming the four folders as they are.
 *
 * What it returns is a **clean re-pack** of the checked entries (sorted, `package/` prefix, plain
 * ustar, mtime 0), written to a temporary file: that, not the upload, is what the site stores and
 * what the check workflow, the reviewer and the accept script read; its sha512 is the
 * submission's. The picture re-encoding happens in the check workflow, never here: the site never
 * decodes a picture.
 *
 * The rules mirror the engine's template review at 0.3.95 (`apps/server/src/templates/review.ts`:
 * the folders, ALLOWED_PARTS, REFUSED_PARTS, CODE_NAMES, the picture caps); the review is the
 * authority, this is the door.
 */
import { closeSync, mkdtempSync, openSync, readFileSync, readSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ShapeError, cleanPath, readPackageEntries, refuse, removeDir, repackToFile, sha512Of } from './package-reader.mjs';

export { ShapeError, sha512Of };

export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
export const LIMITS = Object.freeze({
  packageBytes: MAX_PACKAGE_BYTES,
  unpackedBytes: 64 * 1024 * 1024,
  keptBytes: 8 * 1024 * 1024,
  diskBytes: 24 * 1024 * 1024,
  entries: 600,
  pictureBytes: 5 * 1024 * 1024,
  picturesBytes: 16 * 1024 * 1024,
  fontBytes: 2 * 1024 * 1024,
  jsonBytes: 2 * 1024 * 1024,
  textBytes: 64 * 1024,
});

export const TEMPLATE_KEY_RE = /^template-[a-z0-9][a-z0-9-]{0,69}$/;
const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** The app's part files a template may carry (the review's ALLOWED_PARTS). */
const APP_PARTS = new Set(['app.json', 'settings.json', 'option-lists.json', 'sample.json', 'access.json', 'add-ons.json', 'legal.json', 'automations.json', 'emails.json']);
/** Parts refused whole (the review's REFUSED_PARTS). */
const REFUSED_PARTS = new Set(['roles.json', 'instance.json', 'staff-accounts.json', 'people.json', 'person-import.json', 'shipping.json', 'saved.json', 'record-classes.json', 'documents.json']);
/** Names that are code, wherever they sit (the review's CODE_NAMES), and the site's published copy. */
const CODE_NAMES = new Set(['hooks', 'actions', 'build.json', 'customer', 'staff', 'mobile', 'source', 'src', 'server', 'client', '.published', 'node_modules']);
const EXTRA_FILES = new Set(['README.md', 'LICENSE', 'LICENSE.md', 'AUTHORS.txt']);
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}(?:\.[A-Za-z0-9_-]{1,16})*$/;
const PICTURE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const NOT_A_PICTURE_RE = /\.(svg|svgz|avif|bmp|ico|tiff?|heic|heif|jxl|pdf|html?|js|mjs)$/i;
const FONT_EXT_RE = /\.woff2$/i;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Where a file sits, and what it is: 'json' | 'text' | 'picture' | 'font'; refuses anything else. */
export function placeOf(path) {
  const segments = path.split('/');
  if (segments.some((s) => CODE_NAMES.has(s))) refuse('code');
  if (segments.some((s) => !NAME_RE.test(s))) refuse('bad-path');
  if (segments.length === 1) {
    if (path === 'manifest.json') return 'json';
    if (EXTRA_FILES.has(path)) return 'text';
    if (REFUSED_PARTS.has(path) || APP_PARTS.has(path)) refuse('refused-part');
    refuse('file-type');
  }
  const [top, ...rest] = segments;
  const name = rest.at(-1);
  if (NOT_A_PICTURE_RE.test(name)) refuse('picture');
  switch (top) {
    case 'app':
      if (rest.length === 1) {
        if (REFUSED_PARTS.has(name)) refuse('refused-part');
        if (APP_PARTS.has(name)) return 'json';
        refuse('refused-part');
      }
      if (rest.length === 2 && (rest[0] === 'tables' || rest[0] === 'pages') && name.endsWith('.json')) return 'json';
      refuse('refused-part');
      break;
    case 'site':
      if (rest.length === 1 && name === 'site.json') return 'json';
      if (rest.length === 2 && rest[0] === 'fonts') {
        if (FONT_EXT_RE.test(name)) return 'font';
        if (name.endsWith('.txt') || name.endsWith('.md')) return 'text';
      }
      refuse('file-type');
      break;
    case 'seeds':
      if (rest.length <= 3 && name.endsWith('.json')) return 'json';
      if (rest.length <= 3 && PICTURE_EXT_RE.test(name)) return 'picture';
      refuse('file-type');
      break;
    case 'assets':
      if (rest[0] !== 'pictures' || rest.length < 2 || rest.length > 4) refuse('file-type');
      if (rest.length === 2 && (name === 'spots.json' || name === 'CREDITS.json')) return 'json';
      if (PICTURE_EXT_RE.test(name)) return 'picture';
      refuse('file-type');
      break;
    default:
      refuse('file-type');
  }
  return refuse('file-type');
}

const sniffLength = 16;
function headOf(entry) {
  if (entry.data !== undefined) return entry.data.subarray(0, sniffLength);
  const buf = Buffer.alloc(sniffLength);
  const fd = openSync(entry.file, 'r');
  try {
    return buf.subarray(0, readSync(fd, buf, 0, sniffLength, 0));
  } finally {
    closeSync(fd);
  }
}

/** A picture's type by its first bytes: one of the four a template takes, or null. */
export function pictureType(head) {
  const b = Buffer.from(head);
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'gif';
  return null;
}

const extensionType = (name) => {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return ext === 'jpg' ? 'jpeg' : ext;
};

function parseJson(data) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    return undefined;
  }
}

/** The manifest: an add-on, key `template-<slug>`, an exact version, category `template`, the four folders. */
function judgeManifest(manifest) {
  if (!isObject(manifest)) refuse('manifest');
  if ((manifest.kind ?? 'app') !== 'add-on') refuse('manifest');
  if (typeof manifest.key !== 'string' || !TEMPLATE_KEY_RE.test(manifest.key)) refuse('manifest');
  if (typeof manifest.version !== 'string' || !VERSION_RE.test(manifest.version)) refuse('manifest');
  if (!Array.isArray(manifest.categories) || !manifest.categories.includes('template')) refuse('manifest');
  const addOn = manifest.addOn;
  if (!isObject(addOn) || !isObject(addOn.template)) refuse('manifest');
  for (const k of Object.keys(addOn)) if (!['attaches', 'connect', 'template'].includes(k)) refuse('manifest');
  const t = addOn.template;
  const want = { app: 'app', site: 'site', seeds: 'seeds', pictures: 'assets/pictures' };
  for (const [k, v] of Object.entries(t)) if (want[k] !== v) refuse('manifest');
  if (t.app !== 'app' || t.site !== 'site') refuse('manifest');
  return t;
}

/** The files of a package, judged: a Map of path → entry (`{ data }` or `{ file, size }`). */
function judgeFiles(entries) {
  const files = new Map();
  const lower = new Set();
  let picturesBytes = 0;
  let pictures = 0;
  for (const e of entries) {
    const path = cleanPath(e.path);
    if (e.type === '5') continue;
    const kind = placeOf(path);
    const size = e.data !== undefined ? e.data.length : e.size;
    if (kind === 'json' && size > LIMITS.jsonBytes) refuse('file-size');
    if (kind === 'text' && size > LIMITS.textBytes) refuse('file-size');
    if (kind === 'font') {
      if (size > LIMITS.fontBytes) refuse('file-size');
      if (headOf(e).subarray(0, 4).toString('latin1') !== 'wOF2') refuse('file-type');
    }
    if (kind === 'picture') {
      const type = pictureType(headOf(e));
      if (type === null || type !== extensionType(path)) refuse('picture');
      if (size > LIMITS.pictureBytes) refuse('picture-size');
      picturesBytes += size;
      pictures += 1;
      if (picturesBytes > LIMITS.picturesBytes) refuse('picture-size');
    }
    if ((kind === 'json' || kind === 'text') && e.data === undefined) refuse('file-type');
    if (kind === 'json' && parseJson(e.data) === undefined) refuse('json');
    const folded = path.toLowerCase();
    if (lower.has(folded)) refuse('bad-path');
    lower.add(folded);
    files.set(path, e.data !== undefined ? { data: e.data, size } : { file: e.file, size });
  }
  if (!files.has('manifest.json')) refuse('no-manifest');
  if (!files.has('app/app.json')) refuse('no-app');
  if (!files.has('site/site.json')) refuse('no-site');
  return { files, pictures, picturesBytes };
}

const text = (v, max) => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null);
/** A manifest's name: a plain string, or an i18n message's fallback. */
const nameOf = (v) => text(v, 120) ?? (isObject(v) ? text(v.fallback, 120) : null);

/**
 * Checks a package (bytes, or a stream of chunks such as `File.stream()`), and writes its clean
 * re-pack into a temporary folder. Call `dispose()` when done with `repackFile` and `files`.
 *
 * @returns {Promise<{ ok: false, problem: string } | { ok: true, facts: object, repackFile: string,
 *   files: Map<string, { data?: Buffer, file?: string, size: number }>, manifest: object, app: object,
 *   dispose: () => void }>}
 */
export async function checkTemplatePackage(input) {
  let dir;
  try {
    const read = await readPackageEntries(input, { limits: LIMITS, toDisk: (path) => /\.(png|jpe?g|webp|gif|woff2)$/i.test(path ?? '') });
    dir = read.dir ?? mkdtempSync(join(tmpdir(), 'adminium-package-'));
    const { files, pictures, picturesBytes } = judgeFiles(read.entries);
    const manifest = parseJson(files.get('manifest.json').data);
    const block = judgeManifest(manifest);
    const app = parseJson(files.get('app/app.json').data);
    if (!isObject(app)) refuse('no-app');
    const site = parseJson(files.get('site/site.json').data);
    if (!isObject(site)) refuse('no-site');
    if (block.seeds === undefined && [...files.keys()].some((p) => p.startsWith('seeds/'))) refuse('manifest');
    if (block.pictures === undefined && [...files.keys()].some((p) => p.startsWith('assets/'))) refuse('manifest');
    const repackFile = join(dir, 'clean.tgz');
    const { bytes, sha512 } = await repackToFile(files, repackFile);
    const held = dir;
    dir = undefined;
    return {
      ok: true,
      manifest,
      app,
      files,
      repackFile,
      dispose: () => removeDir(held),
      facts: {
        key: manifest.key,
        version: manifest.version,
        name: nameOf(manifest.name) ?? nameOf(app.name),
        appKey: typeof app.key === 'string' ? app.key : null,
        files: [...files.keys()].sort(),
        pictures,
        picturesBytes,
        bytes,
        sha512,
      },
    };
  } catch (err) {
    if (err instanceof ShapeError) return { ok: false, problem: err.problem };
    throw err;
  } finally {
    removeDir(dir);
  }
}

/** The bytes of one checked file (kept or on disk). */
export function bytesOf(entry) {
  return entry.data !== undefined ? entry.data : readFileSync(entry.file);
}
