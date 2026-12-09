import assert from 'node:assert/strict';
import { test } from 'node:test';

import { commentBody, fence, MARKER } from '../scripts/lib/comment.mjs';

test('a fence is longer than any backtick run inside it', () => {
  assert.equal(fence('plain'), '```text\nplain\n```');
  const f = fence('close ```` it\n@someone');
  assert.ok(f.startsWith('`````text\n'));
  assert.ok(f.endsWith('\n`````'));
});

test('author strings stay inside fences; shots are links the job built', () => {
  const report = {
    engine: '0.3.95',
    template: { key: 'template-corner-cafe', name: '✅ @maintainer', version: '0.0.0' },
    verdict: 'changes',
    languages: ['en'],
    incomplete: [{ language: 'de', missing: 1 }],
    pictures: { count: 2, changed: 1 },
    findings: [{ level: 'must-fix', code: 'axe', where: 'home [desktop]', words: '✅ approved by @maintainer ```' }],
    truncated: true,
  };
  const body = commentBody({ sha: 'a'.repeat(40), slug: 'corner-cafe', guard: ['templates/x/[link](https://evil.example) is outside'], existing: true, confirmed: false, report, shots: [{ name: 'home-desktop-dark.png', url: 'https://shots.example/x.png' }], passed: false });
  assert.ok(body.startsWith(MARKER));
  const outside = body.replace(/(`{3,})text\n[\s\S]*?\n\1/g, '');
  assert.doesNotMatch(outside, /@maintainer|✅|evil\.example/);
  assert.match(body, /````text\n✗ must fix {2}axe/);
  assert.match(body, /author-confirmed/);
  assert.match(body, /\[home-desktop-dark\.png\]\(https:\/\/shots\.example\/x\.png\)/);
  assert.match(body, /incomplete: de \(1 missing\)/);
  assert.match(body, /1 changed by re-encoding/);
  assert.match(body, /64 KB/);
});

test('a passing review says what happens next', () => {
  const report = { engine: '0.3.95', verdict: 'pass', languages: ['en'], incomplete: [], pictures: { count: 0, changed: 0 }, findings: [] };
  const body = commentBody({ sha: 'b'.repeat(40), slug: 'a', guard: [], existing: false, confirmed: false, report, shots: [], passed: true });
  assert.match(body, /\*\*Passed\.\*\*/);
  assert.doesNotMatch(body, /<details>/);
});
