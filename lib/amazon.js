// Read-only adapter for the supplied Apps Script reporting engine.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { getAccessToken } = require('./google-sheets-auth');

const SOURCES = {
  SPREADSHEET_ID: ['1XJkMGwrCv3aL67NC9ovx8dWL0dhSOoKDPnFYkH1-eyc', ["'TrueStart Coffee UK'!A:M", "'TS Coffee UK VC'!A:M", "'TS Coffee Combined'!A:M"]],
  FORECAST_SPREADSHEET_ID: ['1KYj9jvf6sznIpHBocLVolvsudi4W77--Mi-wuK64WLs', ["'STATIC | 20% TACoS View'!A1:H14"]],
  SUMMARY_SPREADSHEET_ID: ['1mymqna9KXEMri6N4zLIXg5KQmja9v5NM_lsUKnHb-AE', ["'Summary'!A1:AD50"]],
  PL_SPREADSHEET_ID: ['1L5ZKoIXODdYA5YgAPR-P8uoePml80CK-XB81wVFtxE4', ["'P&L - Breakdown'!A1:CB101"]],
};

const formatters = new Map();
function formatter(timeZone, kind, options) {
  const key = timeZone + ':' + kind;
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat('en-US', { timeZone, ...options }));
  return formatters.get(key);
}
function formatDate(date, timeZone, pattern) {
  const parts = formatter(timeZone, 'parts', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  const tokens = { yyyy: p.year, MM: p.month, M: String(+p.month), dd: p.day, d: String(+p.day), HH: p.hour, mm: p.minute,
    MMM: formatter(timeZone, 'month-short', { month: 'short' }).format(date), MMMM: formatter(timeZone, 'month-long', { month: 'long' }).format(date), EEE: formatter(timeZone, 'weekday', { weekday: 'short' }).format(date) };
  return pattern.replace(/'([^']*)'|yyyy|MMMM|MMM|MM|M|dd|d|HH|mm|EEE/g, (match, literal) => literal === undefined ? tokens[match] : literal);
}

function cellValue(cell = {}) {
  const v = cell.effectiveValue || {};
  // Apps Script getValues returns formula errors as strings, including unrelated
  // margin cells. Preserve that behavior rather than rejecting the whole P&L.
  if (v.errorValue) return cell.formattedValue || '#' + v.errorValue.type + '!';
  if (v.numberValue !== undefined) {
    const type = cell.effectiveFormat?.numberFormat?.type;
    if (type === 'DATE' || type === 'DATE_TIME') {
      // Calendar dates at noon avoid midnight drift between UTC and London.
      return new Date(Date.UTC(1899, 11, 30, 12) + Math.floor(v.numberValue) * 86400000);
    }
    return v.numberValue;
  }
  return v.stringValue ?? v.boolValue ?? '';
}

function sheetAdapter(sheet) {
  const grid = sheet.data?.[0] || {};
  const rows = grid.rowData || [];
  return {
    getName: () => sheet.properties.title,
    getLastRow: () => (grid.startRow || 0) + rows.length,
    getRange(row, col, height, width) {
      const read = display => Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => {
        const cell = rows[row - 1 + r - (grid.startRow || 0)]?.values?.[col - 1 + c - (grid.startColumn || 0)];
        return display ? (cell?.formattedValue ?? '') : cellValue(cell);
      }));
      return { getValues: () => read(false), getDisplayValues: () => read(true) };
    },
  };
}

async function loadSources(env, fetchImpl = fetch) {
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error('Google service account is not configured');
  const token = await getAccessToken({ clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, '\n'), scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' });
  const books = {}, properties = {};
  const results = await Promise.allSettled(Object.entries(SOURCES).map(async ([key, [defaultId, ranges]]) => {
    const id = env['AMAZON_' + key] || defaultId;
    properties[key] = id;
    const query = new URLSearchParams({ includeGridData: 'true', fields: 'sheets(properties(title),data(startRow,startColumn,rowData(values(effectiveValue,formattedValue,effectiveFormat(numberFormat)))))' });
    ranges.forEach(range => query.append('ranges', range));
    const response = await fetchImpl(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}?${query}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`${key}: Google Sheets returned ${response.status}`);
    const json = await response.json();
    const sheets = json.sheets.map(sheetAdapter);
    books[id] = { getSheetByName: name => sheets.find(s => s.getName() === name), getSheets: () => sheets };
    return key;
  }));
  const failures = results.filter(r => r.status === 'rejected');
  if (failures.length) throw new Error(failures.map(r => r.reason.message).join('; '));
  return { books, properties };
}

