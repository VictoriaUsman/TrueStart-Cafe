const { validateRange } = require('../shopify-categories');
const { dailySeries, bucketSeries, eachDay } = require('./aggregate');
const { fetchSpend } = require('./sources/windsor');
const { fetchSpendArchive, fetchSpendLong } = require('./sources/spend-archive');
const { fetchShopifyDaily, fetchStarterOfferDaily } = require('./sources/shopify');
const { fetchAmazonSc: fetchAmazonScDefault, fetchAmazonVc: fetchAmazonVcDefault } = require('./sources/archive-sheet');
const { spendByDay, spendByCategory, salesByDay } = require('./normalize');
const { describe, statusFor, unavailable } = require('./coverage');
const { blendedRatio } = require('./metrics');
const { validateEvents } = require('./mappings');
const { deriveSpendPushes, inRange } = require('./signals');
const { fetchThemeEvents, fetchDiscountEvents } = require('./sources/shopify-signals');
const { fetchSnapshotEvents } = require('./sources/snapshot-signals');
const { CATEGORIES } = require('../shopify-categories');
const campaignMapping = require('./data/campaign-mapping.json');
const promoEvents = require('./data/promo-events.json');

const settle = p => p.then(value => ({ ok: true, value }), error => ({ ok: false, error }));

