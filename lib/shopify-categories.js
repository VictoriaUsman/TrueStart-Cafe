const { parseIsoDate, daysBetween, addDays, MAX_RANGE_DAYS } = require('./reporting-range');

const CATEGORIES = ['Instant', 'Coffee Bags', 'Concentrate', 'Beans', 'Ground', 'Starter Packs', 'Other / Unmapped'];
function classifyProduct(row) {
  const type = String(row.product_type || '').trim().toLowerCase();
  const title = String(row.product_title || '').toLowerCase();
  const variant = String(row.product_variant_title || '').toLowerCase();
  if (/\bstarter\s*pack\b/.test(type + ' ' + title)) return 'Starter Packs';
  const types = { 'instant coffee': 'Instant', instant: 'Instant', 'coffee bags': 'Coffee Bags', 'coffee bag': 'Coffee Bags', concentrate: 'Concentrate', 'coffee concentrate': 'Concentrate', 'coffee beans': 'Beans', beans: 'Beans', 'ground coffee': 'Ground', ground: 'Ground' };
  if (types[type]) return types[type];
  // Known non-coffee types must not match words such as "instant" or "bean".
  if (type && !['beans & ground', 'bundle', 'coffee', 'taster pack'].includes(type)) return 'Other / Unmapped';
  // A variant disambiguates products sold in both whole-bean and ground forms.
  if (/\bwhole beans?\b/.test(variant) && !/\bground\b/.test(variant)) return 'Beans';
  if (/\bground\b/.test(variant) && !/\bbeans?\b/.test(variant)) return 'Ground';
  const text = title + ' ' + variant;
  if (/\bcoffee bags?\b/.test(text)) return 'Coffee Bags';
  if (/\bconcentrate\b/.test(text)) return 'Concentrate';
  if (/\binstant\b/.test(text)) return 'Instant';
  const ground = /\bground\b|\bfine grind\b|\bfilter coffee sachets\b/.test(text);
  const beans = /\bbeans?\b/.test(text);
  if (ground && !beans) return 'Ground';
  if (beans && !ground) return 'Beans';
  return 'Other / Unmapped';
}

function validateRange(start, end) {
  if (!parseIsoDate(start) || !parseIsoDate(end) || start > end || daysBetween(start, end) > MAX_RANGE_DAYS) {
    throw new Error(`Choose valid dates covering no more than ${MAX_RANGE_DAYS} days`);
  }
}

function aggregateCategories(rows, start, end) {
  validateRange(start, end);
  const dates = Array.from({ length: daysBetween(start, end) }, (_, i) => addDays(start, i));
  const series = CATEGORIES.map(name => ({ name, netSales: 0, units: 0, daily: dates.map(() => 0) }));
  const products = new Map();
  for (const row of rows) {
    if (!parseIsoDate(row.day) || row.day < start || row.day > end) throw new Error('Unexpected category date');
    for (const key of ['net_sales', 'net_items_sold']) {
      if (row[key] == null || row[key] === '' || !Number.isFinite(Number(row[key]))) throw new Error('Invalid category metric');
    }
    const category = classifyProduct(row);
    const sales = Number(row.net_sales), units = Number(row.net_items_sold);
    const item = series.find(s => s.name === category);
    item.netSales += sales; item.units += units; item.daily[daysBetween(start, row.day) - 1] += sales;
    const key = JSON.stringify([row.product_title, row.product_type, row.product_variant_title, row.product_variant_sku]);
    if (!products.has(key)) products.set(key, { title: row.product_title || '(No product title)', type: row.product_type || '', variant: row.product_variant_title || '', sku: row.product_variant_sku || '', category, netSales: 0, units: 0 });
    products.get(key).netSales += sales; products.get(key).units += units;
  }
  return { start, end, dates, series, products: [...products.values()].sort((a, b) => b.netSales - a.netSales), empty: rows.length === 0 };
}

async function fetchCategoryReport(env, start, end, fetchImpl = fetch) {
  validateRange(start, end);
  if (!env.SHOPIFY_SHOP_DOMAIN || !env.SHOPIFY_ACCESS_TOKEN) throw new Error('Shopify is not configured');
  const signal = AbortSignal.timeout(50000);
  async function request(q) {
    const response = await fetchImpl(`https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': env.SHOPIFY_ACCESS_TOKEN },
      body: JSON.stringify({ query: 'query($q:String!){shop{currencyCode ianaTimezone} shopifyqlQuery(query:$q){tableData{rows} parseErrors}}', variables: { q } }), signal,
    });
    if (!response.ok) throw new Error(`Shopify category request failed (${response.status})`);
    const json = await response.json();
    if (json.errors?.length) throw new Error('Shopify rejected the category query');
    const result = json.data?.shopifyqlQuery;
    if (result?.parseErrors?.length) throw new Error('Shopify category query could not be parsed: ' + result.parseErrors.join(', '));
    const rows = result?.tableData?.rows;
    if (!Array.isArray(rows) || !json.data?.shop?.currencyCode) throw new Error('Incomplete category response');
    return { rows, shop: json.data.shop };
  }
  async function query(from, to) {
    const { rows, shop } = await request(`FROM sales SHOW net_sales, net_items_sold GROUP BY day, product_title, product_type, product_variant_title, product_variant_sku SINCE ${from} UNTIL ${to} ORDER BY day ASC LIMIT 10000`);
    if (rows.length >= 10000) {
      if (from === to) throw new Error('Category response exceeds daily row limit');
      const middle = addDays(from, Math.floor(daysBetween(from, to) / 2) - 1);
      const left = await query(from, middle), right = await query(addDays(middle, 1), to);
      return { rows: [...left.rows, ...right.rows], shop: left.shop };
    }
    return { rows, shop };
  }
  const [{ rows, shop }, totals] = await Promise.all([
    query(start, end),
    request(`FROM sales SHOW net_sales, net_items_sold SINCE ${start} UNTIL ${end}`),
  ]);
  const report = aggregateCategories(rows, start, end);
  const expected = totals.rows[0];
  const netSales = report.series.reduce((sum, s) => sum + s.netSales, 0);
  const units = report.series.reduce((sum, s) => sum + s.units, 0);
  if (totals.rows.length > 1 || (expected && (expected.net_sales == null || expected.net_items_sold == null || !Number.isFinite(Number(expected.net_sales)) || !Number.isFinite(Number(expected.net_items_sold)))) ||
    Math.abs(netSales - Number(expected?.net_sales ?? 0)) > 0.02 || units !== Number(expected?.net_items_sold ?? 0)) {
    throw new Error('Category breakdown does not reconcile to Shopify totals; partial results withheld');
  }
  return { ...report, currency: shop.currencyCode, timeZone: shop.ianaTimezone, fetchedAt: new Date().toISOString() };
}
module.exports = { CATEGORIES, classifyProduct, validateRange, aggregateCategories, fetchCategoryReport };
