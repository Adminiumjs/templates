// One catalog template's package: what a review stages and what merging its folder publishes. The
// folder carries no manifest.json and no package.json; both are made here.
//
//   key        template-<slug>
//   name       app/app.json's name (a string, or a message's fallback), at most 60 characters
//   version    the newest ledger version's patch + 1, or 1.0.0 (a review stages 0.0.0)
//   publisher  adminium; the description says "by <credit>", the first line of AUTHORS.txt
//   floor      the engine the lock checks with, without a pre-release tail
//
// AUTHORS.txt, README.md and LICENSE stay in the repository: the engine's review takes nothing at a
// package's top but manifest.json, so they are never packed. package.json is never packed either
// (the review refuses it as a file a template does not carry); its name is the ledger row's.
import { checkTemplatePackage } from './template-package.mjs';
import { repack, sha512Of } from './package-reader.mjs';
import { SLUG_RE } from './guard.mjs';
import { floorOf } from './lock.mjs';

export const keyOf = (slug) => `template-${slug}`;
/** Files of a folder kept in the repository, never in its package. */
export const KEPT_OUT = new Set(['AUTHORS.txt', 'README.md', 'LICENSE', 'LICENSE.md']);
const PLAIN_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The credit: AUTHORS.txt's first line that names someone, without its `<link>`. */
export function creditOf(authorsTxt) {
  for (const raw of String(authorsTxt ?? '').split(/\r?\n/)) {
    const line = raw.replace(/<[^>]*>/g, '').trim();
    if (line !== '' && !line.startsWith('#') && !/^(Sent through|Version \d)/.test(line)) return line.slice(0, 80);
  }
  return null;
}

/** The template's name: its app's, a plain string or a message's fallback; the slug when it has none. */
export function nameOf(app, slug) {
  const raw = typeof app?.name === 'string' ? app.name : isObject(app?.name) && typeof app.name.fallback === 'string' ? app.name.fallback : '';
  return raw.trim() === '' ? slug : raw.trim().slice(0, 60);
}

/** The next version of `key` by the ledger's rows. */
export function nextVersion(ledger, key) {
  const versions = (ledger?.releases ?? []).filter((r) => r.key === key).map((r) => PLAIN_RE.exec(r.version)).filter(Boolean).map((m) => m.slice(1, 4).map(Number));
  if (versions.length === 0) return '1.0.0';
  versions.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const [major, minor, patch] = versions.at(-1);
  return `${major}.${minor}.${patch + 1}`;
}

const carries = (files, folder) => [...files.keys()].some((p) => p.startsWith(`${folder}/`));

/** The template's own manifest, an add-on in the `template` category, published by Adminium. */
export function templateManifest({ slug, name, credit, version, floor, seeds, pictures }) {
  return {
    kind: 'add-on',
    manifestVersion: 1,
    key: keyOf(slug),
    name,
    version,
    publisher: { id: 'adminium', name: 'Adminium' },
    license: 'MIT',
    description: { key: 'description', fallback: `${name}, a site to start from, by ${credit}.` },
    categories: ['template'],
    compatibility: { minAdminiumVersion: floor },
    addOn: {
      attaches: [{ app: '*' }],
      connect: { kind: 'none' },
      template: { app: 'app', site: 'site', ...(seeds ? { seeds: 'seeds' } : {}), ...(pictures ? { pictures: 'assets/pictures' } : {}) },
    },
  };
}

/**
 * A folder's files as a package's: `{ key, version, name, manifest, packageJson, files }`, `files`
 * holding manifest.json and every file of the folder but those kept out. Throws what is wrong.
 */
export function stagePackage({ slug, files, version, lock }) {
  if (!SLUG_RE.test(slug)) throw new Error(`${slug} is not a slug`);
  for (const made of ['manifest.json', 'package.json']) if (files.has(made)) throw new Error(`templates/${slug}/${made}: a template folder carries none (it is made when it is published)`);
  if (!files.has('app/app.json')) throw new Error(`templates/${slug} has no app/app.json`);
  let app;
  try {
    app = JSON.parse(Buffer.from(files.get('app/app.json')).toString('utf8'));
  } catch {
    throw new Error(`templates/${slug}/app/app.json is not readable JSON`);
  }
  const name = nameOf(app, slug);
  const credit = creditOf(files.has('AUTHORS.txt') ? Buffer.from(files.get('AUTHORS.txt')).toString('utf8') : '') ?? 'an author';
  const manifest = templateManifest({ slug, name, credit, version, floor: floorOf(lock), seeds: carries(files, 'seeds'), pictures: carries(files, 'assets/pictures') });
  const packageJson = { name: `@adminiumjs/add-on-${manifest.key}`, version, description: manifest.description.fallback, license: 'MIT', private: true };
  const out = new Map([...files].filter(([path]) => !KEPT_OUT.has(path)));
  out.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  return { key: manifest.key, version, name, manifest, packageJson, files: out };
}

/** The website's shape check on a package's files, as the upload's: `{ ok, problem?, facts? }`. */
export async function shapeCheck(files) {
  const checked = await checkTemplatePackage(repack(files));
  if (!checked.ok) return { ok: false, problem: checked.problem };
  checked.dispose();
  return { ok: true, facts: checked.facts };
}

/** The packed release: deterministic bytes (the website's re-pack), their sha512 and file count. */
export function packRelease(files) {
  const bytes = Buffer.from(repack(files));
  return { bytes, integrity: sha512Of(bytes), fileCount: files.size };
}

/** The ledger with one more row (rows of a key stay in version order). */
export function withRow(ledger, release, publishedAt, extra = {}) {
  const row = { name: release.packageJson.name, key: release.key, version: release.version, integrity: release.integrity, fileCount: release.fileCount, publishedAt, ...extra };
  if ((ledger.releases ?? []).some((r) => r.key === row.key && r.version === row.version)) throw new Error(`${row.key} ${row.version} is in the ledger already`);
  return { schemaVersion: 1, releases: [...(ledger.releases ?? []), row] };
}
