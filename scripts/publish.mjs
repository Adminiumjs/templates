// Publishing on merge. For each template folder the push changed, and each folder the ledger has no
// release of yet:
//
//  1. it is staged as its package (scripts/lib/release.mjs): manifest.json made, the next version;
//  2. the website's shape check passes, its fonts match upstream (outside), then offline its
//     pictures are re-encoded (the release carries the re-encoded copies) and
//     `adminium template check --catalog` must pass;
//  3. it is packed with the website's deterministic re-pack; every package is built before anything
//     is uploaded (a released version is immutable), the floor is checked against the newest
//     released engine, then each is uploaded to downloads.adminium.dev/add-ons/<key>/<key>-<version>.tgz
//     and read back (scripts/lib/r2.mjs);
//  4. the listing's shots are made from that released package, offline, never from a pull request's
//     run, and put under templates/<key>/<version>/ in the listing-shots bucket;
//  5. RELEASES.json gains one row each, `shots` included; the workflow commits it. adminium.dev's
//     release sync reads it;
//  6. every template whose newest release has no `listing` yet gets one: the pictures its page on
//     adminium.dev shows (scripts/lib/listing.mjs), made from the released file read back from
//     downloads.adminium.dev. One that fails is left for the next run.
//
// A push that changes no template folder publishes nothing; a run by hand (no --before) publishes
// the folders the ledger has no release of, and makes the listing pictures that are missing.
//
//   node scripts/publish.mjs --before <sha> --after <sha> [--dry-run]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { readFolder, ROOT, runStep, stepOf, steps, writeFiles } from './lib/engine.mjs';
import { publishedAtOf } from './lib/ledger-row.mjs';
import { readLock } from './lib/lock.mjs';
import { assertMinimumReleased, newestAdminium, publishObject, r2ConfigFromEnv } from './lib/r2.mjs';
import { keyOf, nextVersion, packRelease, shapeCheck, stagePackage, withRow } from './lib/release.mjs';
import { mergeFindings } from './lib/report.mjs';
import { putShot, shotsConfigFromEnv } from './lib/shots.mjs';
import { bytesOf, checkTemplatePackage } from './lib/template-package.mjs';
import { compareFonts } from './lib/upstream.mjs';
import { withCleared } from './lib/cleared-fonts.mjs';

const FOLDER_RE = /^templates\/([a-z0-9]+(?:-[a-z0-9]+)*)\/./;
const slugOf = (path) => FOLDER_RE.exec(path)?.[1];

/** The folders to publish: changed between the two commits, or never released, and still there. */
export function foldersToPublish({ changed, present, ledger }) {
  const presentSet = new Set(present.map(slugOf).filter(Boolean));
  const changedSet = new Set(changed.map(slugOf).filter(Boolean));
  const released = new Set((ledger.releases ?? []).map((r) => r.key));
  return [...presentSet].filter((slug) => changedSet.has(slug) || !released.has(keyOf(slug))).sort();
}

/** Whether a push changed any template folder at all. */
export const changesAFolder = (changed) => changed.some((p) => slugOf(p) !== undefined);

/**
 * Every release, built before anything is uploaded: `{ key, version, name, manifest, packageJson,
 * files, bytes, integrity, fileCount, pictures }`. Throws when a folder must be fixed.
 */
