const test = require('node:test');
const assert = require('node:assert/strict');
const { classifySection, classifyProduct, classifyFormat } = require('../../lib/creative-dashboard/classify');
const { suggestAction } = require('../../lib/creative-dashboard/actions');
const { toAd, buildDashboard } = require('../../lib/creative-dashboard/build');
const { renderDashboard } = require('../../lib/creative-dashboard/render');
const { fetchCreativeRows } = require('../../lib/creative-dashboard/build');
const { creativeDashboard } = require('../../api/creative-dashboard');

const row = (o) => ({ ad_id: '1', ad_name: 'BOF_ST_1_Instant', adset_id: 'a1', adset_name: 'Core', campaign: 'K-BOF', spend: 100, impressions: 10000, reach: 8000, ...o });
const NOW = new Date('2026-12-16T12:00:00Z');

test('sections come from campaign and ad set names, with LAL kept apart from BOF', () => {
  assert.equal(classifySection({ campaign: 'K-TS_UK_TOF_Awareness_ABO' }), 'tof');
  assert.equal(classifySection({ campaign: 'K-MOF Starter New', adset: 'MOF OOH' }), 'mofTraffic');
  assert.equal(classifySection({ campaign: 'K-TS_Xmas2026_MOF', adset: 'Xmas_MOF_Purchase_Engagers_60D' }), 'mofPurchase');
  assert.equal(classifySection({ campaign: 'K-TS_UK_BF2026_BOF_Sales_ABO', adset: 'Black Friday - Subscriber LAL' }), 'lal');
  assert.equal(classifySection({ campaign: 'K-TS_Existing_BOF_CBO', adset: 'Core' }), 'bof');
  assert.equal(classifySection({ campaign: 'K-BOF_Cold', adset: 'x', ad: 'BOF_ST_9_LAL_Starter' }), 'lal');
  assert.equal(classifySection({ campaign: 'Something else' }), null);
});

test('product and format detection', () => {
  assert.equal(classifyProduct({ campaign: 'K-BOF_OOH_Sales_ABO', ad: 'BOF_ST_212_OOH_Starter' }), 'office');
  assert.equal(classifyProduct({ ad: 'BOF_VID_102_Unboxing_Starter_Instant - W' }), 'instant');
  assert.equal(classifyProduct({ adset: 'Coffee Bags', ad: 'BOF_ST_202_CoffeeBag_Starter' }), 'bags');
  assert.equal(classifyProduct({ ad: 'MOF_VID_12_Beans' }), 'other');
  // Static ads log stray video views; the name wins.
  assert.equal(classifyFormat({ ad: 'BOF_ST_207_Starter' }, 8810, 142812), 'Static');
  assert.equal(classifyFormat({ ad: 'TOF_16_FamilyBusiness' }, 30000, 100000), 'Video');
  assert.equal(classifyFormat({ ad: 'TOF_x' }, null, 1000), 'Static');
});

const ad = (o) => ({ product: 'instant', format: 'Static', spend: 0, impressions: 0, purchases: 0, cpa: null, newCustomers: null, newSubs: null, costPerNew: null, ...o });
const avg = { hook: 10, thruplay: 20, ctr: 1, costPerReach: 5 };

test('poor-performance rules take priority over Testing (Instant)', () => {
  assert.match(suggestAction(ad({ spend: 60 }), 'bof', avg).action, /^Reduce/);
  assert.match(suggestAction(ad({ spend: 150, purchases: 5, cpa: 30 }), 'bof', avg).action, /^Reduce/);
  assert.equal(suggestAction(ad({ spend: 45 }), 'bof', avg).action, 'Review');
  assert.equal(suggestAction(ad({ spend: 100, purchases: 4, cpa: 26 }), 'bof', avg).action, 'Review');
});

test('Coffee Bags cut-offs are 20% higher than Instant', () => {
  assert.equal(suggestAction(ad({ product: 'bags', spend: 50 }), 'bof', avg).action, 'Testing');
  assert.equal(suggestAction(ad({ product: 'bags', spend: 54 }), 'bof', avg).action, 'Review');
  assert.match(suggestAction(ad({ product: 'bags', spend: 72 }), 'bof', avg).action, /^Reduce/);
});

test('below the minimum is Testing, using the spec wording', () => {
  const r = suggestAction(ad({ spend: 133, purchases: 13, cpa: 10.28 }), 'bof', avg);
  assert.equal(r.action, 'Testing');
  assert.equal(r.reason, 'Continue testing – CPA is £10.28, but only 13 BOF purchases have been generated');
});

test('purchase rule table', () => {
  const base = { spend: 300, purchases: 25, cpa: 12 };
  assert.match(suggestAction(ad({ ...base, newCustomers: 25, costPerNew: 12, newSubs: 20 }), 'bof', avg).action, /^Scale \(consider LAL test\)/);
  assert.equal(suggestAction(ad({ ...base, cpa: 14, newCustomers: 25, costPerNew: 12, newSubs: 20 }), 'bof', avg).action, 'Maintain');
  // subscription cost 300/5 = 60, far above 1.3 x £16
  assert.equal(suggestAction(ad({ ...base, cpa: 14, newCustomers: 25, costPerNew: 12, newSubs: 5 }), 'bof', avg).action, 'Improve subscription messaging');
  // missing Littledata is not zero
  assert.equal(suggestAction(ad({ ...base, cpa: 14 }), 'bof', avg).action, 'Review acquisition performance');
  assert.equal(suggestAction(ad({ ...base, cpa: 16, newCustomers: 25, costPerNew: 12, newSubs: 20 }), 'bof', avg).action, 'Maintain and monitor');
});

