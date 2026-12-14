// Stage 2 maths (not wired to the page until verified STR/SQP data exists).
// correlation(spend on day t, outcome on day t + lag). Associations only — not causal.
const { num } = require('./metrics');

function pearson(xs, ys) {
  const n = xs.length; if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  if (sxx === 0 || syy === 0) return null; // constant series
  return sxy / Math.sqrt(sxx * syy);
}

function lagCorrelations(spend, outcome, { maxLag = 7, minSample = 14 } = {}) {
  if (spend.length !== outcome.length) throw new Error('Series must cover the same days');
  const lags = [];
  for (let lag = 0; lag <= maxLag; lag++) {
    const xs = [], ys = [];
    for (let t = 0; t + lag < spend.length; t++) {
      const x = num(spend[t]), y = num(outcome[t + lag]);
      if (x !== null && y !== null) { xs.push(x); ys.push(y); }
    }
    const r = xs.length >= minSample ? pearson(xs, ys) : null;
    lags.push({ lag, n: xs.length, r, status: xs.length < minSample ? 'Insufficient evidence' : r === null ? 'No variation' : 'Observed association' });
  }
  return lags; // every lag is returned; no "best lag" is selected
}

// SQP repeats query volume on every ASIN row; keep one row per query/marketplace/period.
function dedupeSqp(rows) {
  const seen = new Map();
  for (const r of rows) { const k = [r.query, r.marketplace, r.period_start, r.period_end].join('|'); if (!seen.has(k)) seen.set(k, r); }
  return [...seen.values()];
}

module.exports = { pearson, lagCorrelations, dedupeSqp };
