const { UNMAPPED, MIXED, allocateCampaign } = require('./mappings');

// Spend facts (campaign/day grain) -> one fact per (day, key). Aggregated BEFORE any join with sales.
function spendByDay(spendFacts) {
  const out = new Map();
  for (const f of spendFacts) { const k = f.day + '|' + f.platform; out.set(k, (out.get(k) || 0) + f.spend); }
  return [...out].map(([k, value]) => { const [day, key] = k.split('|'); return { day, key, value }; });
}

// Category allocation of spend through approved, effective-dated weights only.
function spendByCategory(spendFacts, mappingRows) {
  const out = new Map();
  for (const f of spendFacts) {
    for (const a of allocateCampaign(mappingRows, f.platform, f.account_id || (f.platform === 'meta' ? '732629205086' : '779-598-7920'), f.campaign_id, f.day)) {
      out.set(a.category, (out.get(a.category) || 0) + f.spend * a.weight);
    }
  }
  return out;
}

const salesByDay = facts => { const m = new Map(); for (const f of facts) m.set(f.day, (m.get(f.day) || 0) + f.value); return [...m].map(([day, value]) => ({ day, key: 'shopify', value })); };

module.exports = { spendByDay, spendByCategory, salesByDay, UNMAPPED, MIXED };
