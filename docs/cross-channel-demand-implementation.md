# Cross-Channel Demand — implementation guidelines

Date: 11 December 2026  
Status: Proposed implementation; no deployment authorized by this document.

## Objective

Create one reporting page for Amazon and Shopify demand, advertising spend,
promotions, category performance and blended efficiency. Add exploratory halo
analysis and human-reviewed bid signals after the required data and rules have
been validated.

Correlation does not establish that Meta caused Amazon sales or that customers
switched channels. The page must distinguish observed relationships from proven
incremental effects.

## 1. Data readiness

| Data | Current position | Required work |
| --- | --- | --- |
| Amazon account spend and sales | Existing SC/VC reporting integration | Verify daily history, revenue definitions and completeness |
| Amazon category sales | Current category view is a historical HTML snapshot | Connect daily ASIN sales and an approved ASIN/category mapping |
| Amazon branded search | Not connected | Obtain daily Search Term Reports (STR) and weekly Search Query Performance (SQP) data |
| Meta and Google spend | Connected through Windsor; current sync covers 90 days | Obtain available historical data and archive future daily results |
| Campaign/category mapping | Not implemented | Vishwa supplies campaign IDs, categories and funnel stages |
| Shopify category sales | Live through Shopify API | Preserve daily history and review product mappings |
| Promotions | Not connected | Create a shared calendar with a named owner |
| Subscription CPA | Definition and subscription source unresolved | Agree the conversion denominator and attribution basis |
| Cross-channel prices | Not connected | Supply comparable-product mapping and timestamped prices |

Do not promise a complete 12-month backfill until source coverage is verified.
Amazon reporting lookback limits vary. Its documented search-term report window
is 65 days; that is not a universal retention guarantee for every Ads API report.
Older periods may require connector archives or saved exports.

