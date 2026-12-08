// Integer Paise Financial Engine, Pre-Closure & Leap Year Unit Tests
const assert = require('assert');
const {
  toPaise,
  fromPaise,
  calculateLoanMetricsPaise,
  computeBorrowerBalancesPaise,
  computePreclosurePaise,
  isLeapYear,
  isReasonableLedgerDate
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

console.log('ALL LEDGER MATH & PAISE TESTS PASSED! ✓');
