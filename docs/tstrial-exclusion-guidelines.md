# TSTRIAL incident: reporting guidelines and coding instructions

## Superseding decision: 15 October 2026

The user has replaced the proposed TSTRIAL/subscription rule below for CAC:
**exclude all cancelled orders, regardless of discount code, price, or subscription tag.**
Apply this policy to every period refreshed, without an incident-date restriction.
Keep non-cancelled free and paid orders included. The incident date is 1 October,
according to the user's reconciliation; 2,695 cancelled free orders include 544
subscription-tagged orders. The earlier subscription exception is superseded.

The implementation reads all cancelled order IDs and excludes them from both
ShopifyQL customer-count queries before aggregation. It preserves Shopify's native
new/returning classification; it does not redefine acquisition as the first
non-cancelled purchase. Existing historical orders still determine that classification.
See the CAC section in `README.md` for access, validation, and refresh instructions.
The remaining sections are the original proposal, retained as historical context,
not instructions to activate the former TSTRIAL filter.

## Purpose and source

Source: `image (4).png` in the project root. This document interprets the request and describes a proposed implementation; it does not implement or activate filtering.

The conversation reports that a discount-code error allowed **2,695 free taster-pack orders** through at approximately **7 pm “yesterday”**. The sender expects this to distort dashboard ROAS and says visitors went directly to the taster-pack collection page. They hope Meta reporting is less affected, but this is not verified.

The identifying instructions are:

> Anything with code tstrial
>
> Or anyone with tstrial and without the order tag containing subscription

The screenshot does not establish the calendar date, store timezone, incident end time, or whether all historical uses of this code should be excluded. Do not infer the incident date from this document's creation date or the local computer timezone.

## Proposed business rule

Treat the final message as a refinement of the first: **exclude an order when it uses discount code `tstrial` and none of its order tags contains `subscription`.** Preserve matching subscription orders.

This is a working interpretation, not confirmed business intent: the word “Or” could instead mean that every `tstrial` order should be excluded. Keep this ambiguity visible in the implementation review before activating the rule.

| Discount codes | Order tags | Proposed result |
| --- | --- | --- |
| `tstrial` | No tags, confirmed by the source | Exclude |
| `TSTRIAL` | `promotion` | Exclude |
| `tstrial` | `Subscription` | Keep |
| `tstrial` | `subscription-renewal` | Keep |
| `another-code` | No tags | Keep |
| No discount codes, confirmed by the source | No tags | Keep |
| Missing/unreadable codes or tags | Unknown | Flag as unresolved; do not silently classify |

Matching rules:

- Compare discount codes exactly after trimming and lowercasing; `tstrial-extra` does not match.
- Check every applied code when multiple codes exist.
- Match `subscription` as a case-insensitive substring of each order tag, following the wording “containing”. This also matches `non-subscription`; inspect actual tag values and confirm the intended treatment if such tags exist.
- Use order tags, not customer tags or a customer's subscription status.
- Apply the exclusion to orders, not entire customers. Keep those customers' unrelated valid orders.
- Do not add an order-value, product-name, collection-page, or traffic-source condition without a revised requirement. Free orders explain the incident but are not the stated identifier.
- Treat 2,695 as a reconciliation reference, never a fixed subtraction or a target to force the filter to match.
- Make scope explicit: an approved incident interval or all historical uses. Do not silently impose a date restriction or apply a lifetime exclusion.

## What this repository currently does

