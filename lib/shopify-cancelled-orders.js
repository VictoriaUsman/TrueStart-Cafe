// Read all cancelled IDs so historical orders and later reversals are excluded too.
// Never fall back to unfiltered counts when access or pagination is incomplete.
async function fetchCancelledOrderIds({ shopDomain, accessToken }) {
  async function request(query, variables = {}) {
    const res = await fetch(`https://${shopDomain}/admin/api/2026-10/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`Shopify API error (${res.status})`);
    const json = await res.json();
    if (json.errors?.length) throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
    if (!json.data) throw new Error('Missing Shopify response data');
    return json.data;
  }

  const data = await request('query CacAccess { currentAppInstallation { accessScopes { handle } } }');
  const scopes = data.currentAppInstallation?.accessScopes?.map((s) => s.handle) || [];
  if (!scopes.includes('read_all_orders') || !scopes.some((s) => ['read_orders', 'write_orders'].includes(s))) {
    throw new Error('Cancelled-order CAC requires read_orders and read_all_orders; refusing incomplete history');
  }
  const ids = new Set();
  const cursors = new Set();
  let after = null;
  for (;;) {
    const { orders } = await request(`query CancelledCacOrders($after: String) {
      orders(first: 250, after: $after, query: "status:cancelled") {
        nodes { legacyResourceId cancelledAt }
        pageInfo { hasNextPage endCursor }
      }
    }`, { after });
    if (!Array.isArray(orders?.nodes) || typeof orders?.pageInfo?.hasNextPage !== 'boolean') {
      throw new Error('Incomplete cancelled-order page');
    }
    for (const order of orders.nodes) {
      const id = String(order.legacyResourceId);
      if (!/^\d+$/.test(id) || !order.cancelledAt) throw new Error('Invalid cancelled-order metadata');
      ids.add(id);
    }
    if (!orders.pageInfo.hasNextPage) return [...ids];
    after = orders.pageInfo.endCursor;
    if (!after || cursors.has(after)) throw new Error('Incomplete cancelled-order pagination');
    cursors.add(after);
  }
}

// ShopifyQL rejects very long queries, so cancelled IDs are sent in batches. Each new/returning
// flag belongs to exactly one order, so counts over disjoint ID batches add up and can be
// subtracted from the unfiltered total.
const CANCELLED_ID_BATCH_SIZE = 250;

function cancelledOrdersWhereBatches(ids, size = CANCELLED_ID_BATCH_SIZE) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !/^\d+$/.test(id))) {
    throw new Error('Invalid cancelled order IDs');
  }
  const unique = [...new Set(ids)];
  const batches = [];
  for (let i = 0; i < unique.length; i += size) {
    batches.push(` WHERE order_id IN (${unique.slice(i, i + size).join(', ')})`);
  }
  return batches;
}

module.exports = { fetchCancelledOrderIds, cancelledOrdersWhereBatches, CANCELLED_ID_BATCH_SIZE };
