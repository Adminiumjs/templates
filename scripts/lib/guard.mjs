// The path guard: a pull request changes one template folder, `templates/<slug>/`, and nothing
// else: no workflow, no script, no lock, no second folder. A folder never carries its own
// manifest.json or package.json: both are made when it is published. A folder that is on main
// already is a listed template: the pull request needs a maintainer to confirm its author (the
// `author-confirmed` label) before the review can pass.
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MAX = 40;
export const CONFIRM_LABEL = 'author-confirmed';
const PATH_RE = /^templates\/([^/]+)\/(.+)$/;
const MADE_AT_PUBLISH = new Set(['manifest.json', 'package.json']);

/**
 * @param {{ filename: string, status?: string, previous_filename?: string }[]} changed the PR's files
 * @returns {{ ok: boolean, slug: string | null, problems: string[] }}
 */
export function guardFiles(changed) {
  const problems = [];
  const slugs = new Set();
  if (!Array.isArray(changed) || changed.length === 0) return { ok: false, slug: null, problems: ['the pull request changes no file'] };
  for (const f of changed) {
    for (const path of [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]) {
      const m = PATH_RE.exec(String(path));
      if (m === null) {
        problems.push(`${path} is outside templates/<slug>/`);
        continue;
      }
      const [, slug, rest] = m;
      if (!SLUG_RE.test(slug) || slug.length > SLUG_MAX) problems.push(`${path}: "${slug}" is not a slug (a-z, 0-9 and single dashes, at most ${SLUG_MAX})`);
      if (rest.split('/').some((part) => part === '' || part === '.' || part === '..' || part.startsWith('.'))) problems.push(`${path}: no hidden or empty path parts`);
      if (MADE_AT_PUBLISH.has(rest)) problems.push(`${path}: a template folder carries no ${rest} (it is made when the template is published)`);
      slugs.add(slug);
    }
  }
  if (slugs.size > 1) problems.push(`a pull request changes one template folder; this one changes ${slugs.size}: ${[...slugs].sort().join(', ')}`);
  return { ok: problems.length === 0, slug: slugs.size === 1 ? [...slugs][0] : null, problems };
}

/** Changed paths from `git diff --name-status` lines, as the API's file objects. */
export function fromNameStatus(text) {
  return String(text).split('\n').filter(Boolean).map((line) => {
    const [status, a, b] = line.split('\t');
    return status.startsWith('R') ? { filename: b, previous_filename: a, status: 'renamed' } : { filename: a, status };
  });
}
