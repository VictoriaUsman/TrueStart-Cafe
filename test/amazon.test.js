const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cellValue, sheetAdapter, formatDate, createEngine, renderReport } = require('../lib/amazon');
const { validate } = require('../api/amazon');

test('Sheets adapter preserves numeric ratios, zero, blanks, dates, and grid offsets', () => {
  assert.equal(cellValue({ effectiveValue: { numberValue: 0.2 }, formattedValue: '20%' }), 0.2);
  assert.equal(cellValue({ effectiveValue: { numberValue: 0 } }), 0);
  assert.equal(cellValue(), '');
  const date = cellValue({ effectiveValue: { numberValue: 46023 }, effectiveFormat: { numberFormat: { type: 'DATE' } } });
  assert.equal(date.toISOString(), '2026-01-01T12:00:00.000Z');
  const sheet = sheetAdapter({ properties: { title: 'Test' }, data: [{ startRow: 2, startColumn: 1, rowData: [{ values: [{ effectiveValue: { numberValue: 0 }, formattedValue: '£0' }] }] }] });
  assert.deepEqual(sheet.getRange(3, 2, 1, 2).getValues(), [[0, '']]);
  assert.deepEqual(sheet.getRange(3, 2, 1, 1).getDisplayValues(), [['£0']]);
  assert.equal(cellValue({ effectiveValue: { errorValue: { type: 'REF' } }, formattedValue: '#REF!' }), '#REF!');
});

test('London formatting preserves calendar dates across daylight saving', () => {
  assert.equal(formatDate(new Date('2026-06-01T12:00:00Z'), 'Europe/London', 'yyyy-MM-dd'), '2026-06-01');
  assert.equal(formatDate(new Date('2026-12-01T12:00:00Z'), 'Europe/London', 'MMM d, yyyy'), 'Dec 1, 2026');
});

test('invalid reporting queries fail before data access', () => {
  assert.throws(() => validate({ mode: 'range', start: '2026-02-30', end: '2026-03-02' }));
  assert.throws(() => validate({ mode: 'range', start: '2026-05-02', end: '2026-05-01' }));
  assert.throws(() => validate({ mode: 'month', month: '2026-13' }));
  assert.throws(() => validate({ mode: 'something' }));
  assert.equal(validate({}).mode, 'mtd');
});

test('source engine aggregates ratios from sums and template escapes sheet content', () => {
  const engine = createEngine({ books: {}, properties: {} });
  const totals = engine.aggregate_([{ adSpend: 10, adSales: 20, totalSales: 100, clicks: 10, orders: 1, totalOrderItems: 1 }, { adSpend: 30, adSales: 100, totalSales: 200, clicks: 20, orders: 2, totalOrderItems: 2 }]);
  assert.equal(totals.spend, 40);
  assert.equal(totals.acos, 40 / 120);
  const view = { generatedAt: '<img src=x onerror=alert(1)>', spec: {}, combined: { error: '<script>bad</script>' }, sc: { error: 'unavailable' }, vc: { error: 'unavailable' }, profitability: { error: 'unavailable' }, chart: {}, yoy: {} };
  const html = renderReport(view, { mode: 'mtd', webAppUrl: '/api/amazon' });
  assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<?'));
});
