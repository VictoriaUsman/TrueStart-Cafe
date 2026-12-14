const { fetchWindsorData } = require('./windsor');
const { parseIsoDate, daysBetween, MAX_RANGE_DAYS } = require('./reporting-range');
const ACCOUNT_ID = '732629205086';
// Verified against this account's Windsor /facebook/fields catalog.
const NCP = 'conversions_offsite_conversion_fb_pixel_custom_new_customer_purchase_littledata';
const FRP = 'conversions_offsite_conversion_fb_pixel_custom_first_recurring_purchase_littledata';
function validateRange(start, end) {
  if (!parseIsoDate(start) || !parseIsoDate(end) || start > end || daysBetween(start, end) > MAX_RANGE_DAYS) throw new Error('Choose a valid reporting range of up to 400 days');
}
function aggregateLittledata(rows, start, end) {
  validateRange(start, end);
  const campaigns = new Map();
  for (const row of rows) {
    if (String(row.account_id) !== ACCOUNT_ID) continue;
    if (!parseIsoDate(row.date) || row.date < start || row.date > end) throw new Error('Unexpected Meta reporting date');
    if (!row.campaign_id) throw new Error('Missing Meta campaign ID');
    const values = ['spend', NCP, FRP].map(key => {
      if (row[key] === null || row[key] === undefined || row[key] === '' || !Number.isFinite(Number(row[key])) || Number(row[key]) < 0) throw new Error('Littledata metrics missing or invalid');
      return Number(row[key]);
    });
    const key = String(row.campaign_id);
    if (!campaigns.has(key)) campaigns.set(key, { id: key, name: row.campaign || key, spend: 0, ncp: 0, frp: 0 });
    const c = campaigns.get(key);
    c.spend += values[0]; c.ncp += values[1]; c.frp += values[2];
  }
  const total = { spend: 0, ncp: 0, frp: 0 };
  const list = [...campaigns.values()].sort((a, b) => b.spend - a.spend);
  for (const c of list) {
    c.costPerNcp = c.ncp > 0 ? c.spend / c.ncp : null;
    for (const k of ['spend', 'ncp', 'frp']) total[k] += c[k];
  }
  total.costPerNcp = total.ncp > 0 ? total.spend / total.ncp : null;
  return { start, end, total, campaigns: list };
}
async function fetchLittledata(env, start, end) {
  validateRange(start, end);
  if (!env.WINDSOR_API_KEY) throw new Error('Windsor is not configured');
  const rows = await fetchWindsorData({ apiKey: env.WINDSOR_API_KEY, connector: 'facebook', accountId: ACCOUNT_ID,
    dateFrom: start, dateTo: end, fields: ['campaign', 'campaign_id', 'date', 'spend', NCP, FRP], signal: AbortSignal.timeout(55000) });
  return aggregateLittledata(rows, start, end);
}
module.exports = { NCP, FRP, ACCOUNT_ID, validateRange, aggregateLittledata, fetchLittledata };
