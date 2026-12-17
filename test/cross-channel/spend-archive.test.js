const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSpendRows, fetchSpendLong, toIsoDay, WINDSOR_MAX_DAYS } = require('../../lib/cross-channel/sources/spend-archive');
const { buildReport } = require('../../lib/cross-channel');

const H = ['day', 'platform', 'campaignId', 'campaign', 'spend', 'currency', 'pulledAt'];
const row = (day, platform, id, spend, campaign = 'C') => [day, platform, id, campaign, spend, 'GBP', '2026-12-14T09:26:00.000Z'];

test('toIsoDay accepts ISO text and Sheets serial numbers', () => {
  assert.equal(toIsoDay('2024-01-08'), '2024-01-08');
  assert.equal(toIsoDay(45299), '2024-01-08'); // 2024-01-08 as a Sheets date serial
  assert.equal(toIsoDay('nope'), null);
  assert.equal(toIsoDay(''), null);
});

test('parseSpendRows keeps one platform and the requested range, in the same fact shape as Windsor', () => {
  const values = [H, row('2024-01-08', 'meta', '1', '17.25'), row(45300, 'meta', '1', '49.83'), row('2024-01-09', 'google', '9', '5'), row('2024-02-01', 'meta', '1', '3')];
  const r = parseSpendRows(values, 'meta', '2024-01-01', '2024-01-31');
  assert.deepEqual(r.facts.map(f => [f.day, f.platform, f.campaign_id, f.spend]), [['2024-01-08', 'meta', '1', 17.25], ['2024-01-09', 'meta', '1', 49.83]]);
  assert.deepEqual(r.currencies, ['GBP']);
  assert.equal(r.pulledAt, '2026-12-14T09:26:00.000Z');
});

test('parseSpendRows rejects malformed data instead of guessing', () => {
  assert.throws(() => parseSpendRows([['day', 'platform'], ['2024-01-08', 'meta']], 'meta', '2024-01-01', '2024-01-31'), /missing column/);
  assert.throws(() => parseSpendRows([H, row('2024-01-08', 'meta', '1', 'x')], 'meta', '2024-01-01', '2024-01-31'), /invalid spend/);
  assert.throws(() => parseSpendRows([H, row('2024-01-08', 'meta', '1', '')], 'meta', '2024-01-01', '2024-01-31'), /invalid spend/);
  assert.throws(() => parseSpendRows([H, row('garbage', 'meta', '1', '4')], 'meta', '2024-01-01', '2024-01-31'), /invalid day/);
  assert.throws(() => parseSpendRows([H, row('2024-01-08', 'meta', '1', '4'), row('2024-01-08', 'meta', '1', '5')], 'meta', '2024-01-01', '2024-01-31'), /duplicate/);
  assert.deepEqual(parseSpendRows([], 'meta', '2024-01-01', '2024-01-31').facts, []);
});

test('ranges within the Windsor window never touch the archive', async () => {
  let archiveCalls = 0;
  const calls = [];
  const fetchWindsor = async (env, p, s, e) => { calls.push([s, e]); return { facts: [], currencies: [], fetchedAt: 'w' }; };
  await fetchSpendLong({}, 'meta', '2026-09-01', '2026-12-13', { fetchWindsor, fetchArchive: async () => { archiveCalls++; }, days: WINDSOR_MAX_DAYS });
  assert.equal(archiveCalls, 0);
  assert.deepEqual(calls, [['2026-09-01', '2026-12-13']]);
});

test('longer ranges: archive for the older part, Windsor for the newest window, no overlap', async () => {
  const calls = [];
  const fetchWindsor = async (env, p, s, e) => { calls.push(['windsor', s, e]); return { facts: [{ day: e, platform: p, campaign_id: 'w', campaign: '', spend: 2 }], currencies: ['GBP'], fetchedAt: 'w-now' }; };
  const fetchArchive = async (env, p, s, e) => { calls.push(['archive', s, e]); return { facts: [{ day: s, platform: p, campaign_id: 'a', campaign: '', spend: 1 }], currencies: ['GBP'], fetchedAt: 'a-then' }; };
  // 2025-12-14 .. 2026-12-13 is 365 days; the newest 120 days are 2026-08-16 .. 2026-12-13.
  const r = await fetchSpendLong({}, 'meta', '2025-12-14', '2026-12-13', { fetchWindsor, fetchArchive, days: 365 });
  assert.deepEqual(calls.sort(), [['archive', '2025-12-14', '2026-08-15'], ['windsor', '2026-08-16', '2026-12-13']]);
  assert.equal(r.facts.length, 2);
  assert.equal(r.archivedUntil, '2026-08-15');
  assert.equal(r.fetchedAt, 'w-now');
  assert.deepEqual(r.currencies, ['GBP']);
});

test('a long-range spend source fails as an error (not zero) when the archive half fails', async () => {
  const report = await buildReport({}, { start: '2025-12-14', end: '2026-12-13' }, {
    fetchSpend: async (env, p) => ({ facts: [{ day: '2026-12-13', platform: p, campaign_id: 'c', spend: 4 }], currencies: ['GBP'], fetchedAt: 'now' }),
    fetchSpendArchive: async (env, p) => { if (p === 'google') throw new Error('archive down'); return { facts: [{ day: '2025-12-14', platform: p, campaign_id: 'c', spend: 3 }], currencies: ['GBP'], fetchedAt: 'then' }; },
    fetchShopify: async () => ({ facts: [], currency: 'GBP', timeZone: 'Europe/London', fetchedAt: 'now' }),
    fetchAmazonSc: async () => ({ days: [], fetchedAt: 'now' }),
    fetchAmazonVc: async () => ({ days: [], fetchedAt: 'now' }),
  });
  const by = Object.fromEntries(report.sources.map(s => [s.id, s]));
  assert.equal(by.google.status, 'error');
  assert.match(by.google.reason || by.google.message || JSON.stringify(by.google), /archive down/);
  assert.notEqual(by.meta.status, 'error');
  assert.match(by.meta.basis, /archive/i);
  assert.equal(report.series.google.every(v => v === null), true);
});
