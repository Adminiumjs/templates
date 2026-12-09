// The vendored files are the website's, byte for byte: the upload, the private check, this review and
// the publish read and pack a template with the same code. The re-encoder is the same file in
// Adminiumjs/templates-check.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

test("the shape check and the package reader are adminium-website's at 72e6209", () => {
  assert.equal(sha256('scripts/lib/package-reader.mjs'), '1d5565b0e7e9062fc01886d76219a690c61dc2c7bc4786fe109ffef98183b86d');
  assert.equal(sha256('scripts/lib/template-package.mjs'), 'da73e5a736821de3ed8ae404251d7e63ca2f90d3f486db38db36c14672cbd8bd');
});

test('the files shared with templates-check are pinned', () => {
  const pins = JSON.parse(readFileSync('test/fixtures/shared.json', 'utf8'));
  for (const [path, hash] of Object.entries(pins)) assert.equal(sha256(path), hash, path);
  assert.ok('scripts/lib/reencode.mjs' in pins);
});
