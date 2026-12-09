import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { MARKER } from '../scripts/lib/comment.mjs';
import { folderFiles, pullOf, trustedReview } from '../scripts/trusted-review.mjs';
import { cafeFiles } from './helpers.mjs';

const SHA = 'c'.repeat(40);

/** A pull request and its tree, answered from memory; records what the job writes. */
function fakeGitHub({ files = cafeFiles(), extra = [], messages = ['Add Corner Café\n\nSigned-off-by: Ada Lovelace <ada@example.org>'], labels = [], onMain = false, head = SHA, comments = [], mode = '100644' } = {}) {
  const blobs = new Map();
  const tree = [...files].map(([path, bytes], i) => {
    blobs.set(`b${i}`, bytes);
    return { path: `templates/corner-cafe/${path}`, type: 'blob', mode, sha: `b${i}`, size: bytes.length };
  });
  tree.push({ path: 'templates/other/app/app.json', type: 'blob', mode: '100644', sha: 'other', size: 2 });
  const wrote = { comments: [], edits: [], statuses: [] };
  return {
    wrote,
    pull: async (n) => ({ number: n, state: 'open', head: { sha: head }, base: { ref: 'main' }, labels: labels.map((name) => ({ name })) }),
    pullsFor: async () => [{ number: 9, head: { sha: SHA } }],
    files: async () => [...tree.filter((t) => t.path.startsWith('templates/corner-cafe/')).map((t) => ({ filename: t.path, status: 'added' })), ...extra],
    exists: async () => onMain,
    commits: async () => messages.map((message, i) => ({ sha: `${i}`.repeat(40), commit: { message } })),
    tree: async () => ({ truncated: false, tree }),
    blob: async (sha) => ({ encoding: 'base64', content: blobs.get(sha).toString('base64') }),
    comments: async () => comments,
    comment: async (n, body) => wrote.comments.push([n, body]),
    editComment: async (id, body) => wrote.edits.push([id, body]),
    status: async (sha, state, description) => wrote.statuses.push([sha, state, description]),
  };
}

const passing = (seen = []) => async (files, { slug }) => {
  seen.push([slug, [...files.keys()].sort()]);
  return { engine: '0.3.95', template: { key: `template-${slug}`, name: 'Corner Café', version: '0.0.0' }, verdict: 'pass', languages: ['en'], incomplete: [], pictures: { count: 1, changed: 0 }, shots: [], findings: [] };
};

const run = (gh, over = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'templates-trusted-'));
  return trustedReview({
    eventName: 'workflow_run',
    event: { workflow_run: { head_sha: SHA, pull_requests: [{ number: 9 }] } },
    gh,
    env: {},
    work: join(dir, 'work'),
    out: join(dir, 'out'),
    reviewImpl: passing(),
    ...over,
  });
};

test('a new template that passes: its folder read through the API, one comment, a success status', async () => {
  const gh = fakeGitHub();
  const seen = [];
  const r = await run(gh, { reviewImpl: passing(seen) });
  assert.equal(r.passed, true);
  assert.equal(seen[0][0], 'corner-cafe');
  assert.deepEqual(seen[0][1], [...cafeFiles().keys()].sort(), 'only that folder, by its paths inside it');
  assert.equal(gh.wrote.comments.length, 1);
  assert.ok(gh.wrote.comments[0][1].startsWith(MARKER));
  assert.deepEqual(gh.wrote.statuses, [[SHA, 'success', 'Passed: a maintainer reviews it next']]);
});

test('a listed template waits for the author-confirmed label', async () => {
  const waiting = fakeGitHub({ onMain: true });
  assert.equal((await run(waiting)).passed, false);
  assert.match(waiting.wrote.statuses[0][2], /confirms its author/);
  const confirmed = fakeGitHub({ onMain: true, labels: ['author-confirmed'] });
  assert.equal((await run(confirmed, { eventName: 'pull_request_target', event: { pull_request: { number: 9, head: { sha: SHA } } } })).passed, true);
});

test('files outside the folder fail without reviewing anything', async () => {
  const gh = fakeGitHub({ extra: [{ filename: '.github/workflows/publish.yml', status: 'modified' }] });
  const r = await run(gh, { reviewImpl: async () => assert.fail('reviewed') });
  assert.equal(r.passed, false);
  assert.equal(gh.wrote.statuses[0][1], 'failure');
  assert.match(gh.wrote.comments[0][1], /```text\n\.github\/workflows\/publish\.yml is outside/);
});

test('every commit is signed off', async () => {
  const gh = fakeGitHub({ messages: ['Add Corner Café\n\nSigned-off-by: Ada Lovelace <ada@example.org>', 'fix colour'] });
  const r = await run(gh);
  assert.equal(r.passed, false);
  assert.match(r.problems.join('\n'), /commit 111111111111 has no Signed-off-by/);
});

test('a link or an executable in the folder is refused before anything is read', async () => {
  const gh = fakeGitHub({ mode: '120000' });
  const r = await run(gh, { reviewImpl: async () => assert.fail('reviewed') });
  assert.match(r.problems.join('\n'), /not a plain file \(mode 120000\)/);
});

test('a review that finds something to fix fails the status', async () => {
  const gh = fakeGitHub();
  const r = await run(gh, { reviewImpl: async () => ({ engine: '0.3.95', verdict: 'changes', languages: [], incomplete: [], pictures: { count: 0, changed: 0 }, shots: [], findings: [{ level: 'must-fix', code: 'axe', where: 'home', words: 'w' }] }) });
  assert.equal(r.passed, false);
  assert.deepEqual(gh.wrote.statuses[0].slice(1), ['failure', 'Something must be fixed: see the comment']);
});

test('the caps hold: too many files or bytes are not read', async () => {
  const big = new Map(Array.from({ length: 601 }, (_, i) => [`assets/pictures/p${i}.png`, Buffer.from('x')]));
  const r = await folderFiles(fakeGitHub({ files: big }), SHA, 'corner-cafe');
  assert.equal(r.files, null);
  assert.match(r.problems[0], /601 files; at most 600/);
});

test('its own earlier comment is edited, never one a person wrote', async () => {
  const gh = fakeGitHub({ comments: [{ id: 1, user: { type: 'User' }, body: `${MARKER} fake` }, { id: 2, user: { type: 'Bot' }, body: `${MARKER}\nold` }] });
  await run(gh);
  assert.deepEqual(gh.wrote.edits.map(([id]) => id), [2]);
  assert.equal(gh.wrote.comments.length, 0);
});

test('a run for an older head does nothing', async () => {
  const gh = fakeGitHub({ head: 'd'.repeat(40) });
  assert.deepEqual(await run(gh), { skipped: 'no open pull request has this head any more' });
  assert.equal(gh.wrote.statuses.length, 0);
});

test('a fork run finds its pull request by branch and sha', async () => {
  const gh = fakeGitHub();
  const pr = await pullOf('workflow_run', { workflow_run: { head_sha: SHA, pull_requests: [], head_branch: 'cafe', head_repository: { owner: { login: 'ada' } } } }, gh);
  assert.equal(pr.number, 9);
  await assert.rejects(pullOf('push', {}, gh), /not an event/);
});
