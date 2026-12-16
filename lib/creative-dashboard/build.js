const C = require('./config');
const { SECTIONS, classifySection, classifyProduct, classifyFormat, PRODUCT_LABELS } = require('./classify');
const { suggestAction } = require('./actions');
const { fetchWindsorData } = require('../windsor');

const FIELDS = ['ad_id', 'ad_name', 'adset_id', 'adset_name', 'campaign_id', 'campaign', 'effective_status', 'spend', 'impressions', 'reach',
  'actions_link_click', 'actions_landing_page_view', 'actions_video_view', 'video_thruplay_watched_actions_video_view',
  'actions_omni_purchase', 'action_values_omni_purchase', 'actions_new_subscription_little_data',
  'conversions_offsite_conversion_fb_pixel_custom_new_customer_purchase_littledata', 'ad_preview_shareable_link'];

// Missing is not zero: null stays null. Only the explicit "no purchases" case is treated as zero downstream.
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const per = (a, b, k = 1) => (a === null || !b ? null : (a / b) * k);

function toAd(row, tags) {
  const names = { campaign: row.campaign || '', adset: row.adset_name || '', ad: row.ad_name || '' };
  const tag = tags[names.ad] || {};
  const spend = num(row.spend) || 0, impressions = num(row.impressions) || 0, reach = num(row.reach);
  const plays = num(row.actions_video_view), thru = num(row.video_thruplay_watched_actions_video_view);
  const clicks = num(row.actions_link_click), lpv = num(row.actions_landing_page_view);
  const purchases = num(row.actions_omni_purchase) || 0, value = num(row.action_values_omni_purchase);
  const newCustomers = num(row.conversions_offsite_conversion_fb_pixel_custom_new_customer_purchase_littledata), newSubs = num(row.actions_new_subscription_little_data);
  const format = tag.format || classifyFormat(names, plays, impressions);
  const video = format !== 'Static';
  return {
    id: String(row.ad_id), name: names.ad, adset: names.adset, adsetId: String(row.adset_id || names.adset), campaign: names.campaign,
    status: row.effective_status || null, previewUrl: row.ad_preview_shareable_link || null,
    section: tag.section || classifySection(names), product: tag.product || classifyProduct(names), format,
    spend, impressions, reach, clicks, lpv, plays, thru, value, purchases, newCustomers, newSubs,
    cpm: per(spend, impressions, 1000), frequency: per(impressions, reach),
    hook: video ? per(plays, impressions, 100) : null, thruplay: video ? per(thru, impressions, 100) : null,
    ctr: per(clicks, impressions, 100), costPerReach: per(spend, reach, 1000),
    costPerLpv: lpv ? spend / lpv : null,
    cpa: purchases > 0 ? spend / purchases : null, roas: value !== null && spend > 0 ? value / spend : null,
    costPerNew: newCustomers ? spend / newCustomers : null, costPerSub: newSubs ? spend / newSubs : null,
  };
}

// Ad set average for the same dates and comparable format (totals, not an average of ratios).
function adsetAverages(ads) {
  const groups = new Map();
  for (const ad of ads) {
    const key = `${ad.adsetId}|${ad.format === 'Static' ? 'S' : 'V'}`;
    const g = groups.get(key) || { spend: 0, impressions: 0, reach: 0, plays: 0, thru: 0, clicks: 0 };
    g.spend += ad.spend; g.impressions += ad.impressions; g.reach += ad.reach || 0; g.plays += ad.plays || 0; g.thru += ad.thru || 0; g.clicks += ad.clicks || 0;
    groups.set(key, g);
  }
  return (ad) => {
    const g = groups.get(`${ad.adsetId}|${ad.format === 'Static' ? 'S' : 'V'}`);
    return { hook: per(g.plays, g.impressions, 100), thruplay: per(g.thru, g.impressions, 100), ctr: per(g.clicks, g.impressions, 100), costPerReach: per(g.spend, g.reach, 1000) };
  };
}

const RANK = {
  tof: (a, b) => (a.format === 'Video') !== (b.format === 'Video') ? (a.format === 'Video' ? -1 : 1) : a.format === 'Video' ? (b.hook ?? -1) - (a.hook ?? -1) : (a.costPerReach ?? Infinity) - (b.costPerReach ?? Infinity),
  mofTraffic: (a, b) => (a.costPerLpv ?? Infinity) - (b.costPerLpv ?? Infinity),
  purchase: (a, b) => (a.cpa ?? Infinity) - (b.cpa ?? Infinity),
};

function buildDashboard(rows, { product = 'all', tags = {} } = {}) {
  const ads = rows.map((r) => toAd(r, tags)).filter((a) => a.spend > 0);
  const averages = adsetAverages(ads);
  const sections = SECTIONS.map((s) => ({ ...s, ads: [] }));
  const byId = Object.fromEntries(sections.map((s) => [s.id, s]));
  let unclassified = 0;
  for (const ad of ads) {
    const section = byId[ad.section];
    if (!section) { unclassified += 1; continue; }
    if (product !== 'all' && ad.product !== product) continue;
    Object.assign(ad, suggestAction(ad, ad.section, averages(ad)));
    ad.testing = ad.action === 'Testing';
    section.ads.push(ad);
  }
  for (const s of sections) {
    const cmp = RANK[s.id] || RANK.purchase;
    // Qualified ads first; Testing and Review stay visible further down.
    s.ads.sort((a, b) => (a.testing - b.testing) || cmp(a, b));
    s.total = s.ads.length;
  }
  return { sections, unclassified, productCounts: ads.reduce((m, a) => ((m[a.product] = (m[a.product] || 0) + 1), m), {}) };
}

// Windsor is slow and uneven on wide windows when cold (observed 18-41s for 30 days) but answers a repeat
// request in about 2s once it has the result. Two 28s attempts fit inside the 60s function limit, and the
// second attempt usually lands on the warmed result.
async function fetchCreativeRows(env, from, to, fetchImpl = fetchWindsorData) {
  if (!env.WINDSOR_API_KEY) throw new Error('Missing WINDSOR_API_KEY');
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetchImpl({ apiKey: env.WINDSOR_API_KEY, connector: 'facebook', accountId: '732629205086', dateFrom: from, dateTo: to, fields: FIELDS, useUnifiedAttributionSetting: true, signal: AbortSignal.timeout(28000) });
    } catch (error) {
      lastError = error;
      // A dropped connection ('fetch failed') is retried like a timeout; an HTTP or API error is not.
      if (error.name !== 'TimeoutError' && error.name !== 'AbortError' && error.message !== 'fetch failed') throw error;
    }
  }
  throw lastError;
}

module.exports = { FIELDS, toAd, buildDashboard, fetchCreativeRows, PRODUCT_LABELS };
