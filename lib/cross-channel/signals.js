// Signals = anything on one side that can move sales on the other. Each becomes a dated marker on the
// spend-vs-sales chart. Manual rows live in data/promo-events.json; automatic ones are derived or fetched.
const SIGNAL_TYPES = ['promo', 'price_gap', 'price_change', 'subscription_offer', 'spend_push', 'stockout', 'site_change', 'launch', 'branded_search'];
const SIDES = ['shopify', 'amazon', 'both'];

// A spend push is a day where paid spend jumps well above its own recent run-rate.
// Needs a full lookback of real days (missing is never treated as zero) and a minimum spend to avoid noise.
const SURGE = { lookback: 7, ratio: 1.5, minSpend: 50 };
function deriveSpendPushes(series, days, channelLabels) {
  const events = [];
  for (const [key, label] of Object.entries(channelLabels)) {
    const v = series[key];
    if (!v) continue;
    let open = null; // merge consecutive surge days into one event
    for (let i = 0; i <= v.length; i++) {
      let surge = false;
      if (i < v.length && v[i] !== null && v[i] >= SURGE.minSpend && i >= SURGE.lookback) {
        const prior = v.slice(i - SURGE.lookback, i);
        if (prior.every(x => x !== null)) {
          const mean = prior.reduce((a, b) => a + b, 0) / SURGE.lookback;
          surge = mean > 0 && v[i] >= mean * SURGE.ratio;
          if (surge && open) open.peak = Math.max(open.peak, v[i]);
          if (surge && !open) open = { start: days[i], end: days[i], peak: v[i], mean };
          if (surge) open.end = days[i];
        }
      }
      if (!surge && open) {
        events.push({ event_id: `auto-spend-${key}-${open.start}`, type: 'spend_push', side: 'shopify', channel: label, status: 'completed', auto: true,
          title: `${label} spend push: peak £${Math.round(open.peak)}/day vs £${Math.round(open.mean)} prior ${SURGE.lookback}-day average`, start_at: open.start, end_at: open.end });
        open = null;
      }
    }
  }
  return events;
}

const inRange = (e, start, end) => String(e.end_at).slice(0, 10) >= start && String(e.start_at).slice(0, 10) <= end;
module.exports = { SIGNAL_TYPES, SIDES, SURGE, deriveSpendPushes, inRange };