test('Office Coffee shows Review in purchase sections and never gets a Starter Pack CPA rule', () => {
  assert.equal(suggestAction(ad({ product: 'office', spend: 500, purchases: 0 }), 'bof', avg).reason, 'No Office Coffee target agreed yet');
});

test('TOF and MOF Traffic rules', () => {
  const v = { format: 'Video', impressions: 60000 };
  assert.equal(suggestAction(ad({ ...v, hook: 6 }), 'tof', avg).action, 'Review');
  assert.equal(suggestAction(ad({ ...v, hook: 12, thruplay: 25 }), 'tof', avg).action, 'Scale / Produce similar creatives');
  assert.equal(suggestAction(ad({ ...v, hook: 12, thruplay: 15 }), 'tof', avg).action, 'Improve content after opening');
  assert.equal(suggestAction(ad({ ...v, hook: 9, thruplay: 15 }), 'tof', avg).action, 'Test a different opening hook');
  assert.equal(suggestAction(ad({ impressions: 60000, costPerReach: 4 }), 'tof', avg).action, 'Maintain');
  assert.match(suggestAction(ad({ spend: 30, lpv: 0 }), 'mofTraffic', avg).action, /^Reduce/);
  assert.match(suggestAction(ad({ spend: 100, lpv: 400, costPerLpv: 0.11, ctr: 1 }), 'mofTraffic', avg).action, /^Scale/);
  assert.equal(suggestAction(ad({ spend: 100, lpv: 400, costPerLpv: 0.14, ctr: 1 }), 'mofTraffic', avg).action, 'Maintain');
});

test('missing data stays blank, never zero', () => {
  const a = toAd(row({ actions_omni_purchase: null, actions_landing_page_view: null }), {});
  assert.equal(a.cpa, null);
  assert.equal(a.costPerLpv, null);
  assert.equal(a.hook, null); // static
  assert.equal(a.newCustomers, null);
});

test('buildDashboard keeps all five sections, ranks qualified ads first, honours the product filter', () => {
  const rows = [
    row({ ad_id: '1', ad_name: 'BOF_ST_1_Instant', actions_omni_purchase: 30, adset_id: 'a' }),
    row({ ad_id: '2', ad_name: 'BOF_ST_2_Instant', actions_omni_purchase: 2, adset_id: 'a', spend: 20 }),
    row({ ad_id: '3', ad_name: 'BOF_ST_3_CoffeeBag', actions_omni_purchase: 25, adset_id: 'b', adset_name: 'Coffee Bags' }),
  ];
  const all = buildDashboard(rows);
  assert.deepEqual(all.sections.map((s) => s.id), ['tof', 'mofTraffic', 'mofPurchase', 'bof', 'lal']);
  assert.equal(all.sections.find((s) => s.id === 'bof').ads[2].testing, true);
  const bags = buildDashboard(rows, { product: 'bags' });
  assert.equal(bags.sections.find((s) => s.id === 'bof').total, 1);
  assert.equal(bags.sections.find((s) => s.id === 'tof').total, 0);
});

test('rendering escapes ad names, shows empty sections, and caps the visible rows at five', () => {
  const rows = Array.from({ length: 7 }, (_, i) => row({ ad_id: String(i), ad_name: i === 0 ? 'BOF_<img src=x onerror=1>' : `BOF_ST_${i}_Instant`, actions_omni_purchase: 20 + i }));
  const html = renderDashboard(buildDashboard(rows), { from: '2026-12-01', to: '2026-12-14', product: 'all' });
  assert.ok(!html.includes('<img src=x'));
  assert.equal((html.match(/<section class="cd-section">/g) || []).length, 5);
  assert.match(html, /No creatives in this section/);
  assert.equal((html.match(/data-extra hidden/g) || []).length, 2);
  assert.match(html, /Show all 7/);
});

test('API: defaults to the last 14 completed days and rejects bad ranges', async () => {
  let asked;
  const fetchRows = async (_e, from, to) => { asked = [from, to]; return []; };
  const out = await creativeDashboard({}, {}, NOW, fetchRows);
  assert.deepEqual(asked, ['2026-12-02', '2026-12-15']);
  assert.equal(out.ok, true);
  await assert.rejects(creativeDashboard({}, { from: '2026-12-10', to: '2026-12-16' }, NOW, fetchRows), /before today/);
  await assert.rejects(creativeDashboard({}, { from: '2026-12-10', to: '2026-12-01' }, NOW, fetchRows), /after the end/);
  await assert.rejects(creativeDashboard({}, { from: '2026-01-01', to: '2026-12-01' }, NOW, fetchRows), /limited to/);
  await assert.rejects(creativeDashboard({}, { from: '2026-12-01', to: '2026-12-05', product: 'tea' }, NOW, fetchRows), /Choose a product/);
});

test('fetch retries once after a timeout, but not after a real error', async () => {
  let calls = 0;
  const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
  const ok = await fetchCreativeRows({ WINDSOR_API_KEY: 'k' }, '2026-12-01', '2026-12-02', async () => { calls += 1; if (calls === 1) throw timeout; return [1]; });
  assert.deepEqual(ok, [1]);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(fetchCreativeRows({ WINDSOR_API_KEY: 'k' }, 'a', 'b', async () => { calls += 1; throw new Error('Windsor API error (500)'); }), /500/);
  assert.equal(calls, 1);
});
