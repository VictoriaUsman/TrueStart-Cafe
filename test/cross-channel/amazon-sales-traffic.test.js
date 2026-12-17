const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSalesAndTraffic } = require('../../lib/cross-channel/sources/amazon-sales-traffic');

const D = ['date', 'salesByDate.orderedProductSales.amount', 'salesByDate.orderedProductSales.currencyCode', 'salesByDate.orderedProductSalesB2B.amount', 'salesByDate.unitsOrdered', 'salesByDate.totalOrderItems', 'salesByDate.shippedProductSales.amount', 'salesByDate.unitsRefunded', 'trafficByDate.sessions', 'trafficByDate.pageViews'];
const A = ['parentAsin', 'childAsin', 'salesByAsin.unitsOrdered', 'salesByAsin.orderedProductSales.amount'];
const report = (days, asins) => [['# salesAndTrafficByDate'], D, ...days, [], ['# salesAndTrafficByAsin'], A, ...asins];
// Shape and figures taken from the real 2026-12-13 TrueStart UK export (totals 1754.77, B2B 25.5).
const day = (date, sales, items, sessions = 0) => [date, String(sales), 'GBP', '25.5', '116', String(items), '0', '0', String(sessions), '0'];

test('parses the real export shape and reconciles ASIN rows to the daily total', () => {
  const r = parseSalesAndTraffic(report([day('2026-12-13', 1754.77, 111)], [['P1', 'C1', '100', '1000.00'], ['P1', 'C2', '16', '754.77']]), { asOf: '2026-12-14' });
  assert.equal(r.days[0].orderedSales, 1754.77);
  assert.equal(r.days[0].orderedSalesB2B, 25.5);
  assert.equal(r.reconciled, true);
});
test('provisional days and not-yet-populated traffic are missing, not zero', () => {
  const r = parseSalesAndTraffic(report([day('2026-12-13', 100, 5, 0), day('2026-12-01', 100, 5, 0), day('2026-11-30', 100, 5, 80)], [['P', 'C', '1', '300']]), { asOf: '2026-12-14' });
  const by = Object.fromEntries(r.days.map(d => [d.day, d]));
  assert.equal(by['2026-12-13'].provisional, true);
  assert.equal(by['2026-12-13'].shippedSales, null);
  assert.equal(by['2026-12-01'].sessions, null);   // zero sessions with orders = not populated
  assert.equal(by['2026-12-01'].shippedSales, 0);  // settled day: source zero kept
  assert.equal(by['2026-11-30'].sessions, 80);
});
test('rejects unreconciled totals, wrong currency, duplicates, missing sections and bad numbers', () => {
  assert.throws(() => parseSalesAndTraffic(report([day('2026-11-01', 100, 1)], [['P', 'C', '1', '90']])), /do not reconcile/);
  assert.throws(() => parseSalesAndTraffic(report([day('2026-11-01', 100, 1).map((v, i) => (i === 2 ? 'USD' : v))], [['P', 'C', '1', '100']])), /currency/);
  assert.throws(() => parseSalesAndTraffic(report([day('2026-11-01', 50, 1), day('2026-11-01', 50, 1)], [['P', 'C', '1', '100']])), /Duplicate/);
  assert.throws(() => parseSalesAndTraffic([['# salesAndTrafficByDate'], D]), /missing the salesAndTrafficByAsin/);
  assert.throws(() => parseSalesAndTraffic(report([day('2026-11-01', 'x', 1)], [['P', 'C', '1', '100']])), /Invalid value/);
});

// ---- Apps Script archive: parity with the Node parser, merge rules, and the Vercel tab reader ----
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const sandbox = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../apps-script/CrossChannelArchive.gs'), 'utf8'), sandbox);
const gs = sandbox.module.exports;
const { parseDailyRows } = require('../../lib/cross-channel/sources/archive-sheet');

