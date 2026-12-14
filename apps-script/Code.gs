/**
 * TrueStart Coffee daily dashboard + Slack digest.
 *
 * Entry points:
 *   doGet(e)      — serves the HTML dashboard (web app deployment)
 *   postDaily()   — daily 2 AM Slack post (time-driven trigger)
 *
 * Data source: MTD Performance sheet, tabs:
 *   "TrueStart Coffee UK"  (SC)
 *   "TS Coffee UK VC"      (VC)
 *   "TS Coffee Combined"
 *
 * Tab layout (confirmed via screenshots, May 2026):
 *   Rows 1–4: month summary block — IGNORED by automation
 *   Row 5:    header row (DATE, AD SPEND, AD SALES, ACOS, TOTAL SALES, Total ACoS,
 *             Clicks, Orders, CPC, CR, AOV, Audit Goal, Total Order Items)
 *   Row 6+:   daily rows starting 2022-01-01, forward
 *
 * MTD logic:
 *   - "Latest day" = max(date) where date ≤ today, in current month
 *   - MTD-current = sum of rows from day 1 of current month → latest day
 *   - MTD-prior   = sum of rows from day 1 of last month → same day-of-month
 *                   (apples-to-apples; not full last month)
 *
 * EOM projection = MTD + (avg of last 7 days × remaining days in month)
 */

// ---- Configuration ----
const CONFIG = {
  SPREADSHEET_ID: PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID'),
  FORECAST_SPREADSHEET_ID: PropertiesService.getScriptProperties().getProperty('FORECAST_SPREADSHEET_ID'),
  SUMMARY_SPREADSHEET_ID: PropertiesService.getScriptProperties().getProperty('SUMMARY_SPREADSHEET_ID'),
  SLACK_WEBHOOK_URL: PropertiesService.getScriptProperties().getProperty('SLACK_WEBHOOK_URL'),
  TABS: {
    sc: 'TrueStart Coffee UK',
    vc: 'TS Coffee UK VC',
    combined: 'TS Coffee Combined',
  },
  // Canonical forecast = the fixed "20% TACoS" target view (£2.2M annual), column E.
  // NOT the "Live Forecast" tab, which revises past months toward actuals.
  FORECAST_TAB: 'STATIC | 20% TACoS View',
  FORECAST_TAB_CONTAINS: '20% TACoS',  // tolerant fallback if the exact tab name drifts
  FORECAST_HEADER_ROW: 2,            // headers on row 2: Month, Spend, PPC Sales, ACoS, Combined Total Sales, ...
  FORECAST_DATA_FIRST_ROW: 3,        // Jan = row 3, Feb = row 4, ..., Dec = row 14
  FORECAST_NUM_COLS: 8,              // A–H
  FORECAST_COL: { MONTH: 0, COMBINED_TOTAL_SALES: 4 },  // A and E (Combined Total Sales)
  PL_SPREADSHEET_ID: PropertiesService.getScriptProperties().getProperty('PL_SPREADSHEET_ID'),
  PL_TAB: 'P&L - Breakdown',
  PL_HEADER_ROW: 2,          // row 2 holds month dates across columns (col C onward); "LTM" string ignored
  PL_LABEL_COL: 2,           // column B holds the line-item labels
  PL_FIRST_MONTH_COL: 3,     // column C = first month (Jan 2020)
  PL_NUM_ROWS: 101,          // read rows 1..101 (covers EBITDA row 100/101)
  PL_NUM_COLS: 80,           // read columns A..CB (headroom past LTM at BZ=78)
  // Metric map. The reader locates each metric BY its `label` in column B, so it
  // follows rows if finance inserts/moves them. The `row` numbers are the last
  // known positions — informational only (used in debug output), not for reads.
  //   display:  name shown in the Profitability table
  //   label:    exact text to match in column B (the lookup key)
  //   required: if true, the section can't render without it (Gross Revenue is the
  //             % denominator). Optional metrics that are absent are simply dropped
  //             from the table, with a note — so removing an optional metric doesn't blank the section.
  // Iteration order below is the display order of the cascade.
  PL_ROWS: {
    grossRevenue: { row: 6,   display: 'Gross Revenue', label: 'Gross Revenue', required: true },
    netRevenue:   { row: 13,  display: 'Net Revenue',   label: 'Net Revenue',   required: false },
    cm1:          { row: 18,  display: 'CM1',           label: 'CM1',           required: false },
    cm2:          { row: 73,  display: 'CM2',           label: 'CM2',           required: false },
    cm3:          { row: 82,  display: 'CM3',           label: 'CM3',           required: false },
    ebitda:       { row: 100, display: 'EBITDA / SDE',  label: 'EBITDA / SDE',  required: false },
  },
  SUMMARY_TAB: 'Summary',
  SUMMARY_HEADER_ROW: 27,            // row 27 has "Month", monthly headers, "Total", "Target"
  SUMMARY_STV_SPEND_LABEL: 'STV Spend',
  SUMMARY_STV_SALES_LABEL: 'STV PPC Sales',
  SUMMARY_SCAN_LAST_ROW: 50,         // scan first 50 rows to find STV labels — fast and safe
  DATA_FIRST_ROW: 6,                 // rows 1–4 are summary block, row 5 is header
  NUM_COLS: 13,                      // A–M
  CACHE_TTL_SECONDS: 600,
  REPORT_TZ: 'Europe/London',
  CURRENCY: '£',
};

const COL = {
  DATE: 0, AD_SPEND: 1, AD_SALES: 2, ACOS: 3, TOTAL_SALES: 4, TOTAL_ACOS: 5,
  CLICKS: 6, ORDERS: 7, CPC: 8, CR: 9, AOV: 10, AUDIT_GOAL: 11, TOTAL_ORDER_ITEMS: 12,
};

