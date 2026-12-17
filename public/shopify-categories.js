(() => {
  const host = document.getElementById('shopify-category-report');
  if (!host) return;
  const colors = ['#257de0', '#e26924', '#00866b', '#b57a00', '#d6457f', '#7854b8', '#707780'];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  let loaded = false;
  function render(report) {
    const money = value => new Intl.NumberFormat('en-GB', { style: 'currency', currency: report.currency }).format(value);
    const total = report.series.reduce((sum, s) => sum + s.netSales, 0);
    const units = report.series.reduce((sum, s) => sum + s.units, 0);
    const rows = report.series.map((s, i) => `<tr><th scope="row"><span style="color:${colors[i]}">●</span> ${esc(s.name)}</th><td class="n">${money(s.netSales)}</td><td class="n">${s.units.toLocaleString('en-GB')}</td><td class="n">${total > 0 ? (s.netSales / total * 100).toFixed(1) + '%' : '—'}</td></tr>`).join('');
    const weekly = report.dates.length > 45;
    const buckets = [];
    report.dates.forEach((date, index) => {
      const d = new Date(date + 'T12:00:00Z');
      if (weekly) d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
      const key = d.toISOString().slice(0, 10);
      let bucket = buckets.at(-1);
      if (!bucket || bucket.key !== key) { bucket = { key, start: date, end: date, values: report.series.map(() => 0) }; buckets.push(bucket); }
      bucket.end = date;
      report.series.forEach((s, i) => { bucket.values[i] += s.daily[index]; });
    });
    host.innerHTML = `<div class="note"><b>Live Shopify sales · ${esc(report.start)} to ${esc(report.end)}</b><br>Net product sales after discounts and returns, excluding shipping, tax, duties and fees. Uses the dashboard date range and Shopify reporting timezone (${esc(report.timeZone)}). Sales only; category-level advertising attribution is not connected.</div>
      ${report.empty ? '<p role="status">Shopify returned no sales activity for this range.</p>' : ''}
      <div class="card p"><h2>Sales by category</h2><div style="overflow-x:auto"><table><thead><tr><th>Category</th><th class="n">Net sales</th><th class="n">Net units</th><th class="n">Sales share</th></tr></thead><tbody>${rows}<tr><th scope="row">All products</th><td class="n"><b>${money(total)}</b></td><td class="n"><b>${units.toLocaleString('en-GB')}</b></td><td class="n">${total > 0 ? '100%' : '—'}</td></tr></tbody></table></div></div>
      <div class="card p"><h2>${weekly ? 'Weekly' : 'Daily'} net sales by category</h2><p style="font-size:12px">${weekly ? 'Calendar weeks starting Monday. First and last weeks include only selected dates.' : 'Daily totals for the selected dates.'} Toggle categories to compare them.</p><div id="shopify-category-legend" style="display:flex;gap:14px;flex-wrap:wrap">${report.series.map((s, i) => `<label style="font-size:13px;color:${colors[i]}"><input type="checkbox" data-series="${i}" checked> ${esc(s.name)}</label>`).join('')}</div><div id="shopify-category-chart"></div>
      <details><summary>Show trend data</summary><div style="overflow-x:auto"><table><thead><tr><th>Period</th>${report.series.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${buckets.map(b => `<tr><th scope="row">${b.start}${b.start !== b.end ? ' – ' + b.end : ''}</th>${b.values.map(v => `<td class="n">${money(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details></div>
      <div class="card p"><details><summary>Product mapping and sales (${report.products.length} product variants)</summary><p style="font-size:12px">Starter Packs take priority over coffee format. Other products use their Shopify product type, title and variant. Accessories, mixed or unidentified products remain in Other / Unmapped.</p><div style="overflow-x:auto"><table><thead><tr><th>Product</th><th>Variant / SKU</th><th>Category</th><th class="n">Net sales</th><th class="n">Net units</th></tr></thead><tbody>${report.products.map(p => `<tr><td>${esc(p.title)}</td><td>${esc(p.variant)}<br><small>${esc(p.sku)}</small></td><td>${esc(p.category)}</td><td class="n">${money(p.netSales)}</td><td class="n">${p.units}</td></tr>`).join('')}</tbody></table></div></details></div><p style="font-size:12px;color:#666">Fetched ${esc(new Date(report.fetchedAt).toLocaleString('en-GB'))}. Totals may differ from the headline total-sales metric because this view excludes non-product charges.</p>`;
    function draw() {
      const enabled = [...host.querySelectorAll('[data-series]:checked')].map(input => Number(input.dataset.series));
      const values = buckets.flatMap(b => enabled.map(i => b.values[i]));
      const min = Math.min(0, ...values), max = Math.max(1, ...values);
      const lower = min < 0 ? min - (max - min) * 0.05 : 0, upper = max + (max - min) * 0.08;
      const x = i => 90 + i * 850 / Math.max(1, buckets.length - 1);
      const y = v => 270 - (v - lower) / (upper - lower) * 235;
      let svg = '<svg viewBox="0 0 1000 325" role="img" aria-label="Shopify category net sales trend" style="display:block;width:100%;min-width:550px"><title>Shopify category net sales. Exact values are available in the trend data table.</title>';
      for (let tick = 0; tick <= 4; tick++) {
        const value = lower + tick / 4 * (upper - lower), py = y(value);
        svg += `<line x1="90" y1="${py}" x2="940" y2="${py}" stroke="#e7e9ee"/><text x="82" y="${py + 4}" text-anchor="end" font-size="11" fill="#666">${esc(money(value))}</text>`;
      }
      enabled.forEach(i => {
        svg += `<polyline points="${buckets.map((b, j) => `${x(j)},${y(b.values[i])}`).join(' ')}" fill="none" stroke="${colors[i]}" stroke-width="2"/>`;
        buckets.forEach((b, j) => { svg += `<circle cx="${x(j)}" cy="${y(b.values[i])}" r="3" fill="${colors[i]}"><title>${esc(report.series[i].name)} · ${b.start}${b.end !== b.start ? ' – ' + b.end : ''}: ${esc(money(b.values[i]))}</title></circle>`; });
      });
      buckets.forEach((b, i) => { if (i % Math.max(1, Math.ceil(buckets.length / 8)) === 0 || i === buckets.length - 1) svg += `<text x="${x(i)}" y="300" text-anchor="middle" font-size="11" fill="#666">${b.start.slice(5)}</text>`; });
      host.querySelector('#shopify-category-chart').innerHTML = svg + '</svg>';
      host.querySelector('#shopify-category-chart').style.overflowX = 'auto';
    }
    host.querySelector('#shopify-category-legend').addEventListener('change', draw);
    draw();
  }
  async function load() {
    loaded = true;
    host.innerHTML = '<p role="status">Loading Shopify category sales…</p>';
    try {
      const response = await fetch('/api/shopify-categories?' + new URLSearchParams({ start: RANGE.start, end: RANGE.end }), { credentials: 'same-origin' });
      const report = await response.json();
      if (!response.ok) throw new Error(report.error || 'Category report could not load');
      render(report);
    } catch (error) {
      host.innerHTML = '<p role="alert"></p><button type="button" class="db">Retry</button>';
      host.querySelector('p').textContent = error.message;
      host.querySelector('button').addEventListener('click', load);
    }
  }
  document.querySelector('[data-tab="shopify-categories"]').addEventListener('click', () => { if (!loaded) load(); });
  if (document.getElementById('shopify-categories').classList.contains('active')) load();
})();
