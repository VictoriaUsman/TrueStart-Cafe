const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ratio, blendedRatio, sumStrict } = require('../../lib/cross-channel/metrics');
const { dailySeries, bucketSeries, mondayOf } = require('../../lib/cross-channel/aggregate');
const { allocateCampaign, validateEvents } = require('../../lib/cross-channel/mappings');
const { lagCorrelations, dedupeSqp } = require('../../lib/cross-channel/halo');
const { spendByDay } = require('../../lib/cross-channel/normalize');
const { fetchSpend } = require('../../lib/cross-channel/sources/windsor');
const { buildReport, toCsv } = require('../../lib/cross-channel');

test('ratios come from totals; zero denominators and missing data give null', () => {
  assert.equal(ratio(10, 0), null); assert.equal(ratio(null, 5), null); assert.equal(ratio(0, 5), 0);
  assert.equal(sumStrict([1, null]), null);
  assert.equal(blendedRatio({ spend: { amazonSc: 1, amazonVc: 1, meta: 1, google: 1 }, amazonSales: 50, shopifySales: 50, revenueBasisApproved: false }).value, null);
  assert.equal(blendedRatio({ spend: { amazonSc: 1, amazonVc: 1, meta: 1, google: 1 }, amazonSales: 50, shopifySales: 50, revenueBasisApproved: true }).value, 0.04);
  assert.equal(blendedRatio({ spend: { amazonSc: null, amazonVc: 1, meta: 1, google: 1 }, amazonSales: 50, shopifySales: 50, revenueBasisApproved: true }).value, null);
});
test('missing differs from zero; duplicate facts are rejected, not summed', () => {
  const s = dailySeries([{ day: '2026-11-01', key: 'meta', value: 0 }], ['meta'], '2026-11-01', '2026-11-03');
  assert.deepEqual(s.series.meta, [0, null, null]);
  assert.throws(() => dailySeries([{ day: '2026-11-01', key: 'meta', value: 1 }, { day: '2026-11-01', key: 'meta', value: 1 }], ['meta'], '2026-11-01', '2026-11-03'), /Duplicate/);
});
test('campaign rows aggregate to one spend fact per day before any join', () => {
  const out = spendByDay([{ day: '2026-11-01', platform: 'meta', spend: 5 }, { day: '2026-11-01', platform: 'meta', spend: 7 }]);
  assert.deepEqual(out, [{ day: '2026-11-01', key: 'meta', value: 12 }]);
});
test('weekly buckets start Monday, flag partial weeks and withhold totals with missing days', () => {
  assert.equal(mondayOf('2026-11-04'), '2026-11-02');
  const daily = dailySeries([{ day: '2026-11-04', key: 'a', value: 1 }, { day: '2026-11-05', key: 'a', value: 2 }, { day: '2026-11-06', key: 'a', value: 3 }, { day: '2026-11-07', key: 'a', value: 4 }, { day: '2026-11-08', key: 'a', value: 5 }, { day: '2026-11-09', key: 'a', value: 6 }], ['a'], '2026-11-04', '2026-11-10');
  const w = bucketSeries(daily, 'weekly', '2026-11-04', '2026-11-10');
  assert.equal(w.buckets.length, 2);
  assert.ok(w.buckets.every(b => b.partial));
  assert.equal(w.series.a[0], 15); assert.equal(w.series.a[1], null);
});
test('allocation uses approved effective-dated weights totalling 100%, else Mixed', () => {
  const row = (o = {}) => ({ platform: 'meta', account_id: '1', campaign_id: 'c', category: 'Instant', approval_status: 'approved', valid_from: '2026-01-01', valid_to: null, ...o });
  assert.equal(allocateCampaign([row()], 'meta', '1', 'c', '2026-05-01')[0].category, 'Instant');
  assert.equal(allocateCampaign([row({ allocation_weight: 0.5 }), row({ category: 'Beans', allocation_weight: 0.4 })], 'meta', '1', 'c', '2026-05-01')[0].category, 'Mixed / Unmapped');
  assert.equal(allocateCampaign([row({ approval_status: 'draft' })], 'meta', '1', 'c', '2026-05-01')[0].category, 'Mixed / Unmapped');
  assert.equal(allocateCampaign([row({ valid_from: '2026-06-01' })], 'meta', '1', 'c', '2026-05-01')[0].category, 'Mixed / Unmapped');
  assert.equal(allocateCampaign([row()], 'meta', '2', 'c', '2026-05-01')[0].category, 'Mixed / Unmapped');
});
test('events: duplicate ids and bad dates are rejected', () => {
  const e = (o = {}) => ({ event_id: 'a', start_at: '2026-11-01', end_at: '2026-11-02', status: 'planned', ...o });
  const r = validateEvents([e(), e(), e({ event_id: 'b', end_at: '2026-10-01' })]);
  assert.equal(r.valid.length, 1); assert.equal(r.rejected.length, 2);
});
test('lag direction, constant series and insufficient samples', () => {
  const spend = Array.from({ length: 30 }, (_, i) => (i * 7) % 11);
  const outcome = spend.map((_, i) => (i >= 2 ? spend[i - 2] : 0)); // outcome follows spend by 2 days
  const lags = lagCorrelations(spend, outcome);
  assert.equal(lags.length, 8);
  assert.ok(Math.abs(lags[2].r - 1) < 1e-9);
  assert.equal(lagCorrelations(spend, spend.map(() => 3))[0].status, 'No variation');
  assert.equal(lagCorrelations([1, 2, 3], [1, 2, 3])[0].status, 'Insufficient evidence');
  assert.equal(dedupeSqp([{ query: 'q', marketplace: 'UK', period_start: 'a', period_end: 'b', asin: 1 }, { query: 'q', marketplace: 'UK', period_start: 'a', period_end: 'b', asin: 2 }]).length, 1);
});
test('windsor source isolates accounts and rejects malformed rows', async () => {
  const ok = await fetchSpend({ WINDSOR_API_KEY: 'k' }, 'meta', '2026-11-01', '2026-11-02', async () => [{ account_id: '732629205086', date: '2026-11-01', spend: '4' }]);
  assert.equal(ok.facts[0].spend, 4);
  await assert.rejects(fetchSpend({ WINDSOR_API_KEY: 'k' }, 'meta', '2026-11-01', '2026-11-02', async () => [{ account_id: '999', date: '2026-11-01', spend: '4' }]), /another account/);
  await assert.rejects(fetchSpend({ WINDSOR_API_KEY: 'k' }, 'meta', '2026-11-01', '2026-11-02', async () => [{ account_id: '732629205086', date: '2026-11-01', spend: 'x' }]), /malformed/);
  await assert.rejects(fetchSpend({}, 'meta', '2026-11-01', '2026-11-02'), /not configured/);
});
test('report: a failed source is an error, not zero; blended withheld; no Amazon double counting; CSV export', async () => {
  const shopFacts = [{ day: '2026-11-01', category: 'Instant', value: 100 }, { day: '2026-11-02', category: 'Beans', value: 50 }];
  const report = await buildReport({}, { start: '2026-11-01', end: '2026-11-02' }, {
    fetchSpend: async (env, p) => { if (p === 'google') throw new Error('boom'); return { facts: [{ day: '2026-11-01', platform: 'meta', campaign_id: 'c', spend: 10 }, { day: '2026-11-02', platform: 'meta', campaign_id: 'c', spend: 20 }], currencies: ['GBP'], fetchedAt: 'now' }; },
    fetchShopify: async () => ({ facts: shopFacts, currency: 'GBP', timeZone: 'Europe/London', fetchedAt: 'now' }),
  });
  assert.deepEqual(report.series.meta, [10, 20]);
  assert.deepEqual(report.series.google, [null, null]);
  assert.deepEqual(report.series.shopify, [100, 50]);
  assert.equal(report.sources.find(s => s.id === 'google').status, 'error');
  assert.equal(report.sources.find(s => s.id === 'amazon-sc').status, 'unavailable');
  assert.equal(report.blended.value, null);
  assert.match(toCsv(report), /2026-11-01,2026-11-01,false,10,,100/);
  assert.equal(report.categories.find(c => c.name === 'Instant').shopifySales, 100);
});