// ===========================================================================
// WEB APP: doGet
// ===========================================================================
function doGet(e) {
  try {
    console.log('doGet: received params = ' + JSON.stringify((e && e.parameter) || {}));
    const viewParams = parseViewParams_(e);
    console.log('doGet: parsed viewParams.mode = ' + viewParams.mode);
    const view = getDashboardView_({ viewParams: viewParams });
    console.log('doGet: built view OK; mode=' + view.mode + ' headlineTitle=' + view.headlineTitle);
    const template = HtmlService.createTemplateFromFile('Dashboard');
    template.v = view;
    const tz = CONFIG.REPORT_TZ;
    template.params = {
      mode: viewParams.mode,
      rangeStartIso: viewParams.rangeStart ? Utilities.formatDate(viewParams.rangeStart, tz, 'yyyy-MM-dd') : '',
      rangeEndIso: viewParams.rangeEnd ? Utilities.formatDate(viewParams.rangeEnd, tz, 'yyyy-MM-dd') : '',
      monthIso: (viewParams.month && viewParams.year) ? (viewParams.year + '-' + String(viewParams.month).padStart(2, '0')) : '',
      webAppUrl: ScriptApp.getService().getUrl() || '',
    };
    console.log('doGet: template params = ' + JSON.stringify(template.params));
    const output = template.evaluate();
    console.log('doGet: template evaluated OK');
    return output
      .setTitle('TrueStart Coffee — Daily Performance')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (err) {
    console.error('doGet failed: ' + err.message + '\n' + err.stack);
    return HtmlService.createHtmlOutput(
      '<h2>Dashboard error</h2><pre>' + escapeHtml_(err.message) + '\n\n' + escapeHtml_(err.stack || '') + '</pre>'
    );
  }
}

/**
 * Parse URL parameters into a normalized viewParams object.
 *   mode=mtd                                  → default (uses latest data day)
 *   mode=ytd                                  → year-to-date (Jan 1 → latest data day)
 *   mode=range&start=YYYY-MM-DD&end=YYYY-MM-DD → date range
 *   mode=month&month=YYYY-MM                   → entire month (or MTD if current)
 * Invalid params silently fall back to MTD mode.
 */
function parseViewParams_(e) {
  const p = (e && e.parameter) || {};
  const mode = (p.mode || 'mtd').toLowerCase();
  const params = { mode: 'mtd', rangeStart: null, rangeEnd: null, month: null, year: null };

  if (mode === 'ytd') {
    params.mode = 'ytd';
  } else if (mode === 'range' && p.start && p.end) {
    const s = parseIsoDate_(p.start);
    const en = parseIsoDate_(p.end);
    if (s && en && s <= en) { params.mode = 'range'; params.rangeStart = s; params.rangeEnd = en; }
  } else if (mode === 'month' && p.month) {
    const m = p.month.match(/^(\d{4})-(\d{1,2})$/);
    if (m) {
      const y = parseInt(m[1], 10);
      const mo = parseInt(m[2], 10);
      if (mo >= 1 && mo <= 12) { params.mode = 'month'; params.month = mo; params.year = y; }
    }
  }
  return params;
}

function parseIsoDate_(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return new Date(y, mo - 1, d, 12, 0, 0);
}

// ===========================================================================
// SLACK: daily post
// ===========================================================================
function postDaily() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) {
    console.log('Another postDaily is running. Exiting.');
    return;
  }
  try {
    if (!CONFIG.SLACK_WEBHOOK_URL) {
      throw new Error('Missing Script Property: SLACK_WEBHOOK_URL');
    }

    const today = Utilities.formatDate(new Date(), CONFIG.REPORT_TZ, 'yyyy-MM-dd');
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(`slack-sent:${today}`)) {
      console.log(`Already posted ${today}. Skipping.`);
      return;
    }

    const view = getDashboardView_({ skipCache: true });
    const message = buildSlackMessage_(view);

    const resp = UrlFetchApp.fetch(CONFIG.SLACK_WEBHOOK_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(message),
      muteHttpExceptions: true,
    });
    const code = resp.getResponseCode();
    if (code < 200 || code >= 300) {
      throw new Error(`Slack returned ${code}: ${resp.getContentText()}`);
    }

    props.setProperty(`slack-sent:${today}`, '1');
    console.log(`Posted ${today} digest to Slack.`);
  } catch (err) {
    console.error(`postDaily failed: ${err.message}\n${err.stack}`);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

// ===========================================================================
// VIEW BUILDER
// ===========================================================================
function getDashboardView_(opts) {
  opts = opts || {};
  const viewParams = opts.viewParams || { mode: 'mtd', rangeStart: null, rangeEnd: null, month: null, year: null };
  const cache = CacheService.getScriptCache();
  // Cache key includes mode params so different views cache separately
  const cacheKey = 'ts-view-v18:' + JSON.stringify(viewParams);

  if (!opts.skipCache) {
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
  }

  if (!CONFIG.SPREADSHEET_ID) {
    throw new Error('Missing Script Property: SPREADSHEET_ID');
  }
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const today = todayInReportTz_();

  // Pass 1: read each tab and find each one's latest day with total sales data.
  const scRows = readTabRows_(ss, CONFIG.TABS.sc, 'SC', today);
  const vcRows = readTabRows_(ss, CONFIG.TABS.vc, 'VC', today);
  const combinedRows = readTabRows_(ss, CONFIG.TABS.combined, 'Combined', today);

  // Global "latest data day" = earliest of the three tabs' latest-with-sales day.
  const latestDataDate = pickGlobalCutoff_([scRows, vcRows, combinedRows]);

  // Resolve viewParams into a concrete "view spec" — what dates/months we render.
  const spec = resolveViewSpec_(viewParams, latestDataDate);

  // Pass 2: summarize each tab using the spec (mode-aware).
  const sc = summarizeRowsForSpec_(scRows, spec);
  const vc = summarizeRowsForSpec_(vcRows, spec);
  const combined = summarizeRowsForSpec_(combinedRows, spec);

  const anchor = pickAnchor_(combined, sc, vc);

  // Forecast + STV use the anchor month (or spec.referenceMonth/year for past-month modes).
  const refMonth = spec.referenceMonth || combined.latestMonth || sc.latestMonth || vc.latestMonth || 0;
  const refYear = spec.referenceYear || combined.latestYear || sc.latestYear || vc.latestYear || 0;
  const forecast = refMonth ? readForecast_(refMonth, refYear) : { error: 'No cutoff', monthlyForecast: 0, ytdForecast: 0 };
  const stvData = refYear ? readStv_(refYear) : { error: 'No cutoff', year: 0, quarters: {} };
  const stv = summarizeStvForSpec_(stvData, spec);

  // Profitability — monthly P&L sheet, aggregated across whichever calendar months
  // the selected window touches (whole-month basis).
  const plData = readPLMonthly_();
  const plSection = summarizePLForSpec_(plData, spec);

  const view = {
    generatedAt: Utilities.formatDate(new Date(), CONFIG.REPORT_TZ, "MMM d, yyyy 'at' HH:mm 'BST'"),
    mode: spec.mode,
    headlineTitle: spec.headlineTitle,
    reportingDate: anchor.latestDateStr || spec.headlineSubtitle || '—',
    headlineSubtitle: spec.headlineSubtitle,
    daysElapsed: anchor.daysElapsed || 0,
    daysInMonth: anchor.daysInMonth || 0,
    daysRemaining: Math.max(0, (anchor.daysInMonth || 0) - (anchor.daysElapsed || 0)),
    // spec used by template only checks booleans — strip Date objects to keep view JSON-safe
    spec: {
      mode: spec.mode,
      isPastMonth: spec.isPastMonth,
      isRange: spec.isRange,
      isYtd: spec.isYtd,
    },
    combined: formatSummaryForSpec_(combined, spec),
    sc: formatSummaryForSpec_(sc, spec),
    vc: formatSummaryForSpec_(vc, spec),
    chart: buildChartData_(sc, vc, combined, spec),
    forecastTiles: formatForecastTilesForSpec_(combined, forecast, spec),
    stvTiles: formatStvTilesForSpec_(stv, spec),
    profitability: formatProfitabilitySection_(plSection),
    latestDataDateStr: latestDataDate ? Utilities.formatDate(latestDataDate, CONFIG.REPORT_TZ, 'MMM d, yyyy') : '—',
    latestDataDateIso: latestDataDate ? Utilities.formatDate(latestDataDate, CONFIG.REPORT_TZ, 'yyyy-MM-dd') : '',
    // Cumulative YoY chart (Combined only). Always full-year current-vs-prior,
    // independent of the selected view window.
    yoy: buildYoySeries_(combinedRows.rows, today, latestDataDate),
  };

  cache.put(cacheKey, JSON.stringify(view), CONFIG.CACHE_TTL_SECONDS);
  return view;
}

/**
 * Resolve viewParams + latestDataDate into a concrete render spec.
 * Returns:
 *   mode: 'mtd' | 'ytd' | 'range' | 'month'
 *   anchorDate: the "as-of" date for MTD-style aggregations
 *   rangeStart / rangeEnd: Date objects for range mode (also set for mtd/ytd/month for unified logic)
 *   referenceMonth / referenceYear: which month forecast and STV should read
 *   isPastMonth: true if the entire window is fully in a past month (no projection)
 *   isRange: true for range mode
 *   isYtd: true for year-to-date mode
 *   headlineTitle / headlineSubtitle: text shown in the dashboard header
 */
function resolveViewSpec_(viewParams, latestDataDate) {
  const tz = CONFIG.REPORT_TZ;
  const today = todayInReportTz_();
  const cap = latestDataDate || today;  // never look past available data

  if (viewParams.mode === 'ytd') {
    const d = cap;
    const m = parseInt(Utilities.formatDate(d, tz, 'M'), 10);
    const y = parseInt(Utilities.formatDate(d, tz, 'yyyy'), 10);
    const startOfYear = new Date(y, 0, 1, 12, 0, 0);
    return {
      mode: 'ytd', anchorDate: d, rangeStart: startOfYear, rangeEnd: d,
      referenceMonth: m, referenceYear: y, isPastMonth: false, isRange: false, isYtd: true,
      headlineTitle: 'Year to date ' + y,
      headlineSubtitle: 'Jan 1 → ' + Utilities.formatDate(d, tz, 'MMM d, yyyy'),
      monthEndDate: null,  // YTD does not project an end-of-month
    };
  }

  if (viewParams.mode === 'range' && viewParams.rangeStart && viewParams.rangeEnd) {
    const s = viewParams.rangeStart;
    const en = viewParams.rangeEnd <= cap ? viewParams.rangeEnd : cap;
    const m = parseInt(Utilities.formatDate(en, tz, 'M'), 10);
    const y = parseInt(Utilities.formatDate(en, tz, 'yyyy'), 10);
    return {
      mode: 'range', anchorDate: en, rangeStart: s, rangeEnd: en,
      referenceMonth: m, referenceYear: y, isPastMonth: false, isRange: true, isYtd: false,
      headlineTitle: Utilities.formatDate(s, tz, 'MMM d, yyyy') + ' – ' + Utilities.formatDate(en, tz, 'MMM d, yyyy'),
      headlineSubtitle: 'Date range',
    };
  }

  if (viewParams.mode === 'month' && viewParams.month) {
    const m = viewParams.month;
    const y = viewParams.year;
    const startOfMonth = new Date(y, m - 1, 1, 12, 0, 0);
    const endOfMonth = new Date(y, m, 0, 12, 0, 0);
    const isPastMonth = endOfMonth < firstDayOfMonth_(latestDataDate || today);
    // For current month, anchor at latest data day; for past months, anchor at end of month
    let anchor;
    if (isPastMonth) {
      anchor = endOfMonth;
    } else {
      anchor = (cap >= startOfMonth && cap <= endOfMonth) ? cap : endOfMonth;
    }
    return {
      mode: 'month', anchorDate: anchor, rangeStart: startOfMonth, rangeEnd: anchor,
      referenceMonth: m, referenceYear: y, isPastMonth: isPastMonth, isRange: false, isYtd: false,
      headlineTitle: Utilities.formatDate(startOfMonth, tz, 'MMMM yyyy'),
      headlineSubtitle: isPastMonth ? 'Full month (final)' : 'Month-to-date',
      monthEndDate: endOfMonth,
    };
  }

  // Default: MTD mode
  const d = latestDataDate || today;
  const m = parseInt(Utilities.formatDate(d, tz, 'M'), 10);
  const y = parseInt(Utilities.formatDate(d, tz, 'yyyy'), 10);
  const startOfMonth = new Date(y, m - 1, 1, 12, 0, 0);
  const monthEnd = new Date(y, m, 0, 12, 0, 0);
  return {
    mode: 'mtd', anchorDate: d, rangeStart: startOfMonth, rangeEnd: d,
    referenceMonth: m, referenceYear: y, isPastMonth: false, isRange: false, isYtd: false,
    headlineTitle: null, headlineSubtitle: null,
    monthEndDate: monthEnd,
  };
}

function firstDayOfMonth_(d) {
  const tz = CONFIG.REPORT_TZ;
  const m = parseInt(Utilities.formatDate(d, tz, 'M'), 10);
  const y = parseInt(Utilities.formatDate(d, tz, 'yyyy'), 10);
  return new Date(y, m - 1, 1, 12, 0, 0);
}

function pickAnchor_(combined, sc, vc) {
  if (!combined.error && combined.latestDateStr) return combined;
  if (!sc.error && sc.latestDateStr) return sc;
  if (!vc.error && vc.latestDateStr) return vc;
  return combined;
}

/**
 * Take the min of each tab's latest-with-total-sales date. If any tab has no
 * data at all, returns null and downstream summaries will be empty.
 */
function pickGlobalCutoff_(tabRowsList) {
  const latests = tabRowsList
    .map(tr => tr.latestWithSalesDate)
    .filter(d => d instanceof Date && !isNaN(d));
  if (latests.length === 0) return null;
  return new Date(Math.min.apply(null, latests.map(d => d.getTime())));
}

/**
 * Pass 1: Read a tab's daily rows, parse them, and find this tab's latest
 * date with actual total sales. Returns the row set + that latest date so
 * the caller can compute a global cutoff across all three tabs.
 *
 * PERFORMANCE: parsed rows are cached per-tab in CacheService for 1 hour.
 * This makes subsequent date-selector changes near-instant since they don't
 * re-fetch from the spreadsheet. The cache key includes the tab name + today's
 * date string, so it naturally expires once a day even without the TTL.
 */
function readTabRows_(ss, tabName, label, today) {
  const cache = CacheService.getScriptCache();
  const todayStr = Utilities.formatDate(today, CONFIG.REPORT_TZ, 'yyyy-MM-dd');
  // v2: compact array-based row cache (v1 used objects, exceeded 100KB limit for large tabs)
  const cacheKey = 'ts-rows-v2:' + tabName + ':' + todayStr;

  // Try cache first
  const cached = cache.get(cacheKey);
  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      const rows = expandCompactRows_(parsed);
      const latestWithSalesDate = parsed.lws ? parseShortIso_(parsed.lws) : null;
      return { label: label, error: null, rows: rows, latestWithSalesDate: latestWithSalesDate };
    } catch (err) {
      // Cache corrupted — fall through to sheet read
      console.warn('Cache parse failed for ' + tabName + ', re-reading sheet');
    }
  }

  const sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    return { label: label, error: `Tab "${tabName}" not found`, rows: [], latestWithSalesDate: null };
  }
  const lastRow = sheet.getLastRow();
  if (lastRow < CONFIG.DATA_FIRST_ROW) {
    return { label: label, error: `Tab "${tabName}" has no data rows`, rows: [], latestWithSalesDate: null };
  }

  // OPTIMIZATION: don't read the entire 4-year history. We only need data
  // from Jan 1 of (current year - 1) onward. That's enough for any view
  // mode (range, ytd, month, MTD) since the dashboard compares against
  // last month, prior periods, or the same period last year — not multi-year ranges.
  const currentYear = parseInt(Utilities.formatDate(today, CONFIG.REPORT_TZ, 'yyyy'), 10);

  // Approximate row offset: rows start 2022-01-01. Day count from 2022-01-01
  // to Jan 1 of (currentYear - 1) gives us the row offset to skip.
  const epochStart = new Date(2022, 0, 1, 12, 0, 0);
  const targetStart = new Date(currentYear - 1, 0, 1, 12, 0, 0);
  const daysToSkip = Math.max(0, Math.floor((targetStart.getTime() - epochStart.getTime()) / (24 * 3600 * 1000)));
  const startRow = CONFIG.DATA_FIRST_ROW + daysToSkip;
  const numRows = Math.max(0, lastRow - startRow + 1);

  if (numRows === 0) {
    return { label: label, error: `Tab "${tabName}" has no recent data`, rows: [], latestWithSalesDate: null };
  }

  const range = sheet.getRange(startRow, 1, numRows, CONFIG.NUM_COLS);
  const values = range.getValues();
  const displays = range.getDisplayValues();

  // Parse + filter: keep only rows with a real date ≤ today
  const rows = values
    .map((row, i) => parseRow_(row, displays[i]))
    .filter(r => r.date instanceof Date && !isNaN(r.date) && r.date <= today);

  if (rows.length === 0) {
    return { label: label, error: `Tab "${tabName}" had no valid past-dated rows`, rows: [], latestWithSalesDate: null };
  }

  rows.sort((a, b) => a.date - b.date);

  const rowsWithSales = rows.filter(r => r.totalSales > 0);
  const latestWithSalesDate = rowsWithSales.length
    ? rowsWithSales[rowsWithSales.length - 1].date
    : null;

  // Cache the parsed result for 1 hour using compact array format (3-4x smaller than object format)
  try {
    const compact = compactRows_(rows);
    compact.lws = latestWithSalesDate
      ? Utilities.formatDate(latestWithSalesDate, CONFIG.REPORT_TZ, 'yyyy-MM-dd')
      : null;
    cache.put(cacheKey, JSON.stringify(compact), 3600);
  } catch (err) {
    // Cache write failed — not fatal, just slower next time
    console.warn('Cache write failed for ' + tabName + ': ' + err.message);
  }

  return { label: label, error: null, rows: rows, latestWithSalesDate: latestWithSalesDate };
}

