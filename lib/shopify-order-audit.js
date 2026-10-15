// lib/shopify-order-audit.js
// Read-only dry run: pages through orders that used the tstrial code and reports what the
// exclusion policy would do. Does not write to Shopify or the sheet.

const { auditOrders } = require('./order-exclusions');

const ORDERS_QUERY = `
  query Orders($q: String!, $after: String) {
    orders(first: 250, after: $after, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes { id createdAt discountCodes tags }
    }
  }
`;

async function fetchTstrialOrders({ shopDomain, accessToken, scope }) {
  let q = 'discount_code:tstrial';
  if (scope?.from) q += ` created_at:>=${scope.from}`;
  if (scope?.to) q += ` created_at:<${scope.to}`;
  const orders = [];
  let after = null;
  for (;;) {
    const res = await fetch(`https://${shopDomain}/admin/api/2024-10/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken },
      body: JSON.stringify({ query: ORDERS_QUERY, variables: { q, after } }),
    });
    if (!res.ok) throw new Error(`Shopify API error (${res.status})`);
    const json = await res.json();
    if (json.errors) throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
    const page = json.data.orders;
    orders.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return orders;
    after = page.pageInfo.endCursor;
  }
}

async function dryRunTstrialAudit({ shopDomain, accessToken, scope }) {
  const orders = await fetchTstrialOrders({ shopDomain, accessToken, scope });
  return auditOrders(orders, scope);
}

module.exports = { fetchTstrialOrders, dryRunTstrialAudit };
