// Reads the AmazonSC_Daily tab of the Cross-Channel archive sheet (written by apps-script/CrossChannelArchive.gs).
// Vercel does no report parsing; it only reads this tab. Blank cell = missing (null), never zero.
const { getAccessToken } = require('../../google-sheets-auth');
const { parseIsoDate } = require('../../reporting-range');

const HEADER = ['day', 'orderedSales', 'orderedSalesB2B', 'unitsOrdered', 'orderItems', 'shippedSales', 'unitsRefunded', 'sessions', 'pageViews', 'provisional', 'currency', 'pulledAt', 'sourceFile'];
const NUMERIC = ['orderedSales', 'orderedSalesB2B', 'unitsOrdered', 'orderItems', 'shippedSales', 'unitsRefunded', 'sessions', 'pageViews'];

function parseDailyRows(values, start, end) {
  if (!Array.isArray(values) || !values.length) return [];
  const header = values[0].map(String);
  for (const h of HEADER.slice(0, 11)) if (!header.includes(h)) throw new Error(`Archive tab is missing column ${h}`);
  const days = [], seen = new Set();
  for (const row of values.slice(1)) {
    const r = Object.fromEntries(header.map((h, i) => [h, row[i] === undefined ? '' : row[i]]));
    if (r.day === '') continue;
    if (!parseIsoDate(r.day)) throw new Error('Archive contains an invalid day');
    if (seen.has(r.day)) throw new Error(`Archive has duplicate day ${r.day}`);
    seen.add(r.day);
    if (r.day < start || r.day > end) continue;
    if (r.currency !== 'GBP') throw new Error(`Unexpected archive currency for ${r.day}`);
    const out = { day: r.day, provisional: String(r.provisional).toUpperCase() === 'TRUE', pulledAt: r.pulledAt || null };
    for (const k of NUMERIC) {
      if (r[k] === '' || r[k] === null) { out[k] = null; continue; }
      if (!Number.isFinite(Number(r[k]))) throw new Error(`Archive has an invalid ${k} for ${r.day}`);
      out[k] = Number(r[k]);
    }
    if (out.orderedSales === null) throw new Error(`Archive is missing ordered sales for ${r.day}`);
    days.push(out);
  }
  return days;
}

const VC_NUMERIC = ['shippedRevenue', 'shippedCogs', 'shippedUnits', 'customerReturns'];
// Vendor Central SHIPPED measures. Revenue and COGS are kept separate; a day with no row is missing (Amazon lag), never zero.
function parseVcRows(values, start, end) {
  if (!Array.isArray(values) || !values.length) return [];
  const header = values[0].map(String);
  for (const h of ['day', ...VC_NUMERIC, 'provisional', 'currency']) if (!header.includes(h)) throw new Error(`Vendor archive tab is missing column ${h}`);
  const days = [], seen = new Set();
  for (const row of values.slice(1)) {
    const r = Object.fromEntries(header.map((h, i) => [h, row[i] === undefined ? '' : row[i]]));
    if (r.day === '') continue;
    if (!parseIsoDate(r.day)) throw new Error('Vendor archive contains an invalid day');
    if (seen.has(r.day)) throw new Error(`Vendor archive has duplicate day ${r.day}`);
    seen.add(r.day);
    if (r.day < start || r.day > end) continue;
    if (r.currency !== 'GBP') throw new Error(`Unexpected vendor currency for ${r.day}`);
    const out = { day: r.day, provisional: String(r.provisional).toUpperCase() === 'TRUE', pulledAt: r.pulledAt || null };
    for (const k of VC_NUMERIC) {
      if (r[k] === '' || r[k] === null || !Number.isFinite(Number(r[k]))) throw new Error(`Vendor archive has an invalid ${k} for ${r.day}`);
      out[k] = Number(r[k]);
    }
    days.push(out);
  }
  return days;
}

async function readTab(env, tab, fetchImpl) {
  if (!env.CROSS_CHANNEL_SHEET_ID) throw Object.assign(new Error('Amazon archive is not configured'), { unavailable: true });
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error('Google service account is not configured');
  const token = await getAccessToken({ clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n'), scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' });
  const response = await fetchImpl(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.CROSS_CHANNEL_SHEET_ID)}/values/${tab}?valueRenderOption=UNFORMATTED_VALUE`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error(`Archive sheet returned ${response.status}`);
  return (await response.json()).values || [];
}
async function fetchAmazonVc(env, start, end, fetchImpl = fetch) {
  const days = parseVcRows(await readTab(env, 'AmazonVC_Daily', fetchImpl), start, end);
  const fetchedAt = days.reduce((m, d) => (d.pulledAt && d.pulledAt > m ? d.pulledAt : m), '') || new Date().toISOString();
  return { days, fetchedAt };
}

async function fetchAmazonSc(env, start, end, fetchImpl = fetch) {
  if (!env.CROSS_CHANNEL_SHEET_ID) throw Object.assign(new Error('Amazon SC archive is not configured'), { unavailable: true });
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error('Google service account is not configured');
  const token = await getAccessToken({ clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n'), scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' });
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.CROSS_CHANNEL_SHEET_ID)}/values/AmazonSC_Daily?valueRenderOption=UNFORMATTED_VALUE`;
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error(`Archive sheet returned ${response.status}`);
  const json = await response.json();
  const days = parseDailyRows(json.values || [], start, end);
  const fetchedAt = days.reduce((m, d) => (d.pulledAt && d.pulledAt > m ? d.pulledAt : m), '') || new Date().toISOString();
  return { days, fetchedAt };
}
module.exports = { parseDailyRows, parseVcRows, fetchAmazonSc, fetchAmazonVc, readTab, HEADER };
