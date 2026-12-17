const { fetchLittledata, validateRange } = require('../lib/meta-littledata');
const { renderLittledata } = require('../lib/render/meta-littledata');
module.exports = async function(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const { start, end } = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
  try { validateRange(start, end); } catch (error) { return res.status(400).json({ error: error.message }); }
  try { const report = await fetchLittledata(process.env, start, end); return res.status(200).json({ html: renderLittledata(report) }); }
  catch (error) { console.error('[meta-littledata]', error.message); return res.status(503).json({ error: 'Littledata metrics are unavailable. Retry shortly; if this persists, check the Meta connection in Windsor.' }); }
};
