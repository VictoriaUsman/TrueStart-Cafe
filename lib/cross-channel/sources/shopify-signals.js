// Automatic Shopify signals: theme changes (read_themes) and discounts (read_discounts).
// If the app lacks a scope the signal is reported as unavailable, never as "no events".
const AUTOMATIC = ['DiscountAutomaticBasic', 'DiscountAutomaticBxgy', 'DiscountAutomaticFreeShipping'];
const CODE = ['DiscountCodeBasic', 'DiscountCodeBxgy', 'DiscountCodeFreeShipping'];
const DISCOUNT_FIELDS = [...AUTOMATIC.map(t => `... on ${t} { title startsAt endsAt status }`), ...CODE.map(t => `... on ${t} { title startsAt endsAt status asyncUsageCount }`)].join(' ');
// Shopify stores hundreds of single-use creator, referral and test codes. Those are not demand signals.
// Automatic discounts are store-wide offers and always count; a code counts only once it has been used at campaign scale.
const MIN_CODE_USES = 20;
const IS_TEST = /test|^copy of /i;
const THEMES = '{ themes(first: 20) { nodes { id name role createdAt updatedAt } } }';
const discountsQuery = after => `{ discountNodes(first: 100, sortKey: CREATED_AT, reverse: true${after ? `, after: "${after}"` : ''}) { pageInfo { hasNextPage endCursor } nodes { id discount { __typename ${DISCOUNT_FIELDS} } } } }`;
const MAX_PAGES = 5;

async function gql(env, query, fetchImpl = fetch) {
  if (!env.SHOPIFY_SHOP_DOMAIN || !env.SHOPIFY_ACCESS_TOKEN) return { unavailable: 'Shopify is not configured' };
  const r = await fetchImpl(`https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': env.SHOPIFY_ACCESS_TOKEN }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Shopify returned ${r.status}`);
  const body = await r.json();
  const denied = (body.errors || []).find(e => e.extensions && e.extensions.code === 'ACCESS_DENIED');
  if (denied) return { unavailable: `Shopify app needs scope: ${denied.extensions.requiredAccess || 'read access'}` };
  if (body.errors && body.errors.length) throw new Error('Shopify query failed: ' + body.errors[0].message);
  return { data: body.data };
}
const day = s => (s ? String(s).slice(0, 10) : null);

async function fetchThemeEvents(env, fetchImpl) {
  const r = await gql(env, THEMES, fetchImpl);
  if (r.unavailable) return { events: [], unavailable: r.unavailable };
  const events = [];
  for (const t of r.data.themes.nodes) {
    // Only live (MAIN) and unpublished themes matter; the API gives last-updated and created, not each edit.
    if (!['MAIN', 'UNPUBLISHED'].includes(t.role)) continue;
    const live = t.role === 'MAIN';
    if (day(t.createdAt)) events.push({ event_id: `shopify-theme-created-${t.id}`, type: 'site_change', side: 'shopify', channel: 'Shopify', status: 'completed', auto: true, title: `Theme created: ${t.name}`, start_at: day(t.createdAt), end_at: day(t.createdAt) });
    // Backup/unpublished themes are touched in bulk (e.g. platform migrations), so only the live theme's edits count.
    if (live && day(t.updatedAt) && day(t.updatedAt) !== day(t.createdAt)) events.push({ event_id: `shopify-theme-updated-${t.id}`, type: 'site_change', side: 'shopify', channel: 'Shopify', status: 'completed', auto: true, title: `${live ? 'Live theme' : 'Theme'} last edited: ${t.name}`, start_at: day(t.updatedAt), end_at: day(t.updatedAt) });
  }
  return { events };
}

const STATUS = { SCHEDULED: 'planned', ACTIVE: 'completed', EXPIRED: 'completed' };
async function fetchDiscountEvents(env, fetchImpl) {
  const events = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await gql(env, discountsQuery(after), fetchImpl);
    if (r.unavailable) return { events: [], unavailable: r.unavailable };
    const { nodes, pageInfo } = r.data.discountNodes;
    for (const n of nodes) {
      const d = n.discount;
      if (!d || !d.startsAt || !STATUS[d.status] || IS_TEST.test(d.title || '')) continue;
      const isCode = d.asyncUsageCount !== undefined;
      if (isCode && d.asyncUsageCount < MIN_CODE_USES) continue;
      events.push({ event_id: `shopify-discount-${n.id}`, type: 'promo', side: 'shopify', channel: 'Shopify', status: STATUS[d.status], auto: true,
        title: `Discount: ${d.title}${isCode ? ` (${d.asyncUsageCount} uses)` : ''}`, start_at: day(d.startsAt), end_at: day(d.endsAt) || (d.status === 'ACTIVE' ? new Date().toISOString().slice(0, 10) : day(d.startsAt)) }); // open-ended and live: runs until today
    }
    if (!pageInfo || !pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  return { events };
}
module.exports = { fetchThemeEvents, fetchDiscountEvents, MIN_CODE_USES };