/**
 * Compact a row array for caching. Stores field names once and each row as
 * a flat array, dropping JSON key overhead (~75% size reduction vs objects).
 * The date is stored as "yyyy-MM-dd" (10 chars) instead of full ISO (24 chars).
 */
function compactRows_(rows) {
  if (!rows.length) return { f: [], d: [] };
  const first = rows[0];
  const fields = Object.keys(first).filter(k => k !== 'date');
  const data = rows.map(r => {
    const arr = [Utilities.formatDate(r.date, CONFIG.REPORT_TZ, 'yyyy-MM-dd')];
    fields.forEach(f => arr.push(r[f]));
    return arr;
  });
  return { f: fields, d: data };
}

/**
 * Expand a compact cached row array back into objects with hydrated Dates.
 */
function expandCompactRows_(compact) {
  if (!compact || !compact.f || !compact.d) return [];
  const fields = compact.f;
  return compact.d.map(arr => {
    const obj = { date: parseShortIso_(arr[0]) };
    fields.forEach((f, i) => { obj[f] = arr[i + 1]; });
    return obj;
  });
}

/**
 * Parse a "yyyy-MM-dd" string into a Date at noon local time. Used for
 * re-hydrating dates from the compact row cache.
 */
function parseShortIso_(s) {
  if (!s || typeof s !== 'string') return null;
  const parts = s.split('-').map(p => parseInt(p, 10));
  if (parts.length !== 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
}

/**
 * Pass 2: Take a tab's parsed rows + a view spec and produce all the
 * metrics needed for tiles + chart. Behavior changes per mode:
 *   mtd / month (current/past): window = startOfMonth → spec.anchorDate
 *   ytd: window = Jan 1 → spec.anchorDate, comparison = same period last year
 *   range: window = spec.rangeStart → spec.rangeEnd, comparison = prior equal-length range
 *
 * Returns a unified summary shape regardless of mode.
 */
function summarizeRowsForSpec_(tabRows, spec) {
  if (tabRows.error) {
    return emptySummary_(tabRows.label, tabRows.error);
  }
  if (!spec || !spec.anchorDate) {
    return emptySummary_(tabRows.label, 'No data available across tabs yet');
  }

  const tz = CONFIG.REPORT_TZ;
  const rows = tabRows.rows;
  const hasData = r => r.adSpend > 0 || r.adSales > 0 || r.totalSales > 0;

  const anchorDate = spec.anchorDate;
  const refMonth = parseInt(Utilities.formatDate(anchorDate, tz, 'M'), 10);
  const refYear = parseInt(Utilities.formatDate(anchorDate, tz, 'yyyy'), 10);
  const daysInMonth = new Date(refYear, refMonth, 0).getDate();
  const daysElapsed = parseInt(Utilities.formatDate(anchorDate, tz, 'd'), 10);

  // Current window: rows where r.date is between spec.rangeStart and spec.rangeEnd (inclusive)
  const currentRows = rows.filter(r => r.date >= spec.rangeStart && r.date <= spec.rangeEnd);
  const current = aggregate_(currentRows);

  // Comparison window: depends on mode
  // - mtd/month (current): prior month, day 1 → same day-of-month
  // - month (past): prior month, full month
  // - ytd: same dates last year (Jan 1 → anchor minus 1 year)
  // - range: prior equivalent-length range immediately before rangeStart
  let priorRows;
  if (spec.isYtd) {
    const priorStart = new Date(refYear - 1, 0, 1, 12, 0, 0);
    const priorEnd = new Date(refYear - 1, refMonth - 1, daysElapsed, 12, 0, 0);
    priorRows = rows.filter(r => r.date >= priorStart && r.date <= priorEnd);
  } else if (spec.isRange) {
    const lengthMs = spec.rangeEnd.getTime() - spec.rangeStart.getTime();
    const priorEnd = new Date(spec.rangeStart.getTime() - 24 * 3600 * 1000);  // day before rangeStart
    const priorStart = new Date(priorEnd.getTime() - lengthMs);
    priorRows = rows.filter(r => r.date >= priorStart && r.date <= priorEnd);
  } else {
    const lmMonth = refMonth === 1 ? 12 : refMonth - 1;
    const lmYear = refMonth === 1 ? refYear - 1 : refYear;
    const lmDaysInMonth = new Date(lmYear, lmMonth, 0).getDate();
    const compareThroughDay = spec.isPastMonth ? lmDaysInMonth : daysElapsed;
    priorRows = rows.filter(r => {
      const m = parseInt(Utilities.formatDate(r.date, tz, 'M'), 10);
      const y = parseInt(Utilities.formatDate(r.date, tz, 'yyyy'), 10);
      const d = parseInt(Utilities.formatDate(r.date, tz, 'd'), 10);
      return m === lmMonth && y === lmYear && d <= compareThroughDay;
    });
  }
  const prior = aggregate_(priorRows);

  // YTD-actual: Jan 1 of refYear → anchorDate
  const ytdStart = new Date(refYear, 0, 1, 12, 0, 0);
  const ytdRows = rows.filter(r => r.date >= ytdStart && r.date <= anchorDate);
  const ytdActualTotalSales = ytdRows.reduce((s, r) => s + r.totalSales, 0);

  // Projection (EOM):
  // - current month modes: project from avg of last 7 days
  // - past month / ytd / range modes: no projection (use actual)
  const remaining = spec.monthEndDate
    ? Math.max(0, Math.round((spec.monthEndDate.getTime() - anchorDate.getTime()) / (24 * 3600 * 1000)))
    : 0;
  const currentRowsWithData = currentRows.filter(hasData);
  const last7 = currentRowsWithData.slice(-7);
  const avg7Spend = avg_(last7.map(r => r.adSpend));
  const avg7AdSales = avg_(last7.map(r => r.adSales));
  const avg7TotalSales = avg_(last7.map(r => r.totalSales));

  let projection;
  if (spec.isRange || spec.isPastMonth || spec.isYtd) {
    projection = { spend: current.spend, adSales: current.adSales, totalSales: current.totalSales, isProjection: false };
  } else {
    projection = {
      spend: current.spend + avg7Spend * remaining,
      adSales: current.adSales + avg7AdSales * remaining,
      totalSales: current.totalSales + avg7TotalSales * remaining,
      isProjection: true,
    };
  }

  // Chart series:
  // - mtd/month: last 7 days with data (existing behavior)
  // - ytd: weekly buckets across the year (too many daily points otherwise)
  // - range with <= 14 days: all daily points in range
  // - range with > 14 days: weekly buckets (sum totalSales per week)
  let series;
  if (spec.isYtd) {
    series = bucketWeekly_(currentRows, spec.rangeStart, spec.rangeEnd);
  } else if (!spec.isRange) {
    series = last7.map(r => ({
      isoDate: Utilities.formatDate(r.date, tz, 'yyyy-MM-dd'),
      label: Utilities.formatDate(r.date, tz, 'MMM d'),
      totalSales: r.totalSales,
    }));
  } else {
    const daysInRange = Math.round((spec.rangeEnd.getTime() - spec.rangeStart.getTime()) / (24 * 3600 * 1000)) + 1;
    if (daysInRange <= 14) {
      series = currentRows.map(r => ({
        isoDate: Utilities.formatDate(r.date, tz, 'yyyy-MM-dd'),
        label: Utilities.formatDate(r.date, tz, 'MMM d'),
        totalSales: r.totalSales,
      }));
    } else {
      series = bucketWeekly_(currentRows, spec.rangeStart, spec.rangeEnd);
    }
  }

  return {
    label: tabRows.label,
    error: null,
    latestDateStr: Utilities.formatDate(anchorDate, tz, 'EEE, MMM d, yyyy'),
    daysElapsed: daysElapsed,
    daysInMonth: daysInMonth,
    latestMonth: refMonth,
    latestYear: refYear,
    mtd: current,           // "current" — kept as 'mtd' field name for template compatibility
    lastMonth: prior,       // "prior" — kept as 'lastMonth' field name for template compatibility
    projection: projection,
    series: series,
    ytdActualTotalSales: ytdActualTotalSales,
  };
}

/**
 * Sum daily rows into weekly buckets (Mon-Sun by default). Used for range
 * mode chart when range > 14 days, and for YTD mode, so we don't clutter
 * the chart with too many points.
 */
function bucketWeekly_(rows, rangeStart, rangeEnd) {
  const tz = CONFIG.REPORT_TZ;
  const buckets = {};  // key = ISO date of bucket start (Monday)
  rows.forEach(r => {
    const dow = r.date.getDay();  // 0=Sun, 1=Mon, ..., 6=Sat
    const daysSinceMonday = (dow === 0) ? 6 : (dow - 1);
    const weekStart = new Date(r.date.getTime() - daysSinceMonday * 24 * 3600 * 1000);
    const key = Utilities.formatDate(weekStart, tz, 'yyyy-MM-dd');
    if (!buckets[key]) {
      buckets[key] = { isoDate: key, label: 'Wk of ' + Utilities.formatDate(weekStart, tz, 'MMM d'),
                       totalSales: 0 };
    }
    buckets[key].totalSales += r.totalSales;
  });
  return Object.keys(buckets).sort().map(k => buckets[k]);
}

// ===========================================================================
// CUMULATIVE YoY SERIES (Combined only)
// ===========================================================================
/**
 * Build the full-year "Total Sales — Cumulative YoY" series for the Combined
 * tab. Aligns the current year against the prior year by calendar day
 * (month/day), so day i is e.g. Jan 1 in both years. Returns daily totals for
 * each year plus a cumulative YoY % difference line that runs only through the
 * latest data day (nulls after it, so the line stops where actuals stop).
 *
 * Independent of the selected view window — it's always current-vs-prior full
 * year. `rows` = the Combined tab's parsed daily rows (already spanning Jan 1 of
 * last year → latest, sorted ascending). Neither 2025 nor 2026 is a leap year,
 * so a fixed 365-slot (MM-DD) calendar aligns cleanly; a Feb-29 row (leap year)
 * is simply ignored for alignment.
 */
function buildYoySeries_(rows, today, latestDataDate) {
  const tz = CONFIG.REPORT_TZ;
  const currYear = parseInt(Utilities.formatDate(today, tz, 'yyyy'), 10);
  const priorYear = currYear - 1;

  // 365 calendar-day slots (Jan 1 … Dec 31), keyed MM-dd, with display labels.
  const dayKeys = [];
  const dayLabels = [];
  const base = new Date(2001, 0, 1);   // 2001 = non-leap reference year for labels
  for (let i = 0; i < 365; i++) {
    const d = new Date(base.getTime() + i * 24 * 3600 * 1000);
    dayKeys.push(Utilities.formatDate(d, tz, 'MM-dd'));
    dayLabels.push(Utilities.formatDate(d, tz, 'MMM d'));
  }
  const idxByKey = {};
  dayKeys.forEach((k, i) => { idxByKey[k] = i; });

  // Bucket daily totals into [year][dayIndex].
  const currDaily = new Array(365).fill(null);
  const priorDaily = new Array(365).fill(null);
  (rows || []).forEach(r => {
    if (!(r.date instanceof Date) || isNaN(r.date)) return;
    const y = parseInt(Utilities.formatDate(r.date, tz, 'yyyy'), 10);
    if (y !== currYear && y !== priorYear) return;
    const key = Utilities.formatDate(r.date, tz, 'MM-dd');
    const i = idxByKey[key];
    if (i == null) return;   // Feb 29 or unseen key — skip
    const val = num_(r.totalSales);
    if (y === currYear) currDaily[i] = (currDaily[i] || 0) + val;
    else priorDaily[i] = (priorDaily[i] || 0) + val;
  });

  // Latest current-year day index (last slot with actual current-year data).
  let latestIdx = -1;
  if (latestDataDate instanceof Date && !isNaN(latestDataDate) &&
      parseInt(Utilities.formatDate(latestDataDate, tz, 'yyyy'), 10) === currYear) {
    const k = Utilities.formatDate(latestDataDate, tz, 'MM-dd');
    if (idxByKey[k] != null) latestIdx = idxByKey[k];
  }
  if (latestIdx < 0) {
    for (let i = 0; i < 365; i++) if (currDaily[i] != null) latestIdx = i;
  }

  // Cumulative sums + YoY % diff (= cumCurr/cumPrior − 1), only through latestIdx.
  const cumPctDiff = new Array(365).fill(null);
  let cumCurr = 0, cumPrior = 0;
  for (let i = 0; i < 365; i++) {
    cumCurr += (currDaily[i] || 0);
    cumPrior += (priorDaily[i] || 0);
    if (i <= latestIdx && cumPrior > 0) {
      cumPctDiff[i] = cumCurr / cumPrior - 1;   // decimal, e.g. -0.4886
    }
  }

  return {
    currYear: currYear,
    priorYear: priorYear,
    dayLabels: dayLabels,
    currDaily: currDaily,
    priorDaily: priorDaily,
    cumPctDiff: cumPctDiff,
    latestIdx: latestIdx,
  };
}

// ===========================================================================
// FORECAST READER (Live Forecast sheet, column E "Combined Total Sales")
// ===========================================================================
/**
 * Read the forecast tab and return both the current month's forecast and the
 * YTD-through-current-month forecast. Source = the fixed "20% TACoS" view
 * (CONFIG.FORECAST_TAB), column E (Combined Total Sales), months in fixed
 * chronological order from FORECAST_DATA_FIRST_ROW (row 3 = Jan ... row 14 = Dec).
 *
 * The tab is found by exact name, with a tolerant fallback to any tab whose name
 * contains CONFIG.FORECAST_TAB_CONTAINS — so a minor rename won't silently break it.
 *
 * PERFORMANCE: caches the 12-month array per 1 hour. Avoids re-fetching
 * the spreadsheet on every date-selector change.
 */
function readForecast_(latestMonth, latestYear) {
  if (!CONFIG.FORECAST_SPREADSHEET_ID) {
    return { error: 'Missing Script Property: FORECAST_SPREADSHEET_ID', monthlyForecast: 0, ytdForecast: 0 };
  }
  try {
    const cache = CacheService.getScriptCache();
    const cacheKey = 'ts-forecast-v2:' + latestYear;
    let monthlies;
    const cached = cache.get(cacheKey);
    if (cached) {
      monthlies = JSON.parse(cached);
    } else {
      const ss = SpreadsheetApp.openById(CONFIG.FORECAST_SPREADSHEET_ID);
      let sheet = ss.getSheetByName(CONFIG.FORECAST_TAB);
      if (!sheet && CONFIG.FORECAST_TAB_CONTAINS) {
        const want = CONFIG.FORECAST_TAB_CONTAINS.toLowerCase();
        sheet = ss.getSheets().filter(s => s.getName().toLowerCase().indexOf(want) !== -1)[0] || null;
      }
      if (!sheet) {
        const tabs = ss.getSheets().map(s => s.getName()).join(' | ');
        return { error: `Forecast tab "${CONFIG.FORECAST_TAB}" not found. Available: ${tabs}`, monthlyForecast: 0, ytdForecast: 0 };
      }
      const range = sheet.getRange(CONFIG.FORECAST_DATA_FIRST_ROW, 1, 12, CONFIG.FORECAST_NUM_COLS);
      const values = range.getValues();
      monthlies = [];
      for (let i = 0; i < 12; i++) {
        monthlies.push(num_(values[i][CONFIG.FORECAST_COL.COMBINED_TOTAL_SALES]));
      }
      cache.put(cacheKey, JSON.stringify(monthlies), 3600);
    }

    let monthlyForecast = 0;
    let ytdForecast = 0;
    for (let i = 0; i < 12; i++) {
      const monthNum = i + 1;
      if (monthNum === latestMonth) monthlyForecast = monthlies[i];
      if (monthNum <= latestMonth) ytdForecast += monthlies[i];
    }
    return { error: null, monthlyForecast: monthlyForecast, ytdForecast: ytdForecast };
  } catch (err) {
    console.error(`readForecast_ failed: ${err.message}`);
    return { error: err.message, monthlyForecast: 0, ytdForecast: 0 };
  }
}

// ===========================================================================
// STV READER (Summary sheet, rows labeled "STV Spend" and "STV PPC Sales")
// ===========================================================================
/**
 * Read the Summary tab and return STV Spend / STV PPC Sales on a PER-QUARTER
 * basis for the given year, plus each quarter's target.
 *
 * STV is tracked quarterly on this sheet: each quarter is laid out as
 * [3 month columns][Total][Target]. A quarter's "actuals to date" is its Total
 * column (which already sums whatever months have data; in-progress quarters
 * have blank future months that contribute 0). If the Total column is blank we
 * fall back to summing the quarter's month columns.
 *
 * Columns are found by their header labels (date cells for months, the words
 * "Total"/"Target"), not fixed positions — so the reader survives layout shifts.
 *
 * Returns:
 *   { error, year, quarters: { 1: {spend, sales, spendTarget, salesTarget, hasData}, ... },
 *     spendRow, salesRow }
 */
function readStv_(year) {
  if (!CONFIG.SUMMARY_SPREADSHEET_ID) {
    return { error: 'Missing Script Property: SUMMARY_SPREADSHEET_ID', year: year, quarters: {} };
  }
  const cache = CacheService.getScriptCache();
  const cacheKey = 'ts-stv-v2:' + year;
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* fall through */ }
  }
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SUMMARY_SPREADSHEET_ID);
    const sheet = ss.getSheetByName(CONFIG.SUMMARY_TAB);
    if (!sheet) {
      return { error: `Summary tab "${CONFIG.SUMMARY_TAB}" not found`, year: year, quarters: {} };
    }

    // Read A..AD (30 cols) — enough for all four quarters (3 months + Total +
    // Target each) plus any trailing year columns.
    const numCols = 30;
    const range = sheet.getRange(1, 1, CONFIG.SUMMARY_SCAN_LAST_ROW, numCols);
    const values = range.getValues();
    const displays = range.getDisplayValues();
    const tz = CONFIG.REPORT_TZ;

    // STV rows by exact label match in col A
    let spendRowIdx = -1, salesRowIdx = -1;
    for (let i = 0; i < values.length; i++) {
      const labelRaw = values[i][0];
      const label = (typeof labelRaw === 'string') ? labelRaw.trim() : String(labelRaw).trim();
      if (label === CONFIG.SUMMARY_STV_SPEND_LABEL) spendRowIdx = i;
      if (label === CONFIG.SUMMARY_STV_SALES_LABEL) salesRowIdx = i;
    }
    if (spendRowIdx === -1 || salesRowIdx === -1) {
      return { error: 'Could not find "STV Spend" or "STV PPC Sales" rows on Summary tab', year: year, quarters: {} };
    }

    // Walk the header row for `year`, grouping columns into quarters.
    const headerRow = values[CONFIG.SUMMARY_HEADER_ROW - 1];
    const headerDisplay = displays[CONFIG.SUMMARY_HEADER_ROW - 1];
    const monthFromCell = (raw, disp) => {
      const d = (raw instanceof Date && !isNaN(raw)) ? raw : parseDateFromDisplayUK_(disp);
      if (!d) return null;
      const y = parseInt(Utilities.formatDate(d, tz, 'yyyy'), 10);
      if (y !== year) return null;
      return parseInt(Utilities.formatDate(d, tz, 'M'), 10);
    };
    const meta = {};   // quarter → { monthCols:[...], totalCol, targetCol }
    let lastQ = null;
    for (let c = 0; c < headerRow.length; c++) {
      const mo = monthFromCell(headerRow[c], headerDisplay[c]);
      if (mo) {
        const q = Math.ceil(mo / 3);
        lastQ = q;
        meta[q] = meta[q] || { monthCols: [], totalCol: null, targetCol: null };
        meta[q].monthCols.push(c);
        continue;
      }
      const txt = String(headerDisplay[c] || '').trim().toLowerCase();
      if (lastQ && meta[lastQ]) {
        if (txt === 'total' && meta[lastQ].totalCol == null) meta[lastQ].totalCol = c;
        else if (txt === 'target' && meta[lastQ].targetCol == null) meta[lastQ].targetCol = c;
      }
    }

    // Quarter actuals: prefer the Total column; fall back to summing the months.
    const actual = (rowIdx, m) => {
      if (m.totalCol != null && !isBlank_(values[rowIdx][m.totalCol])) {
        return num_(values[rowIdx][m.totalCol]);
      }
      let s = 0, any = false;
      (m.monthCols || []).forEach(c => {
        if (!isBlank_(values[rowIdx][c])) { s += num_(values[rowIdx][c]); any = true; }
      });
      return any ? s : null;
    };

    const quarters = {};
    Object.keys(meta).forEach(qs => {
      const q = parseInt(qs, 10);
      const m = meta[q];
      const spend = actual(spendRowIdx, m);
      const sales = actual(salesRowIdx, m);
      quarters[q] = {
        spend: spend,
        sales: sales,
        spendTarget: m.targetCol != null ? num_(values[spendRowIdx][m.targetCol]) : 0,
        salesTarget: m.targetCol != null ? num_(values[salesRowIdx][m.targetCol]) : 0,
        hasData: (spend != null || sales != null),
      };
    });

    const result = {
      error: null, year: year, quarters: quarters,
      spendRow: spendRowIdx + 1, salesRow: salesRowIdx + 1,
    };
    try { cache.put(cacheKey, JSON.stringify(result), 3600); } catch (e) { /* non-fatal */ }
    return result;
  } catch (err) {
    console.error(`readStv_ failed: ${err.message}`);
    return { error: err.message, year: year, quarters: {} };
  }
}

