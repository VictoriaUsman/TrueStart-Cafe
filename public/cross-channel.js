(() => {
  const host = document.getElementById('cross-channel-report');
  if (!host) return;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const gbp = v => (v === null || v === undefined ? '—' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }).format(v));
  const LABELS = { meta: 'Meta spend', google: 'Google spend', shopify: 'Shopify net sales', amazonScOrdered: 'Amazon SC ordered sales', amazonVcShipped: 'Amazon VC shipped revenue' };
  const COLORS = { meta: '#257de0', google: '#e26924', shopify: '#00866b', amazonScOrdered: '#7854b8', amazonVcShipped: '#d6457f' };
  const SIGNALS = { promo: ['Promo', '#b57a00'], price_gap: ['Price gap', '#c0392b'], price_change: ['Price change', '#e67e22'], subscription_offer: ['Subscription offer', '#16a085'], spend_push: ['Spend push', '#257de0'], stockout: ['Stock-out', '#7f8c8d'], site_change: ['Site change', '#8e44ad'], launch: ['Launch', '#d6457f'], branded_search: ['Branded search', '#2c3e50'] };
  const SIDE = { shopify: 'Shopify', amazon: 'Amazon', both: 'Both' };
  const hidden = new Set();
  const STATUS = { ok: 'Complete', partial: 'Partial', unavailable: 'Unavailable', error: 'Error' };
  let loaded = false, granularity = 'auto';
  const params = extra => new URLSearchParams({ start: RANGE.start, end: RANGE.end, granularity, ...extra });
  function render(r) {
    const keys = Object.keys(r.series);
    const src = r.sources.map(s => `<tr><th scope="row">${esc(s.label)}</th><td>${esc(STATUS[s.status])}</td><td class="n">${s.daysRequested ? s.daysWithData + ' / ' + s.daysRequested : '—'}</td><td>${esc(s.fetchedAt ? new Date(s.fetchedAt).toLocaleString('en-GB') : '—')}</td><td>${esc(s.basis || s.note || '')}</td></tr>`).join('');
    const cats = r.categories ? r.categories.map(c => `<tr><th scope="row">${esc(c.name)}</th><td class="n">${gbp(c.shopifySales)}</td><td class="n">${c.offerSales === undefined ? '' : c.offerSales === null ? '—' : gbp(c.offerSales) + (c.offerOrders ? ` <span style="color:#666">(${c.offerOrders} orders)</span>` : '')}</td><td class="n">${c.paidSpend === null ? '—' : gbp(c.paidSpend)}</td></tr>`).join('') : '';
    const sig = e => SIGNALS[e.type] || SIGNALS.promo;
    const counts = {}; r.events.forEach(e => { counts[e.type] = (counts[e.type] || 0) + 1; });
    const filters = Object.keys(SIGNALS).map(t => `<label style="color:${SIGNALS[t][1]}"><input type="checkbox" data-sig="${t}" ${hidden.has(t) ? '' : 'checked'}> ${esc(SIGNALS[t][0])} (${counts[t] || 0})</label>`).join(' ');
    const events = r.events.length ? '<div style="overflow:auto;max-height:420px"><table id="cc-events"><thead><tr><th>Type</th><th>Signal</th><th>Side · channel</th><th>Status</th><th>Start</th><th>End</th><th>Source</th></tr></thead><tbody>' + r.events.map(e => `<tr data-type="${esc(e.type)}"><td><span style="color:${sig(e)[1]}">&#9679;</span> ${esc(sig(e)[0])}</td><th scope="row" style="font-weight:600">${esc(e.title)}</th><td>${esc(SIDE[e.side] || e.side || (e.channel ? '' : '—'))}${e.channel && e.channel !== (SIDE[e.side] || e.side) ? (e.side ? ' · ' : '') + esc(e.channel) : ''}</td><td>${esc(e.status)}</td><td>${esc(String(e.start_at).slice(0, 10))}</td><td>${esc(String(e.end_at).slice(0, 10))}</td><td>${e.auto ? 'Automatic' : 'Manual log'}</td></tr>`).join('') + '</tbody></table></div>' : '<p>No signals in this range yet.</p>';
    host.innerHTML = `<div class="note"><b>Cross-Channel Demand · ${esc(r.start)} to ${esc(r.end)} (${esc(r.granularity)})</b><br>${r.caveats.map(esc).join('<br>')}</div>
    <div class="card p"><h2>Blended efficiency</h2><p role="status">${r.blended.value === null ? 'Not shown — ' + esc(r.blended.reason) : esc(r.blended.value.toFixed(3))}</p></div>
    <div class="card p"><h2>Spend and sales</h2>
      <div class="cc-controls"><label>Aggregation <select id="cc-gran"><option value="auto">Auto</option><option value="daily">Daily</option><option value="weekly">Weekly (Mon–Sun)</option></select></label> <a class="db" id="cc-csv" href="/api/cross-channel?${params({ format: 'csv' })}" download>Download CSV</a></div>
      <div id="cc-legend" style="display:flex;gap:14px;flex-wrap:wrap">${keys.map(k => `<label style="color:${COLORS[k]}"><input type="checkbox" data-k="${k}" checked> ${esc(LABELS[k])} (${k === 'meta' || k === 'google' ? 'left' : 'right'} scale)</label>`).join('')}</div>
      <div id="cc-chart" style="overflow-x:auto"></div>
      <details><summary>Show data</summary><div style="overflow-x:auto"><table><thead><tr><th>Period</th><th>Partial</th>${keys.map(k => `<th>${esc(LABELS[k])}</th>`).join('')}</tr></thead><tbody>${r.buckets.map((b, i) => `<tr><th scope="row">${esc(b.start)}${b.start !== b.end ? ' – ' + esc(b.end) : ''}</th><td>${b.partial ? 'Partial' : ''}</td>${keys.map(k => `<td class="n">${gbp(r.series[k][i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details></div>
    <div class="card p"><h2>Category comparison</h2><p style="font-size:12px">Paid spend is attributed only through approved campaign mappings with allocation weights; unmapped spend stays in Mixed / Unmapped.</p><p style="font-size:12px">*Starter Pack orders are ordinary coffee plus a free gift under a Starter Pack discount, so product type finds almost none. This column is the full revenue of orders that used a Starter Pack discount. Compare it with Starter Packs spend. That coffee is also counted in the Instant, Coffee Bags and other rows, so the rows do not add up to the Shopify total.</p><table><thead><tr><th>Category</th><th class="n">Shopify net sales (by product type)</th><th class="n">Starter-offer orders*</th><th class="n">Mapped paid spend</th></tr></thead><tbody>${cats}</tbody></table></div>
    <div class="card p"><h2>Signals</h2><p style="font-size:12px">Markers on the chart. Association is not causation.</p><div id="cc-sig-filter" style="display:flex;gap:14px;flex-wrap:wrap">${filters}</div>${events}</div>
    <div class="card p"><h2>Source freshness and coverage</h2><div style="overflow-x:auto"><table><thead><tr><th>Source</th><th>Status</th><th class="n">Days</th><th>Fetched</th><th>Basis / note</th></tr></thead><tbody>${src}</tbody></table></div></div>`;
    host.querySelector('#cc-gran').value = granularity;
    host.querySelector('#cc-gran').addEventListener('change', e => { granularity = e.target.value; load(); });
    const draw = () => {
      const on = [...host.querySelectorAll('[data-k]:checked')].map(i => i.dataset.k);
      const scale = ks => { const vs = ks.flatMap(k => r.series[k].filter(v => v !== null)); return Math.max(1, ...vs, 0) * 1.08; };
      const isSales = k => k === 'shopify' || k === 'amazonScOrdered' || k === 'amazonVcShipped';
      const maxL = scale(on.filter(k => !isSales(k))), maxR = scale(on.filter(isSales));
      const x = i => 70 + i * 860 / Math.max(1, r.buckets.length - 1);
      const y = (v, k) => 270 - v / (isSales(k) ? maxR : maxL) * 235;
      let svg = '<svg viewBox="0 0 1000 320" role="img" aria-label="Spend and sales trend" style="display:block;width:100%;min-width:550px"><title>Spend (left scale) and Shopify sales (right scale). Gaps indicate missing data. Exact values are in the data table.</title>';
      for (let t = 0; t <= 4; t++) { const py = 270 - t * 58.75; svg += `<line x1="70" y1="${py}" x2="930" y2="${py}" stroke="#e7e9ee"/><text x="62" y="${py + 4}" text-anchor="end" font-size="11" fill="#666">${esc(gbp(maxL * t / 4))}</text><text x="938" y="${py + 4}" font-size="11" fill="#666">${esc(gbp(maxR * t / 4))}</text>`; }
      on.forEach(k => {
        let seg = [];
        const flush = () => { if (seg.length) svg += `<polyline points="${seg.join(' ')}" fill="none" stroke="${COLORS[k]}" stroke-width="2"/>`; seg = []; };
        r.series[k].forEach((v, i) => { if (v === null) flush(); else { seg.push(`${x(i)},${y(v, k)}`); svg += `<circle cx="${x(i)}" cy="${y(v, k)}" r="3" fill="${COLORS[k]}"><title>${esc(LABELS[k])} ${esc(r.buckets[i].start)}: ${esc(gbp(v))}</title></circle>`; } });
        flush();
      });
      r.events.filter(e => !hidden.has(e.type)).forEach(e => {
        const s = String(e.start_at).slice(0, 10), t = String(e.end_at).slice(0, 10);
        // A signal that began before the range but is still running is marked at the first bucket.
        let i = r.buckets.findIndex(b => b.start <= s && s <= b.end);
        if (i < 0 && s < r.buckets[0].start && t >= r.buckets[0].start) i = 0;
        if (i >= 0) svg += `<line x1="${x(i)}" y1="35" x2="${x(i)}" y2="270" stroke="${sig(e)[1]}" stroke-dasharray="4" stroke-width="1.5"><title>${esc(sig(e)[0])}: ${esc(e.title)} (${esc(e.status)})</title></line><circle cx="${x(i)}" cy="35" r="4" fill="${sig(e)[1]}"><title>${esc(sig(e)[0])}: ${esc(e.title)}</title></circle>`;
      });
      host.querySelector('#cc-chart').innerHTML = svg + '</svg>';
    };
    host.querySelector('#cc-legend').addEventListener('change', draw);
    host.querySelector('#cc-sig-filter').addEventListener('change', e => { const t = e.target.dataset.sig; if (e.target.checked) hidden.delete(t); else hidden.add(t); host.querySelectorAll('#cc-events tbody tr').forEach(tr => { tr.hidden = hidden.has(tr.dataset.type); }); draw(); });
    draw();
  }
  async function load() {
    loaded = true;
    host.innerHTML = '<p role="status">Loading cross-channel data…</p>';
    try {
      const response = await fetch('/api/cross-channel?' + params(), { credentials: 'same-origin' });
      const report = await response.json();
      if (!response.ok) throw new Error(report.error || 'Cross-channel report could not load');
      render(report);
    } catch (error) {
      host.innerHTML = '<p role="alert"></p><button type="button" class="db">Retry</button>';
      host.querySelector('p').textContent = error.message;
      host.querySelector('button').addEventListener('click', load);
    }
  }
  document.querySelector('[data-tab="cross-channel"]').addEventListener('click', () => { if (!loaded) load(); });
  if (document.getElementById('cross-channel').classList.contains('active')) load();
})();
