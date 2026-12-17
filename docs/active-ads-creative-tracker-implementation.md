# Show only active ads in the 7-day creative tracker

Date: 16 October 2026

Suggested ClickUp task: **Show Only Active Ads in the 7-Day Creative Performance Tracker**

## Review of current implementation

Reviewed 16 October 2026 after implementation appeared in the workspace. The
implementation sections below describe the original plan; several changes are now
present, including `effective_status` retrieval, `prepareActiveAdRows`, integration
into both tracker paths, eligibility metadata, and active-only captions. Treat
references to the old empty-snapshot guards as the pre-change baseline.

Verification: `npm test` passes **426 tests**. No live API calls or production
writes were made during this review. Passing tests do not establish live connector
status semantics or coverage of the findings below.

### Findings to resolve before sign-off

1. **Snapshot metadata can describe ads that are missing from the stored rows.**
   `hasValidEligibility` currently accepts negative source/active counts and does
   not validate `inactiveAdCount` or match `activeAdCount` to the stored ad IDs.
   A local reproduction with `activeAdCount: 1` and `ads: []` rendered successful
   zero recommendation counts. Validate nonnegative integer counts, require
   `sourceAdCount === activeAdCount + inactiveAdCount`, and require the stored
   ad count and unique-ID count to equal `activeAdCount`. Reject duplicate IDs.
   A valid empty snapshot must have `activeAdCount === 0`. Apply these checks at
   snapshot construction/read boundaries and before rendering; metadata-only
   checks cannot establish row consistency. Add malformed/truncated snapshot tests.

2. **Malformed connector responses can become successful empty custom ranges.**
   `fetchWindsorData` currently uses `json.data || []`; a successful HTTP response
   without a `data` field becomes an empty array. `bofRange` then returns zero
   counts and a no-delivery message. Require an actual array response before
   treating an empty result as valid, and reject missing/null/non-array payloads.
   Preserve legitimate explicit `data: []` behavior and account isolation. Test
   both malformed-response failure and genuine empty-response success.

3. **Live eligibility semantics remain unverified in this review.** The comment
   in `lib/bof-data.js` asserts current status with parent campaign/ad-set
   inheritance, but this review did not establish that behavior against Ads
   Manager. Complete the read-only reconciliation described below before signing
   off the active-only population. The current `scripts/verify-bof.js` status
   summary helps inspection, but its `statusCounts` counts rows, not unique ads;
   use the per-ID map for population reconciliation or add unique-ad counts.

The intended scope remains sound: both date paths share the policy, and an active
ad's metrics retain the full selected period. Daily refresh latency and exclusion
of ads absent from the performance dataset remain explicit product limitations.

## Request and intended outcome

“Update the 7 day creative tracker to show data for only active ads.”

The target is the dashboard's **Creative performance · 7 days** tab, internally
identified as `proven`. Currently, ads with performance in the reporting window
can appear even after they have been paused. The change should restrict this
tracker and its associated recommendation counts to ads confirmed active at the
latest status refresh.

This document scopes the work and gives implementation instructions. No application
changes, live probes, deployments, or advertising-account writes are part of this
documentation task.

## Scope and working decisions

1. **Active means current effective status is `ACTIVE`.** It does not mean the ad
   spent money sometime during the last seven days, or that its own toggle is on
   while a parent campaign/ad set prevents delivery. Validate the connector's
   parent-status behavior before release.
2. **Status and metrics have different times.** Eligibility is determined at the
   status refresh; metrics cover the selected reporting interval. An ad paused
   today is excluded even if it spent yesterday. An ad active today keeps all its
   metrics from the selected interval, including performance before a pause/resume.
3. **Preserve existing campaign coverage.** The current renderer evaluates BOF
   campaigns only. This request does not expand the tracker to TOF/MOF campaigns.
4. **Apply the filter to both tracker paths.** The default seven-day snapshot and
   other selected date ranges must use the same active-ad policy. Custom ranges
   show historical metrics for currently active ads, not historical activation state.
