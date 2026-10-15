// test/order-exclusions.test.js
const { test, mock } = require('node:test');
const assert = require('node:assert');
const { classifyOrder, inScope, auditOrders, storeLocalToIso } = require('../lib/order-exclusions');
const { dryRunTstrialAudit } = require('../lib/shopify-order-audit');

test('classifyOrder excludes tstrial without subscription tag, case/whitespace insensitive', () => {
  assert.strictEqual(classifyOrder({ discountCodes: ['tstrial'], tags: [] }).status, 'exclude');
  assert.strictEqual(classifyOrder({ discountCodes: [' TSTRIAL '], tags: ['promotion'] }).status, 'exclude');
  assert.strictEqual(classifyOrder({ discountCodes: ['x', 'tstrial'], tags: [] }).status, 'exclude');
});

test('classifyOrder keeps subscription-tagged and unrelated orders', () => {
  assert.strictEqual(classifyOrder({ discountCodes: ['tstrial'], tags: ['Subscription'] }).status, 'keep');
  assert.strictEqual(classifyOrder({ discountCodes: ['tstrial'], tags: ['subscription-renewal'] }).status, 'keep');
  assert.strictEqual(classifyOrder({ discountCodes: ['tstrial-extra'], tags: [] }).status, 'keep');
  assert.strictEqual(classifyOrder({ discountCodes: [], tags: [] }).status, 'keep');
});

test('classifyOrder flags missing or malformed metadata as unresolved', () => {
  assert.strictEqual(classifyOrder({ discountCodes: undefined, tags: [] }).status, 'unresolved');
  assert.strictEqual(classifyOrder({ discountCodes: ['tstrial'], tags: null }).status, 'unresolved');
  assert.strictEqual(classifyOrder({ discountCodes: [1], tags: [] }).status, 'unresolved');
});

test('inScope is start-inclusive, end-exclusive, and open when no scope is given', () => {
  const scope = { from: '2026-10-07T19:00:00Z', to: '2026-10-08T00:00:00Z' };
  assert.strictEqual(inScope('2026-10-07T19:00:00Z', scope), true);
  assert.strictEqual(inScope('2026-10-08T00:00:00Z', scope), false);
  assert.strictEqual(inScope('2026-10-07T18:59:59Z', scope), false);
  assert.strictEqual(inScope('2020-01-01T00:00:00Z', undefined), true);
  assert.strictEqual(inScope('garbage', scope), false);
});

test('auditOrders dedupes by id, applies scope, and summarises', () => {
  const base = { discountCodes: ['tstrial'], tags: [], createdAt: '2026-10-07T20:00:00Z' };
  const audit = auditOrders([
    { id: 1, ...base },
    { id: 1, ...base },
    { id: 2, ...base, tags: ['subscription'] },
    { id: 3, ...base, tags: undefined },
    { id: 4, ...base, createdAt: '2026-01-01T00:00:00Z' },
  ], { from: '2026-10-07T00:00:00Z', to: '2026-10-09T00:00:00Z' });
  assert.strictEqual(audit.considered, 3);
  assert.deepStrictEqual(audit.excluded, [{ id: 1, reason: 'tstrial_without_subscription' }]);
  assert.deepStrictEqual(audit.retainedSubscription, [{ id: 2 }]);
  assert.strictEqual(audit.unresolved.length, 1);
});

test('dryRunTstrialAudit paginates through all order pages', async () => {
  const originalFetch = global.fetch;
  const pages = [
    { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: [{ id: 'a', createdAt: '2026-10-07T20:00:00Z', discountCodes: ['tstrial'], tags: [] }] },
    { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: 'b', createdAt: '2026-10-07T21:00:00Z', discountCodes: ['tstrial'], tags: ['subscription'] }] },
  ];
  let i = 0;
  global.fetch = mock.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { orders: pages[i++] } }) }));
  try {
    const audit = await dryRunTstrialAudit({ shopDomain: 't.myshopify.com', accessToken: 'tok' });
    assert.strictEqual(audit.excluded.length, 1);
    assert.strictEqual(audit.retainedSubscription.length, 1);
    assert.strictEqual(global.fetch.mock.callCount(), 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('storeLocalToIso converts UK wall-clock time across BST and GMT', () => {
  assert.strictEqual(storeLocalToIso('2026-10-07T19:00'), '2026-10-07T18:00:00.000Z');
  assert.strictEqual(storeLocalToIso('2026-12-07T19:00'), '2026-12-07T19:00:00.000Z');
  assert.strictEqual(storeLocalToIso('2026-10-25T00:30'), '2026-10-24T23:30:00.000Z');
  assert.throws(() => storeLocalToIso('2026-10-07 19:00'));
});
