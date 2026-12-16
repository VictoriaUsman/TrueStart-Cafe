// Suggested action rules (spec section 6). Order: poor performance, then Testing, then the first matching rule.
const C = require('./config');
const gbp = (n) => '£' + n.toFixed(2);
const pct = (n) => n.toFixed(1) + '%';
const act = (action, reason) => ({ action, reason });

// avg = same ad set, same dates, same format: { hook, thruplay, ctr, costPerReach }.
function suggestAction(ad, section, avg) {
  const T = C.PRODUCTS[ad.product];
  const purchaseSection = section === 'bof' || section === 'mofPurchase' || section === 'lal';

  // 1. Poor-performance rules take priority.
  if (section === 'tof' && ad.format === 'Video' && ad.impressions >= C.TOF_REVIEW.impressions && ad.hook !== null && avg.hook > 0 && ad.hook < C.TOF_REVIEW.hookRatio * avg.hook)
    return act('Review', `Hook rate ${pct(ad.hook)} is below 70% of the ad set average (${pct(avg.hook)})`);
  if (section === 'mofTraffic' && ad.spend >= C.LPV.reduceSpend && (!ad.lpv || ad.costPerLpv > C.LPV.reduceCost))
    return act('Reduce spend / consider pausing', ad.lpv ? `Cost per LPV ${gbp(ad.costPerLpv)} is above ${gbp(C.LPV.reduceCost)}` : `${gbp(ad.spend)} spent and no landing page views`);
  if (purchaseSection && ad.product === 'office')
    return act('Review', 'No Office Coffee target agreed yet');
  if (purchaseSection && T) {
    const { reduce, review } = T;
    if ((ad.purchases === 0 && ad.spend >= reduce.zeroSpend) || (ad.spend >= reduce.spend && ad.cpa !== null && ad.cpa > reduce.cpa))
      return act('Reduce spend / consider pausing', ad.purchases === 0 ? `${gbp(ad.spend)} spent and no purchases` : `${gbp(ad.spend)} spent and CPA ${gbp(ad.cpa)} is above ${gbp(reduce.cpa)}`);
    if ((ad.purchases === 0 && ad.spend >= review.zeroSpend) || (ad.spend >= review.spend && ad.cpa !== null && ad.cpa > review.cpa))
      return act('Review', ad.purchases === 0 ? `${gbp(ad.spend)} spent and no purchases` : `${gbp(ad.spend)} spent and CPA ${gbp(ad.cpa)} is above ${gbp(review.cpa)}`);
  }

  // 2. Testing: below the minimum data.
  const min = C.MIN[section];
  if (section === 'tof' && ad.impressions < min.impressions) return act('Testing', `Continue testing – ${ad.impressions.toLocaleString('en-GB')} of ${min.impressions.toLocaleString('en-GB')} impressions so far`);
  if (section === 'mofTraffic' && (ad.lpv || 0) < min.lpv) return act('Testing', `Continue testing – ${ad.lpv || 0} of ${min.lpv} landing page views so far`);
  if (purchaseSection && ad.purchases < min.purchases)
    {
    const label = section === 'bof' ? 'BOF' : section === 'lal' ? 'LAL' : 'MOF';
    return act('Testing', ad.purchases === 0 ? `Continue testing – no ${label} purchases yet (needs ${min.purchases})` : `Continue testing – CPA is ${gbp(ad.cpa)}, but only ${ad.purchases} ${label} purchases have been generated`);
  }

  // 3. First matching rule.
  const strong = C.STRONG_RATIO;
  if (section === 'tof') {
    if (ad.format !== 'Video') {
      return ad.costPerReach !== null && avg.costPerReach !== null && ad.costPerReach <= avg.costPerReach
        ? act('Maintain', `Cost per 1,000 reached ${gbp(ad.costPerReach)} is at or below the ad set average`)
        : act('Review', 'Cost per 1,000 reached is above the ad set average');
    }
    const hookStrong = ad.hook >= strong * avg.hook, tpStrong = ad.thruplay !== null && ad.thruplay >= strong * avg.thruplay;
    if (hookStrong && tpStrong) return act('Scale / Produce similar creatives', 'Hook and ThruPlay rates are both strong');
    if (hookStrong && ad.thruplay !== null && ad.thruplay < avg.thruplay) return act('Improve content after opening', 'Strong hook; ThruPlay rate is below average');
    if (ad.hook >= avg.hook) return act('Maintain', 'Hook rate is at or above the ad set average');
    return act('Test a different opening hook', 'Hook rate is below the ad set average');
  }
  if (section === 'mofTraffic') {
    if (ad.costPerLpv <= C.LPV.strong) return act('Scale / Consider MOF Purchase test', `Cost per LPV ${gbp(ad.costPerLpv)}`);
    if (ad.costPerLpv <= C.LPV.good) return act('Maintain', `Cost per LPV ${gbp(ad.costPerLpv)}`);
    const ctrBelow = avg.ctr !== null && ad.ctr !== null && ad.ctr < avg.ctr, hookBelow = ad.format === 'Video' && avg.hook !== null && ad.hook !== null && ad.hook < avg.hook;
    if (ctrBelow || hookBelow) return act('Improve creative', `Cost per LPV ${gbp(ad.costPerLpv)}; link CTR or hook rate is below average`);
    if (ad.ctr !== null && avg.ctr > 0 && ad.ctr >= strong * avg.ctr) return act('Review click-to-LPV performance', `Cost per LPV ${gbp(ad.costPerLpv)} despite a strong link CTR`);
    return act('Review performance', `Cost per LPV ${gbp(ad.costPerLpv)}`);
  }
  // BOF, MOF Purchase, LAL
  if (!T) return act('Review', 'Product not identified, so no CPA target applies');
  const cpaGood = ad.cpa <= T.cpa.good, cpaStrong = ad.cpa <= T.cpa.strong;
  // Littledata: if it reports new customers for this ad, a missing subscription count means none; if it reports nothing, results are missing.
  const subs = ad.newSubs === null && ad.newCustomers !== null ? 0 : ad.newSubs;
  const costSub = subs === null ? null : subs > 0 ? ad.spend / subs : null;
  const ncGood = ad.costPerNew !== null && ad.costPerNew <= T.acq.good;
  const subGood = costSub !== null && costSub <= T.acq.good;
  const cpaText = `CPA ${gbp(ad.cpa)}`;
  if (cpaStrong && ncGood && subGood) {
    const lal = section !== 'lal' && ad.purchases >= C.LAL_TEST_PURCHASES ? '; also consider a LAL test' : '';
    return act('Scale' + (lal ? ' (consider LAL test)' : ''), `${cpaText} is strong and acquisition costs are within Good${lal}`);
  }
  if (cpaGood && ncGood && subGood) return act('Maintain', `${cpaText} and acquisition costs are within Good`);
  if (cpaGood && (subs === 0 || (costSub !== null && costSub > T.acq.good * C.SUB_TOLERANCE))) return act('Improve subscription messaging', `${cpaText} is within Good; subscription cost is high or there are no new subscriptions`);
  if (cpaGood) return act('Review acquisition performance', `${cpaText} is within Good; acquisition costs are above Good or missing`);
  if (ncGood && subGood) return act('Maintain and monitor', `${cpaText} is above Good, but acquisition costs are within Good`);
  return act('Review performance', `${cpaText} is above the Good target of ${gbp(T.cpa.good)}`);
}

module.exports = { suggestAction };
