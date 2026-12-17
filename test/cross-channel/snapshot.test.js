const { test } = require('node:test');
const assert = require('node:assert/strict');
const { HEADER, fetchVariantSnapshot, snapshotRows } = require('../../lib/shopify-snapshot');
const { syncSnapshot } = require('../../lib/sync-snapshot');
const { deriveSnapshotSignals, parseRecords, fetchSnapshotEvents } = require('../../lib/cross-channel/sources/snapshot-signals');

const env = { SHOPIFY_SHOP_DOMAIN: 'x', SHOPIFY_ACCESS_TOKEN: 't', GOOGLE_SHEET_ID: 's', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'e', GOOGLE_SERVICE_ACCOUNT_KEY: 'k' };
const variant = (o = {}) => ({ id: 'gid://shopify/ProductVariant/1', sku: 'A', title: '100g', price: '9.99', compareAtPrice: null, inventoryQuantity: 5, inventoryPolicy: 'DENY', availableForSale: true, inventoryItem: { tracked: true }, product: { title: 'Instant', productType: 'Instant Coffee', status: 'ACTIVE' }, ...o });

test('snapshot rows: only live products, numbers kept as numbers, blanks stay blank', () => {
  const rows = snapshotRows('2026-12-17', [variant(), variant({ id: 'gid://shopify/ProductVariant/2', product: { title: 'Old', status: 'DRAFT' } }), variant({ id: 'gid://shopify/ProductVariant/3', title: 'Default Title', compareAtPrice: '12.00', inventoryQuantity: null })]);
  assert.equal(rows.length, 2); assert.equal(rows[0].length, HEADER.length);
  assert.deepEqual(rows[0].slice(0, 3), ['2026-12-17', '1', 'A']);
  assert.equal(rows[0][6], 9.99); assert.equal(rows[1][4], ''); assert.equal(rows[1][7], 12); assert.equal(rows[1][8], '');
});

test('snapshot fetch pages through all variants and fails loudly on errors', async () => {
  let n = 0;
  const pages = async () => ({ ok: true, json: async () => ({ data: { shop: { ianaTimezone: 'Europe/London' }, productVariants: { pageInfo: { hasNextPage: n++ === 0, endCursor: 'c' }, nodes: [variant()] } } }) });
  assert.equal((await fetchVariantSnapshot(env, pages)).variants.length, 2);
  await assert.rejects(fetchVariantSnapshot(env, async () => ({ ok: true, json: async () => ({ errors: [{}] }) })), /failed/);
  await assert.rejects(fetchVariantSnapshot({}, pages), /not configured/);
});

test('daily sync appends once per day, creates the tab, refuses empty or unconfigured runs', async () => {
  const appended = []; let existing = ['snapshot_date'];
  const deps = { getAccessToken: async () => 'tok', fetchVariantSnapshot: async () => ({ variants: [variant()], shop: { ianaTimezone: 'Europe/London' } }),
    ensureTab: async () => true, readColumn: async () => existing, appendRows: async a => appended.push(a) };
  const first = await syncSnapshot(env, deps);
  assert.equal(first.skipped, false); assert.equal(first.rows, 1); assert.equal(appended.length, 1);
  existing = ['snapshot_date', first.date];
  assert.equal((await syncSnapshot(env, deps)).skipped, true); assert.equal(appended.length, 1);
  await assert.rejects(syncSnapshot(env, { ...deps, fetchVariantSnapshot: async () => ({ variants: [], shop: {} }) }), /no live variants/);
  await assert.rejects(syncSnapshot({}, deps), /Missing required/);
});

