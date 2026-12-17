// Ratios are always computed from summed numerators/denominators, never averaged.
// null means "not available"; callers render a dash.
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function ratio(numerator, denominator) {
  const n = num(numerator), d = num(denominator);
  if (n === null || d === null || d === 0) return null;
  return n / d;
}

// Sum that propagates missing: any missing term makes the total unavailable.
function sumStrict(values) {
  let total = 0;
  for (const v of values) { const n = num(v); if (n === null) return null; total += n; }
  return total;
}

// Blended advertising-to-sales ratio = total ad spend / (Amazon sales + Shopify sales).
// Requires every spend source, both sales sources and an approved revenue basis.
function blendedRatio({ spend, amazonSales, shopifySales, revenueBasisApproved }) {
  if (!revenueBasisApproved) return { value: null, reason: 'Amazon revenue basis not approved for cross-channel comparison' };
  const totalSpend = sumStrict([spend.amazonSc, spend.amazonVc, spend.meta, spend.google]);
  if (totalSpend === null) return { value: null, reason: 'A required advertising spend source is missing' };
  const sales = sumStrict([amazonSales, shopifySales]);
  if (sales === null) return { value: null, reason: 'A required sales source is missing' };
  const value = ratio(totalSpend, sales);
  return value === null ? { value: null, reason: 'Sales total is zero' } : { value, totalSpend, sales, reason: null };
}

const amazonTacos = (adSpend, amazonSales) => ratio(adSpend, amazonSales);
const metaBofRoas = (bofRevenue, bofSpend) => ratio(bofRevenue, bofSpend);

module.exports = { num, ratio, sumStrict, blendedRatio, amazonTacos, metaBofRoas };
