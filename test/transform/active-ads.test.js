const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prepareActiveAdRows, hasValidEligibility, ACTIVE_AD_POLICY } = require('../../lib/transform/active-ads');
const { buildSnapshot, sevenDayWindow } = require('../../lib/transform/bof-rules');
const { bofView } = require('../../lib/render/bof-rules');

const now = new Date('2026-09-22T08:00:00Z');
const row = (over) => ({ ad_id: '1', ad_name: 'Ad', campaign: 'K-TS_UK_BOF_StarterMugs_ABO', effective_status: 'ACTIVE', spend: 10, actions_omni_purchase: 1, action_values_omni_purchase: 30, ...over });

test('only ACTIVE ads are kept; paused and parent-paused ads are excluded', () => {
  const { rows, eligibility } = prepareActiveAdRows([
    row({ ad_id: '1' }),
    row({ ad_id: '2', effective_status: 'PAUSED' }),
    row({ ad_id: '3', effective_status: 'CAMPAIGN_PAUSED' }),
    row({ ad_id: '4', effective_status: 'ADSET_PAUSED' }),
    row({ ad_id: '5', effective_status: ' active ' }),
  ], now);
  assert.deepEqual(rows.map((r) => r.ad_id), ['1', '5']);
  assert.equal(eligibility.eligibilityBasis, ACTIVE_AD_POLICY);
  assert.equal(eligibility.sourceAdCount, 5);
  assert.equal(eligibility.activeAdCount, 2);
  assert.equal(eligibility.inactiveAdCount, 3);
  assert.ok(hasValidEligibility(eligibility));
});

test('all rows of an active ad are kept so its full window is aggregated', () => {
  const { rows } = prepareActiveAdRows([row({ spend: 5 }), row({ spend: 7 })], now);
  assert.equal(rows.length, 2);
});

test('missing, unknown or conflicting status fails instead of assuming inactive or active', () => {
  assert.throws(() => prepareActiveAdRows([row({ effective_status: undefined })], now), /effective status/);
  assert.throws(() => prepareActiveAdRows([row({ effective_status: 'SOMETHING_NEW' })], now), /effective status/);
  assert.throws(() => prepareActiveAdRows([row(), row({ effective_status: 'PAUSED' })], now), /Conflicting/);
  assert.throws(() => prepareActiveAdRows([], now), /Empty Meta response/);
});

test('a complete response with only inactive ads is a valid empty snapshot that renders zero counts', () => {
  const { rows, eligibility } = prepareActiveAdRows([row({ effective_status: 'PAUSED' })], now);
  const snapshot = buildSnapshot(rows, { ...sevenDayWindow(now), timeZone: 'Europe/London', now, eligibility });
  assert.deepEqual(snapshot.ads, []);
  const view = bofView(snapshot, now);
  assert.equal(view.counts.KILL, 0);
  assert.match(view.html, /No active ads with performance data/);
  assert.match(view.html, /Active ads only · status checked/);
});

test('a legacy snapshot without eligibility metadata is shown as unavailable', () => {
  const legacy = { ...sevenDayWindow(now), timeZone: 'Europe/London', metricBasis: 'meta-purchase-adset-attribution-v1', asOf: now.toISOString(), ads: [] };
  assert.equal(bofView(legacy, now).counts, null);
});

test('snapshot construction and rendering reject metadata that does not match the ads', () => {
  const { rows, eligibility } = prepareActiveAdRows([row({ ad_id: '1' }), row({ ad_id: '2', effective_status: 'PAUSED' })], now);
  const options = { ...sevenDayWindow(now), timeZone: 'Europe/London', now };
  assert.throws(() => buildSnapshot(rows, { ...options, eligibility: { ...eligibility, activeAdCount: 2, sourceAdCount: 3 } }), /does not match/);
  const good = buildSnapshot(rows, { ...options, eligibility });
  assert.notEqual(bofView(good, now).counts, null);
  assert.equal(bofView({ ...good, ads: [] }, now).counts, null);
});
