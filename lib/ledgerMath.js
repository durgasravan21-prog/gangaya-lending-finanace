/**
 * Integer-Paise Financial & Schedule Mathematics Library
 * Eliminates IEEE-754 floating-point drift across loan plans, payments,
 * pre-closure balances, leap-year/date windows, and weekly schedules.
 */

function toPaise(rupees) {
  const num = Number(rupees);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromPaise(paise) {
  const num = Number(paise);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num / 100);
}

/**
 * Computes weekly loan schedule strictly in integer paise.
 * Rates (basis points / 10000): <=12 wks -> 1200 (12%), <=20 wks -> 2000 (20%), >20 wks -> 2500 (25%).
 */
function calculateLoanMetricsPaise(amtRupees, weeksInput) {
  const principalRupees = Math.max(1000, Math.min(200000, Math.round(Number(amtRupees) || 10000)));
  const weeks = Math.max(4, Math.min(52, Math.round(Number(weeksInput) || 20)));
  const rateBps = weeks <= 12 ? 1200 : (weeks <= 20 ? 2000 : 2500);
  const principalPaise = toPaise(principalRupees);
  const interestPaise = Math.round((principalPaise * rateBps) / 10000);
  const rawRepayRupees = fromPaise(principalPaise + interestPaise);
  const weeklyRupees = Math.max(1, Math.round(rawRepayRupees / weeks));
  const repayRupees = weeklyRupees * weeks;
  const repayPaise = toPaise(repayRupees);
  const weeklyPaise = toPaise(weeklyRupees);
  const feePaise = Math.max(0, repayPaise - principalPaise);
  return {
    amt: principalRupees,
    weeks,
    rateBps,
    repay: repayRupees,
    repayRs: repayRupees,
    weekly: weeklyRupees,
    instRs: weeklyRupees,
    fee: fromPaise(feePaise),
    feeRs: fromPaise(feePaise),
    principalPaise,
    repayPaise,
    weeklyPaise,
    feePaise
  };
}

/**
 * Computes total loaned, paid, and net balance due for a member strictly in integer paise.
 * Accepts either a txns array or a db object ({ txns: [...] }).
 * 0% pre-closure penalty policy: full closure equals remaining net due paise with 0 surcharge.
 */
function computeBorrowerBalancesPaise(txnsOrDb, mid) {
  const txnsArr = Array.isArray(txnsOrDb)
    ? txnsOrDb
    : (txnsOrDb && Array.isArray(txnsOrDb.txns) ? txnsOrDb.txns : []);
  const list = txnsArr
    .filter((t) => t && (!mid || t.mid === mid))
    .slice()
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
  let totalLoanPrincipalPaise = 0;
  let totalRepayablePaise = 0;
  let totalPaidPaise = 0;
  let activeLoan = null;
  for (const t of list) {
    const aPaise = toPaise(t.amt);
    if (aPaise <= 0) continue;
    if (t.type === 'loan') {
      totalLoanPrincipalPaise += aPaise;
      totalRepayablePaise += toPaise(t.repay || t.amt);
      activeLoan = t;
    } else if (t.type === 'pay') {
      totalPaidPaise += aPaise;
    }
  }
  const duePaise = Math.max(0, totalRepayablePaise - totalPaidPaise);
  const dueRs = fromPaise(duePaise);
  const principalRs = fromPaise(totalLoanPrincipalPaise);
  const repayRs = fromPaise(totalRepayablePaise);
  const paidRs = fromPaise(totalPaidPaise);
  const activePrincipalRs = activeLoan ? Number(activeLoan.amt || 0) : principalRs;
  const activeRepayableRs = activeLoan ? Number(activeLoan.repay || activeLoan.amt || 0) : repayRs;
  const activeInstRs = activeLoan ? Number(activeLoan.inst || 0) : 0;
  const remWeeks = (dueRs > 0 && activeInstRs > 0) ? Math.ceil(dueRs / activeInstRs) : 0;
  return {
    totalLoanPrincipalPaise,
    totalRepayablePaise,
    totalPaidPaise,
    duePaise,
    preclosurePenaltyPaise: 0,
    preclosurePayoffPaise: duePaise,
    principal: principalRs,
    repay: repayRs,
    paid: paidRs,
    due: dueRs,
    dueRs,
    totalPaidRs: paidRs,
    allPrincipalRs: principalRs,
    allRepayableRs: repayRs,
    activePrincipalRs,
    activeRepayableRs,
    activeInstRs,
    remWeeks,
    overpaid: totalPaidPaise > totalRepayablePaise
  };
}

function computePreclosurePaise(txns, mid) {
  const bal = computeBorrowerBalancesPaise(txns, mid);
  return {
    duePaise: bal.duePaise,
    penaltyPaise: 0,
    payoffPaise: bal.duePaise,
    payoffRupees: bal.due
  };
}

function isLeapYear(year) {
  const y = Number(year);
  return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

/**
 * Validates ledger date string (YYYY-MM-DD) within safe operational window
 * (rejects unreasonable far-past > 5 years or future > 2 days IST).
 */
function isReasonableLedgerDate(dateStr, nowMs) {
  const s = String(dateStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const parsed = new Date(Date.UTC(y, mo - 1, d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() + 1 !== mo || parsed.getUTCDate() !== d) return false;
  const ref = Number(nowMs || Date.now());
  const istTodayMs = ref + (5.5 * 3600 * 1000);
  const diffDays = (parsed.getTime() - istTodayMs) / 86400000;
  return diffDays >= -(365 * 5) && diffDays <= 2;
}

/**
 * Single-pass O(M + T + V) indexer to eliminate N+1 scans across batch backend endpoints.
 */
function buildMemberBalancesMap(db) {
  const txnsArr = Array.isArray(db && db.txns) ? db.txns : [];
  const grouped = new Map();
  for (const t of txnsArr) {
    if (!t || !t.mid) continue;
    let arr = grouped.get(t.mid);
    if (!arr) { arr = []; grouped.set(t.mid, arr); }
    arr.push(t);
  }
  const map = new Map();
  for (const [mid, arr] of grouped.entries()) {
    map.set(mid, computeBorrowerBalancesPaise(arr, mid));
  }
  return map;
}

function indexDbCollections(db) {
  const safeDb = db && typeof db === 'object' ? db : {};
  const membersById = new Map((Array.isArray(safeDb.members) ? safeDb.members : []).filter(Boolean).map((m) => [m.id, m]));
  const villagesById = new Map((Array.isArray(safeDb.villages) ? safeDb.villages : []).filter(Boolean).map((v) => [v.id, v]));
  const balancesByMid = buildMemberBalancesMap(safeDb);
  return { membersById, villagesById, balancesByMid };
}

module.exports = {
  toPaise,
  fromPaise,
  calculateLoanMetricsPaise,
  computeBorrowerBalancesPaise,
  computePreclosurePaise,
  buildMemberBalancesMap,
  indexDbCollections,
  isLeapYear,
  isReasonableLedgerDate
};
