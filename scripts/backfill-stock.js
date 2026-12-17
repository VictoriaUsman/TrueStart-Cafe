#!/usr/bin/env node
// One-off: backfill daily stock history into the ShopifySnapshots tab from Shopify's inventory report.
// Dry run by default (reads Shopify only, writes nothing). Add --write to append to the Google Sheet.
//   node scripts/backfill-stock.js [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--write]
// Only STOCK is backfilled. Price, compare-at and "can be bought" are blank for past days because Shopify
// keeps no history of them; they start with the first real daily snapshot.
const fs = require('fs');
const path = require('path');
for (const file of ['.env']) {
  const p = path.join(__dirname, '..', file);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const { fetchVariantSnapshot, snapshotRows, snapshotDate, HEADER } = require('../lib/shopify-snapshot');
const { addDays, daysBetween } = require('../lib/reporting-range');
const { getAccessToken } = require('../lib/google-sheets-auth');
const { ensureTab, readColumn, appendRows } = require('../lib/google-sheets-writer');

const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const WRITE = process.argv.includes('--write');
const CHUNK_DAYS = 10;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function shopifyql(q) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(`https://${process.env.SHOPIFY_SHOP_DOMAIN}/admin/api/2026-10/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': process.env.SHOPIFY_ACCESS_TOKEN },
      body: JSON.stringify({ query: 'query($q:String!){shopifyqlQuery(query:$q){tableData{rows} parseErrors}}', variables: { q } }) });
    const j = await r.json();
    const throttled = (j.errors || []).find(e => e.extensions && e.extensions.code === 'THROTTLED');
    if (throttled) { const wait = (throttled.extensions.retryAfterSeconds || 30) + 2; console.log(`  rate limited, waiting ${wait}s`); await sleep(wait * 1000); continue; }
    const res = j.data && j.data.shopifyqlQuery;
    if (j.errors || !res || (res.parseErrors || []).length || !res.tableData) throw new Error('Inventory query failed: ' + JSON.stringify(j.errors || res && res.parseErrors).slice(0, 200));
    return res.tableData.rows;
  }
  throw new Error('Still rate limited after 6 attempts');
}

(async () => {
  const { variants, shop } = await fetchVariantSnapshot(process.env);
  const today = snapshotDate(shop.ianaTimezone);
  const to = arg('to') || addDays(today, -1);
  const from = arg('from') || addDays(today, -365);
  // Variants that keep selling at zero stock (gift cards, made-to-order) legitimately go negative, so a zero would not mean "out".
  const live = new Map(snapshotRows(today, variants).map(r => [r[1], r]).filter(([, r]) => r[9] === 'yes' && r[10] === 'no'));
  console.log(`Backfill ${from} to ${to}: ${live.size} tracked live variants (stock-out rule applies to these only)`);

  const out = [];
  for (let s = from; s <= to; s = addDays(s, CHUNK_DAYS)) {
    const e = addDays(s, CHUNK_DAYS - 1) > to ? to : addDays(s, CHUNK_DAYS - 1);
    const rows = await shopifyql(`FROM inventory SHOW ending_inventory_units GROUP BY day, product_variant_id SINCE ${s} UNTIL ${e} ORDER BY day ASC LIMIT 10000`);
    if (rows.length >= 10000) throw new Error(`Chunk ${s}..${e} hit the row limit; lower CHUNK_DAYS`);
    for (const r of rows) {
      const meta = live.get(String(r.product_variant_id));
      const qty = Number(r.ending_inventory_units);
      if (!meta || !Number.isFinite(qty)) continue;
      // Same columns as a real snapshot; price, compare-at and availability are unknown for past days, so left blank.
      out.push([String(r.day).slice(0, 10), meta[1], meta[2], meta[3], meta[4], meta[5], '', '', qty, 'yes', 'no', '']);
    }
    console.log(`  ${s}..${e}: ${out.length} rows so far`);
    await sleep(1500);
  }
  const days = new Set(out.map(r => r[0]));
  console.log(`\n${out.length} rows over ${days.size} days`);
  // What the report will show: stock-outs are transitions from in stock to out, so permanently-zero variants make no marker.
  const { deriveSnapshotSignals, parseRecords } = require('../lib/cross-channel/sources/snapshot-signals');
  const events = deriveSnapshotSignals(parseRecords([HEADER, ...out]));
  const still = events.filter(e => e.end_at === to);
  console.log(`These rows would produce ${events.length} stock-out markers (${still.length} still out of stock on ${to}):`);
  events.slice(-8).forEach(e => console.log('  ' + e.start_at + '..' + e.end_at + '  ' + e.title));
  console.log('sample:', out.slice(0, 2).map(r => r.join(' | ')).join('\n        '));
  if (!WRITE) return console.log('\nDRY RUN: nothing written. Re-run with --write to append to the ShopifySnapshots tab.');

  const accessToken = await getAccessToken({ clientEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: process.env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n') });
  const sheet = { accessToken, sheetId: process.env.GOOGLE_SHEET_ID, tabName: 'ShopifySnapshots' };
  await ensureTab({ ...sheet, header: HEADER });
  const have = new Set(await readColumn(sheet));
  const fresh = out.filter(r => !have.has(r[0])); // never touch a date that already has rows
  console.log(`Skipping ${out.length - fresh.length} rows for dates already in the sheet; appending ${fresh.length}`);
  for (let i = 0; i < fresh.length; i += 5000) { await appendRows({ ...sheet, rows: fresh.slice(i, i + 5000) }); console.log(`  appended ${Math.min(i + 5000, fresh.length)}/${fresh.length}`); }
  console.log('Done.');
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