5. **Keep the existing reporting window.** Default metrics cover the last seven
   complete account-local days, ending yesterday. Preserve `META_ACCOUNT_TIMEZONE`
   and its existing `Europe/London` fallback.
6. **Keep the existing metrics and rules.** Do not alter purchase attribution, CPR,
   ROAS, campaign rules, Kill/Recovery thresholds, or recommendation priority.
7. **Keep other reporting independent.** The separate All creatives historical
   table, account spend, Meta/Google overview, Shopify sales, CAC, and revenue
   totals retain their existing populations. Do not apply a global Windsor filter.
8. **Do not change ads.** This is a reporting change; it never pauses, activates,
   deletes, or edits an ad, campaign, or ad set.

These are implementation defaults inferred from the request, not additional
confirmed requirements. If the requester means “active at any time in the last
seven days” or wants all campaign stages, revise this scope before coding.

## Eligibility and edge cases

| Situation | Expected tracker behavior |
| --- | --- |
| Effective status `ACTIVE`, valid metrics | Include, subject to existing BOF coverage |
| Effective status `PAUSED`, `CAMPAIGN_PAUSED`, or `ADSET_PAUSED` | Exclude even with recent spend |
| Deleted, archived, disapproved, pending, or another known non-active status | Exclude |
| Unknown/missing status or conflicting statuses for one ad | Do not assume active; fail the refresh as incomplete |
| Active ad with a returned row containing zero metrics | Include; preserve existing zero-metric evaluation |
| Active ad absent from the performance response | Do not fabricate metrics or infer zeros |
| Complete, valid response containing only inactive ads | Successful empty tracker, with zero recommendation counts |
| Failed request, incomplete pagination, or missing status field | Unavailable/stale state, not “no active ads” |

Initial scope covers active ads represented in the existing performance dataset.
Displaying every enabled ad, including newly created ads absent from insights,
requires a full ad-inventory join and a separate “no performance data” treatment;
that is an extension, not a reason to manufacture zero rows in this change.

Keep delivery eligibility separate from performance recommendations. The existing
`status` field means `KILL`, `RECOVERY`, `COLD_ELIGIBLE`, etc. Introduce a separate
`effectiveStatus` field if carrying delivery status through application objects.
An active ad may correctly receive a Kill recommendation.

## Repository map

| File | Required work |
| --- | --- |
| `lib/bof-data.js` | Request and validate status through the tracker-specific data path; retain metric fields and ad-set attribution |
| `lib/windsor.js` | Preserve account isolation; do not add global active-only filtering |
| Proposed `lib/transform/active-ads.js` | Shared normalization, per-ad status validation, and eligibility policy |
| `api/sync-proven.js` | Apply the policy before snapshot publication; attach policy/refresh metadata |
| `lib/transform/bof-rules.js` | Aggregate all selected-window rows for eligible IDs; support explicitly validated empty results |
| `lib/bof-snapshot.js` | Persist/read eligibility metadata and legitimate empty snapshots; reject legacy or malformed snapshots appropriately |
| `lib/render/bof-rules.js` | Validate the active-only snapshot version, render empty/stale states, calculate counts from eligible BOF ads |
| `api/bof-range.js` | Use the same policy and distinguish no performance rows from no active matching ads |
| `api/dashboard.js` | Ensure the Kill KPI uses the same eligible population as the tracker |
| `lib/template.html` | Explain active-only scope, refresh time, and custom-range semantics; preserve range switching and count updates |
| `scripts/verify-bof.js` | Review reconciliation assumptions; add active-only verification without losing attribution checks |

The sheet tab stays `Proven7Day`; names are historical and do not justify a rename
or schema migration unrelated to this request.

## Data-source verification before implementation