/**
 * Reduce the per-quarter STV data to the quarters the selected window touches,
 * summing actuals and targets across them (whole-quarter basis). E.g. a window
 * of Mar→Apr touches Q1+Q2 and sums both; a window in April alone shows all of
 * Q2 to date. STV data is read for spec.referenceYear; quarters touched in other
 * years are ignored (STV is a single-year quarterly metric on this sheet).
 *
 * Returns:
 *   { error, spend, sales, spendTarget, salesTarget, quartersLabel, touchedQuarters, hasData }
 */
function summarizeStvForSpec_(stvData, spec) {
  if (!stvData || stvData.error) {
    return { error: stvData ? stvData.error : 'No STV data' };
  }
  if (!spec || !spec.rangeStart || !spec.rangeEnd) {
    return { error: 'No window selected' };
  }
  const tz = CONFIG.REPORT_TZ;
  const refYear = stvData.year;
  const startY = parseInt(Utilities.formatDate(spec.rangeStart, tz, 'yyyy'), 10);
  const endY = parseInt(Utilities.formatDate(spec.rangeEnd, tz, 'yyyy'), 10);
  const startM = parseInt(Utilities.formatDate(spec.rangeStart, tz, 'M'), 10);
  const endM = parseInt(Utilities.formatDate(spec.rangeEnd, tz, 'M'), 10);

  // Months of the window that fall within the reference year → their quarters.
  const firstM = (startY < refYear) ? 1 : startM;
  const lastM = (endY > refYear) ? 12 : endM;
  const touched = [];
  for (let q = Math.ceil(firstM / 3); q <= Math.ceil(lastM / 3); q++) {
    if (touched.indexOf(q) === -1) touched.push(q);
  }

  let spend = null, sales = null, spendTarget = 0, salesTarget = 0;
  const present = [];
  touched.forEach(q => {
    const qd = stvData.quarters[q];
    if (!qd) return;
    present.push(q);
    if (qd.spend != null) spend = (spend || 0) + qd.spend;
    if (qd.sales != null) sales = (sales || 0) + qd.sales;
    spendTarget += qd.spendTarget;
    salesTarget += qd.salesTarget;
  });

  const qLabel = present.length === 0 ? ''
    : (present.length === 1 ? ('Q' + present[0]) : ('Q' + present[0] + '–Q' + present[present.length - 1]))
      + ' ' + refYear;

  return {
    error: null,
    spend: spend, sales: sales,
    spendTarget: spendTarget, salesTarget: salesTarget,
    quartersLabel: qLabel,
    touchedQuarters: present,
    hasData: present.length > 0,
  };
}

