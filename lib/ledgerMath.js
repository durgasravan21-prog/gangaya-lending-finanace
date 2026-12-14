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
    activeLoanId: activeLoan ? String(activeLoan.id || '') : '',
    activeLoanDate: activeLoan ? String(activeLoan.d || '') : '',
    activeLoanTenure: activeLoan ? Number(activeLoan.tenure || 20) : 0,
    restructuredAt: activeLoan ? Number(activeLoan.restructuredAt || 0) : 0,
    holidayUntilDate: activeLoan ? String(activeLoan.holidayUntilDate || '') : '',
    dueEndDate: activeLoan ? String(activeLoan.dueEndDate || '') : '',
    nextDueDate: activeLoan ? String(activeLoan.nextDueDate || '') : '',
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

const FD_PLANS = [
  { code: 'FD-6M', type: 'fd', label: '6 Months Fixed Deposit', te: '6 నెలల ఫిక్స్‌డ్ డిపాజిట్', months: 6, tenureDays: 180, ratePa: 7.5, bankCompareRatePa: 6.5, earlyClosePenaltyPct: 2.0, earlyCloseRatePa: 4.5, minAmt: 1000, maxAmt: 1000000 },
  { code: 'FD-12M', type: 'fd', label: '12 Months Fixed Deposit', te: '12 నెలల ఫిక్స్‌డ్ డిపాజిట్', months: 12, tenureDays: 365, ratePa: 8.25, bankCompareRatePa: 7.0, earlyClosePenaltyPct: 2.0, earlyCloseRatePa: 5.0, minAmt: 1000, maxAmt: 1000000 },
  { code: 'FD-24M', type: 'fd', label: '24 Months Fixed Deposit', te: '24 నెలల ఫిక్స్‌డ్ డిపాజిట్', months: 24, tenureDays: 730, ratePa: 8.5, bankCompareRatePa: 7.0, earlyClosePenaltyPct: 2.0, earlyCloseRatePa: 5.0, minAmt: 1000, maxAmt: 1000000 }
];

const RD_PLANS = [
  { code: 'RD-20W', type: 'rd', label: '20 Weeks Recurring Deposit', te: '20 వారాల రికరింగ్ డిపాజిట్', weeks: 20, tenureDays: 140, ratePa: 7.0, bankCompareRatePa: 6.0, earlyClosePenaltyPct: 2.0, earlyCloseRatePa: 4.0, minAmt: 100, maxAmt: 50000 },
  { code: 'RD-40W', type: 'rd', label: '40 Weeks Recurring Deposit', te: '40 వారాల రికరింగ్ డిపాజిట్', weeks: 40, tenureDays: 280, ratePa: 7.75, bankCompareRatePa: 6.5, earlyClosePenaltyPct: 2.0, earlyCloseRatePa: 4.5, minAmt: 100, maxAmt: 50000 },
  { code: 'RD-52W', type: 'rd', label: '52 Weeks Recurring Deposit', te: '52 వారాల వార్షిక RD', weeks: 52, tenureDays: 364, ratePa: 8.0, bankCompareRatePa: 6.5, earlyClosePenaltyPct: 2.0, earlyCloseRatePa: 4.5, minAmt: 100, maxAmt: 50000 }
];

function getDepositPlan(code, fallbackType) {
  const all = [...FD_PLANS, ...RD_PLANS];
  const hit = all.find((p) => p.code === String(code || '').trim());
  if (hit) return hit;
  return fallbackType === 'rd' ? RD_PLANS[0] : FD_PLANS[1];
}

function addDaysToIsoDate(isoDate, daysToAdd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  const baseMs = m
    ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    : Date.now();
  const target = new Date(baseMs + Math.round(Number(daysToAdd || 0)) * 86400000);
  return target.toISOString().slice(0, 10);
}

/**
 * Dynamic Trust-Tiered Loan Calculator (#5 & #19).
 * Preserves borrower loan yields strictly higher than FD/RD deposit rates (max FD 12.5% p.a.).
 */
