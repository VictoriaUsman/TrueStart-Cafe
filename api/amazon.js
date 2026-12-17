const { loadSources, createEngine, renderReport } = require('../lib/amazon');
const { parseIsoDate } = require('../lib/reporting-range');

function validate(query) {
  const mode = query.mode || 'mtd';
  if (!['mtd', 'ytd', 'month', 'range'].includes(mode)) throw new Error('Choose a valid reporting mode');
  if (mode === 'range') {
    if (!parseIsoDate(query.start) || !parseIsoDate(query.end) || query.start > query.end) throw new Error('Choose a valid start and end date');
  }
  if (mode === 'month' && !parseIsoDate(query.month + '-01')) throw new Error('Choose a valid month');
  // The original engine retains current and previous year only.
  const earliest = `${new Date().getUTCFullYear() - 1}-01-01`;
  if ((mode === 'range' && query.start < earliest) || (mode === 'month' && query.month + '-01' < earliest)) throw new Error(`Amazon history is available from ${earliest}`);
  return { ...query, mode };
}

async function buildReport(env, query) {
  query = validate(query);
  const engine = createEngine(await loadSources(env));
  const viewParams = engine.parseViewParams_({ parameter: query });
  const view = engine.getDashboardView_({ viewParams, skipCache: true });
  const html = renderReport(view, { mode: query.mode, rangeStartIso: query.start || '', rangeEndIso: query.end || '', monthIso: query.month || '', webAppUrl: '/api/amazon' });
  return { html, chart: view.chart, yoy: view.yoy };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const query = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
  try { validate(query); } catch (error) { return res.status(400).json({ error: error.message }); }
  try { return res.status(200).json(await buildReport(process.env, query)); }
  catch (error) {
    console.error('Amazon report:', error.message);
    return res.status(503).json({ error: 'Amazon data is unavailable. Please retry; if this persists, check the Google Sheets access and server configuration.' });
  }
};
module.exports.buildReport = buildReport;
module.exports.validate = validate;
