const { fetchCreativeRows, buildDashboard } = require('../lib/creative-dashboard/build');
const { renderDashboard } = require('../lib/creative-dashboard/render');
const { DEFAULT_DAYS, MAX_DAYS } = require('../lib/creative-dashboard/config');
const tags = require('../lib/creative-dashboard/data/creative-tags.json');
const { accountTimeZone } = require('../lib/transform/bof-rules');

const DAY_MS = 86400000;
const PRODUCTS = ['all', 'instant', 'bags', 'office'];
class RequestError extends Error { constructor(m) { super(m); this.status = 400; } }

const parseDay = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? d : null;
};
const todayIn = (tz, now) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = (t) => p.find((x) => x.type === t).value;
  return new Date(`${g('year')}-${g('month')}-${g('day')}T00:00:00Z`);
};

// Default: the last 14 completed days (ends yesterday in the account time zone).
async function creativeDashboard(env, query, now = new Date(), fetchRows = fetchCreativeRows) {
  const today = todayIn(accountTimeZone(env), now);
  const yesterday = new Date(today.getTime() - DAY_MS);
  let { from, to } = query || {};
  const product = (query && query.product) || 'all';
  if (!PRODUCTS.includes(product)) throw new RequestError('Choose a product: all, instant, bags or office.');
  if (!from && !to) {
    to = yesterday.toISOString().slice(0, 10);
    from = new Date(yesterday.getTime() - (DEFAULT_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  }
  const start = parseDay(from), end = parseDay(to);
  if (!start || !end) throw new RequestError('Dates must be calendar dates in YYYY-MM-DD form.');
  if (start > end) throw new RequestError('The start date is after the end date.');
  if (Math.round((end - start) / DAY_MS) + 1 > MAX_DAYS) throw new RequestError(`Ranges are limited to ${MAX_DAYS} days.`);
  if (end.getTime() >= today.getTime()) throw new RequestError('Only complete days can be shown, so the end date must be before today.');
  const rows = await fetchRows(env, from, to);
  const data = buildDashboard(rows, { product, tags });
  return { ok: true, from, to, product, html: renderDashboard(data, { from, to, product }), counts: Object.fromEntries(data.sections.map((s) => [s.id, s.total])) };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const q = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
  try {
    return res.status(200).json(await creativeDashboard(process.env, q));
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ ok: false, error: error.message });
    console.error('[creative-dashboard]', error.message);
    return res.status(503).json({ ok: false, error: 'Creative performance could not load. Retry shortly.' });
  }
};
module.exports.creativeDashboard = creativeDashboard;
