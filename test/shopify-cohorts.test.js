const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cohortWindow, mapCohortRows } = require('../lib/shopify-cohorts');
const row = (month, activity, customers) => ({ customer_cohort_month: month, month: activity, customers: String(customers) });
test('window covers twelve acquisition months through yesterday in London', () => {
  assert.deepEqual(cohortWindow(new Date('2026-12-03T12:00:00Z')), { dateFrom: '2026-01-01', dateTo: '2026-12-02' });
  assert.deepEqual(cohortWindow(new Date('2026-12-01T12:00:00Z')), { dateFrom: '2025-12-01', dateTo: '2026-11-30' });
});
test('retention uses unique monthly customers divided by acquisition-month size', () => {
  const rows = mapCohortRows([row('2026-10-01', '2026-10-01', 100), row('2026-10-01', '2026-12-01', 12), row('2026-12-01', '2026-12-01', 40)], '2026-01-01', '2026-12-02');
  assert.deepEqual(rows, [['2026-10-01', 0, 100, 1, 100], ['2026-10-01', 1, 0, 0, 100], ['2026-10-01', 2, 12, .12, 100], ['2026-12-01', 0, 40, 1, 40]]);
});
test('invalid or incomplete responses cannot overwrite the previous sheet', () => {
  for (const rows of [[], [row('2026-10-01','2026-11-01',10)], [row('2026-10-01','2026-10-01',10),row('2026-10-01','2026-11-01',11)], [row('2026-10-01','2026-10-01',10),row('2026-10-01','2026-10-01',10)]]) {
    assert.throws(() => mapCohortRows(rows, '2026-01-01', '2026-12-02'));
  }
});