test('Apps Script parser matches the Node parser on the same report (parity)', () => {
  const rep = report([day('2026-12-13', 100, 5, 0), day('2026-12-01', 100, 5, 0), day('2026-11-30', 100, 5, 80)], [['P', 'C', '1', '300']]);
  const node = parseSalesAndTraffic(rep, { asOf: '2026-12-14' });
  const app = gs.ccParseReport(rep, { asOf: '2026-12-14' });
  assert.deepEqual(JSON.parse(JSON.stringify(app.days)), JSON.parse(JSON.stringify(node.days.map(({ day, orderedSales, orderedSalesB2B, unitsOrdered, orderItems, shippedSales, unitsRefunded, sessions, pageViews, provisional, currency }) => ({ day, orderedSales, orderedSalesB2B, unitsOrdered, orderItems, shippedSales, unitsRefunded, sessions, pageViews, provisional, currency })))));
  assert.throws(() => gs.ccParseReport(report([day('2026-11-01', 100, 1)], [['P', 'C', '1', '90']])), /do not reconcile/);
  assert.throws(() => gs.ccParseReport(report([day('2026-11-01', 50, 1), day('2026-11-01', 50, 1)], [['P', 'C', '1', '100']])), /Duplicate/);
});
test('Apps Script: range files keep their daily rows even though the ASIN section spans one extra trailing day', () => {
  // Real 90-day export: date section ends 12-12 (total 200); ASIN section also covers 12-13 (+50), so it exceeds the daily total.
  const rep = report([day('2026-12-11', 120, 5, 80), day('2026-12-12', 80, 5, 80)], [['P', 'C', '1', '250']]);
  const parsed = gs.ccParseReport(rep, { asOf: '2026-12-14' });
  assert.equal(parsed.days.length, 2);
  assert.equal(parsed.days[1].orderedSales, 80);
});
test('Apps Script merge: newer pulls overwrite settling days, history kept, idempotent, stale pull loses', () => {
  const key = r => r.day;
  const a = gs.ccMerge([], [{ day: '2026-12-01', v: 1 }, { day: '2026-12-02', v: 2 }], key, '2026-12-03T03:00Z');
  const b = gs.ccMerge(a, [{ day: '2026-12-02', v: 5 }, { day: '2026-12-03', v: 3 }], key, '2026-12-04T03:00Z');
  assert.deepEqual(Array.from(b, d => d.v), [1, 5, 3]);
  assert.deepEqual(JSON.parse(JSON.stringify(gs.ccMerge(b, [{ day: '2026-12-02', v: 5 }, { day: '2026-12-03', v: 3 }], key, '2026-12-04T03:00Z'))), JSON.parse(JSON.stringify(b)));
  assert.equal(gs.ccMerge(b, [{ day: '2026-12-02', v: 99 }], key, '2026-12-03T00:00Z').find(d => d.day === '2026-12-02').v, 5);
  assert.throws(() => gs.ccMerge([], [{ day: 'x' }, { day: 'x' }], key, 'p'), /Duplicate/);
});
test('Vercel archive reader: blanks are missing, duplicates/bad data/currency are rejected, range filtered', () => {
  const H = ['day', 'orderedSales', 'orderedSalesB2B', 'unitsOrdered', 'orderItems', 'shippedSales', 'unitsRefunded', 'sessions', 'pageViews', 'provisional', 'currency', 'pulledAt', 'sourceFile'];
  const row = (d, s, extra = {}) => H.map(h => ({ day: d, orderedSales: s, orderedSalesB2B: 0, unitsOrdered: 1, orderItems: 1, shippedSales: '', unitsRefunded: '', sessions: '', pageViews: '', provisional: 'TRUE', currency: 'GBP', pulledAt: 'p', sourceFile: 'f', ...extra }[h]));
  const out = parseDailyRows([H, row('2026-12-13', 1754.77), row('2026-10-01', 5)], '2026-12-01', '2026-12-31');
  assert.equal(out.length, 1); assert.equal(out[0].shippedSales, null); assert.equal(out[0].sessions, null); assert.equal(out[0].provisional, true);
  assert.throws(() => parseDailyRows([H, row('2026-12-13', 1), row('2026-12-13', 2)], '2026-12-01', '2026-12-31'), /duplicate/);
  assert.throws(() => parseDailyRows([H, row('2026-12-13', 1, { currency: 'USD' })], '2026-12-01', '2026-12-31'), /currency/);
  assert.throws(() => parseDailyRows([H, row('2026-12-13', '')], '2026-12-01', '2026-12-31'), /missing ordered sales/);
  assert.throws(() => parseDailyRows([H.slice(1), row('2026-12-13', 1).slice(1)], '2026-12-01', '2026-12-31'), /missing column/);
});

