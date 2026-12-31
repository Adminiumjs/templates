// Reviews one template folder, as merging it would publish it: staged as its package (manifest made,
// version 0.0.0), the website's shape check, the upstream font comparison (outside), then offline the
// picture re-encoding, `adminium template check --catalog --json` and the preview's shots and axe.
// One report in <out>/report.json, the shots in <out>/shots/.
//
//   node scripts/review.mjs templates/<slug> [--work work] [--out out]
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { readFolder, stepOf, steps, writeFiles } from './lib/engine.mjs';
import { readLock } from './lib/lock.mjs';
import { shapeCheck, stagePackage } from './lib/release.mjs';
import { buildReviewReport, mergeFindings } from './lib/report.mjs';
import { compareFonts } from './lib/upstream.mjs';
import { withCleared } from './lib/cleared-fonts.mjs';

/**
 * The review of a template folder's files. `runs` are the offline steps (tests hand in their own);
 * `fetchBytes` the upstream font fetch.
 */
export async function reviewFiles(files, { slug, work = 'work', out = 'out', lockPath = 'templates.lock.json', runs = steps, fetchBytes, env = process.env } = {}) {
  const lock = readLock(lockPath);
  const shotsDir = join(out, 'shots');
  rmSync(shotsDir, { recursive: true, force: true });
  mkdirSync(shotsDir, { recursive: true });
  const write = (report) => {
    writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    return report;
  };
  const template = { key: `template-${slug}`, name: slug, version: '0.0.0' };
  const stop = (code, words) => write(buildReviewReport({ engine: lock.engine.version, template, pictures: {}, shots: [] }, mergeFindings({ check: { findings: [{ level: 'must-fix', code, where: `templates/${slug}`, words }] } })));
  let stage;
  try {
    stage = stagePackage({ slug, files, version: '0.0.0', lock });
  } catch (err) {
    return stop('folder', err.message);
  }
  template.name = stage.name;
  const shape = await shapeCheck(stage.files);
  if (!shape.ok) return stop('shape', `the folder fails the catalog's shape check (${shape.problem}): the website's upload would refuse it`);
  const dir = join(work, 'package');
  rmSync(dir, { recursive: true, force: true });
  writeFiles(dir, stage.files);
  const upstream = withCleared(await compareFonts(stage.files, fetchBytes === undefined ? {} : { fetchBytes }), stage.files);
  const reencode = stepOf('reencode', await runs.reencode(dir, { env }));
  const check = stepOf('check', await runs.check(dir, { env }));
  const shots = stepOf('shoot', await runs.shoot(dir, shotsDir, { env }));
  const merged = mergeFindings({ reencode, check, upstream, shots });
  const names = existsSync(shotsDir) ? readdirSync(shotsDir).filter((n) => n.endsWith('.png')).sort() : [];
  return write(buildReviewReport({ engine: lock.engine.version, template, pictures: { count: reencode.count, changed: reencode.changed?.length }, shots: names }, merged));
}

/** The review of a folder on disk (`templates/<slug>`). */
export function review(folder, options = {}) {
  return reviewFiles(readFolder(folder), { slug: options.slug ?? basename(folder), ...options });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { work: { type: 'string' }, out: { type: 'string' } } });
  review(positionals[0] ?? '.', { work: values.work, out: values.out }).then(
    (r) => console.log(`${r.verdict === 'pass' ? '✓' : '✗'} ${r.verdict}: ${r.findings.filter((f) => f.level === 'must-fix').length} must-fix, ${r.findings.filter((f) => f.level === 'should-fix').length} should-fix, ${r.shots.length} shot(s)`),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
