// Daily cron: append today's Shopify price and stock snapshot to the ShopifySnapshots tab.
const { getAccessToken } = require('../lib/google-sheets-auth');
const { ensureTab, readColumn, appendRows } = require('../lib/google-sheets-writer');
const { HEADER, fetchVariantSnapshot, snapshotRows, snapshotDate } = require('../lib/shopify-snapshot');

const TAB = 'ShopifySnapshots';
const REQUIRED = ['SHOPIFY_SHOP_DOMAIN', 'SHOPIFY_ACCESS_TOKEN', 'GOOGLE_SHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_SERVICE_ACCOUNT_KEY'];

async function syncSnapshot(env, deps = {}) {
  const missing = REQUIRED.filter(k => !env[k]);
  if (missing.length) throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  const accessToken = await (deps.getAccessToken || getAccessToken)({ clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n') });
  const sheet = { accessToken, sheetId: env.GOOGLE_SHEET_ID, tabName: TAB };
  const { variants, shop } = await (deps.fetchVariantSnapshot || fetchVariantSnapshot)(env);
  const date = snapshotDate(shop && shop.ianaTimezone);
  const rows = snapshotRows(date, variants);
  if (!rows.length) throw new Error('Shopify returned no live variants; nothing recorded');
  await (deps.ensureTab || ensureTab)({ ...sheet, header: HEADER });
  // Re-running on the same day must not duplicate that day's rows.
  const dates = await (deps.readColumn || readColumn)(sheet);
  if (dates.includes(date)) return { date, skipped: true, rows: 0 };
  await (deps.appendRows || appendRows)({ ...sheet, rows });
  return { date, skipped: false, rows: rows.length };
}
module.exports = { syncSnapshot, TAB };
module.exports.default = async function handler(req, res) {
  if (!req.headers.authorization || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).send('Unauthorized');
  try { return res.status(200).json(await syncSnapshot(process.env)); }
  catch (err) { console.error('[sync-snapshot]', err.message); return res.status(500).json({ error: err.message }); }
};
