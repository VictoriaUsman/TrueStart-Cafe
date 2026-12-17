/**
 * Cross-Channel archive (bound to the "TrueStart Cross-Channel Archive" Google Sheet).
 *
 * Reads the Seller Central GET_SALES_AND_TRAFFIC_REPORT sheets that the report tool drops in a Drive
 * folder, parses them, and upserts one row per UK day into the AmazonSC_Daily tab (and per-ASIN rows
 * into AmazonSC_AsinDaily for single-day files). Vercel only reads the tabs; it does no report compute.
 *
 * Script Properties:  VC_REPORT_FOLDER_ID (flat folder of Vendor Sales report sheets), REPORT_FOLDER_ID  (ROOT folder of the report tool; the script walks its dated subfolders)
 * Setup: run setup() once (creates tabs + a daily trigger), approve permissions.
 * Report days are UK marketplace days (Europe/London). Nothing here changes ads or listings.
 */
var CC = {
  TZ: 'Europe/London', CURRENCY: 'GBP', PROVISIONAL_DAYS: 3, // PROVISIONAL_DAYS: confirm with the Amazon analysts
  DAILY_TAB: 'AmazonSC_Daily', ASIN_TAB: 'AmazonSC_AsinDaily', LOG_TAB: 'ArchiveLog',
  DAILY_HEADER: ['day', 'orderedSales', 'orderedSalesB2B', 'unitsOrdered', 'orderItems', 'shippedSales', 'unitsRefunded', 'sessions', 'pageViews', 'provisional', 'currency', 'pulledAt', 'sourceFile'],
  ASIN_HEADER: ['day', 'parentAsin', 'childAsin', 'orderedSales', 'unitsOrdered', 'pulledAt', 'sourceFile'],
  LOG_HEADER: ['processedAt', 'fileId', 'fileName', 'result'],
  // Vendor Central (1P) Sales, Sourcing view, retail. SHIPPED measures only; ordered is not in this report.
  // Meta + Google daily spend archive (accumulates beyond Windsor's ~90-day window). One row per day+platform+campaign.
  SPEND_TAB: 'AdSpend_Daily', SPEND_HEADER: ['day', 'platform', 'campaignId', 'campaign', 'spend', 'currency', 'pulledAt'],
  SPEND_ACCOUNTS: { meta: { connector: 'facebook', accountId: '732629205086', spendField: 'spend' }, google: { connector: 'google_ads', accountId: '779-598-7920', spendField: 'cost' } },
  SPEND_REFRESH_DAYS: 14,
  VC_PROVISIONAL_DAYS: 7, // ASSUMPTION until revision size is measured from repeated pulls
  VC_DAILY_TAB: 'AmazonVC_Daily', VC_ASIN_TAB: 'AmazonVC_AsinDaily',
  VC_DAILY_HEADER: ['day', 'shippedRevenue', 'shippedCogs', 'shippedUnits', 'customerReturns', 'provisional', 'currency', 'pulledAt', 'sourceFile'],
  VC_ASIN_HEADER: ['day', 'asin', 'shippedRevenue', 'shippedCogs', 'shippedUnits', 'customerReturns', 'pulledAt', 'sourceFile']
};

