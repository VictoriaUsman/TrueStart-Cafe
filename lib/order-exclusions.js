// lib/order-exclusions.js
// Pure policy for orders excluded from reporting: discount code `tstrial` without an order tag
// containing `subscription`. See docs/tstrial-exclusion-guidelines.md.

const RULE_VERSION = 'tstrial-v1';

const STORE_TIMEZONE = 'Europe/London';

// Converts a store-local wall-clock time ('YYYY-MM-DDTHH:mm', no offset) to a UTC ISO string,
// handling GMT/BST. Use it to build a scope from times quoted in store-local time.
function storeLocalToIso(local, timeZone = STORE_TIMEZONE) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) throw new Error(`Expected YYYY-MM-DDTHH:mm, got: ${local}`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
  const wallAt = (ms) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  };
  let ms = wanted - (wallAt(wanted) - wanted);
  ms = wanted - (wallAt(ms) - ms);
  return new Date(ms).toISOString();
}

const normalize = (value) => value.trim().toLowerCase();
const validStrings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function classifyOrder({ discountCodes, tags }) {
  if (!validStrings(discountCodes) || !validStrings(tags)) {
    return { status: 'unresolved', reason: 'missing_order_metadata' };
  }
  const hasTrialCode = discountCodes.some((code) => normalize(code) === 'tstrial');
  const hasSubscriptionTag = tags.some((tag) => normalize(tag).includes('subscription'));
  if (hasTrialCode && !hasSubscriptionTag) {
    return { status: 'exclude', reason: 'tstrial_without_subscription' };
  }
  return { status: 'keep', reason: hasTrialCode ? 'tstrial_with_subscription' : null };
}

// scope: { from, to } absolute ISO timestamps (start-inclusive, end-exclusive); either may be
// omitted for an open end. Omit scope entirely to apply the rule to all historical orders.
function inScope(createdAt, scope) {
  if (!scope) return true;
  const t = Date.parse(createdAt);
  if (Number.isNaN(t)) return false;
  if (scope.from && t < Date.parse(scope.from)) return false;
  if (scope.to && t >= Date.parse(scope.to)) return false;
  return true;
}

// orders: [{ id, createdAt, discountCodes, tags }]. Returns a summary of what the policy would do.
function auditOrders(orders, scope) {
  const seen = new Set();
  const excluded = [];
  const retainedSubscription = [];
  const unresolved = [];
  let considered = 0;
  for (const order of orders) {
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    if (!inScope(order.createdAt, scope)) continue;
    considered += 1;
    const { status, reason } = classifyOrder(order);
    if (status === 'exclude') excluded.push({ id: order.id, reason });
    else if (status === 'unresolved') unresolved.push({ id: order.id, reason });
    else if (reason === 'tstrial_with_subscription') retainedSubscription.push({ id: order.id });
  }
  return {
    ruleVersion: RULE_VERSION,
    scope: scope || 'all-history',
    considered,
    excluded,
    retainedSubscription,
    unresolved,
  };
}

module.exports = { RULE_VERSION, STORE_TIMEZONE, storeLocalToIso, classifyOrder, inScope, auditOrders };