// ===========================================================================
// PROFITABILITY READER (P&L - Breakdown tab — monthly P&L, whole-month basis)
// ===========================================================================
/**
 * Read the P&L - Breakdown tab and return per-month figures for each tracked
 * metric (Gross Revenue, Net Revenue, CM1–CM3, EBITDA/SDE).
 *
 * Layout (verified May 2026):
 *   - Month dates sit in the header row (PL_HEADER_ROW) from column C onward.
 *     They are real Date cells; the trailing "LTM" column is a string and is skipped.
 *   - Line-item labels sit in column B (PL_LABEL_COL).
 *   - Each metric's row is fixed (PL_ROWS) and validated against its label at
 *     read time — if the sheet layout shifts, we surface an error instead of
 *     silently reading the wrong row.
 *
 * Returns:
 *   { error, months: { 'yyyy-MM': { grossRevenue, netRevenue, cm1..cm3, ebitda } },
 *     latestMonthKey, monthOrder: ['yyyy-MM', ...] }
 *
 * NOTE: percentages are NOT read from the sheet's Margin rows. They are derived
 * downstream as metric ÷ Gross Revenue, which (a) reproduces the sheet's own
 * Margin rows for a single month and (b) blends correctly across multiple months.
 */
function readPLMonthly_() {
  if (!CONFIG.PL_SPREADSHEET_ID) {
    return { error: 'Missing Script Property: PL_SPREADSHEET_ID', months: {}, latestMonthKey: null, monthOrder: [] };
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = 'ts-pl-v2:' + Utilities.formatDate(todayInReportTz_(), CONFIG.REPORT_TZ, 'yyyy-MM-dd');
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* fall through */ }
  }

  try {
    const ss = SpreadsheetApp.openById(CONFIG.PL_SPREADSHEET_ID);
    const sheet = ss.getSheetByName(CONFIG.PL_TAB);
    if (!sheet) {
      return { error: `P&L tab "${CONFIG.PL_TAB}" not found`, months: {}, latestMonthKey: null, monthOrder: [] };
    }

    const range = sheet.getRange(1, 1, CONFIG.PL_NUM_ROWS, CONFIG.PL_NUM_COLS);
    const values = range.getValues();
    const tz = CONFIG.REPORT_TZ;

    // Resolve each metric's row BY LABEL (column B = PL_LABEL_COL), not by a fixed
    // row number — so the dashboard follows a metric even if finance inserts/moves
    // rows and CM3 slides from, say, row 82 to row 87. The row numbers in
    // CONFIG.PL_ROWS are informational only; the label is the source of truth.
    const labelColIdx = CONFIG.PL_LABEL_COL - 1;
    // Whitespace-insensitive, case-insensitive match key: strip ALL spaces so a
    // sheet label of "CM3", "CM 3", or "CM  3" all resolve to the same metric.
    // Margin rows ("CM 3 Margin" -> "cm3margin") stay distinct from "CM3" -> "cm3".
    const norm = s => String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();

    // Build a label → [rowIdx, ...] index over every labelled row we read.
    const labelIndex = {};
    for (let i = 0; i < values.length; i++) {
      const lbl = norm(values[i][labelColIdx]);
      if (!lbl) continue;
      (labelIndex[lbl] = labelIndex[lbl] || []).push(i);
    }

    // Resolve every metric. Absent/duplicated handling differs by metric:
    //   - required metric (Gross Revenue, the % denominator) missing → hard error
    //   - optional metric missing → dropped from the table (recorded in missingMetrics),
    //     so finance removing an optional metric doesn't blank the whole section
    //   - any metric whose label appears more than once → dropped + recorded in
    //     ambiguousMetrics (we won't guess which row is meant)
    const R = CONFIG.PL_ROWS;
    const metricKeys = Object.keys(R);          // canonical cascade order
    const resolvedRow = {};                      // key → 0-based row index (resolved only)
    const availableMetrics = [];                 // keys present, in order
    const missingMetrics = [];                   // {key, label}
    const ambiguousMetrics = [];                 // {key, label, rows:[...]}
    for (const key of metricKeys) {
      const def = R[key];
      const want = norm(def.label);
      const hits = labelIndex[want] || [];
      if (hits.length === 1) {
        resolvedRow[key] = hits[0];
        availableMetrics.push(key);
      } else if (hits.length === 0) {
        if (def.required) {
          return {
            error: `P&L: required metric "${def.label}" not found in column B (rows 1-${CONFIG.PL_NUM_ROWS}). It is the % denominator — check the Finance Sheet or update CONFIG.PL_ROWS.`,
            months: {}, latestMonthKey: null, monthOrder: [], resolvedRows: {},
            availableMetrics: [], missingMetrics: [], ambiguousMetrics: [],
          };
        }
        missingMetrics.push({ key: key, label: def.label });
      } else {
        // duplicate label — ambiguous; drop it (required ones still error out)
        if (def.required) {
          return {
            error: `P&L: required metric "${def.label}" appears on ${hits.length} rows (${hits.map(h => h + 1).join(', ')}). Ambiguous — rename one or update CONFIG.PL_ROWS.`,
            months: {}, latestMonthKey: null, monthOrder: [], resolvedRows: {},
            availableMetrics: [], missingMetrics: [], ambiguousMetrics: [],
          };
        }
        ambiguousMetrics.push({ key: key, label: def.label, rows: hits.map(h => h + 1) });
      }
    }

    // Resolve the month-header row. Prefer PL_HEADER_ROW, but if rows were
    // inserted above it (so it no longer holds the month dates), fall back to
    // whichever of the first several rows carries the most Date cells in col C+.
    const countDateCells = arr => {
      let n = 0;
      for (let c = CONFIG.PL_FIRST_MONTH_COL - 1; c < arr.length; c++) {
        if (arr[c] instanceof Date && !isNaN(arr[c])) n++;
      }
      return n;
    };
    let headerIdx = CONFIG.PL_HEADER_ROW - 1;
    if (countDateCells(values[headerIdx]) === 0) {
      let best = -1, bestN = 0;
      for (let i = 0; i < Math.min(10, values.length); i++) {
        const n = countDateCells(values[i]);
        if (n > bestN) { bestN = n; best = i; }
      }
      if (best >= 0) headerIdx = best;
    }

    // Map each month column → 'yyyy-MM' by reading the header row date cells.
    const headerRow = values[headerIdx];
    const monthColByKey = {};   // 'yyyy-MM' → column index (0-based)
    const monthOrder = [];
    for (let c = CONFIG.PL_FIRST_MONTH_COL - 1; c < headerRow.length; c++) {
      const cell = headerRow[c];
      if (cell instanceof Date && !isNaN(cell)) {
        const key = Utilities.formatDate(cell, tz, 'yyyy-MM');
        if (monthColByKey[key] == null) {   // first occurrence wins
          monthColByKey[key] = c;
          monthOrder.push(key);
        }
      }
      // non-Date cells (e.g. "LTM") are skipped
    }

    if (monthOrder.length === 0) {
      return { error: 'No month columns found on P&L header row', months: {}, latestMonthKey: null, monthOrder: [], resolvedRows: {} };
    }

    const months = {};
    monthOrder.forEach(key => {
      const c = monthColByKey[key];
      const rec = {};
      availableMetrics.forEach(mk => { rec[mk] = num_(values[resolvedRow[mk]][c]); });
      months[key] = rec;
    });

    // 1-based resolved rows for debugging/transparency
    const resolvedRows = {};
    availableMetrics.forEach(k => { resolvedRows[k] = resolvedRow[k] + 1; });

    const latestMonthKey = monthOrder[monthOrder.length - 1];
    const result = {
      error: null, months: months, latestMonthKey: latestMonthKey, monthOrder: monthOrder,
      resolvedRows: resolvedRows,
      availableMetrics: availableMetrics,
      missingMetrics: missingMetrics,
      ambiguousMetrics: ambiguousMetrics,
    };
    try { cache.put(cacheKey, JSON.stringify(result), 3600); } catch (e) { /* non-fatal */ }
    return result;
  } catch (err) {
    console.error('readPLMonthly_ failed: ' + err.message);
    return { error: err.message, months: {}, latestMonthKey: null, monthOrder: [] };
  }
}