test('Apps Script only accepts TrueStart UK report names and scans recent run-date folders', () => {
  assert.equal(gs.ccIsReportName('GET_SALES_AND_TRAFFIC_REPORT_2026-12-13_TrueStartCoffee_UK'), true);
  assert.equal(gs.ccIsReportName('GET_SALES_AND_TRAFFIC_REPORT_2026-09-13_to_2026-12-12_TrueStartCoffee_UK'), true);
  assert.equal(gs.ccIsReportName('GET_SALES_AND_TRAFFIC_REPORT_2026-09-13_to_2026-12-12_OtherClient_UK'), false);
  assert.equal(gs.ccIsReportName('GET_SALES_AND_TRAFFIC_REPORT_2026-12-13_OtherClient_UK'), false);
  assert.equal(gs.ccIsReportName('GET_SALES_AND_TRAFFIC_REPORT_2026-12-13_TrueStartCoffee_US'), false);
  assert.equal(gs.ccShouldScanDateFolder('2026-12-14', '2026-12-14', 10), true);
  assert.equal(gs.ccShouldScanDateFolder('2026-11-01', '2026-12-14', 10), false);
  assert.equal(gs.ccShouldScanDateFolder('2026-11-01', '2026-12-14', null), true);
  assert.equal(gs.ccShouldScanDateFolder('notes', '2026-12-14', null), false);
});

// ---- Vendor Central (VC) Sales ----
const { parseVcRows } = require('../../lib/cross-channel/sources/archive-sheet');
const VH = ['startDate', 'endDate', 'customerReturns', 'shippedCogs.amount', 'shippedCogs.currencyCode', 'shippedRevenue.amount', 'shippedRevenue.currencyCode', 'shippedUnits'];
const vrow = (d, ret, cogs, rev, units, asin) => (asin ? [d, d, asin, ret, cogs, 'GBP', rev, 'GBP', units] : [d, d, ret, cogs, 'GBP', rev, 'GBP', units]);
const vreport = (agg, byAsin) => [['# salesAggregate'], VH, ...agg, ['# salesByAsin'], ['startDate', 'endDate', 'asin', 'customerReturns', 'shippedCogs.amount', 'shippedCogs.currencyCode', 'shippedRevenue.amount', 'shippedRevenue.currencyCode', 'shippedUnits'], ...byAsin];
// Figures follow the real 2026-12-07/08 export (daily revenue 3781.41 / 4853.30; COGS differs from revenue).
const good = () => vreport([vrow('2026-12-07', 1, 3073.44, 3781.41, 459), vrow('2026-12-08', 0, 3997.64, 4853.3, 564)],
  [vrow('2026-12-07', 1, 3000, 3700, 450, 'A1'), vrow('2026-12-07', 0, 73.44, 81.41, 9, 'A2'), vrow('2026-12-08', 0, 3997.64, 4853.3, 564, 'A1')]);