function calcDynamicLoanOffer(amtRupees, weeksInput, trustScore) {
  const base = calculateLoanMetricsPaise(amtRupees, weeksInput);
  const score = Math.max(300, Math.min(900, Math.round(Number(trustScore) || 650)));
  let tierName = 'Standard';
  let discountBps = 0;
  if (score >= 800) {
    tierName = 'Platinum';
    discountBps = 400;
  } else if (score >= 700) {
    tierName = 'Gold';
    discountBps = 200;
  } else if (score >= 600) {
    tierName = 'Silver';
    discountBps = 100;
  }
  const effectiveRateBps = Math.max(1000, base.rateBps - discountBps);
  const principalPaise = base.principalPaise;
  const interestPaise = Math.round((principalPaise * effectiveRateBps) / 10000);
  const rawRepayRupees = fromPaise(principalPaise + interestPaise);
  const weeklyRupees = Math.max(1, Math.round(rawRepayRupees / base.weeks));
  const repayRupees = weeklyRupees * base.weeks;
  const feeRupees = Math.max(0, repayRupees - base.amt);
  const discountSavedRs = Math.max(0, base.repayRs - repayRupees);
  const annualizedRatePct = Number(((effectiveRateBps / 100) * (52 / base.weeks)).toFixed(1));
  return {
    amt: base.amt,
    weeks: base.weeks,
    trustScore: score,
    tierName,
    baseRateBps: base.rateBps,
    discountBps,
    effectiveRateBps,
    effectiveFlatPct: Number((effectiveRateBps / 100).toFixed(2)),
    annualizedRatePct,
    repayRs: repayRupees,
    instRs: weeklyRupees,
    feeRs: feeRupees,
    discountSavedRs
  };
}

/**
 * Automated Overdue Late-Fee Calculation (#2).
 */
function computeLateFeeInfo(activeLoan, balInfo, settings, todayIso) {
  const cfg = (settings && settings.lateFeeConfig && typeof settings.lateFeeConfig === 'object') ? settings.lateFeeConfig : {};
  const enabled = Boolean(cfg.enabled);
  const graceDays = Math.max(0, Math.min(30, Math.round(Number(cfg.graceDays ?? 3))));
  const feePerWeekRs = Math.max(0, Math.min(2000, Math.round(Number(cfg.feePerWeekRs ?? 25))));
  const maxCapPct = Math.max(1, Math.min(50, Number(cfg.maxCapPct ?? 10)));
  const dueRs = Math.max(0, Number(balInfo && balInfo.dueRs) || 0);
  if (!activeLoan || dueRs <= 0) {
    return { enabled, overdueDays: 0, overdueWeeks: 0, lateFeeRs: 0, dueWithLateFeeRs: dueRs };
  }
  const loanDateStr = String(activeLoan.d || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(loanDateStr);
  if (!m) {
    return { enabled, overdueDays: 0, overdueWeeks: 0, lateFeeRs: 0, dueWithLateFeeRs: dueRs };
  }
  const tMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(todayIso || '').trim());
  const todayMs = tMatch
    ? Date.UTC(Number(tMatch[1]), Number(tMatch[2]) - 1, Number(tMatch[3]))
    : Date.now();
  const startMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const daysElapsed = Math.max(0, Math.floor((todayMs - startMs) / 86400000));
  const paidRs = Math.max(0, Number(balInfo && (balInfo.paid ?? balInfo.totalPaidRs)) || 0);
  const instRs = Math.max(1, Number(activeLoan.inst || (balInfo && balInfo.activeInstRs)) || 1);
  const todayYmd = new Date(todayMs).toISOString().slice(0, 10);
  const holidayUntil = String(activeLoan.holidayUntilDate || '').slice(0, 10);
  const holidayWeeks = Math.max(0, Math.min(4, Number(activeLoan.holidayWeeks || 0)));
  const isHolidayPaused = Boolean(holidayUntil && todayYmd <= holidayUntil);
  if (isHolidayPaused) {
    return { enabled, graceDays, feePerWeekRs, overdueDays: 0, overdueWeeks: 0, lateFeeRs: 0, dueWithLateFeeRs: dueRs, isHolidayPaused: true, holidayUntilDate: holidayUntil };
  }
  const effectiveElapsedWeeks = Math.max(0, Math.floor(daysElapsed / 7) - holidayWeeks);
  const expectedWeeksByDate = Math.min(Number(activeLoan.tenure || 20), effectiveElapsedWeeks);
  const paidWeeks = Math.floor(paidRs / instRs);
  const missedWeeks = Math.max(0, expectedWeeksByDate - paidWeeks);
  const nextDueElapsedDays = (paidWeeks + 1 + holidayWeeks) * 7;
  const overdueDays = missedWeeks > 0 ? Math.max(0, daysElapsed - nextDueElapsedDays - graceDays) : 0;
  const overdueWeeks = overdueDays > 0 ? Math.max(1, Math.ceil(overdueDays / 7)) : 0;
  if (!enabled || overdueWeeks <= 0) {
    return { enabled, overdueDays, overdueWeeks, lateFeeRs: 0, dueWithLateFeeRs: dueRs };
  }
  const rawFee = overdueWeeks * feePerWeekRs;
  const capRs = Math.round((Number(activeLoan.amt || 0) * maxCapPct) / 100);
  const lateFeeRs = Math.max(0, Math.min(capRs > 0 ? capRs : rawFee, rawFee));
  return {
    enabled,
    graceDays,
    feePerWeekRs,
    overdueDays,
    overdueWeeks,
    lateFeeRs,
    dueWithLateFeeRs: dueRs + lateFeeRs
  };
}

