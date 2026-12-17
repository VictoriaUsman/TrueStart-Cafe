// Effective-dated, versioned mappings. Mapping data lives in lib/cross-channel/data/*.json
// (empty until Vishwa / the team supply approved rows). Unapproved rows are ignored.
const { parseIsoDate } = require('../reporting-range');
const UNMAPPED = 'Other / Unmapped';
const MIXED = 'Mixed / Unmapped';

const active = (row, day) => row.approval_status === 'approved' && (!row.valid_from || row.valid_from <= day) && (!row.valid_to || row.valid_to >= day);

// Returns [{category, funnel_stage, weight}] for a campaign on a day. Weights must total 1
// (allocation_weight in 0..1); otherwise spend stays in Mixed / Unmapped. Never derived from sales.
function allocateCampaign(rows, platform, accountId, campaignId, day) {
  const matches = rows.filter(r => r.platform === platform && String(r.account_id) === String(accountId) && String(r.campaign_id) === String(campaignId) && active(r, day));
  if (!matches.length) return [{ category: MIXED, funnel_stage: null, weight: 1 }];
  const weights = matches.map(m => (m.allocation_weight == null ? (matches.length === 1 ? 1 : NaN) : Number(m.allocation_weight)));
  const total = weights.reduce((a, b) => a + b, 0);
  if (weights.some(w => !Number.isFinite(w) || w < 0) || Math.abs(total - 1) > 1e-6) return [{ category: MIXED, funnel_stage: null, weight: 1 }];
  return matches.map((m, i) => ({ category: m.category, funnel_stage: m.funnel_stage || null, weight: weights[i] }));
}

const EVENT_TYPES = ['planned', 'completed', 'cancelled'];
const { SIGNAL_TYPES, SIDES } = require('./signals');
function validateEvents(events) {
  const ids = new Set(); const valid = []; const rejected = [];
  for (const e of events) {
    const day = s => String(s || '').slice(0, 10);
    const problem = !e.event_id ? 'missing event_id' : ids.has(e.event_id) ? 'duplicate event_id'
      : !parseIsoDate(day(e.start_at)) || !parseIsoDate(day(e.end_at)) || day(e.start_at) > day(e.end_at) ? 'invalid dates'
      : !EVENT_TYPES.includes(e.status) ? 'invalid status'
      : e.type && !SIGNAL_TYPES.includes(e.type) ? 'invalid type'
      : e.side && !SIDES.includes(e.side) ? 'invalid side' : null;
    if (problem) { rejected.push({ event_id: e.event_id || null, problem }); continue; }
    ids.add(e.event_id); valid.push({ ...e, type: e.type || 'promo' });
  }
  return { valid, rejected };
}

module.exports = { UNMAPPED, MIXED, allocateCampaign, validateEvents, active };