| File | Current responsibility and implementation consequence |
| --- | --- |
| `lib/shopify-sales.js` | Fetches ShopifyQL daily sales, new/returning customers, and monthly customer counts. Current results are aggregated and contain no order codes or tags. |
| `api/sync-shopify.js` | Refreshes a rolling 90-day window ending yesterday into `ShopifyTotals`, `ShopifyNewVsReturning`, and `ShopifyNewCustomersMonthly`. |
| `lib/transform/shopify-sales-to-sheet-rows.js` | Maps aggregated results to existing sheet columns; it cannot identify individual affected orders. |
| `api/dashboard.js` | Reads sheet data and calculates Shopify sales, blended MER, AOV, and other dashboard metrics. |
| `lib/transform/daily-roas.js` | Calculates daily Shopify total sales divided by Meta plus Google spend. This is a blended measure, distinct from platform-attributed ROAS. |
| `lib/transform/monthly-cac.js` | Uses monthly new-customer counts as the CAC denominator. |
| `lib/transform/cohort.js`, `lib/transform/ltv.js` | Consume separate cohort data and estimate LTV using retention and AOV; fixing daily Shopify totals alone does not correct cohort membership. |
| `api/sync-windsor.js`, `api/sync-creatives.js`, `api/sync-proven.js`, `api/bof-range.js` | Supply advertising metrics independently of Shopify order filtering. |

Filter before aggregation. A browser-only fix or a deduction from daily totals cannot reliably correct sales components and distinct customer counts.

## Coding instructions

### 1. Define one reusable policy

Add a proposed `lib/order-exclusions.js` module containing a pure classification function. Keep source adapters and incident date scoping outside the string-matching logic. Normalize the source to arrays; distinguish a confirmed empty array from an unavailable field.

Illustrative CommonJS implementation for the proposed rule:

```js
const normalize = (value) => value.trim().toLowerCase();
const validStrings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function classifyOrder({ discountCodes, tags }) {
  if (!validStrings(discountCodes) || !validStrings(tags)) {
    return { status: 'unresolved', reason: 'missing_order_metadata' };
  }

  const hasTrialCode = discountCodes.some(
    (code) => normalize(code) === 'tstrial'
  );
  const hasSubscriptionTag = tags.some(
    (tag) => normalize(tag).includes('subscription')
  );

  return hasTrialCode && !hasSubscriptionTag
    ? { status: 'exclude', reason: 'tstrial_without_subscription' }
    : { status: 'keep', reason: null };
}

module.exports = { classifyOrder };
```

Apply a separately configured scope before using this classifier for reporting. Use absolute timestamps and the confirmed store timezone for an incident interval, preferably a start-inclusive/end-exclusive interval. If all historical uses are selected, record that explicitly. Do not use the example as a Shopify response parser.

### 2. Establish a supported source-level filter

Inspect the actual Shopify reporting schema, API version, and available permissions before writing a query. `lib/shopify-sales.js` currently hardcodes API version `2024-10`; do not assume a new field or filter is supported by that endpoint.

Preferred approach: if the available reporting API supports the exact discount-code and order-tag predicate, apply the same eligibility policy to all three Shopify report queries. Verify tag-substring behavior, null semantics, date scope, and customer-count semantics against a sample of individual orders. Do not invent ShopifyQL field names or syntax.

Otherwise, introduce an order-level ingestion path with order IDs, timestamps, discount codes, tags, stable customer identifiers, and the financial/refund data needed for equivalent reports. Handle pagination completely, deduplicate by order ID, and preserve currency, sales recognition, refund dates, and timezone behavior. Do not replace native Total Sales with a naive sum of order totals; reconcile each report component first.

If metadata is missing, expose an incomplete-adjustment status and preserve the last validated snapshot rather than publishing partially filtered data as corrected.

### 3. Rebuild all dependent Shopify aggregates consistently

- Recalculate orders, gross sales, discounts, returns, net sales, shipping, duties, fees, taxes, and total sales from the same eligible population and established report semantics.
- Recalculate AOV as eligible net sales / eligible orders. Recalculate blended MER as eligible total sales / unchanged total advertising spend. A free order may change order counts and AOV without changing total sales or MER; measure the actual effect.
- Recalculate customer counts using distinct customer identities and a documented acquisition definition. Do not subtract the excluded order count from customer counts.
- For an adjusted “first eligible purchase” definition, inspect sufficient customer history beyond the 90-day window. A later valid purchase may become the first eligible purchase; an already-existing customer must not become newly acquired merely because earlier history was not fetched.
- If retaining Shopify's native new/returning definition instead, document and verify how filtering affects it. Do not silently mix native and adjusted acquisition definitions across CAC, cohorts, and customer totals.
- Trace the separate cohort source before claiming retention or LTV is corrected. Rebuild affected cohorts if supported, or disclose that those views still use unadjusted cohort data.
- Preserve existing sheet headers, column ordering, date formats, and zero-versus-missing behavior. A successfully processed day with all orders excluded should remain an explicit zero day; a failed fetch is not zero.
- Preserve the current treatment of undefined ratios and incomplete reporting periods; do not create misleading zero values.

