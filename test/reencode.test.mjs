// The re-encoder on real pictures, with the sharp engine/ pins.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { isPicture, loadSharp, MAX_BYTES, reencodeFiles, reencodeOne, typeOf } from '../scripts/lib/reencode.mjs';

const sharp = loadSharp();
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const plain = (width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background: { r: 200, g: 100, b: 50 } } });

test('pictures are the four raster types under seeds/ and assets/pictures/', () => {
  assert.equal(isPicture('assets/pictures/a.png'), true);
  assert.equal(isPicture('seeds/menu/a.JPG'), true);
  assert.equal(isPicture('site/fonts/a.png'), false);
  assert.equal(isPicture('assets/pictures/a.svg'), false);
  assert.equal(typeOf(Buffer.from('GIF89a......')), 'gif');
  assert.equal(typeOf(Buffer.from('nothing')), null);
});

test('each format comes out as itself, without metadata, the same bytes every time', async () => {
  const inputs = {
    png: await plain().png().withMetadata({ density: 300 }).toBuffer(),
    jpeg: await plain().jpeg().withExif({ IFD0: { Copyright: 'someone', Make: 'a camera' } }).toBuffer(),
    webp: await plain().webp().withExif({ IFD0: { Copyright: 'someone' } }).toBuffer(),
    gif: await plain().gif().toBuffer(),
  };
  for (const [type, bytes] of Object.entries(inputs)) {
    const a = await reencodeOne(bytes, type, sharp);
    const b = await reencodeOne(bytes, type, sharp);
    assert.ok(a.bytes.equals(b.bytes), `${type}: deterministic`);
    assert.equal(typeOf(a.bytes), type);
    const meta = await sharp(a.bytes).metadata();
    assert.equal(meta.exif, undefined, `${type}: no exif`);
    assert.equal(meta.xmp, undefined, `${type}: no xmp`);
    assert.equal(meta.width, 40);
  }
});

test('a JPEG is turned upright before its orientation goes', async () => {
  const sideways = await plain(40, 30).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const out = await reencodeOne(sideways, 'x.jpg', sharp);
  const meta = await sharp(out.bytes).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [30, 40, undefined]);
});

test('an animated GIF keeps its frames', async () => {
  const two = await sharp([
    { create: { width: 10, height: 10, channels: 4, background: '#f00' } },
    { create: { width: 10, height: 10, channels: 4, background: '#00f' } },
  ], { join: { animated: true } }).gif().toBuffer();
  const out = await reencodeOne(two, 'a.gif', sharp);
  assert.equal((await sharp(out.bytes, { animated: true }).metadata()).pages, 2);
});

test('too wide, damaged or too large once encoded must be fixed', async () => {
  const wide = await plain(8193, 2).png().toBuffer();
  assert.equal((await reencodeOne(wide, 'w.png', sharp)).finding.code, 'picture-dimensions');
  const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not a png at all')]);
  const bad = await reencodeOne(broken, 'b.png', sharp);
  assert.equal(bad.finding.code, 'picture-unreadable');
  assert.equal(bad.finding.level, 'must-fix');
  assert.equal((await reencodeOne(Buffer.from('plain text'), 't.png', sharp)).finding.code, 'picture-unreadable');
  // A stand-in for sharp whose output is one byte over the cap.
  const fat = () => ({ metadata: async () => ({ width: 10, height: 10 }), png: function png() { return this; }, toBuffer: async () => Buffer.alloc(MAX_BYTES + 1) });
  assert.equal((await reencodeOne(await plain().png().toBuffer(), 'f.png', fat)).finding.code, 'picture-too-large');
});

test('a sample file that names a picture by its hash names the new one', async () => {
  const pic = await plain().png().withMetadata({ density: 300 }).toBuffer();
  const files = new Map([
    ['seeds/menu/cake.png', pic],
    ['seeds/sample.json', Buffer.from(JSON.stringify({ assets: { cake: { file: 'seeds/menu/cake.png', sha256: sha256(pic) } }, other: 'f'.repeat(64) }))],
    ['app/app.json', Buffer.from(`{"note":"${sha256(pic)}"}`)],
    ['site/site.json', Buffer.from('{}')],
  ]);
  const r = await reencodeFiles(files, { sharp });
  assert.deepEqual(r.changed, ['seeds/menu/cake.png']);
  assert.equal(r.count, 1);
  const sample = JSON.parse(r.files.get('seeds/sample.json'));
  assert.equal(sample.assets.cake.sha256, sha256(r.files.get('seeds/menu/cake.png')));
  assert.equal(sample.other, 'f'.repeat(64), 'a hash of no picture stays');
  assert.equal(String(r.files.get('app/app.json')), `{"note":"${sha256(pic)}"}`, 'only seeds/*.json');
  assert.equal(files.get('seeds/menu/cake.png'), pic, 'the input is left as it is');
});

test("the engine's own picture cleaner finds nothing more to take out", async () => {
  const { cleanPicture } = await import('../engine/node_modules/@adminiumjs/adminium/dist/public-api/picture.js');
  for (const [mime, bytes] of [
    ['image/png', await plain().png().withMetadata({ density: 300 }).toBuffer()],
    ['image/jpeg', await plain().jpeg().withExif({ IFD0: { Make: 'a camera' } }).toBuffer()],
    ['image/webp', await plain().webp().withExif({ IFD0: { Make: 'a camera' } }).toBuffer()],
    ['image/gif', await plain().gif().toBuffer()],
  ]) {
    const out = (await reencodeOne(bytes, mime, sharp)).bytes;
    assert.ok(cleanPicture(out, mime).bytes.equals(out), mime);
  }
});
