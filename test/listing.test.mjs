import assert from 'node:assert/strict';
import test from 'node:test';

import { LISTING, listingPlan } from '../scripts/lib/listing.mjs';

test('the listing: each page light and dark, a big and a small picture, without the page for a wrong address', () => {
  const site = { home: 'home', notFound: 'missing', languages: ['en', 'ar'], pages: [{ id: 'home', address: '' }, { id: 'menu', address: 'menu' }, { id: 'missing', address: 'missing' }] };
  assert.deepEqual(listingPlan(site, '/b').map((p) => [p.page, p.scheme, p.path, p.src, p.thumb]), [
    ['home', 'light', '/b/', 'home-light.webp', 'home-light-t.webp'],
    ['home', 'dark', '/b/', 'home-dark.webp', 'home-dark-t.webp'],
    ['menu', 'light', '/b/menu', 'menu-light.webp', 'menu-light-t.webp'],
    ['menu', 'dark', '/b/menu', 'menu-dark.webp', 'menu-dark-t.webp'],
  ]);
  assert.deepEqual([LISTING.width * LISTING.sharp, LISTING.height * LISTING.sharp], [1920, 1200]);
});