### 4. Keep advertising attribution separate

Do not subtract 2,695 from Meta/Google purchases, change ad spend, or proportionally reduce attributed revenue. A direct collection-page visit does not establish whether a platform attributed the purchase to an earlier interaction.

Leave platform metrics as reported unless a separate order-to-attribution reconciliation supports a correction. Explain in dashboard copy that Shopify-derived figures exclude the incident orders while platform-attributed figures retain their own reporting basis. Review campaign recommendations separately if their inputs prove affected.

### 5. Make results auditable and repeatable

Start with a read-only dry run. Produce an internal audit with order IDs, rule version, exclusion reasons, unresolved counts, retained subscription matches, reporting interval, and before/after aggregate differences. Avoid customer names, emails, and access tokens in logs.

Compare the candidate count to 2,695 and explain differences, such as subscription exceptions, scope, incomplete history, or later order changes. Include financial deltas; the count alone is insufficient validation.

The conversation suggests tagging orders as one possible mechanism. Reporting classification does not require a Shopify write. If tagging is later selected, add a dedicated incident tag without replacing existing tags, and keep tagging separate from the report predicate. Do not delete, cancel, refund, or alter order values as part of this reporting correction.

Prepare all corrected Shopify outputs before publishing. The current sync writes the three tabs independently, so design a shared generation marker or staging process to prevent readers from combining corrected and uncorrected snapshots. On failure, retain a coherent prior snapshot and expose stale/incomplete status.

Rebuild rather than repeatedly subtracting deltas so reruns are idempotent. Refresh the current 90-day window and any older affected periods needed by the selected scope. Keep an unadjusted baseline and a way to disable the policy and regenerate reports.

## Verification and acceptance criteria

Add meaningful tests when implementing this change:

- Predicate tests: exact code, case and whitespace, multiple codes, subscription substring, unrelated codes, confirmed empty tags, and missing/malformed metadata.
- Scope tests: configured boundaries, store timezone, and historical uses outside an incident-only interval.
- Aggregation tests: mixed eligible/excluded orders, retained subscription orders, a day with all orders excluded, refunds, and repeated syncs.
- Customer tests: repeated excluded orders by one customer, an excluded first order followed by a valid purchase, and an existing customer with history outside the reporting window.
- Integration tests: consistent policy across the three Shopify datasets, incomplete pagination/metadata, partial publication failure, and unchanged advertising inputs.
- Dashboard tests: adjusted AOV/MER/CAC, zero denominators, missing data, and clear reporting-basis disclosure.

Extend relevant suites such as `test/shopify-sales.test.js`, `test/sync-shopify.test.js`, `test/transform/shopify-sales-to-sheet-rows.test.js`, `test/transform/daily-aov.test.js`, `test/transform/daily-roas.test.js`, `test/transform/monthly-cac.test.js`, and dashboard tests. Run `npm test` after implementation.

The work is ready for activation when the rule interpretation, scope, and customer definition are resolved; the source supports the predicate; the dry-run differences reconcile; subscription exceptions remain included; dependent datasets are consistent; and repeated syncs produce identical results. Document any remaining unadjusted cohort or platform views explicitly.

## Implementation handoff

Implement the agreed `tstrial` exclusion upstream of Shopify aggregation, using one shared policy and preserving subscription-tagged orders under the proposed interpretation. Begin with a dry-run audit, then rebuild affected Shopify reporting datasets and their dependent metrics. Preserve report schemas and advertising spend, verify customer-count and refund semantics, and add the tests above. Resolve the screenshot's rule/date ambiguity before activating a production filter. This Markdown file is the requested deliverable; application code and production data have not been changed.
