// Daily snapshot of every sellable Shopify variant: price, compare-at price and stock.
// Shopify keeps no price or stock history, so the only way to know "price changed on X" or
// "sold out on Y" later is to record it every day from now on.
const { todayIn } = require('./reporting-range');

const HEADER = ['snapshot_date', 'variant_id', 'sku', 'product', 'variant', 'product_type', 'price', 'compare_at_price', 'inventory_quantity', 'tracked', 'sells_when_out_of_stock', 'available_for_sale'];
const QUERY = `query($after:String){ shop{ ianaTimezone currencyCode }
  productVariants(first:200, after:$after){ pageInfo{hasNextPage endCursor}
    nodes{ id sku title price compareAtPrice inventoryQuantity inventoryPolicy availableForSale inventoryItem{ tracked } product{ title productType status } } } }`;
const MAX_PAGES = 40; // 8,000 variants; far above the real catalogue, stops a runaway loop

async function fetchVariantSnapshot(env, fetchImpl = fetch) {
  if (!env.SHOPIFY_SHOP_DOMAIN || !env.SHOPIFY_ACCESS_TOKEN) throw new Error('Shopify is not configured');
  const variants = []; let after = null, shop = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await fetchImpl(`https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': env.SHOPIFY_ACCESS_TOKEN },
      body: JSON.stringify({ query: QUERY, variables: { after } }), signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error(`Shopify snapshot request failed (${r.status})`);
    const j = await r.json();
    if (j.errors || !j.data || !j.data.productVariants) throw new Error('Shopify snapshot query failed');
    shop = j.data.shop;
    variants.push(...j.data.productVariants.nodes);
    const info = j.data.productVariants.pageInfo;
    if (!info.hasNextPage) return { variants, shop };
    after = info.endCursor;
  }
  throw new Error('Shopify snapshot exceeded the page limit');
}

// Only live products are recorded: drafts and archived products are not sold, so their stock means nothing.
function snapshotRows(date, variants) {
  return variants.filter(v => v.product && v.product.status === 'ACTIVE').map(v => [
    date, String(v.id).split('/').pop(), v.sku || '', v.product.title || '', v.title === 'Default Title' ? '' : (v.title || ''), v.product.productType || '',
    v.price == null ? '' : Number(v.price), v.compareAtPrice == null ? '' : Number(v.compareAtPrice),
    v.inventoryQuantity == null ? '' : v.inventoryQuantity, v.inventoryItem && v.inventoryItem.tracked ? 'yes' : 'no',
    v.inventoryPolicy === 'CONTINUE' ? 'yes' : 'no', v.availableForSale ? 'yes' : 'no',
  ]);
}
const snapshotDate = (timeZone, now = new Date()) => todayIn(timeZone || 'Europe/London', now);
module.exports = { HEADER, fetchVariantSnapshot, snapshotRows, snapshotDate };
