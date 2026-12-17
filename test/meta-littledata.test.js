const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aggregateLittledata, validateRange, NCP, FRP, ACCOUNT_ID } = require('../lib/meta-littledata');
const { renderLittledata } = require('../lib/render/meta-littledata');
const row = (extra = {}) => ({ account_id: ACCOUNT_ID, campaign_id: '1', campaign: 'Campaign', date: '2026-11-01', spend: 100, [NCP]: 10, [FRP]: 2, ...extra });
test('Cost per NCP uses total spend including zero-NCP campaigns, not average campaign costs', () => {
  const report = aggregateLittledata([row(), row({ campaign_id: '2', spend: 200, [NCP]: 0, [FRP]: 3 }), row({ date: '2026-11-02', spend: 100, [NCP]: 10 })], '2026-11-01', '2026-11-02');
  assert.deepEqual(report.total, { spend: 400, ncp: 20, frp: 7, costPerNcp: 20 });
  assert.equal(report.campaigns.find(c => c.id === '2').costPerNcp, null);
  assert.equal(report.campaigns.find(c => c.id === '1').costPerNcp, 10);
});
test('campaign IDs keep duplicate names separate and unrelated accounts are excluded', () => {
  const r = aggregateLittledata([row(), row({ campaign_id: '2' }), row({ account_id: 'another-account', spend: 999999 })], '2026-11-01', '2026-11-01');
  assert.equal(r.campaigns.length, 2);
  assert.equal(r.total.spend, 200);
});
test('missing event counts fail instead of becoming zero; genuine zero remains valid', () => {
  for (const value of [undefined, null, '', 'bad', -1]) assert.throws(() => aggregateLittledata([row({ [NCP]: value })], '2026-11-01', '2026-11-01'));
  const report = aggregateLittledata([row({ [NCP]: 0, [FRP]: 0 })], '2026-11-01', '2026-11-01');
  assert.equal(report.total.costPerNcp, null);
  assert.match(renderLittledata(report), /No NCP in this period/);
});
test('invalid ranges and out-of-range source rows fail', () => {
  assert.throws(() => validateRange('2026-02-30', '2026-03-01'));
  assert.throws(() => validateRange('2026-11-02', '2026-11-01'));
  assert.throws(() => aggregateLittledata([row({ date: '2026-10-31' })], '2026-11-01', '2026-11-01'));
});
test('rendered metrics escape campaign names and show FRP as a count', () => {
  const html = renderLittledata(aggregateLittledata([row({ campaign: '<img src=x onerror=alert(1)>' })], '2026-11-01', '2026-11-01'));
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
  assert.match(html, /£10\.00/);
  assert.match(html, /First Recurring Purchases/);
  assert.doesNotMatch(html, /Cost per FRP/);
});
