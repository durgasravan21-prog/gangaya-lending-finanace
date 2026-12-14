// Integer Paise Financial Engine, Pre-Closure & Leap Year Unit Tests
const assert = require('assert');
const {
  toPaise,
  fromPaise,
  calculateLoanMetricsPaise,
  computeBorrowerBalancesPaise,
  computePreclosurePaise,
  isLeapYear,
  isReasonableLedgerDate,
  FD_PLANS,
  RD_PLANS,
  calcDynamicLoanOffer,
  computeLateFeeInfo,
  computeDepositMetrics
} = require('../lib/ledgerMath');

console.log('1. Testing integer paise conversions (zero float drift)...');
assert.strictEqual(toPaise(100), 10000);
assert.strictEqual(toPaise(0.1 + 0.2), 30);
assert.strictEqual(fromPaise(10050), 101);
assert.strictEqual(fromPaise(1260000), 12600);

console.log('2. Testing integer-paise loan metric tiers & rounding...');
const m12 = calculateLoanMetricsPaise(10000, 12);
assert.strictEqual(m12.rateBps, 1200);
assert.strictEqual(m12.repayRs, m12.instRs * 12);

const m20 = calculateLoanMetricsPaise(10000, 20);
assert.strictEqual(m20.rateBps, 2000);
assert.strictEqual(m20.weekly, 600);
assert.strictEqual(m20.repay, 12000);
assert.strictEqual(m20.fee, 2000);

const m30 = calculateLoanMetricsPaise(15000, 30);
assert.strictEqual(m30.rateBps, 2500);
assert.strictEqual(m30.repayPaise, m30.weeklyPaise * 30);

console.log('3. Testing borrower balance & 0% pre-closure across partial/overpay...');
const sampleDb = {
  txns: [
    { id: 'l1', mid: 'm1', type: 'loan', amt: 10000, repay: 12000, inst: 600 },
    { id: 'p1', mid: 'm1', type: 'pay', amt: 600 },
    { id: 'p2', mid: 'm1', type: 'pay', amt: 300 }
  ]
};
const bal = computeBorrowerBalancesPaise(sampleDb, 'm1');
assert.strictEqual(bal.duePaise, 1110000);
assert.strictEqual(bal.dueRs, 11100);
assert.strictEqual(bal.totalPaidRs, 900);
assert.strictEqual(bal.remWeeks, 19);

const pre = computePreclosurePaise(sampleDb, 'm1');
assert.strictEqual(pre.penaltyPaise, 0, 'Pre-closure penalty must always be 0');
assert.strictEqual(pre.payoffRupees, 11100);

const overpaidDb = {
  txns: [
    { id: 'l1', mid: 'm1', type: 'loan', amt: 1000, repay: 1200, inst: 100 },
    { id: 'p1', mid: 'm1', type: 'pay', amt: 1500 }
  ]
};
assert.strictEqual(computeBorrowerBalancesPaise(overpaidDb, 'm1').duePaise, 0, 'Due clamps cleanly at zero');

console.log('4. Testing leap year & ledger date window bounds...');
assert.strictEqual(isLeapYear(2024), true);
assert.strictEqual(isLeapYear(2000), true);
assert.strictEqual(isLeapYear(1900), false);
assert.strictEqual(isLeapYear(2026), false);

const todayStr = new Date().toISOString().slice(0, 10);
assert.strictEqual(isReasonableLedgerDate(todayStr), true);
assert.strictEqual(isReasonableLedgerDate('1990-01-01'), false);
assert.strictEqual(isReasonableLedgerDate('2099-01-01'), false);
assert.strictEqual(isReasonableLedgerDate('not-a-date'), false);

console.log('5. Testing Dynamic Loan Tiers (#5/#19), Late Fees (#2) & FD/RD Savings + Premature Penalty (#12)...');
assert.ok(Array.isArray(FD_PLANS) && FD_PLANS.length >= 3 && Array.isArray(RD_PLANS) && RD_PLANS.length >= 3, 'FD_PLANS & RD_PLANS must be defined');
const maxDepositRatePa = Math.max(...FD_PLANS.concat(RD_PLANS).map((p) => p.ratePa));
const platOffer = calcDynamicLoanOffer(10000, 20, 820);
const stdOffer = calcDynamicLoanOffer(10000, 20, 560);
assert.strictEqual(platOffer.tierName, 'Platinum');
assert.strictEqual(stdOffer.tierName, 'Standard');
assert.ok(platOffer.repayRs < stdOffer.repayRs, 'Platinum trust tier must pay lower interest than Standard tier');
assert.ok(platOffer.annualizedRatePct > maxDepositRatePa, `Borrower annualized yield (${platOffer.annualizedRatePct}%) must exceed highest FD rate (${maxDepositRatePa}%)`);

