const { escapeHtml } = require('../render/table');
const { TOP_N } = require('./config');
const { PRODUCT_LABELS } = require('./classify');

const int = (v) => (v === null ? null : Math.round(v).toLocaleString('en-GB'));
const money = (v) => (v === null ? null : '£' + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (v) => (v === null ? null : v.toFixed(1) + '%');
const dec = (v) => (v === null ? null : v.toFixed(2));

// Columns per section. Every table also gets Creative, Product, Format, Amount spent and Suggested action.
const COLS = {
  tof: [['Impressions', 'impressions', int], ['Reach', 'reach', int], ['CPM', 'cpm', money], ['Frequency', 'frequency', dec], ['Hook rate', 'hook', pct], ['ThruPlay rate', 'thruplay', pct], ['Cost per 1,000 reached', 'costPerReach', money]],
  mofTraffic: [['LPVs', 'lpv', int], ['Cost per LPV', 'costPerLpv', money], ['Link CTR', 'ctr', pct], ['Hook rate', 'hook', pct]],
  purchase: [['Purchases', 'purchases', int], ['CPA', 'cpa', money], ['ROAS', 'roas', dec], ['New customers', 'newCustomers', int], ['Cost per new customer', 'costPerNew', money], ['New subs', 'newSubs', int], ['Cost per new sub', 'costPerSub', money]],
};

const cell = (value, fmt, isStatic) => {
  const text = value === null || value === undefined ? null : fmt(value);
  // Blank, never zero, when there is nothing to measure (static video rates, no results).
  return `<td class="n" data-v="${text === null ? '' : value}">${text === null ? '<span class="muted">—</span>' : escapeHtml(text)}</td>`;
};

const ACTION_CLASS = (a) => (/^Scale/.test(a) ? 'ok' : /^Reduce/.test(a) ? 'bad' : /^Testing/.test(a) ? 'muted' : /^Maintain/.test(a) ? 'ok' : 'warn');

function renderRow(ad, cols, index) {
  const safeUrl = ad.previewUrl && /^https:\/\//.test(ad.previewUrl) ? ad.previewUrl : null;
  const name = safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ad.name)}</a>` : escapeHtml(ad.name);
  const hidden = index >= TOP_N ? ' data-extra hidden' : '';
  return `<tr${hidden}><th scope="row" data-v="${escapeHtml(ad.name)}">${name}<div class="note" style="margin:0">${escapeHtml(ad.adset)}</div></th>`
    + `<td data-v="${escapeHtml(PRODUCT_LABELS[ad.product])}">${escapeHtml(PRODUCT_LABELS[ad.product])}</td><td data-v="${ad.format}">${ad.format}</td>`
    + `<td class="n" data-v="${ad.spend}">${money(ad.spend)}</td>`
    + cols.map(([, key, fmt]) => cell(ad[key], fmt)).join('')
    + `<td data-v="${escapeHtml(ad.action)}"><span class="pill ${ACTION_CLASS(ad.action)}">${escapeHtml(ad.action)}</span><div class="note" style="margin:0">${escapeHtml(ad.reason)}</div></td></tr>`;
}

function renderSection(s) {
  const cols = COLS[s.id === 'tof' ? 'tof' : s.id === 'mofTraffic' ? 'mofTraffic' : 'purchase'];
  const head = ['Creative', 'Product', 'Format', 'Amount spent', ...cols.map((c) => c[0]), 'Suggested action'];
  const th = head.map((h, i) => `<th scope="col"${i >= 3 && i < head.length - 1 ? ' class="n"' : ''}><button type="button" class="sort" data-col="${i}">${escapeHtml(h)}</button></th>`).join('');
  const body = s.ads.length ? s.ads.map((ad, i) => renderRow(ad, cols, i)).join('') : `<tr><td colspan="${head.length}" class="muted">No creatives in this section for the selected dates and product.</td></tr>`;
  const more = s.total > TOP_N ? `<button type="button" class="db show-more" data-total="${s.total}">Show all ${s.total}</button>` : '';
  return `<section class="cd-section"><h3>${escapeHtml(s.label)} <span class="note">${s.total} creative${s.total === 1 ? '' : 's'} · default: ${escapeHtml(s.rank)}</span></h3>`
    + `<div class="card" style="overflow-x:auto"><table class="cd-table"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>${more}</section>`;
}

function renderDashboard(data, { from, to, product }) {
  const label = product === 'all' ? 'All products' : PRODUCT_LABELS[product];
  const note = `<p class="note">${escapeHtml(from)} to ${escapeHtml(to)} · ${escapeHtml(label)} · Meta ad-level data via Windsor. Qualified ads are listed first; Testing ads stay in the full list. Blank means there is no data, not zero.`
    + `${data.unclassified ? ` ${data.unclassified} ad${data.unclassified === 1 ? '' : 's'} with spend could not be placed in a section from their campaign names and are not shown.` : ''}</p>`;
  return note + data.sections.map(renderSection).join('');
}

module.exports = { renderDashboard };