// ---------- pure functions (also unit-tested in Node) ----------
function ccIsoOk_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s; }
function ccAddDays_(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function ccCell_(v) { return v === null || v === undefined ? '' : String(v).trim(); }

function ccSections_(rows) {
  var out = {}, name = null, header = null;
  rows.forEach(function (row) {
    var first = ccCell_(row[0]);
    if (first.indexOf('# ') === 0) { name = first.slice(2).trim(); header = null; out[name] = { header: null, rows: [] }; return; }
    if (!name || row.every(function (c) { return ccCell_(c) === ''; })) return;
    if (!header) { header = row.map(ccCell_); out[name].header = header; return; }
    var o = {}; header.forEach(function (h, i) { o[h] = ccCell_(row[i]); }); out[name].rows.push(o);
  });
  return out;
}
function ccNeed_(sec, name, cols) {
  if (!sec || !sec.header) throw new Error('Report is missing the ' + name + ' section');
  cols.forEach(function (c) { if (sec.header.indexOf(c) < 0) throw new Error('Report is missing column ' + c); });
}
function ccNum_(row, col) {
  var v = row[col];
  if (v === '' || v === undefined || isNaN(Number(v))) throw new Error('Invalid value for ' + col);
  return Number(v);
}

/** Only TrueStart Coffee UK Sales & Traffic report sheets are accepted (other accounts/markets share the folder tree). */
function ccIsReportName(name) { return /^GET_SALES_AND_TRAFFIC_REPORT_\d{4}-\d{2}-\d{2}(_to_\d{4}-\d{2}-\d{2})?_TrueStartCoffee_UK$/.test(name); }
/** Run-date folders (YYYY-MM-DD) within `days` of today are scanned daily; days=null scans all (backfill). */
function ccShouldScanDateFolder(name, todayIso, days) {
  if (!ccIsoOk_(name)) return false;
  return days === null || days === undefined || name >= ccAddDays_(todayIso, -days);
}

// Two name forms: ..._<date>_... (1-day jobs) and ..._<start>_to_<end>_... (range jobs). Days always come from the rows, not the name:
// Amazon returns one extra trailing day beyond the named end date (a file named 12-10 holds 12-10 and 12-11).
function ccIsVcReportName(name) { return /^GET_VENDOR_SALES_REPORT_\d{4}-\d{2}-\d{2}(_to_\d{4}-\d{2}-\d{2})?_TrueStartCoffee Vendor_UK$/.test(name); }

/** Vendor Sales report: one row per day (salesAggregate) and per day+ASIN (salesByAsin). A day is only accepted
 *  when its ASIN rows reconcile to the aggregate for revenue, COGS and units. Shipped revenue and COGS stay separate. */
function ccParseVendorReport(rows, opts) {
  opts = opts || {};
  var s = ccSections_(rows), ag = s.salesAggregate, ba = s.salesByAsin;
  var cols = ['startDate', 'endDate', 'customerReturns', 'shippedCogs.amount', 'shippedCogs.currencyCode', 'shippedRevenue.amount', 'shippedRevenue.currencyCode', 'shippedUnits'];
  ccNeed_(ag, 'salesAggregate', cols);
  ccNeed_(ba, 'salesByAsin', ['asin'].concat(cols));
  function check(r) {
    if (!ccIsoOk_(r.startDate) || r.startDate !== r.endDate) throw new Error('Vendor rows must be single days');
    if (r['shippedCogs.currencyCode'] !== CC.CURRENCY || r['shippedRevenue.currencyCode'] !== CC.CURRENCY) throw new Error('Unexpected currency for ' + r.startDate);
    return { day: r.startDate, shippedRevenue: ccNum_(r, 'shippedRevenue.amount'), shippedCogs: ccNum_(r, 'shippedCogs.amount'), shippedUnits: ccNum_(r, 'shippedUnits'), customerReturns: ccNum_(r, 'customerReturns') };
  }
  var days = [], seen = {};
  ag.rows.forEach(function (r) {
    var d = check(r);
    if (seen[d.day]) throw new Error('Duplicate report day ' + d.day);
    seen[d.day] = d;
    d.provisional = !!opts.asOf && d.day > ccAddDays_(opts.asOf, -CC.VC_PROVISIONAL_DAYS);
    d.currency = CC.CURRENCY; days.push(d);
  });
  var asins = [], sums = {}, asinSeen = {};
  ba.rows.forEach(function (r) {
    var a = check(r); a.asin = r.asin;
    if (!seen[a.day]) throw new Error('ASIN row for a day missing from the aggregate: ' + a.day);
    var k = a.day + '|' + a.asin; if (asinSeen[k]) throw new Error('Duplicate ASIN row ' + k); asinSeen[k] = true;
    var t = sums[a.day] = sums[a.day] || { rev: 0, cogs: 0, units: 0 };
    t.rev += a.shippedRevenue; t.cogs += a.shippedCogs; t.units += a.shippedUnits; asins.push(a);
  });
  days.forEach(function (d) {
    var t = sums[d.day] || { rev: 0, cogs: 0, units: 0 };
    if (Math.abs(t.rev - d.shippedRevenue) > 0.02 || Math.abs(t.cogs - d.shippedCogs) > 0.02 || t.units !== d.shippedUnits) throw new Error('ASIN rows do not reconcile to the daily total for ' + d.day);
  });
  return { days: days, asins: asins };
}

/** Windsor rows -> archive rows. Rows from any other connected account are dropped (Windsor does not reliably filter);
 *  a malformed row fails the whole pull so a partial result is never stored. Multiple rows for a campaign/day are summed. */
function ccParseAdSpend(rows, platform) {
  var cfg = CC.SPEND_ACCOUNTS[platform];
  if (!cfg) throw new Error('Unknown platform ' + platform);
  if (!Array.isArray(rows)) throw new Error('Malformed Windsor response');
  var byKey = {}, order = [];
  rows.forEach(function (r) {
    if (String(r.account_id) !== cfg.accountId) return;
    var day = String(r.date || '').slice(0, 10), spend = Number(r[cfg.spendField]);
    if (!ccIsoOk_(day) || r[cfg.spendField] === '' || r[cfg.spendField] === null || r[cfg.spendField] === undefined || !isFinite(spend)) throw new Error('Malformed Windsor spend row');
    var id = r.campaign_id === undefined || r.campaign_id === null ? '' : String(r.campaign_id);
    var k = day + '|' + platform + '|' + id + '|' + (id ? '' : r.campaign);
    if (!byKey[k]) { byKey[k] = { day: day, platform: platform, campaignId: id, campaign: r.campaign || '', spend: 0, currency: r.currency || '' }; order.push(k); }
    byKey[k].spend += spend;
  });
  return order.map(function (k) { byKey[k].spend = Math.round(byKey[k].spend * 100) / 100; return byKey[k]; });
}

/** rows: 2D array from the report sheet. opts: {asOf: 'YYYY-MM-DD' (UK day of the pull)} */
function ccParseReport(rows, opts) {
  opts = opts || {};
  var s = ccSections_(rows), bd = s.salesAndTrafficByDate, ba = s.salesAndTrafficByAsin;
  ccNeed_(bd, 'salesAndTrafficByDate', ['date', 'salesByDate.orderedProductSales.amount', 'salesByDate.orderedProductSales.currencyCode']);
  ccNeed_(ba, 'salesAndTrafficByAsin', ['childAsin', 'salesByAsin.orderedProductSales.amount']);
  var days = [], seen = {};
  bd.rows.forEach(function (r) {
    if (!ccIsoOk_(r.date)) throw new Error('Invalid report date');
    if (seen[r.date]) throw new Error('Duplicate report day ' + r.date);
    seen[r.date] = true;
    if (r['salesByDate.orderedProductSales.currencyCode'] !== CC.CURRENCY) throw new Error('Unexpected currency for ' + r.date);
    var prov = !!opts.asOf && r.date > ccAddDays_(opts.asOf, -CC.PROVISIONAL_DAYS);
    var sales = ccNum_(r, 'salesByDate.orderedProductSales.amount'), items = ccNum_(r, 'salesByDate.totalOrderItems'), sess = ccNum_(r, 'trafficByDate.sessions');
    var trafficMissing = prov || (sess === 0 && items > 0); // zero sessions with orders = not populated yet
    days.push({
      day: r.date, orderedSales: sales, orderedSalesB2B: ccNum_(r, 'salesByDate.orderedProductSalesB2B.amount'),
      unitsOrdered: ccNum_(r, 'salesByDate.unitsOrdered'), orderItems: items,
      shippedSales: prov ? null : ccNum_(r, 'salesByDate.shippedProductSales.amount'),
      unitsRefunded: prov ? null : ccNum_(r, 'salesByDate.unitsRefunded'),
      sessions: trafficMissing ? null : sess, pageViews: trafficMissing ? null : ccNum_(r, 'trafficByDate.pageViews'),
      provisional: prov, currency: CC.CURRENCY
    });
  });
  var asins = ba.rows.map(function (r) {
    return { parentAsin: r.parentAsin, childAsin: r.childAsin, orderedSales: ccNum_(r, 'salesByAsin.orderedProductSales.amount'), unitsOrdered: ccNum_(r, 'salesByAsin.unitsOrdered') };
  });
  var dayTotal = days.reduce(function (a, d) { return a + d.orderedSales; }, 0), asinTotal = asins.reduce(function (a, x) { return a + x.orderedSales; }, 0);
  // Range files: the ASIN section spans one extra trailing day beyond the date section and its rows are not archived, so only single-day files are reconciled.
  if (days.length === 1 && Math.abs(dayTotal - asinTotal) > 0.02) throw new Error('ASIN rows (' + asinTotal.toFixed(2) + ') do not reconcile to daily total (' + dayTotal.toFixed(2) + ')');
  return { days: days, asins: asins };
}

/** Keyed upsert by `keyOf`. Newer pulls overwrite; a stale pull never overwrites a newer one. Idempotent. */
function ccMerge(existing, incoming, keyOf, pulledAt) {
  var map = {}, order = [];
  existing.forEach(function (r) { var k = keyOf(r); if (!(k in map)) order.push(k); map[k] = r; });
  var seen = {};
  incoming.forEach(function (r) {
    var k = keyOf(r);
    if (seen[k]) throw new Error('Duplicate key ' + k + ' in pull');
    seen[k] = true;
    if (map[k] && map[k].pulledAt && String(map[k].pulledAt) > pulledAt) return;
    if (!(k in map)) order.push(k);
    var copy = {}; for (var p in r) copy[p] = r[p]; copy.pulledAt = pulledAt; map[k] = copy;
  });
  return order.sort().map(function (k) { return map[k]; });
}
function ccToRows_(objs, header) { return objs.map(function (o) { return header.map(function (h) { return o[h] === null || o[h] === undefined ? '' : o[h]; }); }); }

// ---------- Apps Script runtime ----------
function setup() {
  var ss = SpreadsheetApp.getActive();
  [[CC.SPEND_TAB, CC.SPEND_HEADER], [CC.DAILY_TAB, CC.DAILY_HEADER], [CC.ASIN_TAB, CC.ASIN_HEADER], [CC.VC_DAILY_TAB, CC.VC_DAILY_HEADER], [CC.VC_ASIN_TAB, CC.VC_ASIN_HEADER], [CC.LOG_TAB, CC.LOG_HEADER]].forEach(function (t) {
    var sh = ss.getSheetByName(t[0]) || ss.insertSheet(t[0]);
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, t[1].length).setValues([t[1]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  ScriptApp.getProjectTriggers().filter(function (t) { return (t.getHandlerFunction() === 'processNewReports' || t.getHandlerFunction() === 'processVendorReports' || t.getHandlerFunction() === 'syncAdSpend'); }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  // The tool pulls at 03:00 UTC; run an hour later. Set the project timezone to UTC (appsscript.json) so atHour(4) = 04:00 UTC.
  ScriptApp.newTrigger('processNewReports').timeBased().everyDays(1).atHour(4).create();
  ScriptApp.newTrigger('syncAdSpend').timeBased().everyDays(1).atHour(5).create();
  ScriptApp.newTrigger('processVendorReports').timeBased().everyDays(1).atHour(4).nearMinute(30).create();
}

function ccReadTab_(sh, header) {
  var last = sh.getLastRow(); if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, header.length).getValues().map(function (row) {
    var o = {}; header.forEach(function (h, i) { o[h] = row[i] === '' ? null : row[i]; });
    if (o.day instanceof Date) o.day = Utilities.formatDate(o.day, CC.TZ, 'yyyy-MM-dd');
    return o;
  });
}
function ccWriteTab_(sh, header, objs) {
  sh.getRange(2, 1, Math.max(sh.getLastRow(), 2), header.length).clearContent();
  if (objs.length) sh.getRange(2, 1, objs.length, header.length).setValues(ccToRows_(objs, header));
}
function ccReportRows_(fileId) {
  var book = SpreadsheetApp.openById(fileId), tz = book.getSpreadsheetTimeZone();
  // getValues keeps full numeric precision; date cells (if Sheets auto-converted the date column) become ISO text.
  return book.getSheets()[0].getDataRange().getValues().map(function (row) {
    return row.map(function (c) { return c instanceof Date ? Utilities.formatDate(c, tz, 'yyyy-MM-dd') : c; });
  });
}

function processNewReports() { ccProcess_(10); }
/** One-off: scan every run-date folder (use after dropping a historic backfill report in). */
function backfillAll() { ccProcess_(null); }

// Folder layout written by the report tool: ROOT / <run date> / <account> / <market> / GET_SALES_AND_TRAFFIC_REPORT / <sheet>
function ccCollectFiles_(folder, depth, out) {
  var files = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
  while (files.hasNext()) { var f = files.next(); if (ccIsReportName(f.getName())) out.push(f); }
  if (depth <= 0) return;
  var subs = folder.getFolders();
  while (subs.hasNext()) ccCollectFiles_(subs.next(), depth - 1, out);
}

function ccProcess_(days) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var folderId = PropertiesService.getScriptProperties().getProperty('REPORT_FOLDER_ID');
    if (!folderId) throw new Error('Set the REPORT_FOLDER_ID script property');
    var ss = SpreadsheetApp.getActive(), log = ss.getSheetByName(CC.LOG_TAB);
    var done = {}; ccReadTab_(log, CC.LOG_HEADER).forEach(function (r) { if (r.result === 'ok') done[r.fileId] = true; });
    var todayIso = Utilities.formatDate(new Date(), CC.TZ, 'yyyy-MM-dd'), found = [];
    var runDirs = DriveApp.getFolderById(folderId).getFolders();
    while (runDirs.hasNext()) {
      var d = runDirs.next();
      if (ccShouldScanDateFolder(d.getName(), todayIso, days)) ccCollectFiles_(d, 4, found);
    }
    var todo = found.filter(function (f) { return !done[f.getId()]; });
    todo.sort(function (a, b) { return a.getDateCreated() - b.getDateCreated(); }); // oldest first so newer pulls win
    todo.forEach(function (f) {
      var result = 'ok';
      try {
        var pulledAt = f.getDateCreated().toISOString();
        var asOf = Utilities.formatDate(f.getDateCreated(), CC.TZ, 'yyyy-MM-dd');
        var parsed = ccParseReport(ccReportRows_(f.getId()), { asOf: asOf });
        var tag = function (r) { r.sourceFile = f.getName(); return r; };
        var dailySh = ss.getSheetByName(CC.DAILY_TAB);
        ccWriteTab_(dailySh, CC.DAILY_HEADER, ccMerge(ccReadTab_(dailySh, CC.DAILY_HEADER), parsed.days.map(tag), function (r) { return r.day; }, pulledAt));
        if (parsed.days.length === 1) { // ASIN rows are only per-day when the file covers a single day
          var day = parsed.days[0].day, asinSh = ss.getSheetByName(CC.ASIN_TAB);
          var rows = parsed.asins.map(function (a) { return tag({ day: day, parentAsin: a.parentAsin, childAsin: a.childAsin, orderedSales: a.orderedSales, unitsOrdered: a.unitsOrdered }); });
          var keep = ccReadTab_(asinSh, CC.ASIN_HEADER).filter(function (r) { return r.day !== day; }); // replace that whole day
          ccWriteTab_(asinSh, CC.ASIN_HEADER, keep.concat(rows.map(function (r) { r.pulledAt = pulledAt; return r; })).sort(function (a, b) { return (a.day + a.childAsin) < (b.day + b.childAsin) ? -1 : 1; }));
        }
      } catch (e) { result = 'error: ' + e.message; }
      log.appendRow([new Date().toISOString(), f.getId(), f.getName(), result]);
    });
  } finally { lock.releaseLock(); }
}

/** Vendor Central reports land flat in the folder in Script Property VC_REPORT_FOLDER_ID. */
function processVendorReports() { ccProcessVc_(14); }
function backfillVendor() { ccProcessVc_(null); }
function ccProcessVc_(days) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var folderId = PropertiesService.getScriptProperties().getProperty('VC_REPORT_FOLDER_ID');
    if (!folderId) throw new Error('Set the VC_REPORT_FOLDER_ID script property');
    var ss = SpreadsheetApp.getActive(), log = ss.getSheetByName(CC.LOG_TAB);
    var done = {}; ccReadTab_(log, CC.LOG_HEADER).forEach(function (r) { if (r.result === 'ok') done[r.fileId] = true; });
    var query = "'" + folderId + "' in parents and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false";
    if (days !== null) query += " and modifiedDate > '" + ccAddDays_(Utilities.formatDate(new Date(), CC.TZ, 'yyyy-MM-dd'), -days) + "'";
    var it = DriveApp.searchFiles(query), todo = [];
    while (it.hasNext()) { var f = it.next(); if (ccIsVcReportName(f.getName()) && !done[f.getId()]) todo.push(f); }
    todo.sort(function (a, b) { return a.getDateCreated() - b.getDateCreated(); });
    todo.forEach(function (f) {
      var result = 'ok';
      try {
        var pulledAt = f.getDateCreated().toISOString(), asOf = Utilities.formatDate(f.getDateCreated(), CC.TZ, 'yyyy-MM-dd');
        var parsed = ccParseVendorReport(ccReportRows_(f.getId()), { asOf: asOf });
        var tag = function (r) { r.sourceFile = f.getName(); return r; };
        var dSh = ss.getSheetByName(CC.VC_DAILY_TAB), aSh = ss.getSheetByName(CC.VC_ASIN_TAB);
        ccWriteTab_(dSh, CC.VC_DAILY_HEADER, ccMerge(ccReadTab_(dSh, CC.VC_DAILY_HEADER), parsed.days.map(tag), function (r) { return r.day; }, pulledAt));
        // ASIN rows: replace every day this file covers, but only if this pull is not older than what is stored.
        var covered = {}; parsed.days.forEach(function (d) { covered[d.day] = true; });
        var existing = ccReadTab_(aSh, CC.VC_ASIN_HEADER), stale = {};
        existing.forEach(function (r) { if (covered[r.day] && r.pulledAt && String(r.pulledAt) > pulledAt) stale[r.day] = true; });
        var keep = existing.filter(function (r) { return !covered[r.day] || stale[r.day]; });
        var fresh = parsed.asins.filter(function (a) { return !stale[a.day]; }).map(function (a) { a.pulledAt = pulledAt; return tag(a); });
        ccWriteTab_(aSh, CC.VC_ASIN_HEADER, keep.concat(fresh).sort(function (a, b) { return (a.day + a.asin) < (b.day + b.asin) ? -1 : 1; }));
      } catch (e) { result = 'error: ' + e.message; }
      log.appendRow([new Date().toISOString(), f.getId(), f.getName(), result]);
    });
  } finally { lock.releaseLock(); }
}