const rec = (d, o = {}) => ({ snapshot_date: d, variant_id: '1', product: 'Instant', variant: '100g', price: 10, tracked: true, available_for_sale: true, inventory_quantity: 5, ...o });
test('price changes and stock-outs are derived from consecutive snapshots', () => {
  const ev = deriveSnapshotSignals([rec('2026-12-01'), rec('2026-12-02', { price: 12 }), rec('2026-12-03', { price: 12, inventory_quantity: 0, available_for_sale: false }), rec('2026-12-04', { price: 12, inventory_quantity: 0, available_for_sale: false }), rec('2026-12-05', { price: 12 })]);
  const price = ev.find(e => e.type === 'price_change'), so = ev.find(e => e.type === 'stockout');
  assert.match(price.title, /rise.*£10\.00 → £12\.00/); assert.equal(price.start_at, '2026-12-02');
  assert.equal(so.start_at, '2026-12-03'); assert.equal(so.end_at, '2026-12-04');
  assert.equal(ev.length, 2);
});
test('items that keep selling at zero stock, untracked items and unchanged prices make no signals', () => {
  const ev = deriveSnapshotSignals([rec('2026-12-01'), rec('2026-12-02', { inventory_quantity: 0, available_for_sale: true }), rec('2026-12-03', { tracked: false, inventory_quantity: 0, available_for_sale: false })]);
  assert.deepEqual(ev, []);
  const open = deriveSnapshotSignals([rec('2026-12-01'), rec('2026-12-02', { inventory_quantity: 0, available_for_sale: false })]);
  assert.equal(open[0].end_at, '2026-12-02', 'still out of stock on the latest snapshot');
});
test('snapshot reader: header check, missing tab and too-little history are reported, never silent', async () => {
  const R = { start: '2026-12-01', end: '2026-12-14' };
  const good = [HEADER, ['2026-12-01', '1', 'A', 'P', '', 't', '10', '', '5', 'yes', 'no', 'yes']];
  assert.equal(parseRecords(good)[0].price, 10);
  assert.throws(() => parseRecords([['x']]), /header/);
  const gt = async () => 'tok';
  assert.match((await fetchSnapshotEvents({}, R)).unavailable, /not configured/);
  assert.match((await fetchSnapshotEvents(env, R, { getAccessToken: gt, readRowsBetween: async () => { throw new Error('Sheets read failed (400)'); } })).unavailable, /not run/);
  assert.match((await fetchSnapshotEvents(env, R, { getAccessToken: gt, readRowsBetween: async () => good })).unavailable, /at least 2/);
  await assert.rejects(fetchSnapshotEvents(env, R, { getAccessToken: gt, readRowsBetween: async () => { throw new Error('Sheets read failed (500)'); } }), /500/);
});

test('range read: only the needed date runs are requested, header always, out-of-order rows tolerated', async () => {
  const { readRowsBetween } = require('../../lib/google-sheets-writer');
  const col = ['snapshot_date', '2026-01-01', '2026-01-01', '2026-11-20', '2026-11-20', '2026-12-05', '2026-01-02', '2026-12-06'];
  const calls = [];
  global.fetch = async url => {
    calls.push(String(url));
    if (/values\/[^:?]*A%3AA/.test(url)) return { ok: true, json: async () => ({ values: col.map(d => [d]) }) };
    const rows = { 'A1:L1': [HEADER], 'A4:L6': [['2026-11-20', 'a'], ['2026-11-20', 'b'], ['2026-12-05', 'c']], 'A8:L8': [['2026-12-06', 'd']] };
    const ranges = [...String(url).matchAll(/ranges=([^&]+)/g)].map(m => decodeURIComponent(m[1]).split('!')[1]);
    return { ok: true, json: async () => ({ valueRanges: ranges.map(r => ({ values: rows[r] })) }) };
  };
  try {
    const out = await readRowsBetween({ accessToken: 't', sheetId: 's', tabName: 'ShopifySnapshots', from: '2026-11-15', to: '2026-12-14' });
    assert.equal(out.length, 1 + 4); assert.deepEqual(out[0], HEADER);
    assert.ok(calls.every(c => !/2026-01/.test(decodeURIComponent(c))));
    assert.match(decodeURIComponent(calls[1]), /A4:L6.*A8:L8/);
  } finally { delete global.fetch; }
});

test('cron route: sync-shopify runs the snapshot only with ?job=snapshot and still needs the cron secret', async () => {
  process.env.CRON_SECRET = 'sek';
  const handler = require('../../api/sync-shopify').default;
  const out = () => { const r = { code: null, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; }, send(b) { r.body = b; return r; } }; return r; };
  const denied = out();
  await handler({ url: '/api/sync-shopify?job=snapshot', headers: {} }, denied);
  assert.equal(denied.code, 401);
  const failing = out(); // no Shopify/Google env in tests: the snapshot branch must fail on its own configuration check
  await handler({ url: '/api/sync-shopify?job=snapshot', headers: { authorization: 'Bearer sek' } }, failing);
  assert.equal(failing.code, 500); assert.match(failing.body.error, /Missing required environment variable/);
});
