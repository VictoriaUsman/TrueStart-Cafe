const { fetchCategoryReport, validateRange } = require('../lib/shopify-categories');
module.exports = async function(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const { start, end } = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
  try { validateRange(start, end); } catch (error) { return res.status(400).json({ error: error.message }); }
  try { return res.status(200).json(await fetchCategoryReport(process.env, start, end)); }
  catch (error) {
    console.error('[shopify-categories]', error.message);
    return res.status(503).json({ error: 'Shopify category data is unavailable. Retry shortly; if this continues, check Shopify analytics access.' });
  }
};