function createEngine({ books, properties }) {
  const context = vm.createContext({ Date, console, PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties[key] }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {} }) },
    Utilities: { formatDate }, SpreadsheetApp: { openById: id => books[id] } });
  // Only the checked-in, trusted source is executed. No sheet or request text is code.
  const source = fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8');
  vm.runInContext(source, context, { timeout: 5000 });
  return context;
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function renderReport(v, params) {
  const template = fs.readFileSync(path.join(__dirname, '../apps-script/Dashboard.html'), 'utf8');
  const css = template.match(/<style>([\s\S]*?)<\/style>/)[1];
  const body = template.match(/<body>([\s\S]*?)<script>/)[1];
  let code = 'let out="";';
  let offset = 0;
  for (const match of body.matchAll(/<\?([=!]?)([\s\S]*?)\?>/g)) {
    code += `out+=${JSON.stringify(body.slice(offset, match.index))};`;
    if (match[1] === '=') {
      // rowCls is a constant attribute fragment authored in the trusted template.
      code += match[2].trim() === 'rowCls' ? 'out+=rowCls;' : `out+=escapeHtml(${match[2]});`;
    } else if (match[1] === '!') throw new Error('Unexpected raw template output');
    else code += match[2];
    offset = match.index + match[0].length;
  }
  code += `out+=${JSON.stringify(body.slice(offset))};return out;`;
  const html = new Function('v', 'params', 'escapeHtml', code)(v, params, escapeHtml);
  return `<style>${css}\n:host{display:block;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#17191b;font-size:16px}:host{width:100%;min-width:0;contain:inline-size}.wrap{max-width:100%;min-width:0}section{max-width:100%;overflow-x:auto}.breakdown{grid-template-columns:repeat(2,minmax(0,1fr))}.breakdown>div{min-width:0}.selector .input-group{flex-wrap:wrap}.chart-wrap{min-width:0;max-width:100%}canvas{max-width:100%}@media(max-width:720px){.breakdown{grid-template-columns:minmax(0,1fr)}}header{margin:24px 0 18px}header h1{font-size:17px}section,.selector{border:1px solid #e3e7e9;border-radius:12px;box-shadow:0 2px 4px #16202a03;padding:24px}section h2{font-size:17px}.grid{gap:14px;grid-template-columns:repeat(4,minmax(0,1fr))}.tile.headline{grid-column:1/-1}@media(max-width:900px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}.tile{background:#fff;border-color:#e3e7e9;border-radius:10px;padding:20px;text-align:center}.tile.headline{background:#17191b;border-bottom:4px solid #FFCB05}.tile .label{font-size:11px;line-height:1.6;font-weight:700;letter-spacing:.7px}.tile .value{font-size:27px;letter-spacing:-.8px;margin:10px 0}.tile .delta,.meta{font-size:12px;line-height:1.7}.kv .row{font-size:14px;padding:10px 0}.tile .caveat{font-size:12px;line-height:1.6;margin-top:8px}.kv{border-color:#e3e7e9;padding:12px 18px}.mode-group{gap:7px}.mode-group label.radio{border-radius:7px;font-size:13px;padding:9px 13px}.mode-group label.radio.active{background:#17191b;color:#fff;border-color:#17191b}button{cursor:pointer;background:#ffcb05!important;color:#17191b!important;border:0!important;font-weight:700;padding:10px 18px!important;border-radius:7px!important}input{font-family:inherit;font-size:14px!important;border-color:#e3e7e9!important}table.pl th{font-size:11px;padding:12px;background:#f8f9fa}table.pl td{padding:13px 12px}button:focus-visible,input:focus-visible{outline:3px solid #b78d00;outline-offset:3px}.chart-wrap{margin-top:20px}@media(max-width:600px){section,.selector{padding:16px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.tile{padding:14px}.tile .value{font-size:23px}table.pl{font-size:12px}.chart-wrap.yoy{height:300px}}</style>${html}`;
}

module.exports = { SOURCES, loadSources, createEngine, renderReport, formatDate, cellValue, sheetAdapter };