async function buildReport(env, { start, end, granularity = 'auto' }, deps = {}) {
  validateRange(start, end);
  const days = eachDay(start, end);
  const gran = granularity === 'auto' ? (days.length > 45 ? 'weekly' : 'daily') : granularity;
  if (!['daily', 'weekly'].includes(gran)) throw new Error('Choose daily or weekly aggregation');
  // Long ranges take the older part of the spend from the archive (Windsor cannot serve a year in one request).
  const spendOpts = { fetchWindsor: deps.fetchSpend || fetchSpend, fetchArchive: deps.fetchSpendArchive || fetchSpendArchive, days: days.length };
  const [meta, google, shopify, amazonSc, amazonVc] = await Promise.all([
    settle(fetchSpendLong(env, 'meta', start, end, spendOpts)),
    settle(fetchSpendLong(env, 'google', start, end, spendOpts)),
    settle((deps.fetchShopify || fetchShopifyDaily)(env, start, end)),
    settle((deps.fetchAmazonSc || fetchAmazonScDefault)(env, start, end)),
    settle((deps.fetchAmazonVc || fetchAmazonVcDefault)(env, start, end)),
  ]);
  const starter = await settle((deps.fetchStarterOffer || fetchStarterOfferDaily)(env, start, end));
  const [themes, discounts, snapshots] = await Promise.all([
    settle((deps.fetchThemeEvents || fetchThemeEvents)(env)),
    settle((deps.fetchDiscountEvents || fetchDiscountEvents)(env)),
    settle((deps.fetchSnapshotEvents || fetchSnapshotEvents)(env, { start, end })),
  ]);
  const facts = [];
  if (meta.ok) facts.push(...spendByDay(meta.value.facts));
  if (google.ok) facts.push(...spendByDay(google.value.facts));
  if (shopify.ok) facts.push(...salesByDay(shopify.value.facts));
  // Amazon SC ORDERED sales only. Never added to shipped/VC measures; days are UK marketplace days.
  if (amazonSc.ok) facts.push(...amazonSc.value.days.map(d => ({ day: d.day, key: 'amazonScOrdered', value: d.orderedSales })));
  // Vendor SHIPPED revenue only; shipped COGS is a different measure and is never substituted for it.
  if (amazonVc.ok) facts.push(...amazonVc.value.days.map(d => ({ day: d.day, key: 'amazonVcShipped', value: d.shippedRevenue })));
  const daily = dailySeries(facts, ['meta', 'google', 'shopify', 'amazonScOrdered', 'amazonVcShipped'], start, end);
  // A source that failed or returned nothing is absent, never zero.
  for (const [key, r] of [['meta', meta], ['google', google], ['shopify', shopify], ['amazonScOrdered', amazonSc], ['amazonVcShipped', amazonVc]]) if (!r.ok) daily.series[key] = days.map(() => null);
  const bucketed = bucketSeries(daily, gran, start, end);

  const sources = [
    ...[['meta', 'Meta spend', meta, 'Windsor (Meta account)'], ['google', 'Google spend', google, 'Windsor (Google Ads account)']].map(([id, label, r, basis]) =>
      r.ok ? describe({ id, label, status: statusFor(daily.series[id]), series: daily.series[id], days, freshness: r.value.fetchedAt, basis: `${basis}${r.value.archivedUntil ? `; days up to ${r.value.archivedUntil} from the Cross-Channel archive (Windsor snapshot)` : ''}; currencies: ${r.value.currencies.join(', ') || 'n/a'}` })
        : { ...unavailable(id, label, 'Source failed to load: ' + r.error.message), status: 'error' }),
    shopify.ok ? describe({ id: 'shopify', label: 'Shopify net product sales', status: statusFor(daily.series.shopify), series: daily.series.shopify, days, freshness: shopify.value.fetchedAt, timeZone: shopify.value.timeZone, basis: `Net sales after discounts/returns, excl. shipping, tax, duties, fees (${shopify.value.currency})` })
      : { ...unavailable('shopify', 'Shopify net product sales', 'Source failed to load: ' + shopify.error.message), status: 'error' },
    amazonSc.ok ? describe({ id: 'amazon-sc', label: 'Amazon SC ordered sales', status: statusFor(daily.series.amazonScOrdered), series: daily.series.amazonScOrdered, days, freshness: amazonSc.value.fetchedAt, timeZone: 'Europe/London', basis: 'Ordered product sales (GBP, incl. B2B); not shipped sales; last 3 days provisional' })
      : amazonSc.error.unavailable ? unavailable('amazon-sc', 'Amazon SC ordered sales', 'Report feed not connected yet.') : { ...unavailable('amazon-sc', 'Amazon SC ordered sales', 'Source failed to load: ' + amazonSc.error.message), status: 'error' },
    amazonVc.ok ? describe({ id: 'amazon-vc', label: 'Amazon VC shipped revenue', status: statusFor(daily.series.amazonVcShipped), series: daily.series.amazonVcShipped, days, freshness: amazonVc.value.fetchedAt, timeZone: null, basis: 'Vendor Central Sourcing view, shipped revenue (not COGS, not ordered); reporting timezone unconfirmed; Amazon lag means recent days are missing' })
      : amazonVc.error.unavailable ? unavailable('amazon-vc', 'Amazon VC shipped revenue', 'Report feed not connected yet.') : { ...unavailable('amazon-vc', 'Amazon VC shipped revenue', 'Source failed to load: ' + amazonVc.error.message), status: 'error' },
    unavailable('amazon-spend', 'Amazon ad spend (SC/VC)', 'No daily Amazon Ads feed connected.'),
    unavailable('amazon-str', 'Amazon branded search (STR/SQP)', 'Not connected; halo analysis is withheld.'),
    unavailable('promos', 'Manual signal log', promoEvents.length ? 'Populated from lib/cross-channel/data/promo-events.json' : 'No events supplied yet; no owner named.'),
    ...[['shopify-themes', 'Shopify theme changes', themes], ['shopify-discounts', 'Shopify discounts', discounts], ['shopify-snapshots', 'Shopify price and stock changes', snapshots]].map(([id, label, r]) =>
      !r.ok ? { ...unavailable(id, label, 'Source failed to load: ' + r.error.message), status: 'error' }
        : r.value.unavailable ? unavailable(id, label, r.value.unavailable)
        : { ...unavailable(id, label, null), status: 'ok', basis: `${r.value.events.length} events from ${id === 'shopify-snapshots' ? `${r.value.snapshotDays} daily snapshots` : 'the Shopify Admin API'}` }),
  ];

  // Category comparison: Shopify sales by category; spend only via approved allocations.
  let categories = null;
  if (shopify.ok) {
    const bySales = new Map(CATEGORIES.map(c => [c, 0]));
    shopify.value.facts.forEach(f => bySales.set(f.category, bySales.get(f.category) + f.value));
    const allocated = meta.ok && google.ok ? spendByCategory([...meta.value.facts, ...google.value.facts], campaignMapping) : null;
    // Starter Pack orders are coffee + a free gift under a discount, so product type sees almost none of them.
    // The Starter Packs row also carries the whole-order revenue of orders that used a Starter Pack discount.
    const offerSales = starter.ok ? starter.value.days.reduce((a, d) => a + d.value, 0) : null;
    categories = [...CATEGORIES, 'Mixed / Unmapped'].map(name => ({ name, shopifySales: bySales.get(name) ?? null, paidSpend: allocated ? allocated.get(name) ?? 0 : null, ...(name === 'Starter Packs' ? { offerSales, offerOrders: starter.ok ? starter.value.orders : null } : {}) }));
  }
  const spend = { amazonSc: null, amazonVc: null, meta: sumOrNull(daily.series.meta), google: sumOrNull(daily.series.google) };
  const blended = blendedRatio({ spend, amazonSales: null, shopifySales: sumOrNull(daily.series.shopify), revenueBasisApproved: false });
  const { valid, rejected } = validateEvents(promoEvents);
  const auto = [...(themes.ok ? themes.value.events : []), ...(discounts.ok ? discounts.value.events : []), ...(snapshots.ok ? snapshots.value.events : []), ...deriveSpendPushes(daily.series, days, { meta: 'Meta', google: 'Google' })];
  const manualIds = new Set(valid.map(e => e.event_id));
  const events = [...valid, ...auto.filter(e => !manualIds.has(e.event_id))].filter(e => inRange(e, start, end)).sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
  return { start, end, granularity: gran, generatedAt: new Date().toISOString(), ...bucketed, sources, categories, blended, events, rejectedEvents: rejected,
    caveats: ['Association is not causation: nothing here shows Meta or Google spend caused Amazon sales.', 'Shopify sales are net product sales; Amazon is not yet included, so blended efficiency is withheld.'] };
}
const sumOrNull = a => (a.some(v => v === null) ? null : a.reduce((x, y) => x + y, 0));

function toCsv(report) {
  const keys = Object.keys(report.series);
  const cell = v => (v === null ? '' : String(v));
  return ['period_start,period_end,partial,' + keys.join(','), ...report.buckets.map((b, i) => [b.start, b.end, b.partial, ...keys.map(k => cell(report.series[k][i]))].join(','))].join('\n') + '\n';
}

module.exports = { buildReport, toCsv };
