// The workflows are read as text: every action pinned by commit, no expression spliced into a shell,
// and each job's token no wider than it needs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const flows = readdirSync('.github/workflows').map((f) => [f, readFileSync(`.github/workflows/${f}`, 'utf8')]);
const read = (f) => readFileSync(`.github/workflows/${f}`, 'utf8');

test('the four workflows, and no other', () => {
  assert.deepEqual(flows.map(([f]) => f).sort(), ['publish.yml', 'review-trusted.yml', 'review.yml', 'test.yml']);
});

test('every action is pinned to a 40-hex commit, the same ones the skins repository uses', () => {
  const allowed = new Set([
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
    'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  ]);
  for (const [file, text] of flows) {
    for (const m of text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) assert.ok(allowed.has(m[1]), `${file}: ${m[1]}`);
  }
});

test('Node comes from .node-version', () => {
  assert.equal(readFileSync('.node-version', 'utf8').trim(), '22');
  for (const [file, text] of flows) {
    assert.equal(text.split('uses: actions/setup-node@').length - 1, text.split('node-version-file: .node-version').length - 1, file);
  }
});

test('no expression is spliced into a run: block', () => {
  for (const [file, text] of flows) {
    const runs = text.split('\n').reduce((acc, line) => {
      const indent = line.search(/\S/);
      if (/^\s*-?\s*run:/.test(line)) acc.push({ indent, lines: [line] });
      else if (acc.length > 0 && acc.at(-1).open !== false && (line.trim() === '' || indent > acc.at(-1).indent)) acc.at(-1).lines.push(line);
      else if (acc.length > 0) acc.at(-1).open = false;
      return acc;
    }, []);
    for (const r of runs) assert.doesNotMatch(r.lines.join('\n'), /\$\{\{/, `${file}: ${r.lines[0].trim()}`);
  }
});

test('every checkout keeps no credentials', () => {
  for (const [file, text] of flows) {
    const checkouts = text.split('uses: actions/checkout@').length - 1;
    assert.equal(text.split('persist-credentials: false').length - 1, checkouts, file);
  }
});

test('no run takes the local switch', () => {
  for (const [file, text] of flows) assert.doesNotMatch(text, /TEMPLATES_LOCAL_RUN/, file);
});

test('the untrusted review: pull_request, read-only, no secret, the guard first', () => {
  const text = read('review.yml');
  assert.match(text, /^on:\n {2}pull_request:/m);
  assert.doesNotMatch(text, /pull_request_target|secrets\.|vars\.|write/);
  assert.match(text, /^permissions:\n {2}contents: read$/m);
  assert.ok(text.indexOf('scripts/guard.mjs') < text.indexOf('npm ci'), 'the guard runs before anything is installed');
  assert.match(text, /npm ci --prefix engine --ignore-scripts/);
  assert.match(text, /node scripts\/review\.mjs "\$FOLDER"/);
  assert.match(text, /FOLDER: \$\{\{ steps\.guard\.outputs\.folder \}\}/);
  assert.match(text, /cancel-in-progress: true/);
});

test('the trusted review: main only, its three permissions, never the head checked out', () => {
  const text = read('review-trusted.yml');
  assert.match(text, /workflow_run:\n {4}workflows: \[Review\]/);
  assert.match(text, /pull_request_target:\n {4}types: \[labeled, unlabeled\]/);
  assert.match(text, /github\.event\.label\.name == 'author-confirmed'/);
  assert.match(text, /^permissions: \{\}$/m);
  assert.match(text, /permissions:\n {6}contents: read\n {6}pull-requests: write\n {6}statuses: write\n/);
  assert.match(text, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.doesNotMatch(text, /ref: \$\{\{ github\.event\.(pull_request|workflow_run)|actions\/download-artifact|actions\/cache/);
  assert.doesNotMatch(text, /R2_ACCESS_KEY_ID|R2_BUCKET|LEDGER/, 'the downloads bucket and the deploy key are never here');
});

test('publishing: pushes to main on a template folder, a read-only token, the ledger by deploy key, never cancelled half way', () => {
  const text = read('publish.yml');
  assert.match(text, /push:\n {4}branches: \[main\]\n {4}paths:\n {6}- 'templates\/\*\/\*\*'/);
  assert.match(text, /workflow_dispatch:/);
  assert.doesNotMatch(text, /pull_request|contents: write/);
  assert.match(text, /permissions:\n {6}contents: read/);
  assert.match(text, /cancel-in-progress: false/);
  for (const name of ['vars.R2_ACCOUNT_ID', 'vars.R2_BUCKET', 'secrets.R2_ACCESS_KEY_ID', 'secrets.R2_SECRET_ACCESS_KEY', 'vars.LISTING_SHOTS_BUCKET', 'vars.LISTING_SHOTS_BASE_URL', 'secrets.LISTING_SHOTS_ACCESS_KEY_ID', 'secrets.LISTING_SHOTS_SECRET_ACCESS_KEY']) assert.ok(text.includes(name), name);
  const refuse = text.slice(text.indexOf('- name: Refuse to start'), text.indexOf('- name: Install'));
  for (const name of ['TEMPLATES_LEDGER_DEPLOY_KEY', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) assert.ok(refuse.includes(name), name);
  const commit = text.slice(text.indexOf('- name: Commit the ledger'));
  assert.match(commit, /DEPLOY_KEY: \$\{\{ secrets\.TEMPLATES_LEDGER_DEPLOY_KEY \}\}/);
  assert.match(commit, /StrictHostKeyChecking=yes/);
  assert.equal(text.split('secrets.TEMPLATES_LEDGER_DEPLOY_KEY }}').length - 1, 1, 'the key is in one step only');
});

test('the tests install the engine folder for the re-encoder', () => {
  assert.match(read('test.yml'), /npm ci --prefix engine --ignore-scripts[\s\S]*npm test/);
});
