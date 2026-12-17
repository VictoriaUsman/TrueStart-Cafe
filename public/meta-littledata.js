(() => {
  const host = document.getElementById('meta-littledata');
  if (!host) return;
  let loaded = false;
  async function load() {
    loaded = true;
    host.innerHTML = '<p role="status">Loading Littledata purchase metrics…</p>';
    try {
      const response = await fetch('/api/meta-littledata?' + new URLSearchParams({ start: RANGE.start, end: RANGE.end }), { credentials: 'same-origin' });
      const report = await response.json();
      if (!response.ok) throw new Error(report.error || 'Littledata metrics could not load');
      host.innerHTML = report.html;
    } catch (error) {
      host.innerHTML = '<p role="alert"></p><button type="button" class="db">Retry Littledata</button>';
      host.querySelector('p').textContent = error.message;
      host.querySelector('button').addEventListener('click', load);
    }
  }
  document.querySelector('[data-tab="campaigns"]').addEventListener('click', () => { if (!loaded) load(); });
  if (document.getElementById('campaigns').classList.contains('active')) load();
})();