/** Daily: re-pull the last SPEND_REFRESH_DAYS days (conversions/spend settle) and upsert; older archived days are untouched.
 *  Needs Script Property WINDSOR_API_KEY. Backfill once with syncAdSpendBackfill() (as far back as Windsor returns). */
function syncAdSpend() { ccSyncSpend_(CC.SPEND_REFRESH_DAYS); }
/** ~3 years, fetched in 120-day windows so one slow or failed window cannot lose the rest. Safe to re-run. */
function syncAdSpendBackfill() { ccSyncSpend_(1100); }
function ccSyncSpend_(days) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var key = PropertiesService.getScriptProperties().getProperty('WINDSOR_API_KEY');
    if (!key) throw new Error('Set the WINDSOR_API_KEY script property');
    var today = Utilities.formatDate(new Date(), CC.TZ, 'yyyy-MM-dd'), end = ccAddDays_(today, -1), start = ccAddDays_(today, -days);
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(CC.SPEND_TAB), pulledAt = new Date().toISOString(), log = ss.getSheetByName(CC.LOG_TAB);
    var merged = ccReadTab_(sh, CC.SPEND_HEADER), WINDOW = 120;
    Object.keys(CC.SPEND_ACCOUNTS).forEach(function (platform) {
      var cfg = CC.SPEND_ACCOUNTS[platform];
      for (var from = start; from <= end; from = ccAddDays_(from, WINDOW)) {
        var to = ccAddDays_(from, WINDOW - 1); if (to > end) to = end;
        var result = 'ok';
        try {
          var url = 'https://connectors.windsor.ai/' + cfg.connector + '?' + ['api_key=' + encodeURIComponent(key), 'fields=' + ['campaign', 'campaign_id', 'date', 'currency', cfg.spendField, 'account_id'].join(','), 'account_id=' + encodeURIComponent(cfg.accountId), 'date_from=' + from, 'date_to=' + to].join('&');
          var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
          if (resp.getResponseCode() !== 200) throw new Error('Windsor HTTP ' + resp.getResponseCode());
          var json = JSON.parse(resp.getContentText());
          if (json.error) throw new Error('Windsor error: ' + json.error);
          var parsed = ccParseAdSpend(json.data, platform), fresh = {};
          parsed.forEach(function (r) { fresh[r.day] = true; });
          // Replace whole platform-days re-pulled in this window; keep everything else. A failed window changes nothing.
          merged = merged.filter(function (r) { return !(r.platform === platform && fresh[r.day]); }).concat(parsed.map(function (r) { r.pulledAt = pulledAt; return r; }));
        } catch (e) { result = 'error: ' + e.message; }
        log.appendRow([new Date().toISOString(), 'windsor:' + platform, 'AdSpend ' + from + '..' + to, result]);
      }
    });
    merged.sort(function (a, b) { var x = a.day + a.platform + a.campaignId + a.campaign, y = b.day + b.platform + b.campaignId + b.campaign; return x < y ? -1 : x > y ? 1 : 0; });
    ccWriteTab_(sh, CC.SPEND_HEADER, merged);
  } finally { lock.releaseLock(); }
}

if (typeof module !== 'undefined') module.exports = { CC: CC, ccParseReport: ccParseReport, ccMerge: ccMerge, ccIsReportName: ccIsReportName, ccIsVcReportName: ccIsVcReportName, ccParseAdSpend: ccParseAdSpend, ccParseVendorReport: ccParseVendorReport, ccShouldScanDateFolder: ccShouldScanDateFolder };
