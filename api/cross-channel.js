const { buildReport, toCsv } = require('../lib/cross-channel');
const { validateRange } = require('../lib/shopify-categories');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const q = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
  try { validateRange(q.start, q.end); if (q.granularity && !['auto', 'daily', 'weekly'].includes(q.granularity)) throw new Error('Choose daily or weekly aggregation'); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  try {
    const report = await buildReport(process.env, q);
    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="cross-channel-${q.start}-${q.end}.csv"`);
      return res.status(200).send(toCsv(report));
    }
    return res.status(200).json(report);
  } catch (error) {
    console.error('[cross-channel]', error.message);
    return res.status(503).json({ error: 'Cross-channel data is unavailable. Retry shortly.' });
  }
};
