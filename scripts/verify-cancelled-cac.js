// Read-only verification. Load credentials via Node --env-file flags.
const { fetchCancelledOrderIds } = require('../lib/shopify-cancelled-orders');
const { fetchNewCustomersByMonth, fetchNewVsReturning } = require('../lib/shopify-sales');

async function main() {
  const [dateFrom, dateTo] = process.argv.slice(2);
  if (![dateFrom, dateTo].every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '')) || dateFrom > dateTo) {
    throw new Error('Usage: node --env-file=.env scripts/verify-cancelled-cac.js YYYY-MM-DD YYYY-MM-DD');
  }
  const options = {
    shopDomain: process.env.SHOPIFY_SHOP_DOMAIN,
    accessToken: process.env.SHOPIFY_ACCESS_TOKEN,
    dateFrom, dateTo,
  };
  if (!options.shopDomain || !options.accessToken) throw new Error('Missing Shopify credentials');
  const ids = await fetchCancelledOrderIds(options);
  // Empty IDs deliberately provide the unadjusted baseline for this audit only.
  const before = await fetchNewCustomersByMonth({ ...options, cancelledOrderIds: [] });
  const after = await fetchNewCustomersByMonth({ ...options, cancelledOrderIds: ids });
  const totals = await fetchNewVsReturning({ ...options, cancelledOrderIds: ids });
  console.log(JSON.stringify({ dateFrom, dateTo, cancelledOrdersAllHistory: ids.length, before, after, totals }, null, 2));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
