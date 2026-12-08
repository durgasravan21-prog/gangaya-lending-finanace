/**
 * Automated Payment Verification & Ledger Reconciliation Agent
 * Verifies valid pending UPI payment proofs, credits borrower accounts,
 * generates official GF receipts, and reconciles already-accepted proofs so
 * no verified payment is ever left uncredited or reverted.
 */
const crypto = require('crypto');
const { inr, istDate, isValidEmail } = require('./security');
const { computeBorrowerBalancesPaise, isReasonableLedgerDate } = require('./ledgerMath');

const uid = () => crypto.randomBytes(4).toString('hex');
const rid = () => 'GF' + Date.now().toString(36).slice(-4).toUpperCase() + uid().slice(0, 4).toUpperCase();

function memberBalance(db, mid) {
  return computeBorrowerBalancesPaise(db, mid).dueRs;
}

function addNotification(db, mid, en, te) {
  db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
  db.notifs.push({ id: uid(), mid, ts: Date.now(), read: false, en, te: te || en });
}

function findMatchingTxn(db, pf) {
  const utr = String(pf.utr || '').trim();
  return (db.txns || []).find((t) =>
    t && t.type === 'pay' && t.mid === pf.mid && (
      (utr && String(t.utr || '').trim() === utr) ||
      (!utr && Number(t.amt) === Number(pf.amt) && t.d === pf.d)
    )
  ) || null;
}

function ensureReceiptForTxn(db, m, txn, dueAfter) {
  db.rcpts = Array.isArray(db.rcpts) ? db.rcpts : [];
  let rcpt = db.rcpts.find((r) => r && (r.tid === txn.id || (txn.utr && r.mid === m.id && String(r.utr || '').trim() === String(txn.utr).trim())));
  if (!rcpt) {
    rcpt = {
      id: rid(),
      tid: txn.id,
      mid: m.id,
      amt: Number(txn.amt),
      mode: txn.mode || 'upi',
      utr: txn.utr || '',
      d: txn.d || istDate(),
      ts: txn.ts || Date.now(),
      updatedAt: Date.now(),
      by: txn.by || 'Payment Agent',
      bal: Math.max(0, Number(dueAfter))
    };
    db.rcpts.push(rcpt);
  }
  return rcpt;
}

/**
 * Runs reconciliation + auto-verification on payment proofs.
 * opts: { autoApprovePending?: boolean, actor?: string }
 */
