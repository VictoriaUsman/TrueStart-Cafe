const { getAccessToken } = require('./google-sheets-auth');
const { overwriteSheetRange } = require('./google-sheets-writer');

const HEADERS = ['Month', 'Months since first purchase', 'Customers', 'Customer retention rate', 'Customers in cohort'];
function cohortWindow(now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const end = new Date(today + 'T12:00:00Z'); end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1, 12));
  return { dateFrom: start.toISOString().slice(0, 10), dateTo: end.toISOString().slice(0, 10) };
}
function monthIndex(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) throw new Error('Invalid cohort month');
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
}
function mapCohortRows(rows, dateFrom, dateTo) {
  if (!Array.isArray(rows) || !rows.length || rows.length >= 1000) throw new Error('Empty or potentially truncated cohort response; existing data retained');
  const groups = new Map();
  for (const row of rows) {
    const first = monthIndex(row.customer_cohort_month), activity = monthIndex(row.month);
    const count = Number(row.customers);
    if (row.customer_cohort_month < dateFrom || row.month > dateTo || activity < first || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid cohort activity; existing data retained');
    if (!groups.has(row.customer_cohort_month)) groups.set(row.customer_cohort_month, new Map());
    const months = groups.get(row.customer_cohort_month);
    if (months.has(activity - first)) throw new Error('Duplicate cohort activity month');
    months.set(activity - first, count);
  }
  const last = monthIndex(dateTo.slice(0, 7) + '-01');
  const result = [];
  for (const [month, activity] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const size = activity.get(0);
    if (!size) throw new Error('Cohort is missing its acquisition-month denominator');
    for (let age = 0; age <= Math.min(12, last - monthIndex(month)); age++) {
      const count = activity.get(age) ?? 0;
      if (count > size) throw new Error('Returning customers exceed the acquisition cohort size');
      result.push([month, age, count, count / size, size]);
    }
  }
  return result;
}
async function fetchCohorts(env, now = new Date()) {
  if (!env.SHOPIFY_SHOP_DOMAIN || !env.SHOPIFY_ACCESS_TOKEN) throw new Error('Missing Shopify configuration');
  const { dateFrom, dateTo } = cohortWindow(now);
  const q = `FROM sales SHOW customers GROUP BY customer_cohort_month, month WHERE customer_cohort_month >= ${dateFrom} SINCE ${dateFrom} UNTIL ${dateTo} ORDER BY customer_cohort_month, month LIMIT 1000`;
  const response = await fetch(`https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': env.SHOPIFY_ACCESS_TOKEN },
    body: JSON.stringify({ query: 'query($q:String!){shopifyqlQuery(query:$q){tableData{rows} parseErrors}}', variables: { q } }), signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Shopify cohort request failed (${response.status})`);
  const json = await response.json();
  if (json.errors?.length) throw new Error('Shopify rejected the cohort query');
  const report = json.data?.shopifyqlQuery;
  if (report?.parseErrors?.length) throw new Error('Shopify cohort query could not be parsed');
  return { rows: mapCohortRows(report?.tableData?.rows, dateFrom, dateTo), dateFrom, dateTo };
}
async function syncCohorts(env) {
  const report = await fetchCohorts(env);
  if (!env.GOOGLE_SHEET_ID || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error('Missing Google Sheets configuration');
  const accessToken = await getAccessToken({ clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n') });
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.GOOGLE_SHEET_ID)}/values/ShopifyCohort!A1:E1`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw new Error('Could not verify Cohort sheet headers');
  const headers = (await response.json()).values?.[0];
  if (JSON.stringify(headers) !== JSON.stringify(HEADERS)) throw new Error('Cohort sheet headers differ; no data overwritten');
  await overwriteSheetRange({ accessToken, sheetId: env.GOOGLE_SHEET_ID, tabName: 'ShopifyCohort', rows: report.rows, columnCount: 5 });
  return { ok: true, rows: report.rows.length, cohorts: new Set(report.rows.map(r => r[0])).size, dateFrom: report.dateFrom, dateTo: report.dateTo };
}
module.exports = { cohortWindow, mapCohortRows, fetchCohorts, syncCohorts };
