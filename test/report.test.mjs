import assert from 'node:assert/strict';
import { test } from 'node:test';

import { brokenStep, buildCheckReport, buildReviewReport, CHECK_FORMAT, fitReport, jsonTail, mergeFindings, REPORT_MAX } from '../scripts/lib/report.mjs';

test('the JSON after progress lines is read; no JSON is an error', () => {
  assert.deepEqual(jsonTail('✓ read\n✓ checked\n{"a":1}\n'), { a: 1 });
  assert.deepEqual(jsonTail('{"b":2}'), { b: 2 });
  assert.throws(() => jsonTail('✗ nothing'), /no JSON/);
});

test("findings merge most serious first; this repository's font comparison replaces the engine's", () => {
  const merged = mergeFindings({
    reencode: { findings: [{ level: 'must-fix', code: 'picture-unreadable', where: 'assets/pictures/a.png', words: 'no' }] },
    check: {
      verdict: 'pass',
      findings: [
        { level: 'note', code: 'text-address', where: 'site/site.json', words: 'an address' },
        { level: 'must-fix', code: 'font-upstream-unchecked', where: 'site/fonts/a.woff2', words: "couldn't fetch" },
        { level: 'must-fix', code: 'font-upstream-unchecked', where: 'site/fonts/c.woff2', words: "couldn't fetch" },
      ],
      languages: ['en'],
      incomplete: [{ language: 'de', missing: ['a', 'b'] }],
    },
    upstream: [
      { file: 'site/fonts/a.woff2', source: 'https://x', same: true, why: 'matches' },
      { file: 'site/fonts/b.woff2', source: 'https://y', same: false, why: 'differs' },
    ],
    shots: { findings: [{ level: 'should-fix', code: 'x', where: 'home', words: 'w' }, { level: 'should-fix', code: 'x', where: 'home', words: 'w' }] },
  });
  assert.equal(merged.verdict, 'changes');
  assert.deepEqual(merged.findings.map((f) => [f.level, f.code, f.where]), [
    ['must-fix', 'picture-unreadable', 'assets/pictures/a.png'],
    ['must-fix', 'font-upstream-unchecked', 'site/fonts/c.woff2'],
    ['must-fix', 'font-upstream', 'site/fonts/b.woff2'],
    ['should-fix', 'x', 'home'],
    ['note', 'text-address', 'site/site.json'],
  ]);
  assert.deepEqual(merged.incomplete, [{ language: 'de', missing: 2 }]);
  assert.equal(mergeFindings({ check: { findings: [{ level: 'note', code: 'n' }] } }).verdict, 'pass');
});

test('the check report has exactly the fields adminium.dev reads, in order', () => {
  const merged = mergeFindings({ check: { findings: [], languages: ['en'], incomplete: [] } });
  const r = buildCheckReport({ submission: '12', sha512: 'sha512-x', nonce: 'a'.repeat(32), engine: '0.3.95', template: { key: 'template-a', name: 'A', version: '1.0.0', extra: 1 }, pictures: { count: 2, changed: 1 }, shots: 6 }, merged);
  assert.deepEqual(Object.keys(r), ['format', 'submission', 'sha512', 'nonce', 'engine', 'template', 'verdict', 'findings', 'languages', 'incomplete', 'pictures', 'shots']);
  assert.equal(r.format, CHECK_FORMAT);
  assert.equal(r.submission, 12);
  assert.deepEqual(r.template, { key: 'template-a', name: 'A', version: '1.0.0' });
  assert.deepEqual(r.pictures, { count: 2, changed: 1 });
  assert.equal(r.shots, 6);
  const review = buildReviewReport({ engine: '0.3.95', template: {}, pictures: undefined, shots: ['a.png'] }, merged);
  assert.deepEqual(review.shots, ['a.png']);
  assert.deepEqual(review.pictures, { count: 0, changed: 0 });
});

test('a report over 64 KB drops its least serious findings and says so', () => {
  const findings = [
    ...Array.from({ length: 200 }, (_, i) => ({ level: 'must-fix', code: 'm', where: `w${i}`, words: 'x'.repeat(400) })),
    ...Array.from({ length: 200 }, (_, i) => ({ level: 'note', code: 'n', where: `w${i}`, words: 'x'.repeat(400) })),
  ];
  const r = fitReport({ format: CHECK_FORMAT, findings });
  assert.equal(r.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= REPORT_MAX);
  assert.ok(r.findings.every((f) => f.level === 'must-fix'));
  assert.equal(fitReport({ findings: [] }).truncated, undefined);
});

test('a step that could not run is one must-fix finding', () => {
  assert.deepEqual(brokenStep('check-failed', 'boom'), { findings: [{ level: 'must-fix', code: 'check-failed', where: 'package', words: 'boom' }] });
});
