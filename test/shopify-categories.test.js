const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyProduct, aggregateCategories, fetchCategoryReport, validateRange } = require('../lib/shopify-categories');
const row = (extra = {}) => ({ day: '2026-11-01', product_title: 'Smooth Instant Coffee', product_type: 'Instant Coffee', net_sales: '100.00', net_items_sold: '2', ...extra });
test('mapping gives starter packs priority and uses variants to distinguish beans and ground', () => {
  assert.equal(classifyProduct(row({ product_title: 'Instant Coffee Starter Pack' })), 'Starter Packs');
  assert.equal(classifyProduct({ product_title: 'Coffee Bag Starter Pack', product_type: '' }), 'Starter Packs');
  assert.equal(classifyProduct({ product_title: 'Beans & Ground - Bulk Buy', product_type: 'Beans & Ground', product_variant_title: '6x 200g / Whole Beans' }), 'Beans');
  assert.equal(classifyProduct({ product_title: 'Beans & Ground', product_type: 'Beans & Ground', product_variant_title: 'Ground' }), 'Ground');
  assert.equal(classifyProduct({ product_title: 'Coffee Bag Taster Pack', product_type: 'Taster Pack' }), 'Coffee Bags');
  assert.equal(classifyProduct({ product_title: 'Espresso Coffee Concentrate' }), 'Concentrate');
  assert.equal(classifyProduct({ product_title: 'Instant Hot Chocolate', product_type: 'Vending Chocolate' }), 'Other / Unmapped');
  assert.equal(classifyProduct({ product_title: 'Coffee Bags Gift Mug', product_type: 'Merch' }), 'Other / Unmapped');
  assert.equal(classifyProduct({ product_title: 'Beans & Ground', product_type: 'Beans & Ground' }), 'Other / Unmapped');
});
test('aggregation preserves negative returns, unmapped sales and zero activity days', () => {
  const result = aggregateCategories([row(), row({ day: '2026-11-03', net_sales: '-50', net_items_sold: '-1' }), row({ product_title: 'Mug', product_type: 'Merch', net_sales: '10', net_items_sold: '1' })], '2026-11-01', '2026-11-03');
  assert.deepEqual(result.series[0].daily, [100, 0, -50]);
  assert.equal(result.series[0].netSales, 50);
  assert.equal(result.series[0].units, 1);
  assert.equal(result.series.at(-1).netSales, 10);
  assert.equal(result.products.length, 2);
  assert.throws(() => aggregateCategories([row({ net_sales: null })], '2026-11-01', '2026-11-03'));
  assert.throws(() => aggregateCategories([row({ day: '2026-10-31' })], '2026-11-01', '2026-11-03'));
});
test('invalid and excessively large ranges are rejected', () => {
  for (const [start, end] of [['2026-02-30', '2026-03-01'], ['2026-11-02', '2026-11-01'], ['2020-01-01', '2026-01-01'], ['2026-01-01 OR true', '2026-11-01']]) assert.throws(() => validateRange(start, end));
});
const env = { SHOPIFY_SHOP_DOMAIN: 'test.myshopify.com', SHOPIFY_ACCESS_TOKEN: 'test' };
const response = rows => ({ ok: true, json: async () => ({ data: { shop: { currencyCode: 'GBP', ianaTimezone: 'Europe/London' }, shopifyqlQuery: { tableData: { rows }, parseErrors: [] } } }) });
test('live fetch uses dates, checks totals independently and rejects a partial breakdown', async () => {
  const fetchImpl = async (url, options) => {
    const q = JSON.parse(options.body).variables.q;
    assert.match(q, /SINCE 2026-11-01 UNTIL 2026-11-03/);
    return response(q.includes('GROUP BY') ? [row()] : [{ net_sales: '100', net_items_sold: '2' }]);
  };
  const result = await fetchCategoryReport(env, '2026-11-01', '2026-11-03', fetchImpl);
  assert.equal(result.currency, 'GBP');
  assert.equal(result.series[0].netSales, 100);
  await assert.rejects(fetchCategoryReport(env, '2026-11-01', '2026-11-03', async (url, options) => response(JSON.parse(options.body).variables.q.includes('GROUP BY') ? [row()] : [{ net_sales: '200', net_items_sold: '4' }])), /does not reconcile/);
});
test('source errors and missing data are never treated as zero sales', async () => {
  await assert.rejects(fetchCategoryReport(env, '2026-11-01', '2026-11-01', async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(fetchCategoryReport(env, '2026-11-01', '2026-11-01', async () => ({ ok: true, json: async () => ({ data: { shopifyqlQuery: { parseErrors: ['denied'] } } }) })), /could not be parsed/);
});
test('row-limit responses are replaced by complete non-overlapping date slices', async () => {
  const slices = [];
  const result = await fetchCategoryReport(env, '2026-11-01', '2026-11-02', async (url, options) => {
    const q = JSON.parse(options.body).variables.q;
    if (!q.includes('GROUP BY')) return response([{ net_sales: '200', net_items_sold: '4' }]);
    if (q.includes('SINCE 2026-11-01 UNTIL 2026-11-02')) return response(Array(10000).fill(row()));
    const day = q.match(/SINCE (\d{4}-\d{2}-\d{2})/)[1];
    slices.push(day);
    return response([row({ day })]);
  });
  assert.deepEqual(slices, ['2026-11-01', '2026-11-02']);
  assert.deepEqual(result.series[0].daily, [100, 100]);
});
