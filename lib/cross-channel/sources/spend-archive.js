// Meta/Google daily spend from the AdSpend_Daily tab of the Cross-Channel archive sheet (written by
// apps-script/CrossChannelArchive.gs from Windsor). Used for date ranges longer than one Windsor request handles.
// Same fact shape as ./windsor so the rest of the report does not care which source supplied it.
const { readTab } = require('./archive-sheet');
const { parseIsoDate, addDays } = require('../../reporting-range');

const REQUIRED = ['day', 'platform', 'campaignId', 'campaign', 'spend', 'currency'];

// Sheets returns a date-typed cell as a serial number under UNFORMATTED_VALUE (days since 1899-12-30); accept it or ISO text.
function toIsoDay(v) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  const s = String(v === undefined || v === null ? '' : v).trim().slice(0, 10);
  return parseIsoDate(s) ? s : null;
}

function parseSpendRows(values, platform, start, end) {
  if (!Array.isArray(values) || !values.length) return { facts: [], currencies: [], pulledAt: null };
  const header = values[0].map(String);
  for (const h of REQUIRED) if (!header.includes(h)) throw new Error(`Spend archive tab is missing column ${h}`);
  const facts = [], currencies = new Set(), seen = new Set();
  let pulledAt = null;
  for (const row of values.slice(1)) {
    const r = Object.fromEntries(header.map((h, i) => [h, row[i] === undefined ? '' : row[i]]));
    if (r.day === '' && r.platform === '') continue; // blank row
    if (r.platform !== platform) continue;
    const day = toIsoDay(r.day);
    if (!day) throw new Error('Spend archive contains an invalid day');
    const spend = Number(r.spend);
    if (r.spend === '' || r.spend === null || !Number.isFinite(spend)) throw new Error(`Spend archive has an invalid spend for ${day}`);
    const id = r.campaignId === '' || r.campaignId === null ? null : String(r.campaignId);
    const key = `${day}|${id ?? ''}|${id ? '' : r.campaign}`;
    if (seen.has(key)) throw new Error(`Spend archive has a duplicate ${platform} row for ${day}`);
    seen.add(key);
    if (day < start || day > end) continue;
    if (r.currency) currencies.add(String(r.currency));
    if (r.pulledAt && (!pulledAt || String(r.pulledAt) > pulledAt)) pulledAt = String(r.pulledAt);
    facts.push({ day, platform, campaign_id: id, campaign: r.campaign || '', spend });
  }
  return { facts, currencies: [...currencies], pulledAt };
}

async function fetchSpendArchive(env, platform, start, end, fetchImpl = fetch) {
  if (!['meta', 'google'].includes(platform)) throw new Error(`Unknown spend platform ${platform}`);
  const { facts, currencies, pulledAt } = parseSpendRows(await readTab(env, 'AdSpend_Daily', fetchImpl), platform, start, end);
  return { facts, currencies, fetchedAt: pulledAt || new Date().toISOString(), archive: true };
}

// Longest range one Windsor request is used for; matches the 120-day windows the archive script pulls in.
const WINDSOR_MAX_DAYS = 120;

// Ranges within the window go straight to Windsor. Longer ranges read the archive for the older part and Windsor for the
// newest WINDSOR_MAX_DAYS, so the latest days are never stuck behind the daily archive job. Either half failing fails the source.
async function fetchSpendLong(env, platform, start, end, { fetchWindsor, fetchArchive = fetchSpendArchive, days }) {
  if (days <= WINDSOR_MAX_DAYS) return fetchWindsor(env, platform, start, end);
  const split = addDays(end, -(WINDSOR_MAX_DAYS - 1));
  const [older, recent] = await Promise.all([fetchArchive(env, platform, start, addDays(split, -1)), fetchWindsor(env, platform, split, end)]);
  return { facts: [...older.facts, ...recent.facts], currencies: [...new Set([...older.currencies, ...recent.currencies])], fetchedAt: recent.fetchedAt, archivedUntil: addDays(split, -1), archiveFetchedAt: older.fetchedAt };
}

module.exports = { parseSpendRows, fetchSpendArchive, fetchSpendLong, toIsoDay, WINDSOR_MAX_DAYS };
