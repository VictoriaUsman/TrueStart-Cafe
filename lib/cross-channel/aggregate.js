const { parseIsoDate, addDays, daysBetween } = require('../reporting-range');
const { num } = require('./metrics');

function eachDay(start, end) {
  return Array.from({ length: daysBetween(start, end) }, (_, i) => addDays(start, i));
}
function mondayOf(day) {
  const d = parseIsoDate(day);
  return addDays(day, -((d.getUTCDay() + 6) % 7));
}

// facts: [{ day, key, value }] already at one row per (day, key) grain.
// Duplicate (day,key) rows are rejected rather than silently summed, so a bad join cannot double spend.
// Missing days stay null; zero is kept only when the source supplied a zero.
function dailySeries(facts, keys, start, end) {
  const days = eachDay(start, end);
  const index = new Map(days.map((d, i) => [d, i]));
  const series = Object.fromEntries(keys.map(k => [k, days.map(() => null)]));
  const seen = new Set();
  for (const f of facts) {
    if (!index.has(f.day) || !(f.key in series)) continue;
    const id = f.day + '|' + f.key;
    if (seen.has(id)) throw new Error(`Duplicate fact for ${f.key} on ${f.day}`);
    seen.add(id);
    const v = num(f.value);
    if (v === null) continue;
    series[f.key][index.get(f.day)] = v;
  }
  return { days, series };
}

// Buckets a daily series into days or Monday-start weeks. A bucket total is null if any
// day in it is missing (so missing history is never shown as a drop). Partial = bucket
// only partly inside the selected range.
function bucketSeries({ days, series }, granularity, start, end) {
  const keyOf = d => (granularity === 'weekly' ? mondayOf(d) : d);
  const buckets = [];
  days.forEach((day, i) => {
    const key = keyOf(day);
    let b = buckets.at(-1);
    if (!b || b.key !== key) {
      b = { key, start: day, end: day, indexes: [] };
      buckets.push(b);
    }
    b.end = day; b.indexes.push(i);
  });
  return {
    granularity,
    buckets: buckets.map(b => {
      const weekStart = keyOf(b.start), weekEnd = granularity === 'weekly' ? addDays(weekStart, 6) : b.end;
      return { start: b.start, end: b.end, partial: weekStart < start || weekEnd > end, days: b.indexes.length };
    }),
    series: Object.fromEntries(Object.entries(series).map(([k, vals]) => [k, buckets.map(b => {
      const parts = b.indexes.map(i => vals[i]);
      return parts.some(v => v === null) ? null : parts.reduce((a, c) => a + c, 0);
    })])),
  };
}

module.exports = { eachDay, mondayOf, dailySeries, bucketSeries };