export async function build({ slugs, root = '.', ledger, lock, work = 'work', runs = steps, fetchBytes, env = process.env }) {
  const releases = [];
  for (const slug of slugs) {
    const stage = stagePackage({ slug, files: readFolder(join(root, 'templates', slug)), version: nextVersion(ledger, keyOf(slug)), lock });
    const shape = await shapeCheck(stage.files);
    if (!shape.ok) throw new Error(`templates/${slug} fails the catalog's shape check: ${shape.problem}`);
    const dir = join(work, stage.key, 'package');
    rmSync(dir, { recursive: true, force: true });
    writeFiles(dir, stage.files);
    const upstream = withCleared(await compareFonts(stage.files, fetchBytes === undefined ? {} : { fetchBytes }), stage.files);
    const reencode = stepOf('reencode', await runs.reencode(dir, { env }));
    const check = stepOf('check', await runs.check(dir, { env }));
    const merged = mergeFindings({ reencode, check, upstream });
    if (merged.verdict !== 'pass') {
      const must = merged.findings.filter((f) => f.level === 'must-fix').map((f) => `${f.code} ${f.where}: ${f.words}`);
      throw new Error(`templates/${slug} must be fixed before it is published:\n  ${must.join('\n  ')}`);
    }
    const files = readFolder(dir);
    const packed = packRelease(files);
    const again = await checkTemplatePackage(packed.bytes);
    if (!again.ok) throw new Error(`${stage.key} ${stage.version}: the packed release fails the shape check (${again.problem})`);
    again.dispose();
    releases.push({ ...stage, files, ...packed, pictures: { count: reencode.count ?? 0, changed: reencode.changed?.length ?? 0 } });
  }
  return releases;
}

/** How many templates are uploaded and shot at the same time: a shoot mostly waits for its page. */
const AT_ONCE = 3;
/** A shoot beside two others may need longer than a step's usual quarter of an hour. */
const SHOOT_TIMEOUT_MS = 40 * 60_000;

