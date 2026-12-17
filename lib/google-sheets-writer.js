// lib/google-sheets-writer.js

function columnLetter(count) {
  let n = count;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

async function overwriteSheetRange({ accessToken, sheetId, tabName, rows, columnCount }) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Refusing to overwrite "${tabName}" with 0 rows`);
  }

  const lastColumn = columnLetter(columnCount || rows[0].length);

  // Write the new data first. Only a range exactly as tall as `rows` is touched, so the sheet
  // is never empty at any point in time even if the clear-leftovers step below fails.
  const updateRange = encodeURIComponent(`${tabName}!A2`);
  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${updateRange}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: rows }),
    }
  );
  if (!updateRes.ok) {
    throw new Error(`Sheets update failed (${updateRes.status}) for "${tabName}"`);
  }

  // Then clear whatever leftover rows sit below the freshly-written data (e.g. a previous,
  // longer run), limited to this tab's real column width.
  const clearRange = encodeURIComponent(`${tabName}!A${rows.length + 2}:${lastColumn}100000`);
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${clearRange}:clear`,
    { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!clearRes.ok) {
    throw new Error(`Sheets clear failed (${clearRes.status}) for "${tabName}"`);
  }
}

async function overwriteSheetBand({ accessToken, sheetId, tabName, startRow, bandSize, rows, columnCount }) {
  if (!Array.isArray(rows)) {
    throw new Error(`overwriteSheetBand requires an array of rows for "${tabName}"`);
  }
  if (rows.length > bandSize) {
    throw new Error(`Band overflow: ${rows.length} rows exceeds band size ${bandSize} for "${tabName}" starting at row ${startRow}`);
  }

  const lastColumn = columnLetter(columnCount);

  if (rows.length > 0) {
    const updateRange = encodeURIComponent(`${tabName}!A${startRow}`);
    const updateRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${updateRange}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: rows }),
      }
    );
    if (!updateRes.ok) {
      throw new Error(`Sheets update failed (${updateRes.status}) for "${tabName}" band at row ${startRow}`);
    }
  }

  const clearStartRow = startRow + rows.length;
  const clearEndRow = startRow + bandSize - 1;
  if (clearStartRow <= clearEndRow) {
    const clearRange = encodeURIComponent(`${tabName}!A${clearStartRow}:${lastColumn}${clearEndRow}`);
    const clearRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${clearRange}:clear`,
      { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!clearRes.ok) {
      throw new Error(`Sheets clear failed (${clearRes.status}) for "${tabName}" band at row ${startRow}`);
    }
  }
}

// History tabs grow by appending. The tab is created (with a header row) on first use.
async function ensureTab({ accessToken, sheetId, tabName, header }) {
  const meta = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!meta.ok) throw new Error(`Sheets metadata failed (${meta.status})`);
  if ((await meta.json()).sheets.some(t => t.properties.title === tabName)) return false;
  const add = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tabName } } }] }) });
  if (!add.ok) throw new Error(`Could not create tab "${tabName}" (${add.status})`);
  const put = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName + '!A1')}?valueInputOption=RAW`, {
    method: 'PUT', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ values: [header] }) });
  if (!put.ok) throw new Error(`Could not write header to "${tabName}" (${put.status})`);
  return true;
}
async function readColumn({ accessToken, sheetId, tabName, column = 'A' }) {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tabName}!${column}:${column}`)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`Sheets read failed (${r.status}) for "${tabName}"`);
  return ((await r.json()).values || []).map(v => v[0]);
}
async function readRows({ accessToken, sheetId, tabName, range }) {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tabName}!${range}`)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`Sheets read failed (${r.status}) for "${tabName}"`);
  return (await r.json()).values || [];
}
// Reads only the rows whose date (column A) falls in [from, to], plus the header. Finds the matching row
// runs from the date column alone, so the cost no longer grows with the whole history. Rows need not be in order.
async function readRowsBetween({ accessToken, sheetId, tabName, from, to, lastColumn = 'L' }) {
  const dates = await readColumn({ accessToken, sheetId, tabName });
  const runs = [];
  dates.forEach((d, i) => {
    if (i === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(d || '') || d < from || d > to) return;
    const last = runs[runs.length - 1];
    if (last && last[1] === i) last[1] = i + 1; else runs.push([i, i + 1]);
  });
  if (runs.length > 20) runs.splice(0, runs.length, [runs[0][0], runs[runs.length - 1][1]]); // too fragmented: one span, filtered below
  const ranges = [`${tabName}!A1:${lastColumn}1`, ...runs.map(([a, b]) => `${tabName}!A${a + 1}:${lastColumn}${b}`)];
  const qs = ranges.map(r => 'ranges=' + encodeURIComponent(r)).join('&');
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet?${qs}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`Sheets read failed (${r.status}) for "${tabName}"`);
  const [head, ...parts] = (await r.json()).valueRanges.map(v => v.values || []);
  return [head[0] || [], ...parts.flat().filter(row => row[0] >= from && row[0] <= to)];
}
async function appendRows({ accessToken, sheetId, tabName, rows }) {
  if (!Array.isArray(rows) || !rows.length) throw new Error(`Refusing to append 0 rows to "${tabName}"`);
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ values: rows }) });
  if (!r.ok) throw new Error(`Sheets append failed (${r.status}) for "${tabName}"`);
}

module.exports = { overwriteSheetRange, overwriteSheetBand, ensureTab, readColumn, readRows, readRowsBetween, appendRows };
