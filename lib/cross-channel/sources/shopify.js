const { fetchCategoryReport } = require('../../shopify-categories');
// Net product sales by category per day (excludes shipping/tax/duties/fees). Reconciled to Shopify totals upstream.
async function fetchShopifyDaily(env, start, end, fetchImpl) {
  const report = await fetchCategoryReport(env, start, end, fetchImpl);
  const facts = [];
  report.series.forEach(s => report.dates.forEach((day, i) => facts.push({ day, category: s.name, value: s.daily[i] })));
  return { facts, currency: report.currency, timeZone: report.timeZone, fetchedAt: report.fetchedAt, products: report.products.length };
}
module.exports = { fetchShopifyDaily };