/** Runs `job` on every item, `width` at a time. After a failure no new one starts; those under way finish, then it throws. */
export async function inTurns(items, width, job) {
  const queue = [...items];
  const failures = [];
  const worker = async () => {
    while (queue.length > 0 && failures.length === 0) {
      try {
        await job(queue.shift());
      } catch (err) {
        failures.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  if (failures.length > 0) throw failures[0];
}

/** A release's files, unpacked from its bytes as the website reads them, under `dir`. */
async function unpackInto(dir, bytes) {
  const checked = await checkTemplatePackage(bytes);
  if (!checked.ok) throw new Error(`the released package fails the shape check (${checked.problem})`);
  try {
    rmSync(dir, { recursive: true, force: true });
    writeFiles(dir, new Map([...checked.files].map(([path, entry]) => [path, bytesOf(entry)])));
  } finally {
    checked.dispose();
  }
}

const emptied = (dir) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
};

const FOREVER = { cacheControl: 'public, max-age=31536000, immutable' };

/** The newest release of each template that has no listing pictures yet. */
export function withoutListing(ledger) {
  const newest = new Map();
  for (const row of ledger.releases ?? []) newest.set(row.key, row); // a key's rows stand in version order
  return [...newest.values()].filter((row) => row.listing === undefined);
}

/** The released file of one ledger row, read back and held against the row. */
export async function releasedBytes(row, { fetchImpl = fetch } = {}) {
  const url = `https://downloads.adminium.dev/add-ons/${row.key}/${row.key}-${row.version}.tgz`;
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== row.integrity) throw new Error(`${url} is not the file the ledger names`);
  return bytes;
}

/** One release's listing pictures, in the bucket: `[{ page, scheme, src, thumb }]`, with public addresses. */
export async function listingPictures(row, bytes, { work = 'work', cfg, run = runListing, putImpl = putShot, env = process.env }) {
  const dir = join(work, row.key, 'listed');
  await unpackInto(dir, bytes);
  const out = emptied(join(work, row.key, 'listing'));
  const made = stepOf('listing', await run(dir, out, { env, timeout: SHOOT_TIMEOUT_MS }));
  if (!Array.isArray(made.listing) || made.listing.length === 0) throw new Error((made.findings ?? []).map((f) => f.words).join(' ') || 'no pictures');
  const put = (name) => putImpl(cfg, `templates/${row.key}/${row.version}/listing/${name}`, readFileSync(join(out, name)), FOREVER);
  const listing = [];
  for (const one of made.listing) listing.push({ page: one.page, scheme: one.scheme, src: await put(one.src), thumb: await put(one.thumb) });
  return listing;
}

const runListing = (folder, out, opts) => runStep(join(ROOT, 'scripts/listing.mjs'), [folder, '--out', out], opts);

/** The listing's shots of one release, from its released bytes, read back as the website reads them. */
export async function listingShots(release, { work = 'work', cfg, runs = steps, putImpl = putShot, env = process.env, log = console.log }) {
  const dir = join(work, release.key, 'released');
  await unpackInto(dir, release.bytes);
  const shotsDir = emptied(join(work, release.key, 'shots'));
  const shot = stepOf('shoot', await runs.shoot(dir, shotsDir, { env, timeout: SHOOT_TIMEOUT_MS }));
  for (const f of shot.findings ?? []) if (f.level === 'must-fix') log(`! ${release.key} ${release.version}: ${f.code} ${f.where}: ${f.words}`);
  const urls = [];
  for (const name of readdirSync(shotsDir).filter((n) => n.endsWith('.png')).sort()) {
    urls.push(await putImpl(cfg, `templates/${release.key}/${release.version}/${name}`, readFileSync(join(shotsDir, name)), FOREVER));
  }
  return urls;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({ args: argv, options: { before: { type: 'string' }, after: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const sha = (v) => (v !== undefined && /^[0-9a-f]{40}$/.test(v) ? v : undefined);
  const after = sha(values.after) ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const before = sha(values.before);
  const ledger = existsSync('RELEASES.json') ? JSON.parse(readFileSync('RELEASES.json', 'utf8')) : { schemaVersion: 1, releases: [] };
  const lock = readLock('templates.lock.json');
  const pushed = before !== undefined && !/^0+$/.test(before);
  const changed = pushed ? execFileSync('git', ['diff', '--name-only', before, after, '--', 'templates/'], { encoding: 'utf8' }).split('\n').filter(Boolean) : [];
  if (pushed && !changesAFolder(changed)) return console.log('· the push changes no template folder');
  const present = execFileSync('git', ['ls-tree', '-r', '--name-only', after, '--', 'templates/'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const slugs = foldersToPublish({ changed, present, ledger });
  if (slugs.length === 0) console.log('· no template folder to publish');
  const releases = await build({ slugs, ledger, lock, env });
  for (const r of releases) console.log(`✓ packed ${r.key} ${r.version} (${r.fileCount} files, ${r.bytes.length} bytes; ${r.pictures.changed} of ${r.pictures.count} pictures re-encoded)`);
  if (values['dry-run']) return;

  const newest = releases.length > 0 ? await newestAdminium() : undefined;
  for (const r of releases) assertMinimumReleased(r.manifest, newest);
  const config = r2ConfigFromEnv(env);
  const shotsCfg = shotsConfigFromEnv('LISTING_SHOTS', env);
  let next = ledger;
  await inTurns(releases, AT_ONCE, async (r) => {
    const put = await publishObject({ config, kind: 'add-on', key: r.key, version: r.version, bytes: r.bytes, log: console.log });
    let shots = [];
    if (shotsCfg === null) console.log(`! ${r.key}: no listing-shots bucket set up (LISTING_SHOTS_*); no shots`);
    else {
      try {
        shots = await listingShots(r, { cfg: shotsCfg, env });
      } catch (err) {
        console.log(`! ${r.key}: the listing shots failed: ${err.message}`);
      }
    }
    // Written after each one, so a run that is stopped still leaves the rows of what it finished.
    next = withRow(next, r, publishedAtOf(put.lastModified), shots.length > 0 ? { shots } : {});
    writeFileSync('RELEASES.json', `${JSON.stringify(next, null, 2)}\n`);
    console.log(`✓ published ${r.key} ${r.version}: ${put.url}`);
  });

  if (shotsCfg === null) return;
  await inTurns(withoutListing(next), AT_ONCE, async (row) => {
    try {
      const listing = await listingPictures(row, await releasedBytes(row), { cfg: shotsCfg, env });
      next = { ...next, releases: next.releases.map((r) => (r.key === row.key && r.version === row.version ? { ...r, listing } : r)) };
      writeFileSync('RELEASES.json', `${JSON.stringify(next, null, 2)}\n`);
      console.log(`✓ listing pictures of ${row.key} ${row.version}: ${listing.length}`);
    } catch (err) {
      console.log(`! ${row.key} ${row.version}: the listing pictures failed: ${err.message}`);
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  });
}
