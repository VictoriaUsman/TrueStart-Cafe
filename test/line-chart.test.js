const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSvg, niceScale, curve } = require('../public/line-chart.js');

const labels = (n) => Array.from({ length: n }, (_, i) => `D${i + 1}`);

test('the axis fits the data, so a value above the old fixed 6x ceiling is not clipped', () => {
  const svg = buildSvg({ current: [1, 7.4, 3], previous: [], labels: labels(3) });
  assert.match(svg, />8x</);
  assert.match(svg, /D2: 7\.40x ROAS/);
});

test('niceScale gives round ticks and never a max below the data', () => {
  for (const top of [0.3, 1, 2.6, 3.28, 6, 7.4, 13, 87]) {
    const { max, step } = niceScale(top);
    assert.ok(max >= top, `${top} fits under ${max}`);
    assert.ok(max / step <= 8, `${top} has a sensible number of gridlines`);
  }
});

test('lines are smooth curves, not straight segments', () => {
  const svg = buildSvg({ current: [1, 3, 2, 4], previous: [], labels: labels(4) });
  assert.match(svg, /stroke="#17191b" stroke-width="2\.6"/);
  assert.match(svg, /d="M[^"]* C/);
  assert.doesNotMatch(svg, /d="M[\d. ]+ L[\d. ]+ L/);
});

test('the curve never overshoots the points it passes through', () => {
  // A sharp spike between two flat days must not dip below the flat level.
  const pts = [[0, 100], [10, 100], [20, 20], [30, 100], [40, 100]];
  const d = curve(pts);
  const ys = (d.match(/C([^C]*)/g) || []).flatMap((c) => c.slice(1).trim().split(/\s+/).filter((_, i) => i % 2 === 1).map(Number));
  assert.ok(ys.every((y) => y <= 100 + 1e-6 && y >= 20 - 1e-6), `control points stay within the data range: ${ys}`);
});

test('a missing day breaks the line instead of dropping to zero', () => {
  const svg = buildSvg({ current: [2, 3, null, 2.5, 3.5], previous: [], labels: labels(5) });
  const strokes = svg.match(/<path d="M[^"]*" fill="none" stroke="#17191b"/g) || [];
  assert.equal(strokes.length, 2, 'two separate runs of known days');
  assert.doesNotMatch(svg, /D3: /, 'no marker or tooltip for the missing day');
});

test('hovering a day explains it in plain words, including the previous period', () => {
  const svg = buildSvg({ current: [1.37, 2.6], previous: [1.2, null], labels: ['Nov 3', 'Dec 2'] });
  assert.match(svg, /<title>Nov 3: 1\.37x ROAS \(previous period 1\.20x\)<\/title>/);
  assert.match(svg, /<title>Dec 2: 2\.60x ROAS<\/title>/);
});

test('there is a legend and the latest value is labelled on the chart', () => {
  const svg = buildSvg({ current: [1, 2.6], previous: [1, 1], labels: labels(2) });
  assert.match(svg, />This period</);
  assert.match(svg, />Previous period</);
  assert.match(svg, />2\.60x</);
});

test('without a comparison series the legend does not promise one', () => {
  const svg = buildSvg({ current: [1, 2], previous: [null, null], labels: labels(2) });
  assert.doesNotMatch(svg, /Previous period/);
});

test('labels are escaped and an all-empty series renders a message, not a flat line', () => {
  assert.match(buildSvg({ current: [1], previous: [], labels: ['<b>x'] }), /&lt;b&gt;x/);
  assert.match(buildSvg({ current: [null, null], previous: [], labels: labels(2) }), /No daily ROAS data/);
});

test('a single day still renders a point', () => {
  const svg = buildSvg({ current: [2], previous: [], labels: ['D1'] });
  assert.match(svg, /D1: 2\.00x ROAS/);
});

test('the last x-axis label is never crowded by the tick before it', () => {
  const lbls = Array.from({ length: 30 }, (_, i) => `D${i + 1}`);
  const svg = buildSvg({ current: lbls.map((_, i) => 1 + (i % 3)), previous: [], labels: lbls });
  assert.match(svg, />D30</);
  assert.doesNotMatch(svg, />D29</);
});