Source: [Amazon search-term reporting](https://advertising.amazon.com/help/G3HEFZYWZF84NPS9).

## 2. Delivery stages

### Stage 1 — reporting foundation

- Spend/sales timeline with daily and weekly aggregation.
- Category comparison and promo markers.
- Blended efficiency, subject to compatible revenue definitions and coverage.
- Source freshness, coverage and mapping status.
- Downloadable normalized data for analyst review.

This stage can use the verified overlapping period; it does not need to wait for
12 months of history.

### Stage 2 — exploratory halo analysis

- Prepare historical datasets for Ronnalie and Kristoffer.
- Add daily lag analysis and separate weekly SQP analysis.
- Assess confounders, stability and holdout-period performance.
- Clearly state that associations are not causal estimates.

### Stage 3 — action signals

- Implement only approved rules and thresholds.
- Start with human-review prompts, not automatic bid or budget changes.
- Suppress signals when required evidence is stale, missing or inadequate.

## 3. Metric definitions

```text
Total ad spend =
  Amazon SC ad spend
  + Amazon VC ad spend
  + Meta spend
  + Google spend

Blended advertising-to-sales ratio =
  Total ad spend / (Amazon sales + Shopify sales)

Amazon TACoS =
  Amazon ad spend / Amazon sales

Meta BOF ROAS =
  Meta-attributed BOF purchase revenue / Meta BOF spend
```

### Calculation rules

- Calculate ratios from summed numerators and denominators, not averages of
  daily ratios.
- Display a dash when the denominator is zero or required data is missing.
- Do not add advertising-attributed sales to Amazon retail sales; they overlap.
- Do not add an existing Amazon combined total to SC and VC totals.
- Define whether “Shopify BOF ROAS” means Meta BOF alone or Meta plus Google and
  label it accordingly. Do not sum overlapping attributed revenue across ad
  platforms without an agreed deduplication basis.
- Define Subs CPA before implementing it. New subscriptions and First Recurring
  Purchases (FRP) are different outcomes. The existing Meta-attributed FRP count
  must not silently become a subscription-acquisition denominator.

### Revenue comparability

The supplied Amazon category snapshot mixes SC sales with VC shipped COGS and
switches VC basis during BFCM. It is unsuitable as an unlabeled cross-channel
sales denominator.

Preserve ordered revenue, shipped revenue and shipped COGS as separate measures.
Approve the comparison basis, tax/shipping treatment and returns treatment before
enabling blended metrics. Do not silently substitute whichever metric is present.

Amazon documents separate vendor sales measures and source-specific reporting
periods/timezones: [Amazon analytics reports](https://developer-docs.amazon/sp-api/docs/report-type-values-analytics).

## 4. Shared mappings

Use these category labels consistently:

```text
Instant
Coffee Bags
Beans
Ground
Concentrate
Starter Packs
Other / Unmapped
```

Starter Packs are a separate Shopify category. Products without a defensible
mapping remain visible under Other / Unmapped.

### Product mapping

```text
platform, account_id, product_id, variant_id, asin, sku,
category, comparable_product_group, valid_from, valid_to,
approval_status, owner
```

Use stable platform IDs as keys; product titles are labels or reviewed fallback
evidence, not primary identifiers.

### Campaign mapping

```text
platform, account_id, campaign_id, ad_group_id,
category, funnel_stage, allocation_weight,
valid_from, valid_to, approval_status, owner
```

For mixed-category campaigns, use approved allocation weights totaling 100%, or
keep spend in Mixed / Unmapped. Never allocate spend using observed sales shares;
that would distort the relationship under analysis.

Version mappings so subsequent changes do not silently reclassify history.

## 5. Shared promo calendar and price data

Recommended calendar columns:

```text
event_id, start_at, end_at, timezone, channel, event_type,
title, category, product_ids, campaign_ids, status, owner, source_url
```

Support Amazon deals/vouchers, Shopify offers, Klaviyo sends and creative
launches. Distinguish planned, completed and cancelled events. Preserve stable
event IDs during updates.

Price-gap alerts require timestamped prices and equivalent pack sizes,
quantities, subscription discounts, voucher eligibility, shipping and tax
treatment. Matching titles alone is insufficient.

## 6. Halo analysis

For daily STR data, calculate:

```text
correlation(spend on day t, branded demand on day t + lag)
lag = 0 through 7 days
```

Requirements:

- Show every lag, not just the strongest result.
- Show sample size, reporting period, coverage and missing days.
- Keep branded impressions, clicks and attributed sales as separate outcomes.
- Use an approved brand-query dictionary, including reviewed spelling variants.
- Keep paid STR activity distinct from broader SQP search demand.
- Analyse weekly SQP at weekly resolution. Never repeat a weekly figure across
  seven daily observations.
- Deduplicate query volume repeated across ASIN-level SQP rows using the report's
  actual query/marketplace/period grain.
- Check seasonality, day-of-week effects, promotions, Amazon spend, prices and
  stock availability.
- Validate promising relationships on a separate period; account for testing
  multiple lags and serial correlation before reporting statistical confidence.
- Define minimum sample/coverage requirements with the analysts before release.
- Show “Insufficient evidence” when coverage or variation is inadequate.

A lift or cannibalisation claim needs stronger evidence, such as a controlled
experiment. The page must not make either claim from a correlation alone.

## 7. Reporting pipeline

Do not fetch a year of advertising reports during a page request.

Use scheduled ingestion into durable storage with:

- Raw source snapshots and normalized reporting tables.
- Idempotent upserts keyed to each report's actual grain.
- Separate facts for campaign spend, product sales, search terms, SQP and events.
- Source timestamps, currencies, reporting timezones and attribution settings.
- Rolling refreshes for delayed conversions and revised sales.
- Explicit missing-data states; zero only when the source confirms zero activity.
- Account filtering, pagination, bounded retries and explicit partial-fetch failures.

Aggregate each fact table to the requested date/category grain before joining.
Joining campaign rows directly to product rows can multiply both spend and sales.

Preserve source date boundaries. A daily aggregate cannot be accurately shifted
to another timezone without the underlying timestamp-level data. Align weekly
datasets to documented source period boundaries, and mark partial weeks.

Keep credentials server-side. Do not use the Vercel local filesystem as persistent
storage. Reuse the existing storage approach for an initial pilot only after
documenting its capacity and retention limits.

## 8. Coding-agent instruction

Copy the following instruction into the implementation task:

```text
Implement a new “Cross-Channel Demand” page in the existing TrueStart dashboard
according to docs/cross-channel-demand-implementation.md.

Work locally first. Do not deploy or modify advertising bids, budgets or campaigns.
Inspect current repository instructions and preserve unrelated changes.

Reuse existing components where appropriate:
- lib/reporting-range.js: date validation and range handling
- lib/amazon.js: current Amazon source adapter
- lib/shopify-categories.js: Shopify category definitions
- lib/windsor.js: account-filtered Meta/Google access
- lib/meta-littledata.js: existing Littledata field definitions
- lib/template.html and public/dashboard-ui.js: navigation

Do not use public/amazon-category.html as live or daily source data.
It is a fixed historical snapshot.

Before implementing source adapters:
1. Produce a source/coverage inventory.
2. Inspect representative source responses.
3. Confirm metric definitions, reporting timezones, currency, attribution
   settings and historical availability.
4. Identify missing credentials, mappings and datasets explicitly.
5. Keep unsupported panels unavailable; never fabricate figures.

Suggested modules:
- lib/cross-channel/sources/
- lib/cross-channel/normalize.js
- lib/cross-channel/mappings.js
- lib/cross-channel/coverage.js
- lib/cross-channel/aggregate.js
- lib/cross-channel/metrics.js
- lib/cross-channel/halo.js
- lib/cross-channel/signals.js
- api/cross-channel.js
- public/cross-channel.js
- test/cross-channel/

Use durable storage for historical facts. Follow the existing storage approach
for an initial pilot, but document capacity and retention limits. Do not use the
Vercel local filesystem as persistent storage.

Implement Stage 1:
- Lazy-loaded navigation entry and API endpoint.
- Global dashboard date filters plus daily/weekly aggregation.
- Toggleable spend and sales series with clearly labelled scales.
- Promo markers with event details.
- Category comparison with mapping coverage.
- Blended efficiency only when coverage and revenue definitions permit it.
- Source freshness, partial-period and missing-data indicators.
- Downloadable normalized data for analyst review.
- Register routes/assets in the local dev server and deployment configuration
  where necessary.

Keep different source reporting days explicit. Do not relabel a daily aggregate
into another timezone without underlying timestamp data. Align weekly datasets
to documented source period boundaries.

Implement Stage 2 only with verified search data:
- Daily STR lag correlations for lags 0–7.
- Separate weekly SQP analysis.
- Analyst-approved coverage and sample-size checks.
- Constant-series and missing-data handling.
- Correct query-volume deduplication across ASIN reports.
- Visible correlation-not-causation wording.
- No automatic recommendation derived from the strongest correlation.

Implement Stage 3 only after written agreement on rules:
- Versioned rules with thresholds, owners and effective dates.
- Human-review action cards with supporting evidence and expiry.
- Suppress signals when required data is stale or incomplete.
- No advertising write operations.

Tests must cover:
- No duplicated spend from joins or overlapping Amazon totals.
- Reconciliation to source totals.
- Account isolation and pagination/partial-response handling.
- Unmapped and mixed-category handling.
- Effective-dated mappings and allocation weights.
- Missing versus zero values.
- Returns, zero denominators and ratios calculated from totals.
- Weekly boundaries and partial periods.
- Correct lag direction, constant series and SQP deduplication.
- Source failures, retry behaviour and credential isolation.

Verify desktop/mobile rendering and existing dashboard regressions.
Provide the implementation, test results, source limitations and a local preview.
Stop before production deployment.
```

## 9. Inputs needed to start

- **Ronnalie / Kristoffer:** Amazon sample exports, source permissions, verified
  historical coverage and agreement on revenue definitions.
- **Vishwa:** Meta/Google campaign-to-category and funnel-stage mapping.
- **Team:** named owner and shared sheet for the promo calendar.
- **Analysts:** approved halo-analysis criteria and, later, evidence-backed action
  rules and thresholds.
- **Subscription reporting owner:** agreed Subs CPA definition and source.

Build the first release around verified data availability rather than assuming
all proposed sources are already connected.