test('Apps Script parses Vendor Sales, keeps shipped revenue and COGS separate, and flags the recent days provisional', () => {
  const r = JSON.parse(JSON.stringify(gs.ccParseVendorReport(good(), { asOf: '2026-12-14' })));
  assert.equal(r.days[0].shippedRevenue, 3781.41); assert.equal(r.days[0].shippedCogs, 3073.44);
  assert.equal(r.days[0].provisional, false); assert.equal(r.days[1].provisional, true); // 7-day window from 14 Dec
  assert.equal(JSON.parse(JSON.stringify(gs.ccParseVendorReport(good(), { asOf: '2026-12-20' }))).days[1].provisional, false);
  assert.equal(r.asins.length, 3);
});
test('Vendor parser rejects unreconciled days, multi-day rows, wrong currency, duplicates and unknown ASIN days', () => {
  const bad = good(); bad[bad.length - 1][6] = 4000;
  assert.throws(() => gs.ccParseVendorReport(bad), /do not reconcile/);
  assert.throws(() => gs.ccParseVendorReport(vreport([['2026-12-07', '2026-12-08', 0, 1, 'GBP', 1, 'GBP', 1]], [])), /single days/);
  assert.throws(() => gs.ccParseVendorReport(vreport([vrow('2026-12-07', 0, 1, 1, 1).map((v, i) => (i === 6 ? 'USD' : v))], [])), /currency/);
  assert.throws(() => gs.ccParseVendorReport(vreport([vrow('2026-12-07', 0, 0, 0, 0), vrow('2026-12-07', 0, 0, 0, 0)], [])), /Duplicate/);
  assert.throws(() => gs.ccParseVendorReport(vreport([vrow('2026-12-07', 0, 0, 0, 0)], [vrow('2026-12-09', 0, 0, 0, 0, 'A')])), /missing from the aggregate/);
  assert.equal(gs.ccIsVcReportName('GET_VENDOR_SALES_REPORT_2026-12-07_TrueStartCoffee Vendor_UK'), true);
  assert.equal(gs.ccIsVcReportName('GET_VENDOR_SALES_REPORT_2026-12-06_to_2026-12-10_TrueStartCoffee Vendor_UK'), true);
  assert.equal(gs.ccIsVcReportName('GET_VENDOR_SALES_REPORT_2026-12-07_Other Vendor_UK'), false);
  assert.equal(gs.ccIsVcReportName('GET_VENDOR_SALES_REPORT_2026-12-06_to_x_TrueStartCoffee Vendor_UK'), false);
});
test('Vercel VC reader: no row means missing, malformed or non-GBP data is rejected', () => {
  const H = ['day', 'shippedRevenue', 'shippedCogs', 'shippedUnits', 'customerReturns', 'provisional', 'currency', 'pulledAt', 'sourceFile'];
  const row = (d, o = {}) => H.map(h => ({ day: d, shippedRevenue: 10, shippedCogs: 8, shippedUnits: 1, customerReturns: 0, provisional: 'FALSE', currency: 'GBP', pulledAt: 'p', sourceFile: 'f', ...o }[h]));
  const out = parseVcRows([H, row('2026-12-07'), row('2026-12-08', { shippedRevenue: 0 })], '2026-12-01', '2026-12-31');
  assert.equal(out.length, 2); assert.equal(out[1].shippedRevenue, 0);
  assert.throws(() => parseVcRows([H, row('2026-12-07', { currency: 'USD' })], '2026-12-01', '2026-12-31'), /currency/);
  assert.throws(() => parseVcRows([H, row('2026-12-07', { shippedRevenue: '' })], '2026-12-01', '2026-12-31'), /invalid shippedRevenue/);
  assert.throws(() => parseVcRows([H, row('2026-12-07'), row('2026-12-07')], '2026-12-01', '2026-12-31'), /duplicate/);
});

test('ad spend archive parser: other accounts dropped, rows summed per campaign/day, malformed rows rejected', () => {
  const m = (o = {}) => ({ account_id: '732629205086', date: '2026-12-10', campaign_id: 'c1', campaign: 'BOF', spend: '10.005', currency: 'GBP', ...o });
  const out = JSON.parse(JSON.stringify(gs.ccParseAdSpend([m(), m({ spend: '5' }), m({ account_id: '999', spend: '1000' }), m({ campaign_id: 'c2', spend: '0' })], 'meta')));
  assert.equal(out.length, 2); assert.equal(out[0].spend, 15.01); assert.equal(out[1].spend, 0); // source zero kept
  assert.deepEqual(JSON.parse(JSON.stringify(gs.ccParseAdSpend([{ account_id: '779-598-7920', date: '2026-12-10', campaign: 'G', cost: '3', currency: 'GBP' }], 'google')))[0].spend, 3);
  assert.throws(() => gs.ccParseAdSpend([m({ spend: '' })], 'meta'), /Malformed/);
  assert.throws(() => gs.ccParseAdSpend([m({ date: 'x' })], 'meta'), /Malformed/);
  assert.throws(() => gs.ccParseAdSpend({ error: 1 }, 'meta'), /Malformed/);
  assert.throws(() => gs.ccParseAdSpend([], 'tiktok'), /Unknown platform/);
});
