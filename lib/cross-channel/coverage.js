const { eachDay } = require('./aggregate');

// Per-source coverage: which requested days have data, and whether the source is usable.
function describe({ id, label, status, series, days, freshness, note, timeZone, basis }) {
  const present = series ? series.filter(v => v !== null).length : 0;
  return {
    id, label, status, // 'ok' | 'partial' | 'unavailable' | 'error'
    daysRequested: days ? days.length : 0, daysWithData: present,
    missingDays: series && days ? days.filter((_, i) => series[i] === null) : [],
    fetchedAt: freshness || null, timeZone: timeZone || null, basis: basis || null, note: note || null,
  };
}
const statusFor = (series) => {
  if (!series || !series.length) return 'unavailable';
  const present = series.filter(v => v !== null).length;
  return present === series.length ? 'ok' : present === 0 ? 'unavailable' : 'partial';
};
const unavailable = (id, label, note) => ({ id, label, status: 'unavailable', daysRequested: 0, daysWithData: 0, missingDays: [], fetchedAt: null, timeZone: null, basis: null, note });

module.exports = { describe, statusFor, unavailable, eachDay };
