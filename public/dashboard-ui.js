(() => {
  const descriptions = {
    'shopify-categories': ['Shopify Category Performance', 'Compare product sales across coffee categories and Starter Packs.', 'Live Shopify'],
    'cross-channel': ['Cross-Channel Demand', 'Amazon and Shopify demand, ad spend, promotions and category performance in one view.', 'Shopify + paid media'],
    perf: ['Performance Overview', 'Your Shopify sales and paid media efficiency, together in one view.', 'Shopify + paid media'],
    campaigns: ['Meta Campaigns', 'Review delivery, spend, and purchase performance across your campaigns.', 'Meta Ads'],
    google: ['Google Ads', 'Understand campaign performance and where your budget is working.', 'Google Ads'],
    amazon: ['Amazon Performance', 'Seller Central, Vendor Central, forecasts, and profitability.', 'Amazon UK'],
    stock: ['Inventory & Availability', 'Spot stock shortages before they affect your advertising.', 'Live inventory'],
    subs: ['Customer Value', 'Track order value, subscriptions, and long-term customer value.', 'Shopify'],
    overview: ['Creative Overview', 'See how your creative investment is distributed across the funnel.', 'Meta creative'],
    insights: ['Angles & Personas', 'Compare the messages and audiences behind your creative performance.', 'Meta creative'],
    packprod: ['Products & Packs', 'Compare product and pack performance to guide your next creative brief.', 'Meta creative'],
    cohort: ['Cohorts & Retention', 'Understand repeat purchases and how customer value develops over time.', 'Shopify'],
    proven: ['Creative Decisions', 'Review purchase performance and prioritise your next actions.', 'Meta creative'],
    creatives: ['Creative Library', 'Explore, filter, and compare individual ads in your reporting window.', 'Meta creative'],
  };
  const title = document.getElementById('section-title');
  const description = document.getElementById('section-description');
  const tag = document.getElementById('section-tag');
  const nav = document.querySelector('.tabs');
  const toggle = document.querySelector('.mobile-nav-toggle');
  const icons = {
    'shopify-categories': '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    'cross-channel': '<path d="M3 7h14l-3-3m3 3-3 3M21 17H7l3-3m-3 3 3 3"/>',
    perf: '<path d="M3 17V7m6 10V3m6 14v-7m6 7V5"/>',
    amazon: '<path d="M5 8h14v12H5zM9 8V6a3 3 0 0 1 6 0v2"/>',
    stock: '<path d="m3 7 9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>',
    subs: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3m2-16a3 3 0 0 1 0 6m1 4a5 5 0 0 1 3 5"/>',
    cohort: '<path d="M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16"/>',
    campaigns: '<path d="m3 9 17-5v16L3 15zm3 7 2 5h3l-2-5"/>',
    google: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    proven: '<path d="m4 12 5 5L20 6"/>',
    overview: '<path d="M3 4h18l-7 8v7l-4 2v-9z"/>',
    insights: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    packprod: '<path d="M4 5h16v16H4zM8 5V3h8v2M9 10h6"/>',
    'creative-dashboard': '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M7 14v-3m4 3V8m4 6v-5M8 21h8"/>',
    creatives: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  };
  nav.querySelectorAll('.tab').forEach(button => button.insertAdjacentHTML('afterbegin', '<svg class="nav-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + icons[button.dataset.tab] + '</svg>'));
  function sync() {
    const active = nav.querySelector('.tab.active');
    if (!active) return;
    const info = descriptions[active.dataset.tab];
    document.body.dataset.section = active.dataset.tab;
    title.textContent = info[0]; description.textContent = info[1]; tag.textContent = info[2];
    nav.querySelectorAll('.tab').forEach(button => button.setAttribute('aria-current', button === active ? 'page' : 'false'));
    document.body.classList.remove('nav-open'); toggle.setAttribute('aria-expanded', 'false');
  }
  nav.querySelectorAll('.tab').forEach(button => button.addEventListener('click', sync));
  toggle.addEventListener('click', () => { const open = document.body.classList.toggle('nav-open'); toggle.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { document.body.classList.remove('nav-open'); toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); } });
  window.addEventListener('hashchange', () => {
    const name = new URLSearchParams(location.hash.slice(1)).get('tab');
    const button = [...nav.querySelectorAll('.tab')].find(b => b.dataset.tab === name);
    if (button && !button.classList.contains('active')) button.click();
  });
  sync();
  const cohortFilter = document.getElementById('cohort-filter');
  if (cohortFilter) {
    const from = document.getElementById('cohort-from');
    const to = document.getElementById('cohort-to');
    const rows = [...document.querySelectorAll('#cohort-table tbody tr')];
    const status = document.getElementById('cohort-filter-status');
    function filter() {
      if (from.value && to.value && from.value > to.value) { status.textContent = 'Choose an end month on or after the start month.'; return; }
      let visible = 0;
      rows.forEach(row => { row.hidden = Boolean((from.value && row.dataset.cohortMonth < from.value) || (to.value && row.dataset.cohortMonth > to.value)); if (!row.hidden) visible++; });
      status.textContent = visible ? `Showing ${visible} of ${rows.length} available cohorts.` : 'No cohort data is available for these acquisition months. This does not mean no customers were acquired.';
    }
    cohortFilter.addEventListener('submit', event => { event.preventDefault(); filter(); });
    cohortFilter.addEventListener('reset', () => { from.value = ''; to.value = ''; filter(); });
  }
})();
