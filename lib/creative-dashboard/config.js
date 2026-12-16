// Targets and thresholds from TrueStart_Creative_Dashboard_Final.pdf. Edit here to change a target;
// every rule in actions.js reads from this file.
module.exports = {
  DEFAULT_DAYS: 14,
  MAX_DAYS: 180,
  TOP_N: 5,
  STRONG_RATIO: 1.1, // "10%+ above average"
  SUB_TOLERANCE: 1.3, // subscription cost "more than 30% above Good"
  // Minimum data before an ad is judged. Below it the ad is "Testing".
  MIN: { tof: { impressions: 50000 }, mofTraffic: { lpv: 300 }, bof: { purchases: 20 }, mofPurchase: { purchases: 10 }, lal: { purchases: 10 } },
  TOF_REVIEW: { impressions: 50000, hookRatio: 0.7 },
  LPV: { good: 0.15, strong: 0.12, reduceSpend: 30, reduceCost: 0.225 },
  // cpa/acq: Good and Strong targets. reduce/review: poor-performance cut-offs.
  PRODUCTS: {
    instant: { label: 'Instant Coffee', cpa: { good: 15, strong: 12 }, acq: { good: 16, strong: 13 }, reduce: { zeroSpend: 60, spend: 150, cpa: 22.5 }, review: { zeroSpend: 45, spend: 100, cpa: 25 } },
    bags: { label: 'Coffee Bags', cpa: { good: 18, strong: 15 }, acq: { good: 20, strong: 17 }, reduce: { zeroSpend: 72, spend: 180, cpa: 27 }, review: { zeroSpend: 54, spend: 120, cpa: 30 } },
  },
  LAL_TEST_PURCHASES: 20,
};
