// Shared "active ads only" policy for the 7-day creative tracker. Eligibility is the ad's
// current effective status; metrics still cover the whole selected window for eligible ads.
// See docs/active-ads-creative-tracker-implementation.md.

const ACTIVE_AD_POLICY = 'current-effective-active-v1';

// Meta's documented effective_status vocabulary. A value outside it means the connector
// contract changed, so the refresh fails instead of guessing eligibility.
const KNOWN_STATUSES = new Set([
  'ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED', 'DISAPPROVED', 'PENDING_REVIEW', 'PREAPPROVED',
  'PENDING_BILLING_INFO', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES',
]);

function normalizeEffectiveStatus(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : null;
}

function isActiveStatus(value) {
  return normalizeEffectiveStatus(value) === 'ACTIVE';
}

// rows: Windsor rows that include ad_id and effective_status. Returns only the rows of ads whose
// status is ACTIVE, plus metadata proving the status coverage was complete.
function prepareActiveAdRows(rows, now = new Date()) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Empty Meta response; previous snapshot retained');
  const statusById = new Map();
  for (const row of rows) {
    if (!row.ad_id) throw new Error('Missing Meta ad ID');
    const status = normalizeEffectiveStatus(row.effective_status);
    if (!status || !KNOWN_STATUSES.has(status)) {
      throw new Error(`Missing or unrecognised Meta effective status for ad ${row.ad_id}`);
    }
    const id = String(row.ad_id);
    // Row order is not a status timestamp, so disagreement is an incomplete response.
    if (statusById.has(id) && statusById.get(id) !== status) {
      throw new Error(`Conflicting Meta effective statuses for ad ${id}`);
    }
    statusById.set(id, status);
  }
  const activeIds = new Set([...statusById].filter(([, status]) => isActiveStatus(status)).map(([id]) => id));
  return {
    rows: rows.filter((row) => activeIds.has(String(row.ad_id))),
    eligibility: {
      eligibilityBasis: ACTIVE_AD_POLICY,
      statusFetchedAt: now.toISOString(),
      sourceAdCount: statusById.size,
      activeAdCount: activeIds.size,
      inactiveAdCount: statusById.size - activeIds.size,
      statusCoverageComplete: true,
    },
  };
}

const isCount = (n) => Number.isInteger(n) && n >= 0;

// True when snapshot metadata alone is well formed. Callers that hold the stored ads must use
// snapshotMatchesEligibility, because metadata cannot prove the rows are complete.
function hasValidEligibility(info) {
  return Boolean(info) && info.eligibilityBasis === ACTIVE_AD_POLICY && info.statusCoverageComplete === true &&
    Number.isFinite(Date.parse(info.statusFetchedAt)) &&
    isCount(info.sourceAdCount) && isCount(info.activeAdCount) && isCount(info.inactiveAdCount) &&
    info.sourceAdCount === info.activeAdCount + info.inactiveAdCount;
}

// Metadata must describe exactly the ads that are stored: a truncated or edited sheet cannot
// render as a successful (or zero-count) result.
function snapshotMatchesEligibility(info, ads) {
  if (!hasValidEligibility(info) || !Array.isArray(ads)) return false;
  const ids = ads.map((ad) => String(ad && ad.id));
  return ids.length === info.activeAdCount && new Set(ids).size === ids.length;
}

module.exports = { ACTIVE_AD_POLICY, KNOWN_STATUSES, normalizeEffectiveStatus, isActiveStatus, prepareActiveAdRows, hasValidEligibility, snapshotMatchesEligibility };