/**
 * Aggregate P&L metrics across whichever calendar months the selected window
 * touches (whole-month basis). E.g. a window of Feb 6 → Mar 1 sums all of Feb
 * AND all of Mar. Months not present on the sheet are listed as "missing" and
 * contribute nothing.
 *
 * Returns:
 *   { error, hasAny, sums: {grossRevenue, netRevenue, cm1..cm3, ebitda},
 *     monthsCovered: ['yyyy-MM', ...], missingMonths: ['yyyy-MM', ...],
 *     coverageLabel, missingLabel }
 */
function summarizePLForSpec_(plData, spec) {
  if (!plData || plData.error) {
    return { error: plData ? plData.error : 'No P&L data', hasAny: false };
  }
  if (!spec || !spec.rangeStart || !spec.rangeEnd) {
    return { error: 'No window selected', hasAny: false };
  }
  const tz = CONFIG.REPORT_TZ;

  // Enumerate every calendar month from the window start's month through the
  // window end's month (inclusive).
  const startM = parseInt(Utilities.formatDate(spec.rangeStart, tz, 'M'), 10);
  const startY = parseInt(Utilities.formatDate(spec.rangeStart, tz, 'yyyy'), 10);
  const endM = parseInt(Utilities.formatDate(spec.rangeEnd, tz, 'M'), 10);
  const endY = parseInt(Utilities.formatDate(spec.rangeEnd, tz, 'yyyy'), 10);

  const wanted = [];
  let y = startY, m = startM;
  // guard against pathological loops
  for (let i = 0; i < 600; i++) {
    wanted.push(y + '-' + String(m).padStart(2, '0'));
    if (y === endY && m === endM) break;
    m++; if (m > 12) { m = 1; y++; }
  }

  const availableMetrics = plData.availableMetrics || ['grossRevenue', 'netRevenue', 'cm1', 'cm2', 'cm3', 'ebitda'];
  const sums = {};
  availableMetrics.forEach(mk => { sums[mk] = 0; });
  const monthsCovered = [];
  const missingMonths = [];
  wanted.forEach(key => {
    const md = plData.months[key];
    if (md) {
      availableMetrics.forEach(mk => { sums[mk] += (md[mk] || 0); });
      monthsCovered.push(key);
    } else {
      missingMonths.push(key);
    }
  });

  const labelFor = key => {
    const parts = key.split('-').map(n => parseInt(n, 10));
    return Utilities.formatDate(new Date(parts[0], parts[1] - 1, 1, 12, 0, 0), tz, 'MMM yyyy');
  };
  const rangeLabel = keys => {
    if (keys.length === 0) return '';
    if (keys.length === 1) return labelFor(keys[0]);
    return labelFor(keys[0]) + ' – ' + labelFor(keys[keys.length - 1]);
  };

  return {
    error: null,
    hasAny: monthsCovered.length > 0,
    sums: sums,
    availableMetrics: availableMetrics,
    missingMetrics: plData.missingMetrics || [],
    ambiguousMetrics: plData.ambiguousMetrics || [],
    monthsCovered: monthsCovered,
    missingMonths: missingMonths,
    coverageLabel: rangeLabel(monthsCovered),
    missingLabel: rangeLabel(missingMonths),
  };
}

function isBlank_(v) {
  return v === null || v === undefined || v === '' || (typeof v === 'string' && v.trim() === '');
}

function aggregate_(rows) {
  if (rows.length === 0) {
    return { spend: 0, adSales: 0, totalSales: 0, orders: 0, clicks: 0, acos: 0, tacos: 0, days: 0 };
  }
  const sum = rows.reduce((acc, r) => {
    acc.spend += r.adSpend;
    acc.adSales += r.adSales;
    acc.totalSales += r.totalSales;
    acc.orders += r.orders;
    acc.clicks += r.clicks;
    return acc;
  }, { spend: 0, adSales: 0, totalSales: 0, orders: 0, clicks: 0 });
  sum.acos = sum.adSales > 0 ? sum.spend / sum.adSales : 0;
  sum.tacos = sum.totalSales > 0 ? sum.spend / sum.totalSales : 0;
  sum.days = rows.length;
  return sum;
}

/**
 * Two tiles: Forecast MTD Rate, Forecast YTD Rate.
 *   mtd / month-current: MTD = Projected EOM vs monthly forecast
 *   month-past:          MTD = Actual total vs monthly forecast (no projection)
 *   ytd:                 single tile = YTD actual vs YTD forecast
 *   range:               MTD = caveat (doesn't apply), YTD = hidden
 */
function formatForecastTilesForSpec_(combined, forecast, spec) {
  if (combined.error) return { error: combined.error, mtd: null, ytd: null };
  if (forecast.error) return { error: forecast.error, mtd: null, ytd: null };

  const dPct = (c, p) => (!p || p === 0) ? null : (c - p) / p;
  const monthlyFcst = forecast.monthlyForecast;
  const ytdFcst = forecast.ytdForecast;

  // YTD mode: one clean tile comparing YTD actual vs YTD forecast.
  if (spec.isYtd) {
    const ytdActual = combined.mtd.totalSales;  // current window total = YTD actual
    return {
      error: null,
      mtd: {
        k: 'YTD vs Forecast',
        currLabel: 'YTD Actual',
        curr: money_(ytdActual),
        forecast: money_(ytdFcst),
        delta: pctFmt_(dPct(ytdActual, ytdFcst)),
        cls: dPct(ytdActual, ytdFcst),
        caveat: '',
      },
      ytd: null,
    };
  }

  // MTD tile
  let mtdTile;
  if (spec.isRange) {
    mtdTile = {
      k: 'Forecast MTD Rate',
      currLabel: '—',
      curr: '—',
      forecast: money_(monthlyFcst),
      delta: '—',
      cls: null,
      caveat: "doesn't apply to ranges",
    };
  } else if (spec.isPastMonth) {
    const actual = combined.mtd.totalSales;
    mtdTile = {
      k: 'Forecast vs Actual',
      currLabel: 'Actual',
      curr: money_(actual),
      forecast: money_(monthlyFcst),
      delta: pctFmt_(dPct(actual, monthlyFcst)),
      cls: dPct(actual, monthlyFcst),
      caveat: '',
    };
  } else {
    const projEom = combined.projection.totalSales;
    mtdTile = {
      k: 'Forecast MTD Rate',
      currLabel: 'Projected EOM',
      curr: money_(projEom),
      forecast: money_(monthlyFcst),
      delta: pctFmt_(dPct(projEom, monthlyFcst)),
      cls: dPct(projEom, monthlyFcst),
      caveat: '',
    };
  }

  // YTD tile
  let ytdTile;
  if (spec.isRange) {
    ytdTile = null;  // hide entirely in range mode
  } else {
    let ytdActual;
    if (spec.isPastMonth) {
      // For past months, YTD = actuals Jan 1 through end of selected month (no projection)
      ytdActual = combined.ytdActualTotalSales;
    } else {
      // Current month: YTD-actuals + (projected EOM − current MTD), giving "projected YTD"
      ytdActual = combined.ytdActualTotalSales + (combined.projection.totalSales - combined.mtd.totalSales);
    }
    ytdTile = {
      k: 'Forecast YTD Rate',
      currLabel: spec.isPastMonth ? 'YTD Actual' : 'YTD Projected',
      curr: money_(ytdActual),
      forecast: money_(ytdFcst),
      delta: pctFmt_(dPct(ytdActual, ytdFcst)),
      cls: dPct(ytdActual, ytdFcst),
      caveat: '',
    };
  }

  return { error: null, mtd: mtdTile, ytd: ytdTile };
}

/**
 * Two tiles: STV Spend vs Q2 Target, STV PPC Sales vs Q2 Target.
 * Label adapts to mode — "Current Month" for MTD, "[Month] Actual" for explicit modes.
 * STV is a monthly metric; in YTD/range it shows the reference (latest) month with a caveat.
 */
/**
 * Build the two STV tiles from the per-quarter summary. STV is shown on a
 * whole-quarter basis: the value is the sum of the touched quarters' actuals
 * to date, the target is the sum of those quarters' targets, and a caveat notes
 * the per-quarter basis and which quarters are included.
 */
