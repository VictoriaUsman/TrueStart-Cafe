(() => {
  const host = document.getElementById('amazon-report');
  if (!host) return;
  const switcher = document.createElement('div');
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Amazon report view');
  switcher.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:16px 0';
  const overviewButton = document.createElement('button');
  const categoryButton = document.createElement('button');
  overviewButton.textContent = 'Account overview';
  categoryButton.textContent = 'Category performance · Jun–Nov 2026';
  const categoryPanel = document.createElement('div');
  categoryPanel.id = 'amazon-category-panel';
  categoryPanel.hidden = true;
  let categoryFrame;
  [overviewButton, categoryButton].forEach((button, index) => {
    button.type = 'button';
    button.setAttribute('aria-controls', index ? categoryPanel.id : host.id);
    button.addEventListener('click', () => selectView(index === 1));
    switcher.appendChild(button);
  });
  host.before(switcher);
  host.after(categoryPanel);
  function selectView(category) {
    host.hidden = category;
    host.style.display = category ? 'none' : '';
    categoryPanel.hidden = !category;
    [overviewButton, categoryButton].forEach((button, index) => {
      const selected = category === (index === 1);
      button.setAttribute('aria-pressed', String(selected));
      button.style.cssText = 'cursor:pointer;padding:10px 16px;border:1px solid #d9dfe3;border-radius:8px;font:inherit;background:' + (selected ? '#ffcb05' : '#fff') + ';color:#17191b';
    });
    if (category && !categoryFrame) {
      categoryFrame = document.createElement('iframe');
      categoryFrame.title = 'Amazon category performance — historical snapshot, June to November 2026';
      categoryFrame.setAttribute('sandbox', 'allow-scripts');
      categoryFrame.src = '/amazon-category.html';
      categoryFrame.style.cssText = 'width:100%;height:80vh;min-height:500px;border:1px solid #e3e7e9;border-radius:12px;background:#fff';
      categoryPanel.appendChild(categoryFrame);
    }
  }
  selectView(false);
  const root = host.attachShadow({ mode: 'open' });
  let loaded = false, sequence = 0;
  const scripts = new Map();
  function script(src) {
    if (!scripts.has(src)) scripts.set(src, new Promise((resolve, reject) => {
      const tag = document.createElement('script'); tag.src = src;
      tag.onload = resolve; tag.onerror = () => { scripts.delete(src); reject(new Error('Charts could not load')); };
      document.head.appendChild(tag);
    }));
    return scripts.get(src);
  }
  function clearCharts() {
    if (window.Chart) root.querySelectorAll('canvas').forEach(canvas => window.Chart.getChart(canvas)?.destroy());
  }
  async function load(params) {
    const current = ++sequence;
    loaded = true;
    clearCharts();
    root.innerHTML = '<p role="status">Loading Amazon report…</p>';
    try {
      const response = await fetch('/api/amazon?' + params, { credentials: 'same-origin' });
      const report = await response.json();
      if (current !== sequence) return;
      if (!response.ok) throw new Error(report.error || 'Amazon data is unavailable');
      root.innerHTML = report.html;
      const form = root.querySelector('form');
      form.removeAttribute('target');
      form.addEventListener('change', () => {
        const mode = form.elements.mode.value;
        root.querySelectorAll('.input-group').forEach(g => g.classList.toggle('active', g.dataset.for === mode));
        root.querySelectorAll('label.radio').forEach(l => l.classList.toggle('active', l.querySelector('input').value === mode));
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const mode = form.elements.mode.value;
        const next = new URLSearchParams({ mode });
        (mode === 'range' ? ['start', 'end'] : mode === 'month' ? ['month'] : []).forEach(key => next.set(key, form.elements[key].value));
        load(next);
      });
      try {
        await script('https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js');
        await script('/amazon-charts.js');
        if (current === sequence) window.renderAmazonCharts(root, report);
      } catch (error) {
        if (current === sequence) { const note = document.createElement('p'); note.textContent = 'Charts could not load. Report figures remain available.'; root.prepend(note); }
      }
    } catch (error) {
      if (current !== sequence) return;
      root.innerHTML = '<p role="alert"></p><button type="button">Retry</button>';
      root.querySelector('p').textContent = error.message;
      root.querySelector('button').onclick = () => load(params);
    }
  }
  function activate() {
    if (!loaded) {
      // Explicit dashboard dates apply to Amazon; otherwise preserve its MTD default.
      const query = new URLSearchParams(location.search);
      const params = (query.has('from') || query.has('days')) && typeof RANGE !== 'undefined'
        ? new URLSearchParams({ mode: 'range', start: RANGE.start, end: RANGE.end })
        : new URLSearchParams({ mode: 'mtd' });
      load(params);
    }
  }
  document.querySelector('[data-tab="amazon"]').addEventListener('click', activate);
  if (document.getElementById('amazon').classList.contains('active')) activate();
})();
