const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deriveSpendPushes, inRange } = require('../../lib/cross-channel/signals');
const { validateEvents } = require('../../lib/cross-channel/mappings');
const { fetchThemeEvents, fetchDiscountEvents } = require('../../lib/cross-channel/sources/shopify-signals');
const { buildReport } = require('../../lib/cross-channel');

const days = n => Array.from({ length: n }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
const env = { SHOPIFY_SHOP_DOMAIN: 'x.myshopify.com', SHOPIFY_ACCESS_TOKEN: 't' };
const reply = body => async () => ({ ok: true, status: 200, json: async () => body });

test('spend push: needs a jump over the prior 7-day average, merges consecutive days, ignores gaps and small spend', () => {
  const d = days(14);
  const meta = [100, 100, 100, 100, 100, 100, 100, 200, 210, 100, 100, 100, 100, 100];
  const out = deriveSpendPushes({ meta }, d, { meta: 'Meta' });
  assert.equal(out.length, 1);
  assert.equal(out[0].start_at, '2026-11-08'); assert.equal(out[0].end_at, '2026-11-09'); assert.equal(out[0].type, 'spend_push');
  assert.equal(deriveSpendPushes({ meta: meta.map(v => v / 10) }, d, { meta: 'Meta' }).length, 0, 'below the minimum spend');
  const gap = [...meta]; gap[3] = null;
  assert.equal(deriveSpendPushes({ meta: gap }, d, { meta: 'Meta' }).length, 0, 'missing day in lookback is never read as zero');
  assert.equal(deriveSpendPushes({ meta: null }, d, { meta: 'Meta' }).length, 0);
});

test('signal types and sides are validated; untyped rows default to promo', () => {
  const e = (o = {}) => ({ event_id: 'a', start_at: '2026-11-01', end_at: '2026-11-02', status: 'planned', ...o });
  const r = validateEvents([e(), e({ event_id: 'b', type: 'launch', side: 'amazon' }), e({ event_id: 'c', type: 'nonsense' }), e({ event_id: 'd', side: 'moon' })]);
  assert.deepEqual(r.valid.map(v => v.type), ['promo', 'launch']);
  assert.deepEqual(r.rejected.map(v => v.problem), ['invalid type', 'invalid side']);
  assert.ok(inRange({ start_at: '2026-10-01', end_at: '2026-11-05' }, '2026-11-01', '2026-11-30'));
  assert.ok(!inRange({ start_at: '2026-12-01', end_at: '2026-12-05' }, '2026-11-01', '2026-11-30'));
});

test('Shopify signals: missing scope is reported as unavailable, not as no events', async () => {
  const denied = reply({ data: null, errors: [{ message: 'denied', extensions: { code: 'ACCESS_DENIED', requiredAccess: '`read_themes` access scope.' } }] });
  const t = await fetchThemeEvents(env, denied);
  assert.deepEqual(t.events, []); assert.match(t.unavailable, /read_themes/);
  assert.match((await fetchDiscountEvents({}, denied)).unavailable, /not configured/);
});

test('Shopify signals: themes and discounts map to dated events', async () => {
  const t = await fetchThemeEvents(env, reply({ data: { themes: { nodes: [
    { id: 'g/1', name: 'Dawn', role: 'MAIN', createdAt: '2026-10-01T09:00:00Z', updatedAt: '2026-11-20T10:00:00Z' },
    { id: 'g/2', name: 'Old', role: 'DEMO', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' }] } } }));
  assert.deepEqual(t.events.map(e => [e.type, e.start_at]), [['site_change', '2026-10-01'], ['site_change', '2026-11-20']]);
  const node = (id, discount) => ({ id, discount });
  const d = await fetchDiscountEvents(env, reply({ data: { discountNodes: { pageInfo: { hasNextPage: false }, nodes: [
    node('g/9', { title: 'BF40', startsAt: '2026-11-23T00:00:00Z', endsAt: '2026-11-30T00:00:00Z', status: 'EXPIRED', asyncUsageCount: 123 }),
    node('g/10', { title: 'Free Flask with Starter Pack', startsAt: '2027-01-01T00:00:00Z', endsAt: null, status: 'SCHEDULED' }),
    node('g/11', { title: 'Sarah20', startsAt: '2026-12-07T00:00:00Z', endsAt: null, status: 'ACTIVE', asyncUsageCount: 1 }),
    node('g/12', { title: 'TESTBF40TEST', startsAt: '2026-11-20T00:00:00Z', endsAt: null, status: 'EXPIRED', asyncUsageCount: 500 }),
    node('g/13', { title: 'BF40TEST', startsAt: '2026-11-19T00:00:00Z', endsAt: null, status: 'EXPIRED' }),
    node('g/14', {})] } } }));
  assert.deepEqual(d.events.map(e => [e.title, e.status, e.end_at]), [['Discount: BF40 (123 uses)', 'completed', '2026-11-30'], ['Discount: Free Flask with Starter Pack', 'planned', '2027-01-01']]);
});

test('report merges manual, Shopify and derived signals inside the range and shows scope gaps in sources', async () => {
  const report = await buildReport({}, { start: '2026-11-01', end: '2026-11-14' }, {
    fetchSpend: async (_e, platform) => ({ facts: days(14).map((d, i) => ({ day: d, platform, spend: i === 9 ? 300 : 100 })), currencies: ['GBP'], fetchedAt: 'now' }),
    fetchShopify: async () => ({ facts: [], currency: 'GBP', timeZone: 'Europe/London', fetchedAt: 'now' }),
    fetchAmazonSc: async () => { const e = new Error('x'); e.unavailable = true; throw e; },
    fetchAmazonVc: async () => { const e = new Error('x'); e.unavailable = true; throw e; },
    fetchThemeEvents: async () => ({ events: [], unavailable: 'Shopify app needs scope: read_themes' }),
    fetchDiscountEvents: async () => ({ events: [{ event_id: 'd1', type: 'promo', status: 'completed', title: 'Discount: X', start_at: '2026-11-05', end_at: '2026-11-06' }, { event_id: 'd2', type: 'promo', status: 'completed', title: 'Out', start_at: '2026-01-05', end_at: '2026-01-06' }] }),
  });
  const titles = report.events.map(e => e.title);
  assert.ok(titles.includes('Discount: X')); assert.ok(!titles.includes('Out'));
  assert.equal(report.events.filter(e => e.type === 'spend_push').length, 2);
  const themes = report.sources.find(s => s.id === 'shopify-themes');
  assert.equal(themes.status, 'unavailable'); assert.match(themes.note, /read_themes/);
});

test('approved campaign mapping file: every row is valid and allocates to a known category', () => {
  const { CATEGORIES } = require('../../lib/shopify-categories');
  const { allocateCampaign } = require('../../lib/cross-channel/mappings');
  const rows = require('../../lib/cross-channel/data/campaign-mapping.json');
  assert.ok(rows.length > 0);
  const keys = new Set();
  for (const r of rows) {
    assert.ok(CATEGORIES.includes(r.category), r.category);
    assert.equal(r.approval_status, 'approved');
    const k = r.platform + r.campaign_id; assert.ok(!keys.has(k), 'duplicate ' + k); keys.add(k);
    assert.equal(allocateCampaign(rows, r.platform, r.account_id, r.campaign_id, '2026-12-01')[0].category, r.category);
  }
});

test('Starter-offer revenue: whole orders that used a Starter Pack discount, summed per day; long ranges split', async () => {
  const { fetchStarterOfferDaily } = require('../../lib/cross-channel/sources/shopify');
  const calls = [];
  const fake = async (_url, opts) => {
    const q = JSON.parse(opts.body).variables.q; calls.push(q);
    const rows = /discount_name/.test(q) ? [{ day: '2026-12-01', order_id: '1', net_sales: '10' }, { day: '2026-12-02', order_id: '2', net_sales: '4' }]
      : [{ day: '2026-12-01', order_id: '1', net_sales: '40' }, { day: '2026-12-01', order_id: '3', net_sales: '99' }, { day: '2026-12-02', order_id: '2', net_sales: '25' }];
    return { ok: true, json: async () => ({ data: { shopifyqlQuery: { parseErrors: [], tableData: { rows } } } }) };
  };
  const r = await fetchStarterOfferDaily(env, '2026-12-01', '2026-12-02', fake);
  assert.deepEqual(r.days, [{ day: '2026-12-01', value: 40 }, { day: '2026-12-02', value: 25 }]);
  assert.equal(r.orders, 2);
  await assert.rejects(fetchStarterOfferDaily({}, '2026-12-01', '2026-12-02', fake), /not configured/);
  const bad = async () => ({ ok: true, json: async () => ({ data: { shopifyqlQuery: { parseErrors: ['x'], tableData: { rows: [] } } } }) });
  await assert.rejects(fetchStarterOfferDaily(env, '2026-12-01', '2026-12-02', bad), /failed/);
});