test('report: Amazon SC ordered sales are charted separately and a missing day stays a gap', async () => {
  const report = await buildReport({}, { start: '2026-11-01', end: '2026-11-02' }, {
    fetchSpend: async () => ({ facts: [], currencies: [], fetchedAt: 'now' }),
    fetchShopify: async () => ({ facts: [], currency: 'GBP', timeZone: 'Europe/London', fetchedAt: 'now' }),
    fetchAmazonSc: async () => ({ days: [{ day: '2026-11-01', orderedSales: 1754.77 }], fetchedAt: 'now' }),
  });
  assert.deepEqual(report.series.amazonScOrdered, [1754.77, null]);
  const sc = report.sources.find(s => s.id === 'amazon-sc');
  assert.equal(sc.status, 'partial'); assert.equal(sc.timeZone, 'Europe/London');
  assert.equal(report.blended.value, null);
});

test('report: Vendor shipped revenue is its own series; lagged days stay gaps and are not zero or added to SC', async () => {
  const report = await buildReport({}, { start: '2026-12-07', end: '2026-12-10' }, {
    fetchSpend: async () => ({ facts: [], currencies: [], fetchedAt: 'now' }),
    fetchShopify: async () => ({ facts: [], currency: 'GBP', timeZone: 'Europe/London', fetchedAt: 'now' }),
    fetchAmazonSc: async () => ({ days: [{ day: '2026-12-07', orderedSales: 100 }], fetchedAt: 'now' }),
    fetchAmazonVc: async () => ({ days: [{ day: '2026-12-07', shippedRevenue: 3781.41 }, { day: '2026-12-08', shippedRevenue: 4853.3 }], fetchedAt: 'now' }),
  });
  assert.deepEqual(report.series.amazonVcShipped, [3781.41, 4853.3, null, null]);
  assert.equal(report.series.amazonScOrdered[0], 100);
  assert.equal(report.sources.find(s => s.id === 'amazon-vc').status, 'partial');
  assert.equal(report.blended.value, null);
});