/**
 * Computes FD & RD maturity + premature closure penalty breakdown (#12).
 */
function computeDepositMetrics(spec, asOfIso) {
  const plan = getDepositPlan(spec && spec.planCode, spec && spec.type);
  const isRd = plan.type === 'rd';
  const ratePa = Number((spec && (spec.ratePa || spec.ratePct)) || plan.ratePa);
  const bankCompareRatePa = Number((spec && (spec.bankCompareRatePa || spec.bankRatePct)) || plan.bankCompareRatePa);
  const earlyCloseRatePa = Number((spec && spec.earlyCloseRatePa) || plan.earlyCloseRatePa);
  const earlyClosePenaltyPct = Number((spec && (spec.earlyClosePenaltyPct ?? spec.prematurePenaltyPct)) ?? plan.earlyClosePenaltyPct);
  const tenureDays = Math.max(30, Number((spec && spec.tenureDays) || plan.tenureDays || 365));
  const totalWeeks = Math.max(1, Math.round(Number((spec && spec.tenureWeeks) || plan.weeks || Math.round(tenureDays / 7))));
  const startDate = String((spec && spec.startDate) || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const maturityDate = String((spec && spec.maturityDate) || addDaysToIsoDate(startDate, tenureDays)).slice(0, 10);
  const principal = isRd
    ? Math.max(100, Math.round(Number((spec && (spec.installmentAmt || spec.principal)) || 500)))
    : Math.max(1000, Math.round(Number((spec && spec.principal) || 10000)));
  const totalPrincipalPlanned = isRd ? (principal * totalWeeks) : principal;
  const totalDeposited = (spec && spec.totalDeposited !== undefined)
    ? Math.max(0, Math.round(Number(spec.totalDeposited) || 0))
    : (isRd ? Math.round(principal * Math.max(1, Number((spec && spec.paidInstallments) || 1))) : principal);
  const years = tenureDays / 365;
  const avgFactor = isRd ? 0.52 : 1.0;
  const gangayaInterestRs = Math.round(totalPrincipalPlanned * (ratePa / 100) * years * avgFactor);
  const bankInterestRs = Math.round(totalPrincipalPlanned * (bankCompareRatePa / 100) * years * avgFactor);
  const expectedMaturityAmt = (spec && Number(spec.expectedMaturityAmt || 0) > 0 && Number(spec.ratePa || 0) === ratePa)
    ? Math.round(Number(spec.expectedMaturityAmt))
    : (totalPrincipalPlanned + gangayaInterestRs);
  const bankMaturityAmt = totalPrincipalPlanned + bankInterestRs;
  const extraOverBankRs = Math.max(0, expectedMaturityAmt - bankMaturityAmt);

  const checkDate = String(asOfIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const isPremature = checkDate < maturityDate;
  const sMs = Date.parse(startDate + 'T00:00:00Z') || Date.now();
  const cMs = Date.parse(checkDate + 'T00:00:00Z') || Date.now();
  const elapsedDays = Math.max(0, Math.floor((cMs - sMs) / 86400000));
  const actIso = spec && spec.activatedDate ? String(spec.activatedDate).slice(0, 10) : '';
  const lockAnchorDate = (actIso && actIso > startDate) ? actIso : startDate;
  const lMs = Date.parse(lockAnchorDate + 'T00:00:00Z') || sMs;
  const lockElapsedDays = Math.max(0, Math.floor((cMs - lMs) / 86400000));
  const earningDays = actIso ? Math.min(tenureDays, lockElapsedDays) : Math.min(tenureDays, elapsedDays);
  const fdLockDays = isRd ? 0 : 15;
  const isLocked15d = !isRd && lockElapsedDays < fdLockDays;
  const daysUntilUnlock = isRd ? 0 : Math.max(0, fdLockDays - lockElapsedDays);
  const unlockDate = isRd ? '' : addDaysToIsoDate(lockAnchorDate, fdLockDays);
  const penaltyRs = isPremature && totalDeposited > 0 ? Math.max(1, Math.round(totalDeposited * (earlyClosePenaltyPct / 100))) : 0;
  const maturedInterestActual = isRd ? Math.round(totalDeposited * (ratePa / 100) * years * avgFactor) : Math.round(totalDeposited * (ratePa / 100) * years);
  const accruedInterestNow = totalDeposited > 0
    ? (isPremature ? Math.round(totalDeposited * (ratePa / 100) * (earningDays / 365) * avgFactor) : maturedInterestActual)
    : 0;
  const currentValueRs = totalDeposited + accruedInterestNow;
  const maturedValueForPaid = totalDeposited + maturedInterestActual;
  const earlyAccruedRs = isPremature
    ? Math.round(totalDeposited * (earlyCloseRatePa / 100) * (Math.min(elapsedDays, tenureDays) / 365) * avgFactor)
    : maturedInterestActual;
  const netPayoutRs = totalDeposited > 0 ? Math.max(0, (isPremature ? totalDeposited : (isRd ? totalDeposited : totalPrincipalPlanned)) + earlyAccruedRs - penaltyRs) : 0;
  const rawStatus = String((spec && spec.status) || (totalDeposited > 0 ? 'active' : 'pending_proof'));
  const isClosed = ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(rawStatus);
  const isMatured = !isPremature;
  const effectiveStatus = isClosed
    ? rawStatus
    : ((rawStatus === 'active' || rawStatus === 'matured') && isMatured && totalDeposited > 0)
      ? 'matured'
      : rawStatus;

  return {
    plan,
    isRd,
    startDate,
    lockAnchorDate,
    maturityDate,
    totalPrincipalPlanned,
    totalDeposited,
    ratePa,
    ratePct: ratePa,
    bankCompareRatePa,
    bankRatePct: bankCompareRatePa,
    gangayaInterestRs,
    expectedMaturityAmt,
    bankMaturityAmt,
    extraOverBankRs,
    earlyClosePenaltyPct,
    earlyCloseRatePa,
    isPremature,
    isMatured,
    isClosed,
    effectiveStatus,
    elapsedDays,
    earningDays,
    fdLockDays,
    isLocked15d,
    daysUntilUnlock,
    unlockDate,
    accruedInterestNow,
    currentValueRs,
    maturedInterestForPaid: maturedInterestActual,
    maturedValueForPaid,
    penaltyRs,
    earlyAccruedRs,
    netPayoutRs
  };
}

function parseDepositPayoutDetails(body) {
  const src = (body && typeof body === 'object') ? body : {};
  const mode = String(src.payoutMode || '').trim().toLowerCase();
  if (mode === 'upi') {
    const upiId = String(src.upiId || '').trim();
    if (!/^[a-z0-9._-]{2,64}@[a-z0-9]{2,32}$/i.test(upiId)) {
      return { ok: false, error: 'Enter a valid UPI ID (e.g. name@okaxis or mobile@ybl) for payout' };
    }
    const holderName = String(src.holderName || '').trim().slice(0, 80);
    return { ok: true, payout: { mode: 'upi', upiId, holderName, label: `UPI: ${upiId}` } };
  }
  if (mode === 'bank') {
    const holderName = String(src.holderName || '').trim().slice(0, 80);
    const bankName = String(src.bankName || '').trim().slice(0, 80);
    const accNo = String(src.accNo || '').replace(/\s+/g, '');
    const ifsc = String(src.ifsc || '').trim().toUpperCase();
    if (holderName.length < 2) return { ok: false, error: 'Enter Account Holder Name for bank payout' };
    if (bankName.length < 2) return { ok: false, error: 'Enter Bank Name for bank payout' };
    if (!/^\d{8,20}$/.test(accNo)) return { ok: false, error: 'Enter valid 8-20 digit Bank Account Number' };
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return { ok: false, error: 'Enter valid 11-character Bank IFSC code (e.g. SBIN0001234)' };
    return {
      ok: true,
      payout: {
        mode: 'bank',
        holderName,
        bankName,
        accNo,
        ifsc,
        label: `${bankName} A/C ****${accNo.slice(-4)} (${ifsc})`
      }
    };
  }
  return { ok: false, error: 'Select UPI ID or Bank Account to receive your closed deposit payout' };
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
  isReasonableLedgerDate,
  FD_PLANS,
  RD_PLANS,
  getDepositPlan,
  addDaysToIsoDate,
  calcDynamicLoanOffer,
  computeLateFeeInfo,
  computeDepositMetrics,
  parseDepositPayoutDetails
};
