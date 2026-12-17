// Price changes and stock-outs, derived by comparing consecutive daily snapshots of the same variant.
// A change is dated to the snapshot on which it was first seen; with a gap between snapshots it can be late, never early.
const { getAccessToken } = require('../../google-sheets-auth');
const { readRowsBetween } = require('../../google-sheets-writer');
const { addDays } = require('../../reporting-range');
// Look back this far before the range so a stock-out or price change just before it is still seen as a change.
const LOOKBACK_DAYS = 45;
const { HEADER } = require('../../shopify-snapshot');

const label = r => [r.product, r.variant].filter(Boolean).join(' – ');
const gbp = v => '£' + Number(v).toFixed(2);

function deriveSnapshotSignals(records) {
  const byVariant = new Map();
  for (const r of records) { if (!byVariant.has(r.variant_id)) byVariant.set(r.variant_id, []); byVariant.get(r.variant_id).push(r); }
  const events = [];
  for (const [id, list] of byVariant) {
    list.sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
    let out = null;
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1], cur = list[i];
      if (prev.price !== null && cur.price !== null && prev.price !== cur.price) {
        events.push({ event_id: `snap-price-${id}-${cur.snapshot_date}`, type: 'price_change', side: 'shopify', channel: 'Shopify', status: 'completed', auto: true,
          title: `Shopify price ${cur.price > prev.price ? 'rise' : 'cut'}: ${label(cur)} ${gbp(prev.price)} → ${gbp(cur.price)}`, start_at: cur.snapshot_date, end_at: cur.snapshot_date });
      }
      // Stock-out: tracked stock hit zero and the item can no longer be bought (variants that keep selling at zero are not out).
      const soldOut = r => r.tracked && r.available_for_sale === false && r.inventory_quantity !== null && r.inventory_quantity <= 0;
      if (!out && soldOut(cur) && !soldOut(prev)) out = { start: cur.snapshot_date, row: cur };
      else if (out && !soldOut(cur)) {
        events.push({ event_id: `snap-stockout-${id}-${out.start}`, type: 'stockout', side: 'shopify', channel: 'Shopify', status: 'completed', auto: true, title: `Out of stock: ${label(out.row)}`, start_at: out.start, end_at: prev.snapshot_date });
        out = null;
      }
    }
    if (out) events.push({ event_id: `snap-stockout-${id}-${out.start}`, type: 'stockout', side: 'shopify', channel: 'Shopify', status: 'completed', auto: true, title: `Out of stock: ${label(out.row)}`, start_at: out.start, end_at: list[list.length - 1].snapshot_date });
  }
  return events;
}

const num = v => (v === '' || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);
function parseRecords(values) {
  const [head, ...body] = values;
  if (!head || HEADER.some((h, i) => head[i] !== h)) throw new Error('ShopifySnapshots header is not as expected');
  return body.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0] || '')).map(r => ({
    snapshot_date: r[0], variant_id: r[1], sku: r[2], product: r[3], variant: r[4], product_type: r[5], price: num(r[6]), compare_at_price: num(r[7]),
    inventory_quantity: num(r[8]), tracked: r[9] === 'yes', sells_when_out_of_stock: r[10] === 'yes', available_for_sale: r[11] === 'yes',
  }));
}

async function fetchSnapshotEvents(env, { start, end } = {}, deps = {}) {
  if (!start || !end) throw new Error('fetchSnapshotEvents needs a date range');
  if (!env.GOOGLE_SHEET_ID || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) return { events: [], unavailable: 'Snapshot history is not configured' };
  let values;
  try {
    const accessToken = await (deps.getAccessToken || getAccessToken)({ clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n') });
    values = await (deps.readRowsBetween || readRowsBetween)({ accessToken, sheetId: env.GOOGLE_SHEET_ID, tabName: 'ShopifySnapshots', from: addDays(start, -LOOKBACK_DAYS), to: end });
  } catch (e) {
    if (/\(400\)/.test(e.message)) return { events: [], unavailable: 'No snapshots recorded yet (the daily job has not run)' };
    throw e;
  }
  const records = parseRecords(values);
  const days = new Set(records.map(r => r.snapshot_date));
  if (days.size < 2) return { events: [], unavailable: `Only ${days.size} snapshot day recorded; changes need at least 2`, snapshotDays: days.size };
  return { events: deriveSnapshotSignals(records), snapshotDays: days.size };
}
module.exports = { deriveSnapshotSignals, parseRecords, fetchSnapshotEvents, LOOKBACK_DAYS };