function formatStvTilesForSpec_(stv, spec) {
  if (stv.error) {
    return { error: stv.error, spend: null, sales: null };
  }
  const pctOf = (curr, target) => (!target || target === 0) ? null : curr / target;
  const qLabel = stv.quartersLabel || '';
  const targetLabel = (qLabel ? (qLabel + ' target') : 'target');
  const note = qLabel ? ('Shown on a per-quarter basis (' + qLabel + ')') : 'Shown on a per-quarter basis';

  return {
    error: null,
    spend: {
      k: 'STV Spend',
      currLabel: qLabel,
      curr: stv.spend == null ? '—' : money_(stv.spend),
      target: money_(stv.spendTarget),
      targetLabel: targetLabel,
      pacing: stv.spend == null ? '—' : pctFmt_(pctOf(stv.spend, stv.spendTarget) - 1),
      pctOfTarget: stv.spend == null ? '—' : pctRaw_(pctOf(stv.spend, stv.spendTarget)),
      cls: null,
      caveat: note,
    },
    sales: {
      k: 'STV PPC Sales',
      currLabel: qLabel,
      curr: stv.sales == null ? '—' : money_(stv.sales),
      target: money_(stv.salesTarget),
      targetLabel: targetLabel,
      pacing: stv.sales == null ? '—' : pctFmt_(pctOf(stv.sales, stv.salesTarget) - 1),
      pctOfTarget: stv.sales == null ? '—' : pctRaw_(pctOf(stv.sales, stv.salesTarget)),
      cls: null,
      caveat: note,
    },
  };
}

/**
 * Build the Profitability section from the aggregated P&L sums.
 * Each metric present on the sheet is shown as £ amount + % of Gross Revenue:
 *   - Gross Revenue: amount + 100% (it is the base of the cascade)
 *   - every other metric: amount + (metric ÷ Gross Revenue) — reproduces the
 *     sheet's own Margin rows for a single month and blends across months.
 *
 * Metrics that finance has removed from the sheet are dropped from
 * the table and listed in a note rather than blanking the whole section.
 * A note also flags that figures are whole-month and lists any window months
 * not yet on the Finance Sheet.
 */
function formatProfitabilitySection_(pl) {
  if (!pl || pl.error) {
    return { error: pl ? pl.error : 'No P&L data', rows: [], note: '', missingNote: '' };
  }
  if (!pl.hasAny) {
    const miss = pl.missingLabel ? (' for ' + pl.missingLabel) : '';
    return {
      error: null, rows: [], note: '',
      missingNote: 'No P&L data' + miss + ' on the Finance Sheet yet.',
      empty: true,
    };
  }

  const s = pl.sums;
  const gr = s.grossRevenue;
  const pctOfGr = v => (gr && gr !== 0) ? pctRaw_(v / gr) : '—';
  const META = CONFIG.PL_ROWS;
  const order = pl.availableMetrics || Object.keys(s);

  const rows = order.map(mk => {
    const disp = (META[mk] && META[mk].display) ? META[mk].display : mk;
    if (mk === 'grossRevenue') {
      return { k: disp, amount: money_(gr), pct: (gr ? '100.00%' : '—') };
    }
    return { k: disp, amount: money_(s[mk]), pct: pctOfGr(s[mk]) };
  });

  let note = 'Profit figures are whole-month';
  if (pl.coverageLabel) note += ' (' + pl.coverageLabel + ')';
  note += ', not the partial selected range.';

  // Combine "missing month" and "removed metric" caveats into the warn note.
  const caveats = [];
  if (pl.missingMonths && pl.missingMonths.length) {
    caveats.push(pl.missingLabel + ' not on the Finance Sheet yet — excluded from the totals above.');
  }
  const droppedLabels = []
    .concat((pl.missingMetrics || []).map(mm => (META[mm.key] && META[mm.key].display) ? META[mm.key].display : mm.label))
    .concat((pl.ambiguousMetrics || []).map(am => ((META[am.key] && META[am.key].display) ? META[am.key].display : am.label) + ' (duplicate label)'));
  if (droppedLabels.length) {
    caveats.push('Not shown — not found on the Finance Sheet: ' + droppedLabels.join(', ') + '.');
  }
  const missingNote = caveats.join(' ');

  return { error: null, rows: rows, note: note, missingNote: missingNote, empty: false };
}

/**
 * Format the 6-tile summary for a tab, with labels that adapt to the view mode.
 *   mtd / month-current: "MTD" prefix, "Projected EOM" tile
 *   month-past:          no prefix, "Total Sales (final)" tile
 *   ytd:                 "YTD" prefix, comparison vs same period last year
 *   range:               no prefix, "Total Sales (range)" replaces Projected EOM,
 *                        LM comparison labeled "prior period"
 */
function formatSummaryForSpec_(s, spec) {
  if (s.error) return { error: s.error, label: s.label };
  const dPct = (c, p) => (!p || p === 0) ? null : (c - p) / p;
  const dBps = (c, p) => (c - p) * 10000;
  const m = s.mtd, lm = s.lastMonth, pr = s.projection;

  let totalLabel, spendLabel, salesLabel;
  let finalTileLabel, finalTileValue, finalTileDelta, finalTileCaveat = '', priorLabel;

  if (spec.isYtd) {
    totalLabel = 'YTD Total Sales';
    spendLabel = 'YTD PPC Spend';
    salesLabel = 'YTD PPC Sales';
    finalTileLabel = 'YTD Total Sales (final)';
    finalTileValue = money_(m.totalSales);
    finalTileDelta = pctFmt_(dPct(m.totalSales, lm.totalSales));
    priorLabel = 'YTD LY';
  } else if (spec.isRange) {
    totalLabel = 'Total Sales';
    spendLabel = 'PPC Spend';
    salesLabel = 'PPC Sales';
    finalTileLabel = 'Projected EOM';
    finalTileValue = money_(m.totalSales);
    finalTileDelta = pctFmt_(dPct(m.totalSales, lm.totalSales));
    finalTileCaveat = "doesn't apply to ranges";
    priorLabel = 'prior period';
  } else if (spec.isPastMonth) {
    totalLabel = 'Total Sales';
    spendLabel = 'PPC Spend';
    salesLabel = 'PPC Sales';
    finalTileLabel = 'Total Sales (final)';
    finalTileValue = money_(m.totalSales);
    finalTileDelta = pctFmt_(dPct(m.totalSales, lm.totalSales));
    priorLabel = 'LM';
  } else {
    totalLabel = 'MTD Total Sales';
    spendLabel = 'MTD PPC Spend';
    salesLabel = 'MTD PPC Sales';
    finalTileLabel = 'Projected EOM';
    finalTileValue = money_(pr.totalSales);
    finalTileDelta = pctFmt_(lm.totalSales > 0 ? (pr.totalSales - lm.totalSales) / lm.totalSales : null);
    priorLabel = 'LM';
  }

  const finalCls = (spec.isRange || spec.isPastMonth || spec.isYtd) ? dPct(m.totalSales, lm.totalSales) : (lm.totalSales > 0 ? (pr.totalSales - lm.totalSales) / lm.totalSales : null);

  return {
    error: null,
    label: s.label,
    priorLabel: priorLabel,
    rows: [
      { k: totalLabel,         curr: money_(m.totalSales),  lm: money_(lm.totalSales),  delta: pctFmt_(dPct(m.totalSales, lm.totalSales)),  cls: dPct(m.totalSales, lm.totalSales), caveat: '' },
      { k: spendLabel,         curr: money_(m.spend),       lm: money_(lm.spend),       delta: pctFmt_(dPct(m.spend, lm.spend)),            cls: dPct(m.spend, lm.spend), caveat: '' },
      { k: salesLabel,         curr: money_(m.adSales),     lm: money_(lm.adSales),     delta: pctFmt_(dPct(m.adSales, lm.adSales)),        cls: dPct(m.adSales, lm.adSales), caveat: '' },
      { k: 'ACoS',             curr: pctRaw_(m.acos),       lm: pctRaw_(lm.acos),       delta: bpsFmt_(dBps(m.acos, lm.acos)),              cls: null, caveat: '' },
      { k: 'TACoS',            curr: pctRaw_(m.tacos),      lm: pctRaw_(lm.tacos),      delta: bpsFmt_(dBps(m.tacos, lm.tacos)),            cls: null, caveat: '' },
      { k: finalTileLabel,     curr: finalTileValue,        lm: money_(lm.totalSales),  delta: finalTileDelta,                              cls: finalCls, caveat: finalTileCaveat },
    ],
  };
}

function buildChartData_(sc, vc, combined, spec) {
  const dateSet = new Set();
  [sc, vc, combined].forEach(s => (s.series || []).forEach(p => dateSet.add(p.isoDate)));
  const dates = Array.from(dateSet).sort();
  // For weekly buckets (range > 14 days, or YTD), the series labels are already
  // pre-built as "Wk of MMM d" — we just use them directly. For daily, generate MMM d labels.
  const isWeekly = spec && (
    spec.isYtd ||
    (spec.isRange && Math.round((spec.rangeEnd.getTime() - spec.rangeStart.getTime()) / (24 * 3600 * 1000)) + 1 > 14)
  );
  let labels;
  if (isWeekly) {
    // Use the pre-built labels from any series (they should all have matching keys)
    const labelMap = {};
    [combined, sc, vc].forEach(s => (s.series || []).forEach(p => { if (!labelMap[p.isoDate]) labelMap[p.isoDate] = p.label; }));
    labels = dates.map(d => labelMap[d] || d);
  } else {
    labels = dates.map(d => {
      const parts = d.split('-').map(s => parseInt(s, 10));
      const dt = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
      return Utilities.formatDate(dt, CONFIG.REPORT_TZ, 'MMM d');
    });
  }
  const seriesFor = (s, key) => {
    const map = {};
    (s.series || []).forEach(p => { map[p.isoDate] = p[key]; });
    return dates.map(d => map[d] == null ? null : map[d]);
  };
  return {
    labels: labels,
    scTotalSales: seriesFor(sc, 'totalSales'),
    vcTotalSales: seriesFor(vc, 'totalSales'),
    combinedTotalSales: seriesFor(combined, 'totalSales'),
    isWeekly: isWeekly,
  };
}

// ===========================================================================
// SLACK MESSAGE
// ===========================================================================
function buildSlackMessage_(view) {
  if (view.combined.error) {
    return { text: `:warning: TrueStart dashboard error: ${view.combined.error}` };
  }
  const c = view.combined;
  const lines = [
    `*TrueStart Coffee · Daily Performance · ${view.reportingDate}*`,
    `Day ${view.daysElapsed} of ${view.daysInMonth} · ${view.daysRemaining} days remaining`,
    `_MoM comparisons are apples-to-apples (day 1 → day ${view.daysElapsed})_`,
    '',
    '*Combined (SC + VC)*',
  ];
  c.rows.forEach(r => {
    lines.push(`• *${r.k}*: ${r.curr} vs ${r.lm} prior [${r.delta}]`);
  });
  lines.push('');
  if (!view.sc.error) lines.push(`_SC MTD: ${view.sc.rows[0].curr}_`);
  if (!view.vc.error) lines.push(`_VC MTD: ${view.vc.rows[0].curr}_`);
  const url = ScriptApp.getService().getUrl();
  if (url) lines.push(`<${url}|Open dashboard>`);
  return { text: lines.join('\n') };
}

