// Section, product and format come from existing campaign / ad set / ad names (spec section 2).
// ASSUMPTIONS to confirm with the team are marked ASSUMPTION.
// Names use underscores, which \b does not treat as a boundary, so match whole letter-runs instead.
const word = (w) => new RegExp(`(^|[^A-Za-z])(${w})([^A-Za-z]|$)`, 'i');
const SECTIONS = [
  { id: 'tof', label: 'TOF – Awareness', rank: 'Highest hook rate', min: 'impressions' },
  { id: 'mofTraffic', label: 'MOF – Traffic', rank: 'Lowest cost per LPV', min: 'lpv' },
  { id: 'mofPurchase', label: 'MOF – Purchase', rank: 'Lowest CPA', min: 'purchases' },
  { id: 'bof', label: 'BOF – Purchase', rank: 'Lowest CPA', min: 'purchases' },
  { id: 'lal', label: 'LAL – Lookalike', rank: 'Lowest CPA', min: 'purchases' },
];

function classifySection({ campaign = '', adset = '', ad = '' }) {
  const names = `${campaign} ${adset}`;
  if ((word('LAL').test(`${adset} ${ad}`) || /lookalike/i.test(`${adset} ${ad}`))) return 'lal'; // kept separate from BOF
  if (/TOF|awareness/i.test(campaign)) return 'tof';
  if (/MOF|consideration/i.test(campaign)) {
    // ASSUMPTION: MOF Purchase is named Purchase / Sales / Engagers; other MOF is traffic.
    return /purchase|sales|engagers/i.test(names) ? 'mofPurchase' : 'mofTraffic';
  }
  if (/BOF/i.test(campaign)) return 'bof';
  return null;
}

function classifyProduct({ campaign = '', adset = '', ad = '' }) {
  const all = `${campaign} ${adset} ${ad}`;
  if ((word('OOH').test(all) || /office/i.test(all))) return 'office';
  if (/instant/i.test(ad)) return 'instant';
  if (/coffee ?bags?/i.test(ad)) return 'bags';
  if (/instant/i.test(`${adset} ${campaign}`)) return 'instant';
  if (/coffee ?bags?/i.test(`${adset} ${campaign}`)) return 'bags';
  // ASSUMPTION: the "Core" ad sets are the Instant range. Override per ad in data/creative-tags.json.
  if (word('core').test(adset)) return 'instant';
  return 'other';
}

// Static vs Video. The ad name decides first (static ads still log a few stray "video views");
// untagged names fall back to whether video plays are a real share of impressions.
// Mixed cannot be seen from the numbers; only an override tag sets it.
function classifyFormat({ ad = '' }, videoPlays, impressions = 0) {
  if (/_ST_|still|static/i.test(ad)) return 'Static';
  if (/_VID_|video|short|ugc|unboxing/i.test(ad)) return 'Video';
  return videoPlays > 0 && impressions > 0 && videoPlays / impressions >= 0.02 ? 'Video' : 'Static';
}

const PRODUCT_LABELS = { instant: 'Instant Coffee', bags: 'Coffee Bags', office: 'Office Coffee', other: 'Other' };
module.exports = { SECTIONS, classifySection, classifyProduct, classifyFormat, PRODUCT_LABELS };
