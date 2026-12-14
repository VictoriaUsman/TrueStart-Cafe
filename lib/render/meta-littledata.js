const { renderKpiRow } = require('./kpis');
const { escapeHtml } = require('./table');
const count = value => value.toLocaleString('en-GB', { maximumFractionDigits: 2 });
const money = value => value === null ? '—' : '£' + value.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function renderLittledata(report) {
  const t = report.total;
  const cards = renderKpiRow([
    { icon: 'LITTLEDATA NCP', big: count(t.ncp), cap: 'New Customer Purchases' },
    { icon: 'COST PER NCP', big: money(t.costPerNcp), cap: t.ncp > 0 ? 'Total Meta spend ÷ Littledata NCP' : 'No NCP in this period' },
    { icon: 'LITTLEDATA FRP', big: count(t.frp), cap: 'First Recurring Purchases' },
  ]);
  const row = c => `<td class="n">${money(c.spend)}</td><td class="n">${count(c.ncp)}</td><td class="n">${money(c.costPerNcp)}</td><td class="n">${count(c.frp)}</td>`;
  return `<h2>Littledata purchase performance</h2><p class="note">${escapeHtml(report.start)} to ${escapeHtml(report.end)} · Meta-attributed Littledata events. Cost per NCP uses all Meta spend (${money(t.spend)}) in this range, including campaigns with zero NCP. Fetched live from Meta via Windsor; the synced figures above may update at a different time.</p>${cards}
    <div class="card" style="overflow-x:auto"><table><thead><tr><th>Campaign</th><th class="n">Meta spend</th><th class="n">Littledata NCP</th><th class="n">Cost per NCP</th><th class="n">Littledata FRP</th></tr></thead><tbody>${report.campaigns.map(c => `<tr><th scope="row">${escapeHtml(c.name)}</th>${row(c)}</tr>`).join('')}</tbody><tfoot><tr><th scope="row">All Meta campaigns</th>${row(t)}</tr></tfoot></table></div>${report.campaigns.length ? '' : '<p role="status">No Meta activity returned for this range.</p>'}`;
}
module.exports = { renderLittledata };
