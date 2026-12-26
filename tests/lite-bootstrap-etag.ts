// Lite-bootstrap ETag contract: unchanged payload revalidates to 304,
// any data change produces a new ETag, old clients without If-None-Match
// always get the full 200 body.
// Run: bun tests/lite-bootstrap-etag.ts
import assert from 'node:assert';
import {
  computeLiteBootstrapEtag,
  ifNoneMatchMatches,
} from '../src/server/liteBootstrapEtag.ts';

const payload = {
  lite: true,
  merchant_open_states: [{ id: 'm1', is_open_now: true, is_open: true }],
  customer: { id: 'c1' },
  orders: [{ id: 'o1', status: 'preparing' }],
  trips: [],
  parcels: [],
  ratings: [],
  pending_ratings: [],
  wallet: { available_balance: 10 },
  notifications: [{ id: 'n1', is_read: false }],
};

const body = JSON.stringify(payload);
const etag = computeLiteBootstrapEtag(body);
assert.match(etag, /^W\/"[0-9a-f]{64}"$/);

// Same body -> same ETag (second poll revalidates to 304).
assert.equal(computeLiteBootstrapEtag(JSON.stringify(payload)), etag);
assert.equal(ifNoneMatchMatches(etag, etag), true);
assert.equal(ifNoneMatchMatches(`"stale", ${etag}`, etag), true);
assert.equal(ifNoneMatchMatches('*', etag), true);

// Old client without the header -> no match -> full 200 body.
assert.equal(ifNoneMatchMatches(undefined, etag), false);
assert.equal(ifNoneMatchMatches('', etag), false);

// Any data change -> new ETag -> full 200 body.
const changed = { ...payload, orders: [{ id: 'o1', status: 'delivered' }] };
const changedEtag = computeLiteBootstrapEtag(JSON.stringify(changed));
assert.notEqual(changedEtag, etag);
assert.equal(ifNoneMatchMatches(etag, changedEtag), false);

console.log(
  `lite-bootstrap-etag: ok (sample lite body ${Buffer.byteLength(body)} bytes, etag ${etag.slice(0, 18)}...)`,
);
