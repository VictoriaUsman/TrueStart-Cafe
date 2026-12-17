const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fetchCancelledOrderIds, cancelledOrdersWhereBatches } = require('../lib/shopify-cancelled-orders');
const { fetchNewCustomersByMonth } = require('../lib/shopify-sales');

const options = { shopDomain: 'test.myshopify.com', accessToken: 'test' };
const scopes = { currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }, { handle: 'read_all_orders' }] } };
const page = (ids, hasNextPage = false, endCursor = null) => ({ orders: {
  nodes: ids.map((id) => ({ legacyResourceId: id, cancelledAt: '2026-10-01T12:00:00Z' })),
  pageInfo: { hasNextPage, endCursor },
} });
function responses(t, data, calls = []) {
  t.mock.method(global, 'fetch', async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    const next = data.shift();
    assert.ok(next, 'unexpected request');
    return { ok: true, json: async () => ({ data: next }) };
  });
}

test('collects all cancelled pages, deduplicates IDs without losing integer precision', async (t) => {
  const calls = [];
  responses(t, [scopes, page(['9007199254740993'], true, 'next'), page(['9007199254740993', '2'])], calls);
  assert.deepEqual(await fetchCancelledOrderIds(options), ['9007199254740993', '2']);
  assert.equal(calls[2].variables.after, 'next');
  assert.match(calls[1].query, /status:cancelled/);
  assert.doesNotMatch(calls[1].query, /discount|subscription|created_at/);
});

test('refuses history restricted to 60 days', async (t) => {
  responses(t, [{ currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }] } }]);
  await assert.rejects(fetchCancelledOrderIds(options), /read_all_orders/);
});

test('refuses broken pagination', async (t) => {
  responses(t, [scopes, page(['1'], true, 'same'), page(['2'], true, 'same')]);
  await assert.rejects(fetchCancelledOrderIds(options), /pagination/);
});

test('refuses malformed cancellation metadata', async (t) => {
  const invalid = page(['1']);
  invalid.orders.nodes[0].cancelledAt = null;
  responses(t, [scopes, invalid]);
  await assert.rejects(fetchCancelledOrderIds(options), /metadata/);
});

test('cancelled IDs are batched; empty list has no batches; unsafe IDs are rejected', () => {
  assert.deepEqual(cancelledOrdersWhereBatches([]), []);
  assert.deepEqual(cancelledOrdersWhereBatches(['1', '1', '2', '3'], 2), [' WHERE order_id IN (1, 2)', ' WHERE order_id IN (3)']);
  assert.throws(() => cancelledOrdersWhereBatches(['1) OR true']), /Invalid/);
});

test('customer query never falls back to unfiltered counts after lookup failure', async (t) => {
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    calls++;
    return { ok: true, json: async () => ({ errors: [{ message: 'ACCESS_DENIED' }] }) };
  });
  await assert.rejects(fetchNewCustomersByMonth({ ...options, dateFrom: '2026-10-01', dateTo: '2026-10-14' }), /ACCESS_DENIED/);
  assert.equal(calls, 1);
});
