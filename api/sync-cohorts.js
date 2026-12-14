const { syncCohorts } = require('../lib/shopify-cohorts');
module.exports = async (req, res) => {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).send('Unauthorized');
  res.setHeader('Cache-Control', 'no-store');
  try { return res.status(200).json(await syncCohorts(process.env)); }
  catch (error) { console.error('[sync-cohorts]', error.message); return res.status(500).json({ ok: false, error: 'Cohort refresh failed. Check server logs.' }); }
};