Windsor's connector reference lists `effective_status` as an ad's effective status
and describes parent campaign influence. Use that documented field as the first
candidate, rather than inventing an `ad_status` field. Reference:
[Windsor Facebook Ads fields](https://windsor.ai/data-field/facebook/).

The documentation alone does not establish live connector freshness, ad-set
inheritance, or whether historical report rows carry current versus historical
status. Perform a read-only comparison for the configured Meta account
`732629205086` before relying on it:

- Request `effective_status` alongside the existing `BOF_FIELDS`, using the same
  completed reporting dates and `use_unified_attribution_setting=true`.
- Compare a currently active ad, a directly paused ad, an ad under a paused
  campaign, and an ad under a paused ad set against Ads Manager at the same time.
- Check missing values, response completeness, duplicate ad IDs, and whether
  repeated rows agree on status. Record the observed values and refresh latency.
- Compare metrics with and without the additional field. Adding a status dimension
  must not multiply rows or change totals for retained ads.
- Verify that status remains current when querying an older performance window.

If this field cannot reliably provide current effective status, obtain a separate
current status map keyed by ad ID from a supported connector report or an authorized
Meta ad lookup. Verify its API version, access, parent inheritance, and pagination
before choosing that route. Do not infer eligibility from spend, campaign names,
the recommendation field, or unsupported query parameters.

Keep credentials in environment variables and server-side requests. Do not log
request URLs containing Windsor's API key or expose credentials in HTML.

## Implementation sequence and code instructions

### 1. Establish a shared eligibility contract

Use a pure helper with an explicit policy version, for example:

```js
const ACTIVE_AD_POLICY = 'current-effective-active-v1';

function normalizeEffectiveStatus(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : null;
}

function isActiveStatus(value) {
  return normalizeEffectiveStatus(value) === 'ACTIVE';
}

module.exports = { ACTIVE_AD_POLICY, normalizeEffectiveStatus, isActiveStatus };
```

This helper is only the predicate. Before filtering, the source adapter must
validate every candidate ad ID and status against the supported status vocabulary.
Missing or unrecognized values are an incomplete source response, not silently
inactive ads. Maintain the vocabulary from the verified source contract.

Build a unique status map by string ad ID. If repeated rows disagree, use a
separate authoritative current lookup or reject the refresh. Never let “last row
wins” decide eligibility; row order is not a status timestamp.

### 2. Filter ads, then aggregate their complete performance

Suggested shared preparation result:

```js
// Proposed interface, not existing production code.
{
  rows: eligibleMetricRows,
  eligibilityBasis: ACTIVE_AD_POLICY,
  statusFetchedAt: now.toISOString(),
  sourceAdCount: uniqueSourceIds.size,
  activeAdCount: activeIds.size,
  inactiveAdCount: inactiveIds.size,
  statusCoverageComplete: true
}
```

Only emit `statusCoverageComplete: true` after validation succeeds. Retrieval time
is not necessarily the upstream source's observation time; retain a source status
timestamp too if provided, and describe connector caching honestly.

Use the verified status map to retain all metric rows for eligible ad IDs. Continue
to sum spend, purchases, and purchase revenue by ID before calculating CPR/ROAS.
Do not discard individual historical rows based on their day-level delivery state.
Do not average row-level ratios or group by ad name.

Keep this policy in one shared preparation function used by both `syncProven`
and `bofRange`; avoid two independently maintained filters.

### 3. Handle empty results explicitly

There are two existing guards to update deliberately:

- `buildSnapshot` currently throws on an empty array.
- `readProvenSnapshot` currently rejects snapshots with no ads.

Permit an empty active-only snapshot only when metadata proves the input was
successfully fetched and status coverage was complete. A nonempty source with all
ads inactive is a known valid case. A raw empty source remains subject to the
existing cron protection unless the source contract can independently establish
that it is a legitimate no-data result.

Do not simply remove both guards or fill a failed response with an empty list.
For a successful empty tracker, render “No active ads with performance data in
this period” and return zero counts for every recommendation category. Keep a
separate message for active source ads excluded by the existing BOF campaign scope.

### 4. Version stored snapshots and preserve failure behavior

Store `eligibilityBasis`, status retrieval time, coverage, and unique-ad counts in
the existing snapshot metadata JSON. Keeping only active rows permits the existing
seven ad columns (`A:G`) to remain unchanged. If individual status fields are
stored instead, update both writer and reader and test the schema migration.

Extend `bofView` freshness validation to require the active-only policy marker and
valid status metadata in addition to the existing metric basis/window/timezone.
An older unfiltered snapshot must not appear as an active-only result.

Validate all fetched data before calling `writeProvenSnapshot`. On a status fetch
or validation failure, preserve the stored snapshot. If a prior compatible
snapshot is displayed, show its actual status refresh time and honor the freshness
limit; otherwise show unavailable counts rather than zero or unfiltered ads.

### 5. Update both views and their counts

Recalculate recommendation counts, dropdown populations, and the dashboard Kill
KPI from the eligible BOF population. Keep the browser's custom-range response
updates aligned with the server-rendered seven-day view. “All” in the performance
dropdown means all recommendations among eligible active ads.

Suggested caption: **Active ads only · status checked [timestamp]. Performance:
[from]–[to].** For custom ranges add: **Current active ads; performance for the
selected dates.** Rename the dropdown label to “Performance status” if needed to
avoid confusing recommendations with Meta delivery status.

The current cron runs daily at 06:50 UTC. Default snapshots may therefore lag a
pause made later that day. Retain this schedule for the initial scope and disclose
the refresh time; do not claim real-time status. A tighter freshness requirement
needs a separate refresh/caching decision. Custom-range responses currently cache
for 300 seconds with a 600-second stale-while-revalidate allowance; include this
latency in verification and preserve status timestamps through the cache.

## Tests and acceptance criteria

Add tests in the relevant existing suites and a new helper suite as appropriate:

- `test/bof-data.test.js`: status field requested, attribution retained, account
  isolation retained, missing/invalid status rejected.
- `test/transform/bof-rules.test.js`: active and paused fixtures, duplicate IDs,
  identical names with different IDs, complete-window aggregation, zero metrics,
  conflicting status, unchanged evaluation rules for retained ads.
- `test/sync-proven.test.js`: filtering before write, status failure preserves
  previous snapshot, all-inactive success writes a valid empty snapshot.
- `test/bof-snapshot.test.js`: metadata round trip, empty active-only snapshot,
  malformed metadata, legacy snapshot compatibility behavior.
- `test/render/bof-rules.test.js`: active-only counts, visible empty state,
  current-status caption, stale/legacy data unavailable, BOF coverage preserved.
- `test/bof-range.test.js`: same policy for custom ranges, all-inactive success,
  missing-status failure, existing date validation retained.
- Dashboard/template suites: Kill KPI and range-switch counts agree with the
  displayed table; historical All creatives and account totals remain unchanged.

Run `npm test` after implementation. Reconcile the resulting IDs against Ads
Manager's active population within the same BOF/performance-data scope. Compare
retained ads' metrics before and after filtering using identical dates and
attribution settings. Verify that an active ad under each type of paused parent
is excluded by the selected status source.

Acceptance requires both tracker paths to exclude non-active ads, all associated
counts to match, valid empty results to render clearly, missing status never to
produce an unfiltered fallback, and no changes to retained ads' metrics or rules.

## Delivery and handoff

Implementation order: verify status semantics; add the shared policy; integrate
both data paths; update snapshot compatibility and empty states; update captions
and counts; run tests and read-only reconciliation; deploy and refresh `Proven7Day`.
Until a compatible active-only snapshot exists, the new view should show unavailable
instead of presenting the old unfiltered snapshot as corrected.

Primary uncertainty is the live connector's status semantics and freshness, not
the filtering expression. This scope is a contained reporting change if Windsor
provides the required current status. A separate Meta integration or a complete
zero-delivery ad inventory would increase scope and should be recorded explicitly.
