const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('category snapshot renders six charts and complete matching data tables', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/amazon-category.html'), 'utf8');
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const charts = [];
  const context = {
    document: { documentElement: {} },
    getComputedStyle: () => ({ getPropertyValue: () => '#333' }),
    Chart: function(canvas, config) { charts.push({ canvas, config }); },
  };
  for (let i = 1; i <= 6; i++) context['c' + i] = { id: 'c' + i };
  for (let i = 1; i <= 4; i++) context['t' + i] = { innerHTML: '' };
  vm.runInNewContext(script, context);
  assert.equal(charts.length, 6);
  assert.equal(charts[0].config.data.datasets.length, 5);
  for (const { config } of charts) {
    assert.equal(config.data.labels.length, 26);
    for (const series of config.data.datasets) {
      assert.equal(series.data.length, 26);
      assert.ok(series.data.every(Number.isFinite));
    }
  }
  for (let i = 1; i <= 4; i++) {
    assert.equal((context['t' + i].innerHTML.match(/<tr>/g) || []).length, 27);
  }
  assert.match(html, /Historical snapshot/);
  assert.match(html, /do not follow the dashboard date filters/);
  assert.match(html, /17-18 Nov is not included/);
  assert.match(html, /Vendor uses ordered revenue/);
});
