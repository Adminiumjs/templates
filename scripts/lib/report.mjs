// The findings of one template, from its four steps, and the two reports made of them:
//
//   reencode   the picture re-encoder (reencode.mjs), run offline;
//   check      `adminium template check --catalog --json`, run offline;
//   upstream   this repository's font comparison (upstream.mjs), run outside;
//   shots      the preview's shots and axe (shoot.mjs), run offline.
//
// The check's report (`adminium-template-check/1`) is the exact document adminium.dev reads from a
// templates-check run's `report` artifact; the review's (`adminium-templates-review/1`) is what a
// pull request's review shows. Both keep to 64 KB: findings are dropped from the least serious end,
// and `truncated: true` says so.
export const CHECK_FORMAT = 'adminium-template-check/1';
export const REVIEW_FORMAT = 'adminium-templates-review/1';
export const REPORT_MAX = 64 * 1024;
const LEVELS = ['must-fix', 'should-fix', 'note'];
const UPSTREAM_CODES = new Set(['font-upstream', 'font-upstream-unchecked']);

/** The JSON document a command printed after its progress lines (`✓ …`), or throws. */
export function jsonTail(stdout) {
  const text = String(stdout);
  const at = text.startsWith('{') ? 0 : text.indexOf('\n{');
  if (at === -1) throw new Error('no JSON in the output');
  return JSON.parse(text.slice(at === 0 ? 0 : at + 1));
}

export const finding = (f) => ({
  level: LEVELS.includes(f?.level) ? f.level : 'must-fix',
  code: String(f?.code ?? 'unknown').slice(0, 60),
  where: String(f?.where ?? '').slice(0, 200),
  words: String(f?.words ?? '').slice(0, 500),
});

/** A step that could not run at all: one must-fix finding saying why. */
export const brokenStep = (code, words, where = 'package') => ({ findings: [{ level: 'must-fix', code, where, words: String(words).slice(0, 500) }] });

const ORDER = { 'must-fix': 0, 'should-fix': 1, note: 2 };

/**
 * One list of findings, most serious first. The engine's own upstream findings give way to this
 * repository's comparison for every font it compared.
 */
export function mergeFindings({ reencode, check, upstream = [], shots }) {
  const compared = new Set(upstream.filter((u) => u.source !== null).map((u) => u.file));
  const findings = [];
  for (const f of reencode?.findings ?? []) findings.push(finding(f));
  for (const f of check?.findings ?? []) {
    if (UPSTREAM_CODES.has(f?.code) && compared.has(f.where)) continue;
    findings.push(finding(f));
  }
  for (const u of upstream) {
    if (u.source === null || u.same === true) continue;
    findings.push({ level: 'must-fix', code: 'font-upstream', where: u.file, words: u.why.slice(0, 500) });
  }
  for (const f of shots?.findings ?? []) findings.push(finding(f));
  const seen = new Set();
  const unique = findings.filter((f) => {
    const key = `${f.level}|${f.code}|${f.where}|${f.words}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
  return {
    verdict: unique.some((f) => f.level === 'must-fix') ? 'changes' : 'pass',
    findings: unique,
    languages: Array.isArray(check?.languages) ? check.languages.filter((l) => typeof l === 'string') : [],
    incomplete: Array.isArray(check?.incomplete) ? check.incomplete.map((i) => ({ language: String(i?.language ?? ''), missing: Array.isArray(i?.missing) ? i.missing.length : Number.isInteger(i?.missing) ? i.missing : 0 })) : [],
  };
}

/** The report cut to REPORT_MAX: findings dropped from the least serious end, then `truncated: true`. */
export function fitReport(report) {
  const out = { ...report, findings: [...report.findings] };
  if (Buffer.byteLength(JSON.stringify(out)) <= REPORT_MAX) return out;
  out.truncated = true;
  while (Buffer.byteLength(JSON.stringify(out)) > REPORT_MAX && out.findings.length > 0) out.findings.pop();
  return out;
}

const count = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
const templateOf = (t) => ({ key: String(t?.key ?? ''), name: String(t?.name ?? ''), version: String(t?.version ?? '') });

/** The check's report for adminium.dev: what was dispatched, what ran, what was found. */
export function buildCheckReport({ submission, sha512, nonce, engine, template, pictures, shots }, merged) {
  return fitReport({
    format: CHECK_FORMAT,
    submission: Number(submission),
    sha512,
    nonce,
    engine,
    template: templateOf(template),
    verdict: merged.verdict,
    findings: merged.findings,
    languages: merged.languages,
    incomplete: merged.incomplete,
    pictures: { count: count(pictures?.count), changed: count(pictures?.changed) },
    shots: count(shots),
  });
}

/** The review's report for a pull request: the same findings, and the shots by name. */
export function buildReviewReport({ engine, template, pictures, shots }, merged) {
  return fitReport({
    format: REVIEW_FORMAT,
    engine,
    template: templateOf(template),
    verdict: merged.verdict,
    findings: merged.findings,
    languages: merged.languages,
    incomplete: merged.incomplete,
    pictures: { count: count(pictures?.count), changed: count(pictures?.changed) },
    shots: [...shots],
  });
}
