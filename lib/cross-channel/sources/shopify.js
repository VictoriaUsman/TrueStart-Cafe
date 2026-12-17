const { fetchCategoryReport } = require('../../shopify-categories');
// Net product sales by category per day (excludes shipping/tax/duties/fees). Reconciled to Shopify totals upstream.
async function fetchShopifyDaily(env, start, end, fetchImpl) {
  const report = await fetchCategoryReport(env, start, end, fetchImpl);
  const facts = [];
  report.series.forEach(s => report.dates.forEach((day, i) => facts.push({ day, category: s.name, value: s.daily[i] })));
  return { facts, currency: report.currency, timeZone: report.timeZone, fetchedAt: report.fetchedAt, products: report.products.length };
}
module.exports = { fetchShopifyDaily };

// Starter Pack orders are not a product line in Shopify: the offer is ordinary coffee plus a free gift
// applied by an automatic "...Starter Pack" discount. Product-type classification therefore sees almost
// no "Starter Packs" sales. Instead, find the orders that carry a Starter Pack discount and total the
// whole order (coffee included), so the paid Starter-offer spend has a fair sales comparison.
const { addDays, daysBetween } = require('../../reporting-range');
const STARTER_DISCOUNT = 'Starter Pack';
async function fetchStarterOfferDaily(env, start, end, fetchImpl = fetch) {
  if (!env.SHOPIFY_SHOP_DOMAIN || !env.SHOPIFY_ACCESS_TOKEN) throw new Error('Shopify is not configured');
  async function run(q) {
    const r = await fetchImpl(`https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': env.SHOPIFY_ACCESS_TOKEN },
      body: JSON.stringify({ query: 'query($q:String!){shopifyqlQuery(query:$q){tableData{rows} parseErrors}}', variables: { q } }), signal: AbortSignal.timeout(50000) });
    if (!r.ok) throw new Error(`Shopify starter-offer request failed (${r.status})`);
    const j = await r.json();
    const res = j.data && j.data.shopifyqlQuery;
    if (j.errors || !res || (res.parseErrors || []).length || !Array.isArray(res.tableData && res.tableData.rows)) throw new Error('Shopify starter-offer query failed');
    return res.tableData.rows;
  }
  // Order rows exceed Shopify's 10,000-row limit on long ranges, so split the date range until each piece fits.
  async function rows(where, from, to) {
    const out = await run(`FROM sales SHOW net_sales GROUP BY day, order_id ${where} SINCE ${from} UNTIL ${to} ORDER BY day ASC LIMIT 10000`);
    if (out.length < 10000) return out;
    if (from === to) throw new Error('Starter-offer response exceeds daily row limit');
    const mid = addDays(from, Math.floor(daysBetween(from, to) / 2) - 1);
    return [...await rows(where, from, mid), ...await rows(where, addDays(mid, 1), to)];
  }
  const starter = await rows(`WHERE discount_name CONTAINS '${STARTER_DISCOUNT}'`, start, end);
  const ids = new Set(starter.map(r => String(r.order_id)));
  const all = await rows('', start, end);
  const byDay = new Map();
  let orders = 0;
  for (const r of all) {
    if (!ids.has(String(r.order_id))) continue;
    const v = Number(r.net_sales);
    if (!Number.isFinite(v) || !/^\d{4}-\d{2}-\d{2}/.test(String(r.day))) throw new Error('Malformed starter-offer row');
    const day = String(r.day).slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + v);
  }
  orders = ids.size;
  return { days: [...byDay].map(([day, value]) => ({ day, value })), orders, fetchedAt: new Date().toISOString() };
}
module.exports.fetchStarterOfferDaily = fetchStarterOfferDaily;
