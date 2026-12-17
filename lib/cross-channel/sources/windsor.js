// Account-filtered Meta/Google daily spend via Windsor. Read-only; never touches bids or budgets.
const { fetchWindsorData } = require('../../windsor');
const { toIsoDate } = require('../../dates');

const META = { connector: 'facebook', id: '732629205086', spend: 'spend', fields: ['campaign', 'campaign_id', 'date', 'currency', 'spend'] };
const GOOGLE = { connector: 'google_ads', id: '779-598-7920', spend: 'cost', fields: ['campaign', 'campaign_id', 'date', 'currency', 'cost'] };

async function fetchSpend(env, platform, start, end, fetchImpl = fetchWindsorData) {
  if (!env.WINDSOR_API_KEY) throw new Error('Windsor is not configured');
  const cfg = platform === 'meta' ? META : GOOGLE;
  const rows = await fetchImpl({ apiKey: env.WINDSOR_API_KEY, connector: cfg.connector, accountId: cfg.id, fields: cfg.fields, dateFrom: start, dateTo: end });
  // fetchWindsorData already isolates the account; re-assert so a mocked/changed adapter cannot leak another one.
  const facts = [], currencies = new Set();
  for (const row of rows) {
    if (row.account_id !== undefined && String(row.account_id) !== cfg.id) throw new Error('Windsor returned a row for another account');
    const day = toIsoDate(row.date);
    const value = Number(row[cfg.spend]);
    if (!day || !Number.isFinite(value)) throw new Error('Windsor returned a malformed spend row');
    if (day < start || day > end) continue;
    if (row.currency) currencies.add(row.currency);
    facts.push({ day, platform, campaign_id: row.campaign_id == null ? null : String(row.campaign_id), campaign: row.campaign || '', spend: value });
  }
  return { facts, currencies: [...currencies], fetchedAt: new Date().toISOString() };
}

module.exports = { fetchSpend, META, GOOGLE };