function runPaymentVerificationAgent(db, opts) {
  const autoApprove = opts && opts.autoApprovePending !== false;
  const actor = (opts && opts.actor) || 'Payment Verification Agent';
  const members = Array.isArray(db.members) ? db.members : [];
  const blockedPhones = db.blockedPhones || {};
  db.proofs = Array.isArray(db.proofs) ? db.proofs : [];
  db.txns = Array.isArray(db.txns) ? db.txns : [];
  db.rcpts = Array.isArray(db.rcpts) ? db.rcpts : [];
  db.agentRuns = Array.isArray(db.agentRuns) ? db.agentRuns : [];

  const seenVerifiedUtrs = new Set();
  for (const t of db.txns) {
    if (t && t.type === 'pay' && t.utr) seenVerifiedUtrs.add(String(t.utr).trim());
  }

  let reconciledCount = 0;
  let verifiedCount = 0;
  let flaggedCount = 0;
  let totalCredited = 0;
  const creditedReceipts = [];
  const flagged = [];

  // Pass 1: Reconcile any proof already marked verified so credit + GF receipt always exist
  for (const pf of db.proofs) {
    if (!pf || pf.status !== 'verified') continue;
    const m = members.find((x) => x && x.id === pf.mid && !x.arch);
    if (!m) continue;
    const existingTxn = findMatchingTxn(db, pf);
    if (!existingTxn) {
      const amt = Number(pf.amt || 0);
      if (!Number.isInteger(amt) || amt <= 0) continue;
      const dueBefore = memberBalance(db, m.id);
      if (amt > dueBefore) continue;
      const txn = {
        id: uid(),
        mid: m.id,
        type: 'pay',
        amt,
        mode: 'upi',
        utr: String(pf.utr || '').trim(),
        d: pf.d || istDate(),
        ts: Date.now(),
        updatedAt: Date.now(),
        by: actor,
        sent: false
      };
      db.txns.push(txn);
      if (txn.utr) seenVerifiedUtrs.add(txn.utr);
      const rcpt = ensureReceiptForTxn(db, m, txn, memberBalance(db, m.id));
      pf.updatedAt = Date.now();
      reconciledCount++;
      totalCredited += amt;
      creditedReceipts.push({ member: m, proof: pf, receipt: rcpt, reason: 'Reconciled verified proof' });
    } else {
      ensureReceiptForTxn(db, m, existingTxn, memberBalance(db, m.id));
    }
  }

  // Pass 2: Verify eligible pending proofs automatically
  if (autoApprove) {
    for (const pf of db.proofs) {
      if (!pf || pf.status !== 'pending') continue;
      const m = members.find((x) => x && x.id === pf.mid && !x.arch);
      const utr = String(pf.utr || '').trim();
      const amt = Number(pf.amt || 0);
      let failReason = '';

      if (!m) failReason = 'Borrower account not found';
      else if (m.blocked || blockedPhones[m.phone]) failReason = 'Borrower account blocked';
      else if (!Number.isInteger(amt) || amt <= 0) failReason = 'Invalid whole payment amount';
      else if (!/^\d{12}$/.test(utr)) failReason = 'UTR must be exactly 12 digits';
      else if (seenVerifiedUtrs.has(utr)) failReason = 'Duplicate UTR already credited in ledger';
      else if (!(pf.img && /^data:image\//i.test(String(pf.img)))) failReason = 'Payment screenshot missing';
      else {
        const curDue = memberBalance(db, m.id);
        if (curDue <= 0) failReason = 'Loan already cleared (due ₹0)';
        else if (amt > curDue) failReason = `Amount (${inr(amt)}) exceeds due (${inr(curDue)})`;
      }

      if (failReason) {
        pf.agentFlag = failReason;
        pf.agentCheckedAt = Date.now();
        flaggedCount++;
        flagged.push({ id: pf.id, mid: pf.mid, name: m ? m.name : 'Unknown', amt, utr, reason: failReason });
        continue;
      }

      const txn = {
        id: uid(),
        mid: m.id,
        type: 'pay',
        amt,
        mode: 'upi',
        utr,
        d: pf.d || istDate(),
        ts: Date.now(),
        updatedAt: Date.now(),
        by: actor,
        sent: false
      };
      db.txns.push(txn);
      seenVerifiedUtrs.add(utr);
      const remDue = memberBalance(db, m.id);
      const rcpt = ensureReceiptForTxn(db, m, txn, remDue);

      pf.status = 'verified';
      pf.verifiedBy = actor;
      pf.agentFlag = '';
      pf.updatedAt = Date.now();

      addNotification(
        db,
        m.id,
        `Payment Agent verified ${inr(amt)} (UTR ${utr}), credited to your Khata & issued receipt #${rcpt.id}. Balance: ${inr(remDue)}.`,
        `పేమెంట్ ఏజెంట్ ${inr(amt)} (UTR ${utr}) ధృవీకరించి ఖాతాలో జమ చేసి రసీదు #${rcpt.id} జారీ చేశారు. మిగిలిన బకాయి: ${inr(remDue)}.`
      );

      verifiedCount++;
      totalCredited += amt;
      creditedReceipts.push({
        member: m,
        proof: pf,
        receipt: rcpt,
        hasEmail: isValidEmail(m.email),
        reason: 'Verified & credited by Agent'
      });
    }
  }

  const runLog = {
    id: 'agt_' + uid(),
    ts: Date.now(),
    d: istDate(),
    actor,
    verifiedCount,
    reconciledCount,
    flaggedCount,
    totalCredited
  };
  db.agentRuns.unshift(runLog);
  db.agentRuns = db.agentRuns.slice(0, 30);

  return {
    ok: true,
    runLog,
    verifiedCount,
    reconciledCount,
    flaggedCount,
    totalCredited,
    creditedReceipts,
    flagged
  };
}

module.exports = {
  memberBalance,
  ensureReceiptForTxn,
  runPaymentVerificationAgent
};
