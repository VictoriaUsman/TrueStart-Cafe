const { fetchCancelledOrderIds, cancelledOrdersWhereBatches } = require('./shopify-cancelled-orders');
// lib/shopify-sales.js
// Fetches daily Total Sales report data via ShopifyQL (Admin GraphQL's shopifyqlQuery field) —
// the same "sales" schema and column set as Shopify's native Total Sales report.

const GRAPHQL_QUERY = `
  query ShopifyQL($q: String!) {
    shopifyqlQuery(query: $q) {
      tableData { columns { name dataType } rows }
      parseErrors
    }
  }
`;

async function fetchShopifySales({ shopDomain, accessToken, dateFrom, dateTo }) {
  return shopifyQlQuery({
    shopDomain, accessToken,
    shopifyql: `FROM sales SHOW orders, gross_sales, discounts, returns, net_sales, shipping_charges, duties, additional_fees, taxes, total_sales TIMESERIES day SINCE ${dateFrom} UNTIL ${dateTo} ORDER BY day ASC`,
  });
}

async function shopifyQlQuery({ shopDomain, accessToken, shopifyql }) {
  const res = await fetch(`https://${shopDomain}/admin/api/2024-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query: GRAPHQL_QUERY, variables: { q: shopifyql } }),
  });
  if (!res.ok) {
    throw new Error(`Shopify API error (${res.status})`);
  }
  const json = await res.json();
  if (json.errors) {
    throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  const result = json.data.shopifyqlQuery;
  if (result.parseErrors && result.parseErrors.length > 0) {
    throw new Error(`ShopifyQL parse error: ${result.parseErrors.join(', ')}`);
  }
  return result.tableData ? result.tableData.rows : [];
}

const COUNT_FIELDS = ['new_customers', 'returning_customers'];

// Runs the unfiltered customer query, then subtracts what the cancelled orders contributed
// (queried in batches). `keyOf` groups rows (e.g. by month); rows keep the original shape.
async function customerRowsExcludingCancelled({ shopDomain, accessToken, dateFrom, dateTo, cancelledOrderIds, groupClause, keyOf }) {
  const ids = await (cancelledOrderIds ?? fetchCancelledOrderIds({ shopDomain, accessToken }));
  const batches = cancelledOrdersWhereBatches(ids);
  const run = (where) => shopifyQlQuery({
    shopDomain, accessToken,
    shopifyql: `FROM sales SHOW new_customers, returning_customers${where}${groupClause} SINCE ${dateFrom} UNTIL ${dateTo}${groupClause ? ` ORDER BY ${groupClause.trim().split(' ')[1]} ASC` : ''}`,
  });
  const baseline = await run('');
  const cancelled = new Map();
  for (const where of batches) {
    for (const row of await run(where)) {
      const key = keyOf(row);
      const sums = cancelled.get(key) || { new_customers: 0, returning_customers: 0 };
      for (const f of COUNT_FIELDS) sums[f] += parseInt(row[f], 10) || 0;
      cancelled.set(key, sums);
    }
  }
  return baseline.map((row) => {
    const sums = cancelled.get(keyOf(row));
    if (!sums) return row;
    const adjusted = { ...row };
    for (const f of COUNT_FIELDS) adjusted[f] = String(Math.max(0, (parseInt(row[f], 10) || 0) - sums[f]));
    return adjusted;
  });
}

async function fetchNewVsReturning(options) {
  const rows = await customerRowsExcludingCancelled({ ...options, groupClause: '', keyOf: () => 'all' });
  const row = rows[0] || {};
  return {
    newCustomers: parseInt(row.new_customers, 10) || 0,
    returningCustomers: parseInt(row.returning_customers, 10) || 0,
  };
}

async function fetchNewCustomersByMonth(options) {
  return customerRowsExcludingCancelled({ ...options, groupClause: ' TIMESERIES month', keyOf: (row) => row.month });
}

module.exports = { fetchShopifySales, fetchNewVsReturning, fetchNewCustomersByMonth };