// ===========================================================================
// UTILITIES
// ===========================================================================
function parseRow_(row, display) {
  return {
    // Parse date from the display string (e.g. "05/17/26") rather than the
    // JS Date object Sheets returns, which can drift across timezones.
    date: parseDateFromDisplay_(display ? display[COL.DATE] : null) || parseDate_(row[COL.DATE]),
    adSpend: num_(row[COL.AD_SPEND]),
    adSales: num_(row[COL.AD_SALES]),
    acos: num_(row[COL.ACOS]),
    totalSales: num_(row[COL.TOTAL_SALES]),
    tacos: num_(row[COL.TOTAL_ACOS]),
    clicks: num_(row[COL.CLICKS]),
    orders: num_(row[COL.ORDERS]),
    cpc: num_(row[COL.CPC]),
    cr: num_(row[COL.CR]),
    aov: num_(row[COL.AOV]),
    auditGoal: row[COL.AUDIT_GOAL],
    totalOrderItems: num_(row[COL.TOTAL_ORDER_ITEMS]),
  };
}

/**
 * Parse a date from its display-cell string. Handles m/d/yy, m/d/yyyy,
 * mm/dd/yyyy. Returns a JS Date anchored at noon LOCAL TIME (not UTC) for
 * the parsed year/month/day. Noon ensures formatDate in any reasonable TZ
 * still returns the same calendar date.
 */
function parseDateFromDisplay_(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const month = parseInt(m[1], 10);
  const day = parseInt(m[2], 10);
  let year = parseInt(m[3], 10);
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Noon local time — far from any midnight boundary, so formatDate is stable
  return new Date(year, month - 1, day, 12, 0, 0);
}

/**
 * UK-style date parser (DD/MM/YYYY). The Live Forecast and Summary sheets
 * use this format — e.g. "01/05/2026" means 1st of May 2026, not Jan 5.
 */
function parseDateFromDisplayUK_(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  let year = parseInt(m[3], 10);
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(year, month - 1, day, 12, 0, 0);
}

function emptySummary_(label, error) {
  return { label: label, error: error, latestDateStr: null, daysElapsed: 0, daysInMonth: 0,
           latestMonth: 0, latestYear: 0,
           mtd: aggregate_([]), lastMonth: aggregate_([]),
           projection: { spend: 0, adSales: 0, totalSales: 0 }, series: [],
           ytdActualTotalSales: 0 };
}

function todayInReportTz_() {
  // Midnight today, anchored in REPORT_TZ, returned as a Date object
  const tz = CONFIG.REPORT_TZ;
  const todayStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  return new Date(todayStr + 'T23:59:59');
}

function parseDate_(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }
  return null;
}

function num_(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const isPct = v.includes('%');
    const n = parseFloat(v.replace(/[£$,\s%]/g, ''));
    if (isNaN(n)) return 0;
    return isPct ? n / 100 : n;
  }
  return 0;
}

function avg_(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function money_(n) {
  if (n == null || isNaN(n)) return '—';
  const neg = n < 0;
  const v = CONFIG.CURRENCY + Math.round(Math.abs(n)).toLocaleString('en-GB');
  return neg ? '-' + v : v;
}

function pctRaw_(d) {
  if (d == null || isNaN(d)) return '—';
  return (d * 100).toFixed(2) + '%';
}

function pctFmt_(d) {
  if (d == null) return '—';
  const sign = d >= 0 ? '+' : '';
  return sign + (d * 100).toFixed(1) + '%';
}

function bpsFmt_(d) {
  if (d == null || isNaN(d)) return '—';
  const sign = d >= 0 ? '+' : '';
  return sign + Math.round(d) + ' bps';
}

function escapeHtml_(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ===========================================================================
// TRIGGERS
// ===========================================================================
function installTriggers() {
  removeTriggersFor_('postDaily');
  ScriptApp.newTrigger('postDaily')
    .timeBased()
    .everyDays(1)
    .atHour(2)
    .create();
  console.log('Daily postDaily trigger installed for 2 AM (script timezone).');
}

function removeTriggersFor_(handlerName) {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === handlerName)
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// Manual tests
function testView() {
  const v = getDashboardView_({ skipCache: true });
  console.log(JSON.stringify(v, null, 2));
}

/**
 * Debug: dump the P&L tab's header row + each tracked metric row so we can
 * confirm the row map and month columns line up with the live sheet.
 */
function debugPL() {
  if (!CONFIG.PL_SPREADSHEET_ID) {
    console.log('Missing PL_SPREADSHEET_ID');
    return;
  }
  const ss = SpreadsheetApp.openById(CONFIG.PL_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.PL_TAB);
  if (!sheet) {
    console.log(`Tab "${CONFIG.PL_TAB}" not found. Available tabs:`);
    ss.getSheets().forEach(s => console.log(`  "${s.getName()}"`));
    return;
  }
  const data = readPLMonthly_();
  if (data.error) { console.log('readPLMonthly_ error: ' + data.error); return; }
  console.log('Resolved rows (by label): ' + JSON.stringify(data.resolvedRows));
  console.log('Months on sheet: ' + data.monthOrder.join(', '));
  console.log('Latest month: ' + data.latestMonthKey);
  ['2026-01', '2026-02', '2026-03'].forEach(k => {
    if (data.months[k]) console.log(k + ' => ' + JSON.stringify(data.months[k]));
  });
}

/**
 * Verify the Cumulative YoY chart lands where expected (compare to the ops tool).
 * Logs day counts + cumulative totals per year so any 2025 coverage gap is obvious:
 * if priorDays_thruLatest is well below currDays_thruLatest, the 2025 series has
 * holes and the % will read high.
 */
function debugYoy() {
  if (!CONFIG.SPREADSHEET_ID) { console.log('Missing SPREADSHEET_ID'); return; }
  const today = todayInReportTz_();
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const scRows = readTabRows_(ss, CONFIG.TABS.sc, 'SC', today);
  const vcRows = readTabRows_(ss, CONFIG.TABS.vc, 'VC', today);
  const combinedRows = readTabRows_(ss, CONFIG.TABS.combined, 'Combined', today);
  if (combinedRows.error) { console.log('Combined read error: ' + combinedRows.error); return; }
  const latestDataDate = pickGlobalCutoff_([scRows, vcRows, combinedRows]);
  const y = buildYoySeries_(combinedRows.rows, today, latestDataDate);
  const li = y.latestIdx;

  let cumCurr = 0, cumPrior = 0, nCurr = 0, nPrior = 0, nPriorFull = 0;
  for (let i = 0; i <= li; i++) {
    if (y.currDaily[i] != null) { cumCurr += y.currDaily[i]; nCurr++; }
    if (y.priorDaily[i] != null) { cumPrior += y.priorDaily[i]; nPrior++; }
  }
  y.priorDaily.forEach(v => { if (v != null) nPriorFull++; });

  console.log(JSON.stringify({
    currYear: y.currYear,
    priorYear: y.priorYear,
    latestDay: y.dayLabels[li] + ' (idx ' + li + ')',
    currDays_thruLatest: nCurr,
    priorDays_thruLatest: nPrior,        // should ≈ (li + 1); a shortfall = 2025 gaps
    priorDays_fullYear: nPriorFull,
    cumCurr_thruLatest: Math.round(cumCurr),
    cumPrior_thruLatest: Math.round(cumPrior),
    cumulativeYoYpct: (cumPrior > 0 ? ((cumCurr / cumPrior - 1) * 100).toFixed(2) + '%' : 'n/a'),
    latestDay_curr: y.currDaily[li],
    latestDay_prior: y.priorDaily[li],
  }, null, 2));
}

function testSlackPost() {
  const today = Utilities.formatDate(new Date(), CONFIG.REPORT_TZ, 'yyyy-MM-dd');
  PropertiesService.getScriptProperties().deleteProperty(`slack-sent:${today}`);
  postDaily();
}

function clearViewCache() {
  const cache = CacheService.getScriptCache();
  // View cache (current + legacy versions)
  const viewKeys = [
    'ts-view-v18:{"mode":"mtd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v18:{"mode":"ytd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v17:{"mode":"mtd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v17:{"mode":"ytd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v16:{"mode":"mtd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v16:{"mode":"ytd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v15:{"mode":"mtd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v15:{"mode":"ytd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v14:{"mode":"mtd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v14:{"mode":"ytd","rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v13:{"mode":"mtd","asOfDate":null,"rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v12:{"mode":"mtd","asOfDate":null,"rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v11:{"mode":"mtd","asOfDate":null,"rangeStart":null,"rangeEnd":null,"month":null,"year":null}',
    'ts-view-v10', 'ts-view-v9', 'ts-view-v8', 'ts-view-v7',
  ];
  // Row cache: build today + last 3 days' keys (each tab × each day)
  const tz = CONFIG.REPORT_TZ;
  const rowKeys = [];
  const stvKeys = [];
  const forecastKeys = [];
  const plKeys = [];
  for (let i = 0; i < 3; i++) {
    const d = new Date(Date.now() - i * 24 * 3600 * 1000);
    const dStr = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
    Object.values(CONFIG.TABS).forEach(tabName => {
      rowKeys.push('ts-rows-v2:' + tabName + ':' + dStr);  // current
      rowKeys.push('ts-rows-v1:' + tabName + ':' + dStr);  // legacy cleanup
    });
    plKeys.push('ts-pl-v2:' + dStr);
    plKeys.push('ts-profit-rows-v1:' + dStr);  // legacy cleanup (old Daily Sales reader)
  }
  // Forecast cache: current + last 2 years
  const currentYear = parseInt(Utilities.formatDate(new Date(), tz, 'yyyy'), 10);
  for (let y = currentYear - 1; y <= currentYear + 1; y++) {
    forecastKeys.push('ts-forecast-v2:' + y);             // current (20% TACoS view)
    forecastKeys.push('ts-forecast-v1:' + y);             // legacy cleanup (old Live Forecast tab)
    stvKeys.push('ts-stv-v2:' + y);                       // current (per-year, per-quarter)
    for (let m = 1; m <= 12; m++) {
      stvKeys.push('ts-stv-v1:' + y + '-' + m);           // legacy cleanup (old per-month)
    }
  }
  cache.removeAll([...viewKeys, ...rowKeys, ...forecastKeys, ...stvKeys, ...plKeys]);
  console.log('Cleared ' + (viewKeys.length + rowKeys.length + forecastKeys.length + stvKeys.length + plKeys.length) + ' cache keys.');
}
