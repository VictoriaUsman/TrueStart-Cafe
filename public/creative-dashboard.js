(() => {
  const host = document.getElementById('creative-dashboard-report');
  if (!host) return;
  let loaded = false;
  const state = { days: 14, from: '', to: '', product: 'all' };
  const iso = (d) => d.toISOString().slice(0, 10);
  function controls() {
    return `<div class="rangebar" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
      ${[7, 14, 30, 90].map((d) => `<button type="button" class="db cd-days${state.days === d && !state.from ? ' active' : ''}" data-days="${d}">Last ${d} days</button>`).join('')}
      <label>From <input type="date" id="cd-from" value="${state.from}"></label><label>To <input type="date" id="cd-to" value="${state.to}"></label>
      <button type="button" class="db" id="cd-apply">Apply dates</button>
      <label>Product <select id="cd-product">${[['all', 'All products'], ['instant', 'Instant Coffee'], ['bags', 'Coffee Bags'], ['office', 'Office Coffee']].map(([v, l]) => `<option value="${v}"${state.product === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
  }
  function query() {
    const p = new URLSearchParams({ product: state.product });
    if (state.from && state.to) { p.set('from', state.from); p.set('to', state.to); }
    else {
      const end = new Date(); end.setUTCDate(end.getUTCDate() - 1);
      const start = new Date(end); start.setUTCDate(start.getUTCDate() - (state.days - 1));
      p.set('from', iso(start)); p.set('to', iso(end));
    }
    return p;
  }
  async function load() {
    loaded = true;
    host.innerHTML = controls() + '<p role="status">Loading creative performance…</p>';
    bind();
    const body = host.querySelector('[role=status]');
    try {
      const r = await fetch('/api/creative-dashboard?' + query(), { credentials: 'same-origin' });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Creative performance could not load');
      body.outerHTML = '<div id="cd-body">' + d.html + '</div>';
      tables();
    } catch (e) { body.textContent = e.message; body.setAttribute('role', 'alert'); }
  }
  function bind() {
    host.querySelectorAll('.cd-days').forEach((b) => b.addEventListener('click', () => { state.days = +b.dataset.days; state.from = state.to = ''; load(); }));
    host.querySelector('#cd-apply').addEventListener('click', () => { state.from = host.querySelector('#cd-from').value; state.to = host.querySelector('#cd-to').value; if (state.from && state.to) load(); });
    host.querySelector('#cd-product').addEventListener('change', (e) => { state.product = e.target.value; load(); });
  }
  function tables() {
    host.querySelectorAll('.cd-section').forEach((sec) => {
      const tb = sec.querySelector('tbody');
      sec.querySelectorAll('button.sort').forEach((b) => b.addEventListener('click', () => {
        const col = +b.dataset.col, dir = b.dataset.dir === 'asc' ? -1 : 1; // first click: ascending
        sec.querySelectorAll('button.sort').forEach((x) => delete x.dataset.dir);
        b.dataset.dir = dir === 1 ? 'asc' : 'desc';
        const rows = [...tb.querySelectorAll('tr')].filter((r) => r.children.length > 1);
        const val = (r) => { const c = r.children[col]; return c ? c.dataset.v : ''; };
        rows.sort((a, c) => {
          const x = val(a), y = val(c);
          if (x === '' && y === '') return 0; if (x === '') return 1; if (y === '') return -1; // blanks always last
          const n = Number(x) - Number(y);
          return dir * (Number.isFinite(n) && x !== '' && !isNaN(Number(x)) ? n : x.localeCompare(y));
        });
        rows.forEach((r, i) => { r.hidden = !sec.dataset.all && i >= 5; tb.appendChild(r); });
      }));
      const more = sec.querySelector('.show-more');
      if (more) more.addEventListener('click', () => {
        const all = !sec.dataset.all; if (all) sec.dataset.all = '1'; else delete sec.dataset.all;
        [...tb.querySelectorAll('tr')].forEach((r, i) => { r.hidden = !all && i >= 5; });
        more.textContent = all ? 'Show top 5' : 'Show all ' + more.dataset.total;
      });
    });
  }
  document.querySelector('[data-tab="creative-dashboard"]').addEventListener('click', () => { if (!loaded) load(); });
  if (document.getElementById('creative-dashboard').classList.contains('active')) load();
})();
