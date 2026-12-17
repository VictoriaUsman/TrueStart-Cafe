// Parser for the GET_SALES_AND_TRAFFIC_REPORT export (Seller Central, UK), as delivered by the
// report tool: a sheet/CSV with "# salesAndTrafficByDate" and "# salesAndTrafficByAsin" sections.
// Ordered sales, shipped sales and refunds stay separate measures. Missing is never zero.
const { parseIsoDate, addDays } = require('../../reporting-range');

function sections(rows) {
  const out = {}; let name = null, header = null;
  for (const row of rows) {
    const first = String(row[0] ?? '').trim();
    if (first.startsWith('# ')) { name = first.slice(2).trim(); header = null; out[name] = { header: null, rows: [] }; continue; }
    if (!name || row.every(c => String(c ?? '').trim() === '')) continue;
    if (!header) { header = row.map(c => String(c).trim()); out[name].header = header; continue; }
    out[name].rows.push(Object.fromEntries(header.map((h, i) => [h, row[i] === undefined ? '' : String(row[i]).trim()])));
  }
  return out;
}
function need(section, name, cols) {
  if (!section?.header) throw new Error(`Report is missing the ${name} section`);
  for (const c of cols) if (!section.header.includes(c)) throw new Error(`Report is missing column ${c}`);
}
function n(row, col) {
  const v = row[col];
  if (v === '' || v === undefined || !Number.isFinite(Number(v))) throw new Error(`Invalid value for ${col}`);
  return Number(v);
}

// asOf: ISO day the report was pulled. Days within PROVISIONAL_DAYS of it are still settling.
const PROVISIONAL_DAYS = 3; // ASSUMPTION: confirm with Ronnalie/Kristoffer how long Amazon revises these.
function parseSalesAndTraffic(rows, { asOf, currency = 'GBP' } = {}) {
  const s = sections(rows);
  const byDate = s.salesAndTrafficByDate, byAsin = s.salesAndTrafficByAsin;
  need(byDate, 'salesAndTrafficByDate', ['date', 'salesByDate.orderedProductSales.amount', 'salesByDate.orderedProductSales.currencyCode']);
  need(byAsin, 'salesAndTrafficByAsin', ['childAsin', 'salesByAsin.orderedProductSales.amount']);
  const days = [], seen = new Set();
  for (const r of byDate.rows) {
    if (!parseIsoDate(r.date)) throw new Error('Invalid report date');
    if (seen.has(r.date)) throw new Error(`Duplicate report day ${r.date}`);
    seen.add(r.date);
    if (r['salesByDate.orderedProductSales.currencyCode'] !== currency) throw new Error(`Unexpected currency for ${r.date}`);
    const provisional = Boolean(asOf) && r.date > addDays(asOf, -PROVISIONAL_DAYS);
    const orderedSales = n(r, 'salesByDate.orderedProductSales.amount');
    const orderItems = n(r, 'salesByDate.totalOrderItems');
    const sessions = n(r, 'trafficByDate.sessions');
    // Traffic of 0 alongside orders is a not-yet-populated report, not a real zero.
    const trafficMissing = provisional || (sessions === 0 && orderItems > 0);
    days.push({
      day: r.date, currency,
      orderedSales, orderedSalesB2B: n(r, 'salesByDate.orderedProductSalesB2B.amount'),
      unitsOrdered: n(r, 'salesByDate.unitsOrdered'), orderItems,
      shippedSales: provisional ? null : n(r, 'salesByDate.shippedProductSales.amount'),
      unitsRefunded: provisional ? null : n(r, 'salesByDate.unitsRefunded'),
      sessions: trafficMissing ? null : sessions, pageViews: trafficMissing ? null : n(r, 'trafficByDate.pageViews'),
      provisional,
    });
  }
  const asins = byAsin.rows.map(r => ({ parentAsin: r.parentAsin, childAsin: r.childAsin, orderedSales: n(r, 'salesByAsin.orderedProductSales.amount'), unitsOrdered: n(r, 'salesByAsin.unitsOrdered') }));
  // Reconcile: ASIN rows must add up to the daily totals for the same report window.
  const dayTotal = days.reduce((a, d) => a + d.orderedSales, 0), asinTotal = asins.reduce((a, x) => a + x.orderedSales, 0);
  if (Math.abs(dayTotal - asinTotal) > 0.02) throw new Error(`ASIN rows (${asinTotal.toFixed(2)}) do not reconcile to daily total (${dayTotal.toFixed(2)})`);
  return { days, asins, currency, reconciled: true };
}
module.exports = { parseSalesAndTraffic, PROVISIONAL_DAYS };