const lateInfo = computeLateFeeInfo(
  { d: '2026-10-01', amt: 10000, repay: 12000, inst: 600, tenure: 20 },
  { dueRs: 9000, paid: 3000, activeInstRs: 600 },
  { lateFeeConfig: { enabled: true, graceDays: 3, feePerWeekRs: 50, maxCapPct: 10 } },
  '2026-12-01'
);
assert.strictEqual(lateInfo.enabled, true);
assert.ok(lateInfo.overdueWeeks >= 2 && lateInfo.lateFeeRs > 0 && lateInfo.lateFeeRs <= 1000, 'Overdue loan must assess capped weekly late fee');

const latePausedHoliday = computeLateFeeInfo(
  { d: '2026-10-01', amt: 10000, repay: 12000, inst: 600, tenure: 26, holidayWeeks: 2, holidayUntilDate: '2026-12-10' },
  { dueRs: 9000, paid: 3000, activeInstRs: 600 },
  { lateFeeConfig: { enabled: true, graceDays: 3, feePerWeekRs: 50, maxCapPct: 10 } },
  '2026-12-01'
);
assert.strictEqual(latePausedHoliday.isHolidayPaused, true);
assert.strictEqual(latePausedHoliday.lateFeeRs, 0, 'Late fee must stay Rs. 0 while approved payment holiday is active');

const fdEarly = computeDepositMetrics({ planCode: 'FD-12M', type: 'fd', principal: 20000, startDate: '2026-10-01', activatedDate: '2026-10-01', maturityDate: '2027-10-01', totalDeposited: 20000, status: 'active' }, '2026-12-01');
assert.ok(fdEarly.ratePa > fdEarly.bankCompareRatePa, 'FD rate must beat outside bank rate');
assert.ok(fdEarly.extraOverBankRs > 0 && fdEarly.expectedMaturityAmt > fdEarly.bankMaturityAmt, 'FD maturity payout must exceed outside banks');
assert.strictEqual(fdEarly.isPremature, true);
assert.strictEqual(fdEarly.effectiveStatus, 'active');
assert.ok(fdEarly.accruedInterestNow > 0 && fdEarly.currentValueRs === 20000 + fdEarly.accruedInterestNow, 'Active FD must report live accruedInterestNow and currentValueRs');
assert.strictEqual(fdEarly.isLocked15d, false, 'FD active > 15 days must be unlocked');
assert.strictEqual(fdEarly.penaltyRs, 400, '2% premature closure charge on Rs.20,000 FD must equal Rs.400');
assert.strictEqual(fdEarly.netPayoutRs, 20000 + fdEarly.earlyAccruedRs - 400, 'FD early settlement net payout must equal principal + reduced early interest - penalty');

const fdLocked15d = computeDepositMetrics({ planCode: 'FD-12M', type: 'fd', principal: 20000, startDate: '2026-11-10', activatedDate: '2026-11-25', maturityDate: '2027-11-10', totalDeposited: 20000, status: 'active' }, '2026-12-01');
assert.strictEqual(fdLocked15d.isLocked15d, true, 'FD within 15 days of activatedDate must remain locked even if startDate was older');
assert.strictEqual(fdLocked15d.daysUntilUnlock, 9);
assert.strictEqual(fdLocked15d.unlockDate, '2026-12-10');

const fdMatured = computeDepositMetrics({ planCode: 'FD-12M', type: 'fd', principal: 20000, startDate: '2025-10-01', maturityDate: '2026-10-01', totalDeposited: 20000, status: 'active' }, '2026-10-02');
assert.strictEqual(fdMatured.isPremature, false);
assert.strictEqual(fdMatured.isMatured, true);
assert.strictEqual(fdMatured.effectiveStatus, 'matured', 'Active FD reaching maturityDate must resolve effectiveStatus to matured');
assert.strictEqual(fdMatured.penaltyRs, 0, 'Matured FD must carry 0% closure penalty');
assert.strictEqual(fdMatured.netPayoutRs, fdMatured.expectedMaturityAmt);

const rdPartial = computeDepositMetrics({ planCode: 'RD-20W', type: 'rd', installmentAmt: 500, paidInstallments: 2, totalDeposited: 1000, startDate: '2026-10-01', activatedDate: '2026-10-01', maturityDate: '2027-02-18', status: 'active' }, '2026-12-01');
assert.strictEqual(rdPartial.ratePct, 7);
assert.ok(rdPartial.accruedInterestNow > 0 && rdPartial.maturedValueForPaid > 1000 && rdPartial.expectedMaturityAmt > 10000, 'RD must compute partial accrued return, paid-basis maturity, and full planned maturity');

console.log('ALL LEDGER MATH & PAISE TESTS PASSED! ✓');
