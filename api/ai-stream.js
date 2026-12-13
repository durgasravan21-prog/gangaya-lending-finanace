// Token-by-Token Streaming AI Khata Assistant (SSE text/event-stream)
const https = require('https');
const { loadDb, clientIpOf } = require('../lib/store');
const { parseJsonBody, setApiHeaders, checkRateLimitAsync, inr, getIstQuarterInfo } = require('../lib/security');
const { getStaffSession, extractCustomerTokenFromReq, verifyCustomerTokenWithDb } = require('../lib/session');
const { isDemoMember, loadDemoSandbox } = require('../lib/demoAccount');
const { computeBorrowerBalancesPaise, indexDbCollections, computeDepositMetrics, computeLateFeeInfo } = require('../lib/ledgerMath');
const { startRequestTrace } = require('../lib/otel');

function summarizeDeposits(deps, depProofs, todayIso) {
  const list = Array.isArray(deps) ? deps : [];
  const pfList = Array.isArray(depProofs) ? depProofs : [];
  const metricsList = list.map((d) => ({ dep: d, met: computeDepositMetrics(d, todayIso) }));
  const pendProofs = pfList.filter((p) => p && p.status === 'pending');
  const activeCount = list.filter((d) => ['active', 'matured'].includes(d.status)).length;
  const closedCount = list.filter((d) => ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status)).length;
  const totalDeposited = list.reduce((s, d) => s + Number(d.totalDeposited || d.depositedAmt || 0), 0);
  const details = metricsList.map(({ dep, met }) => {
    const typeLbl = String(dep.type || 'fd').toUpperCase();
    const isClosed = ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(dep.status);
    if (isClosed) {
      const stLbl = dep.payoutStatus === 'settled'
        ? `Settled/Deposited${dep.payoutUtr ? ' (Ref ' + dep.payoutUtr + ')' : ''}`
        : 'Payout Pending (24-48h)';
      const dest = (dep.payoutDetails && (dep.payoutDetails.label || dep.payoutDetails.upiId || dep.payoutDetails.accNo)) || 'Registered Bank/UPI';
      return `${typeLbl} #${dep.certNo || dep.id} [${dep.status}]: Net ${inr(dep.finalPayout || met.netPayoutRs)} -> ${dest} (${stLbl})`;
    }
    const lockNote = met.isLocked15d ? ` · 15d Lock (${met.daysUntilUnlock}d left, unlocks ${met.unlockDate})` : '';
    return `${typeLbl} #${dep.certNo || dep.id} [${dep.status}]: Deposited ${inr(met.totalDeposited)} @ ${met.ratePct || dep.ratePa}% p.a., Maturity ${inr(met.expectedMaturityAmt)} on ${met.maturityDate}${lockNote}`;
  });
  return { count: list.length, activeCount, closedCount, totalDeposited, pendProofs, details };
}

function formatDepositsReply(whoLabel, depSummary, isStaffView) {
  if (!depSummary || depSummary.count === 0) {
    const pendPfNote = depSummary && depSummary.pendProofs.length
      ? ` Pending deposit payment receipt(s): ${depSummary.pendProofs.length}.`
      : '';
    return `${whoLabel} has NO Fixed Deposit (FD) or Recurring Deposit (RD) accounts right now.${pendPfNote} ${isStaffView ? 'Customer can open FD (7.5%-8.5% p.a.) or weekly RD (7.0%-8.0% p.a.) in the FD/RD tab.' : 'You can open an FD (7.5%-8.5% p.a.) or weekly RD (7.0%-8.0% p.a.) in your FD/RD Savings tab (+1.0% to +1.5% over banks; 15-day FD lock-in, 2% early close fee).'}`;
  }
  const pfNote = depSummary.pendProofs.length
    ? ` Pending receipt proof(s) awaiting Admin verify: ${depSummary.pendProofs.length}.`
    : '';
  return `FD/RD Summary for ${whoLabel}: ${depSummary.count} account(s) (${depSummary.activeCount} active, ${depSummary.closedCount} closed), Total Verified Deposited = ${inr(depSummary.totalDeposited)}.${pfNote} Details: ${depSummary.details.slice(0, 4).join(' | ')}`;
}

function formatLateReply(whoLabel, lfRaw, bal, lastPay, visitDay, isStaffView) {
  const lf = lfRaw || { enabled: false, overdueDays: 0, overdueWeeks: 0, lateFeeRs: 0, dueWithLateFeeRs: bal.dueRs };
  const dueRs = Number(bal && bal.dueRs || 0);
  const statusStr = dueRs <= 0
    ? 'Loan Cleared (No overdue payments)'
    : lf.overdueDays > 0
      ? `OVERDUE (${lf.overdueDays} day(s) past due / ${lf.overdueWeeks} missed wk)`
      : 'On Schedule (No overdue installments right now)';
  const lpNote = lastPay ? `Last paid ${inr(lastPay.amt)} on ${lastPay.d}.` : 'No payments recorded yet.';
  const dayNote = visitDay ? ` Collection day: ${visitDay}.` : '';
  return `${isStaffView ? `Late Payment & Overdue Check for ${whoLabel}` : 'Your Late Payment & Overdue Check'}: ${statusStr}. Late fee policy: ${lf.enabled ? 'ENABLED' : 'OFF'}, Assessed late fee: ${inr(lf.lateFeeRs)}, Net due with late fee: ${inr(lf.dueWithLateFeeRs)}. ${lpNote}${dayNote}`;
}

function buildVerifiedReplyText(prompt, ctx) {
  const q = String(prompt || '').toLowerCase().trim();
  const isStaff = ctx.role === 'staff';
  const lateRe = /\blate\b|late\s*(?:fee|pay|payment|charge)|overdue|penalty|fine|grace|miss(?:ed)?\s*(?:pay|payment|installment|week)|delay(?:ed)?|arrear|behind/i;
  const depRe = /\bfd\b|\brd\b|fixed\s*deposit|recurring\s*deposit|deposit|saving|certificate|cert\b|fd\/rd|foreclos|lock.?in|15\s*day|settle|settlement|payout|maturity|mature/i;
  const nextVisitRe = /\bnext\s*(?:pay|payment|due|collect|visit|installment|date)|visit\s*day|collection\s*day|which\s*day\b/i;
  const pendRe = /\b(?:anything\s*pending|any\s*pending|what(?:'s| is)\s*pending|pending)\b/i;
  const asksPortfolio = isStaff && (
    /\b(all|portfolio|overall|total collected|everyone|every borrower|all borrower|all member|which customer|who has|queue|queues|pending settlement)\b/i.test(q)
    || !ctx.focusMember
  );

  if (isStaff && asksPortfolio) {
    const s = ctx.summary;
    if (/\bfd\b|\brd\b|deposit|saving|foreclos|settle|settlement|payout|maturity/i.test(q)) {
      const holders = Array.isArray(s.depositHolders) ? s.depositHolders : [];
      if (!holders.length) {
        return `Portfolio FD/RD Summary: 0 active FD/RD deposit accounts right now. Pending deposit proofs: ${s.pendingDepProofs}, Pending closure settlements: ${s.pendingDepPayouts}.`;
      }
      return `Portfolio FD/RD Summary: ${s.depositsCount} account(s) across ${holders.length} member(s), Pending deposit receipts = ${s.pendingDepProofs}, Pending closure payouts = ${s.pendingDepPayouts}. Accounts: ${holders.slice(0, 5).join(' | ')}`;
    }
    if (/pending|queue|proof|loan|app|verify|approval|restruct/i.test(q)) {
      return `Pending Queues Right Now: ${s.pendingProofs} loan UPI proof(s), ${s.pendingDepProofs} FD/RD deposit receipt(s), ${s.pendingDepPayouts} FD/RD closure settlement(s), ${s.pendingLoans} loan request(s), ${s.pendingRestructures} restructure req(s), ${s.pendingApps} onboarding application(s), and ${s.pendingKyc} KYC verification(s).`;
    }
    if (/overdue|due|collect|portfolio|total|summary|balance/i.test(q)) {
      return `Portfolio Overview: ${s.activeMembers} active borrowers across ${s.villagesCount} village(s). Total Collected = ${inr(s.totalCollectedRs)}, Net Outstanding Due = ${inr(s.totalDueRs)}. Open Collect (#fa) for weekly route collections.`;
    }
    if (/reply|draft|message|remind/i.test(q)) {
      return `General Reminder Draft: "Namaskaram from Gangaya Finance. Please check your Digital Khata for your current balance due and pay your weekly installment via GangayaPay UPI or on your village collection day. Thank you."`;
    }
    if (/^(hi|hello|hey|help|menu)\b/i.test(q)) {
      return `Staff Assistant Ready: ${s.activeMembers} active borrowers (${inr(s.totalDueRs)} due). Select a borrower on the left to ask about their FD/RD deposits, settlements, KYC, balance due, last UTR, late fees, restructures, guarantor, or contact details.`;
    }
    return `Portfolio Summary: ${s.activeMembers} active borrowers · ${inr(s.totalDueRs)} due · ${inr(s.totalCollectedRs)} collected · ${s.depositsCount} FD/RD deposit(s) · Queues: ${s.pendingLoans} loan req(s), ${s.pendingProofs} UPI proof(s), ${s.pendingDepProofs} FD/RD receipt(s), ${s.pendingDepPayouts} closure payout(s). Ask a specific question or select a customer on the left.`;
  }

  if (isStaff && ctx.focusMember) {
    const fm = ctx.focusMember;
    const fb = ctx.focusBal;
    const fv = ctx.focusVillage;
    const fLastPay = ctx.focusLastPay;
    const fRcpts = Number(ctx.focusReceiptCount || 0);
    const fk = ctx.focusKyc || {};
    const kycTxt = fk.status === 'verified' ? 'Verified & Locked ✓' : fk.status === 'submitted' ? 'Submitted (Pending Admin Verify)' : (fk.redo ? 'Re-upload Requested' : 'Pending (Not Submitted)');
    const payNote = fLastPay ? `Last payment: ${inr(fLastPay.amt)} on ${fLastPay.d}${fLastPay.mode === 'upi' && fLastPay.utr ? ' (UTR ' + fLastPay.utr + ')' : ''}.` : 'No repayments recorded yet.';

    if (depRe.test(q)) {
      return formatDepositsReply(fm.name, ctx.focusDepositSummary, true);
    }
    if (lateRe.test(q)) {
      return formatLateReply(fm.name, ctx.focusLateInfo, fb, fLastPay, fv.day, true);
    }
    if (pendRe.test(q)) {
      const fds = ctx.focusDepositSummary || { pendProofs: [], count: 0 };
      const pendRestr = (ctx.focusRestructures || []).filter((r) => r && r.status === 'pending').length;
      return `Pending Items for ${fm.name}: Loan UPI proofs = ${ctx.focusPendingProofs}, FD/RD deposit proofs = ${fds.pendProofs.length}, Loan requests = ${ctx.focusPendingLoanReqs}, Restructure requests = ${pendRestr}, KYC = ${kycTxt}.`;
    }
    if (nextVisitRe.test(q)) {
      return `Next Collection Schedule for ${fm.name}: Village = ${fv.name || '-'}, Weekly Collection Day = ${fv.day || 'Not set'}, Weekly Installment = ${fb.activeInstRs ? inr(fb.activeInstRs) : 'Rs. 0'}, Balance Due = ${inr(fb.dueRs)}. ${payNote}`;
    }
    if (/restruct|exten|holiday|hardship|schedule\s*change/i.test(q)) {
      const rrs = ctx.focusRestructures || [];
      if (!rrs.length) return `${fm.name} has NO loan restructure or extension requests on record.`;
      const lastR = rrs[rrs.length - 1];
      return `Restructure History for ${fm.name}: ${rrs.length} request(s). Latest (${lastR.d || '-'}): ${lastR.restructureType || 'tenure_extension'} (+${lastR.extraWeeks || 0} weeks), Status = ${String(lastR.status || 'pending').toUpperCase()}, Reason: "${lastR.reason || '-'}".`;
    }
    if (/guarant|co.?borrow|surety|witness/i.test(q)) {
      const g = fm.guarantor;
      return (g && g.name)
        ? `Guarantor for ${fm.name}: ${g.name} (${g.relation || 'Co-Borrower'}), Mobile: ${g.phone || '-'}, Address: ${g.address || '-'}.`
        : `${fm.name} has no guarantor / co-borrower linked yet. Add one via Admin -> Members or New Loans.`;
    }
    if (/urgenc|emerg|quarter|trust|tier|limit|eligib/i.test(q)) {
      return `Urgency & Eligibility for ${fm.name}: Quarterly urgency slot (${ctx.quarterKey}) is ${ctx.focusUrgencyUsed ? 'USED this quarter' : 'AVAILABLE (1/1)'}. Active loan requests = ${ctx.focusPendingLoanReqs} pending.`;
    }
    if (/kyc|aadhaar|aadhar|xerox|thumb|signature|document|docs/i.test(q)) {
      return `KYC Status for ${fm.name}: ${kycTxt}. Aadhaar last 4: ${fm.aadhaarLast4 || fk.aadhaar || 'Not added'}. Address: ${fk.addr || fm.address || '-'}. Docs: Aadhaar=${fk.hasAadhar || fk.aadharPhoto ? 'Yes' : 'No'}, Xerox=${fk.hasXerox || fk.xeroxPhoto ? 'Yes' : 'No'}, Sign=${fk.hasSign || fk.digSign ? 'Yes' : 'No'}.`;
    }
    if (/pnote|promiss|note|agree|bond|contract/i.test(q)) {
      return `Agreements & Promissory Notes for ${fm.name}: Digital Agreement = ${fm.agreement && fm.agreement.locked ? 'Signed & Locked ✓' : fm.consent ? 'Consent Recorded' : 'Pending'}. Linked Promissory Notes = ${ctx.focusPnotesCount}.`;
    }
    if (/last pay|receipt|rcpt|history|utr|recent|transaction|did he|did she/i.test(q)) {
      return `Payment & Receipt History for ${fm.name}: ${fRcpts} official receipt(s) issued, Total Paid = ${inr(fb.totalPaidRs)}, Pending UPI proofs = ${ctx.focusPendingProofs}. ${payNote}`;
    }
    if (/principal|loan|repay|installment|weekly|week|tenure|cycle|borrowed/i.test(q)) {
      return `Loan Terms for ${fm.name} (${fv.name || '-'}): Active Principal = ${inr(fb.activePrincipalRs)}, Total Repayable = ${inr(fb.activeRepayableRs)}, Weekly Installment = ${fb.activeInstRs ? inr(fb.activeInstRs) : '-'}, Remaining = ${fb.dueRs > 0 ? inr(fb.dueRs) + ' (' + fb.remWeeks + ' wk left)' : 'Cleared (Rs. 0)'}.`;
    }
    if (/phone|mobile|email|mail|address|addr|dob|birth|occup|work|income|village|visit|day|profile|detail|contact/i.test(q)) {
      return `Profile for ${fm.name}: Mobile = ${fm.phone || '-'}, Email = ${fm.email || '-'}, DOB = ${fm.dob || 'Not recorded'}, Village = ${fv.name || '-'} (${fv.day || '-'}), Occupation = ${fm.occupation || '-'}, Income = ${fm.income ? inr(fm.income) + '/mo' : '-'}, Address = ${fm.address || fk.addr || '-'}.`;
    }
    if (/reply|draft|message|remind|whatsapp|send/i.test(q)) {
      return `Suggested reply to ${fm.name}: "Namaskaram ${fm.name} garu, your current Gangaya Finance balance due is ${inr(fb.dueRs)}${fb.activeInstRs ? ' (weekly installment ' + inr(fb.activeInstRs) + ')' : ''}. Kindly pay via GangayaPay UPI or on ${fv.day || 'collection day'}. Thank you!"`;
    }
    if (/due|balance|owe|left|status|paid|pay|noc|clear/i.test(q)) {
      return `Account Status for ${fm.name} (${fm.phone || '-'}, ${fv.name || '-'}): Current Balance Due = ${inr(fb.dueRs)}, Total Paid = ${inr(fb.totalPaidRs)}, Weekly = ${fb.activeInstRs ? inr(fb.activeInstRs) : '-'} (${fb.remWeeks} wk left). Pending UPI proofs: ${ctx.focusPendingProofs}. ${payNote}`;
    }
    if (/^(hi|hello|hey|namaste|namaskaram|help|menu)\b/i.test(q)) {
      return `Viewing ${fm.name} (#${String(fm.id || '').toUpperCase()} · ${fv.name || '-'}). Ask specifically about their balance due, last payment/UTR, FD/RD deposits & settlements, KYC docs, late fees, restructures, guarantor, or contact details.`;
    }
    const fdQuick = ctx.focusDepositSummary && ctx.focusDepositSummary.count > 0
      ? `, FD/RD = ${ctx.focusDepositSummary.count} account(s) (${inr(ctx.focusDepositSummary.totalDeposited)} deposited)`
      : ', FD/RD = None';
    return `No exact keyword matched "${prompt.slice(0, 40)}" — full verified snapshot for ${fm.name}: Due = ${inr(fb.dueRs)}, Paid = ${inr(fb.totalPaidRs)} (${fRcpts} receipts), KYC = ${kycTxt}${fdQuick}, Pending proofs = ${ctx.focusPendingProofs}. Try asking about "FD/RD", "due", "last payment", "KYC", "restructure", "late fee", "guarantor", or "contact".`;
  }

  // Strictly scoped to the authenticated borrower ONLY — zero access to portfolio or other borrowers
  const m = ctx.member;
  const b = ctx.bal;
  const v = ctx.village;
  const lastPay = ctx.lastPay;
  const rcptCount = Number(ctx.receiptCount || 0);
  const latestRcpt = ctx.latestReceipt;
  const pendingProofs = Number(ctx.pendingProofs || 0);
  const kycStatus = String(ctx.kycStatus || 'pending');

  if (/\b(other|everyone|anyone else|another customer|another member|all member|all borrower|total due|portfolio|someone else)\b/i.test(q)) {
    return `For your privacy and security, I only have access to your own Khata account (${m.name}, #${String(m.id || '').toUpperCase()}). I cannot view or share any other member's information.`;
  }
  if (/^(hi|hello|hey|namaste|namaskaram|help|menu)\b/i.test(q) || /\bwhat can you\b/.test(q)) {
    return `Namaskaram ${m.name}! Ask anything about your own Khata (#${String(m.id || '').toUpperCase()}): "What is my balance due?", "Any FD/RD deposits?", "What is my loan principal?", "When was my last payment?", "Check my KYC status", "Late fee?", "Restructure?", or "How to pay via UPI?".`;
  }
  if (depRe.test(q)) {
    return formatDepositsReply(m.name, ctx.depositSummary, false);
  }
  if (lateRe.test(q)) {
    return formatLateReply(m.name, ctx.lateInfo, b, lastPay, v.day, false);
  }
  if (pendRe.test(q)) {
    const ds = ctx.depositSummary || { pendProofs: [] };
    const pendRestr = (ctx.restructures || []).filter((r) => r && r.status === 'pending').length;
    return `Your Pending Items (${m.name}): Loan UPI proofs awaiting verify = ${pendingProofs}, FD/RD deposit proofs awaiting verify = ${ds.pendProofs.length}, Pending restructure requests = ${pendRestr}, KYC Status = ${kycStatus.toUpperCase()}.`;
  }
  if (nextVisitRe.test(q)) {
    return `Your Next Collection Visit: Village = ${v.name || '-'}, Weekly Collection Day = ${v.day || 'Your scheduled visit day'}, Weekly Installment = ${b.activeInstRs ? inr(b.activeInstRs) : 'Rs. 0'}, Remaining Balance = ${inr(b.dueRs)}.`;
  }
  if (/restruct|exten|holiday|hardship/i.test(q)) {
    const rrs = ctx.restructures || [];
    if (!rrs.length) return `You have no loan restructuring requests on record. You can request a tenure extension or payment holiday from My Khata if needed.`;
    const lastR = rrs[rrs.length - 1];
    return `Your latest loan restructure request (${lastR.d || '-'}, +${lastR.extraWeeks || 0} weeks) is currently ${String(lastR.status || 'pending').toUpperCase()}.`;
  }
  if (/guarant|co.?borrow|surety/i.test(q)) {
    const g = m.guarantor;
    return (g && g.name)
      ? `Your registered guarantor / co-borrower is ${g.name} (${g.relation || 'Co-Borrower'} · ${g.phone || '-'}).`
      : `You do not have a guarantor / co-borrower linked yet. You can add one from My Khata.`;
  }
  if (/kyc|aadhaar|aadhar|xerox|thumb|signature|document|docs|lock/.test(q)) {
    if (kycStatus === 'verified') {
      return `Your KYC & Aadhaar documents are Verified and Permanently Locked ✓. You are cleared to apply for loans or view your agreement under Agreement & KYC.`;
    }
    if (kycStatus === 'submitted') {
      return `Your KYC documents have been submitted and are pending Admin verification. Once verified, you can apply for new loans directly in My Khata.`;
    }
    return `Your KYC is currently pending. Please complete KYC first (upload Aadhaar photo, digital signature, and signed thumb xerox) under Agreement & KYC before applying for a new loan.`;
  }
  if (/last pay|recent pay|history|receipt|rcpt|utr|latest/.test(q)) {
    const lpTxt = lastPay ? `Your last recorded repayment was ${inr(lastPay.amt)} on ${lastPay.d}${lastPay.mode === 'upi' && lastPay.utr ? ' (UTR ' + lastPay.utr + ')' : ' (Cash)'}.` : 'No repayments have been recorded on your account yet.';
    const rcTxt = latestRcpt ? ` You have ${rcptCount} verified receipt(s); latest is #${latestRcpt.id} (${inr(latestRcpt.amt)}).` : ' No digital receipts issued yet.';
    const pfTxt = pendingProofs > 0 ? ` You also have ${pendingProofs} UPI proof(s) awaiting Admin verification.` : '';
    return `${lpTxt}${rcTxt}${pfTxt}`;
  }
  if (/principal|borrowed|loan amount|repayable|total loan|tenure|interest|pre.?clos|penalty/.test(q)) {
    if (!b.activePrincipalRs && !b.allPrincipalRs) {
      return `You currently have no active disbursed loan. Complete KYC under Agreement & KYC if pending, then request a loan in My Khata (0% pre-closure penalty on all loans).`;
    }
    return `Your Loan Details: Principal = ${inr(b.activePrincipalRs || b.allPrincipalRs)}, Total Repayable = ${inr(b.activeRepayableRs || b.allRepayableRs)}, Weekly Installment = ${b.activeInstRs ? inr(b.activeInstRs) : '-'}, Total Paid = ${inr(b.totalPaidRs)}, Pre-closure Fee = 0% anytime.`;
  }
  if (/urgency|emergency|quarter|limit|trust|score/.test(q)) {
    return `Urgency Loans are available once per calendar quarter with supporting emergency proof documents (subject to KYC completion and limit eligibility). Quarterly status (${ctx.quarterKey}): ${ctx.urgencyUsed ? 'Used this quarter' : 'Available (1/1)'}.`;
  }
  if (/due|balance|left|repay|owe|how much|remaining|close|noc/.test(q)) {
    if (b.dueRs <= 0) {
      return `Hello ${m.name}, your Khata account (#${String(m.id || '').toUpperCase()}) has Rs. 0 balance due (Loan Cleared ✓). Total repaid is ${inr(b.totalPaidRs)} across ${rcptCount} receipt(s). You can download your NOC in My Khata.`;
    }
    return `Hello ${m.name}, your current verified balance due is ${inr(b.dueRs)}. Weekly installment is ${b.activeInstRs ? inr(b.activeInstRs) : '-'} (${b.remWeeks} week(s) left), and you have paid ${inr(b.totalPaidRs)} so far. Pre-closure fee is 0%.`;
  }
  if (/pay|upi|proof|how to|qr|phonepe|gpay|scanner/.test(q)) {
    return `To pay (${b.activeInstRs ? inr(b.activeInstRs) + ' weekly' : inr(b.dueRs) + ' due'}): open My Khata, tap Pay Installment Now, complete GangayaPay UPI payment, and submit your 12-digit UTR & screenshot. Instant verification issues a QR-verified receipt.`;
  }
  if (/visit|day|village|when|collect|schedule/.test(q)) {
    return `Your registered village is ${v.name || '-'} and weekly collection visits take place on ${v.day || 'your scheduled village visit day'}.`;
  }
  if (/pin|password|otp|email|profile|phone|dob|address/.test(q)) {
    return `Your profile (${m.name} · ${m.phone}) has email ${m.email ? m.email : 'not yet added'}, village ${v.name || '-'}, address ${m.address || '-'}. You can update your PIN, notification preferences, or email anytime inside the Profile tab.`;
  }
  const myDepTxt = ctx.depositSummary && ctx.depositSummary.count > 0 ? `, FD/RD = ${ctx.depositSummary.count} account(s)` : ', FD/RD = None';
  return `No exact topic match for "${prompt.slice(0, 40)}" — your verified summary (${m.name} · #${String(m.id || '').toUpperCase()}): Due = ${inr(b.dueRs)}, Paid = ${inr(b.totalPaidRs)} (${rcptCount} receipts), KYC = ${kycStatus.toUpperCase()}${myDepTxt}, Visit Day = ${v.day || '-'}. Ask specifically about due, FD/RD, last payment, KYC, late fee, restructure, or UPI payment steps.`;
}

function streamWordsAsSse(res, fullText, meta) {
  const words = String(fullText || '').match(/\S+\s*/g) || [String(fullText || '')];
  const chunks = [];
  for (let idx = 0; idx < words.length; idx += 3) {
    chunks.push(words.slice(idx, idx + 3).join(''));
  }
  return new Promise((resolve) => {
    let i = 0;
    const step = () => {
      if (res.writableEnded || res.destroyed) return resolve();
      if (i >= chunks.length) {
        res.write(`data: ${JSON.stringify(Object.assign({ done: true }, meta || {}))}\n\n`);
        res.end();
        return resolve();
      }
      res.write(`data: ${JSON.stringify({ token: chunks[i], done: false })}\n\n`);
      i += 1;
      setTimeout(step, 5);
    };
    step();
  });
}

function streamGeminiSse(apiKey, systemPrompt, userPrompt, res) {
  return new Promise((resolve, reject) => {
    const model = String(process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
    const bodyStr = JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 260 }
    });
    let emitted = 0;
    let settled = false;
    const finishOrReject = (err) => {
      if (settled) return;
      settled = true;
      if (emitted > 0) {
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.write(`data: ${JSON.stringify({ done: true, source: 'gemini' })}\n\n`);
            res.end();
          } catch (e) {}
        }
        return resolve();
      }
      return reject(err || new Error('Gemini stream unavailable'));
    };
    const processLines = (lines) => {
      for (const ln of lines) {
        if (!ln || !ln.startsWith('data:')) continue;
        const raw = ln.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const parsed = JSON.parse(raw);
          const parts = parsed && parsed.candidates && parsed.candidates[0] && parsed.candidates[0].content && parsed.candidates[0].content.parts;
          const tok = Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : '';
          if (tok) {
            emitted += 1;
            res.write(`data: ${JSON.stringify({ token: tok, done: false })}\n\n`);
          }
        } catch (e) {}
      }
    };
    const req = https.request({
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) },
      timeout: 8000
    }, (apiRes) => {
      if (apiRes.statusCode < 200 || apiRes.statusCode >= 300) {
        apiRes.resume();
        return finishOrReject(new Error('Upstream AI HTTP ' + apiRes.statusCode));
      }
      let buf = '';
      apiRes.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        processLines(lines);
      });
      apiRes.on('end', () => {
        if (buf.trim()) processLines(buf.split(/\r?\n/));
        finishOrReject(new Error('Empty Gemini stream'));
      });
      apiRes.on('error', (err) => finishOrReject(err));
      apiRes.on('aborted', () => finishOrReject(new Error('Upstream AI stream aborted')));
    });
    req.on('error', (err) => finishOrReject(err));
    req.on('timeout', () => { req.destroy(); finishOrReject(new Error('AI request timed out')); });
    req.write(bodyStr);
    req.end();
  });
}

module.exports = async (req, res) => {
  const trace = startRequestTrace('/api/ai-stream', req, res);
  setApiHeaders(res, 'POST, OPTIONS', req);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  try {
    const parsed = parseJsonBody(req);
    if (!parsed.ok) return res.status(parsed.status).json({ ok: false, error: parsed.error });
    const body = parsed.body || {};
    const prompt = String(body.prompt || body.question || '').trim().slice(0, 400);
    if (prompt.length < 2) return res.status(400).json({ ok: false, error: 'Enter a question for Khata Assistant' });

    const callerIp = clientIpOf(req) || 'local';
    const rl = await checkRateLimitAsync(`ai_stream:${callerIp}`, 25, 5 * 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: `Rate limit reached. Wait ${rl.retryAfterSec}s.` });
    }

    const db = await trace.traceSpan('db_load', () => loadDb());
    const reqScope = String(body.scope || '').trim().toLowerCase();
    const staffSess = reqScope === 'client' ? { ok: false } : getStaffSession(req, body, db);
    const custTok = (!staffSess.ok || reqScope === 'client') ? extractCustomerTokenFromReq(req, body) : '';
    const custRes = custTok ? verifyCustomerTokenWithDb(custTok, db) : null;
    const custMember = custRes ? custRes.member : null;
    if (!staffSess.ok && !custMember) {
      return res.status(403).json({ ok: false, error: 'Sign in required to use Khata AI Assistant' });
    }
    if (!staffSess.ok && custMember && body.mid && String(body.mid).trim() !== String(custMember.id)) {
      return res.status(403).json({ ok: false, error: 'Access denied: cannot view another borrower account' });
    }

    let ctx;
    let systemContext;
    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const qInfo = getIstQuarterInfo(todayIst);
    if (staffSess.ok) {
      const { villagesById, balancesByMid } = indexDbCollections(db);
      const activeMembers = (db.members || []).filter((m) => m && !m.arch);
      const memberNameById = new Map(activeMembers.map((m) => [m.id, m.name]));
      let totalDueRs = 0;
      let totalCollectedRs = 0;
      for (const m of activeMembers) {
        const b = balancesByMid.get(m.id);
        if (b) {
          totalDueRs += b.dueRs;
          totalCollectedRs += b.totalPaidRs;
        }
      }
      const allDeps = (db.deposits || []).filter((d) => d && !String(d.mid || '').startsWith('demo_'));
      const allDepProofs = (db.depositProofs || []).filter((p) => p && !String(p.mid || '').startsWith('demo_'));
      const depositHolders = allDeps.map((d) => `${memberNameById.get(d.mid) || d.mid}: ${String(d.type || 'fd').toUpperCase()} #${d.certNo || d.id} [${d.status}] ${inr(d.totalDeposited || 0)}`);
      const summary = {
        activeMembers: activeMembers.length,
        villagesCount: villagesById.size,
        totalDueRs,
        totalCollectedRs,
        pendingProofs: (db.proofs || []).filter((p) => p && p.status === 'pending').length,
        pendingDepProofs: allDepProofs.filter((p) => p && p.status === 'pending').length,
        pendingDepPayouts: allDeps.filter((d) => ['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(d.status) && d.payoutStatus !== 'settled').length,
        depositsCount: allDeps.length,
        depositHolders,
        pendingLoans: (db.reqs || []).filter((r) => r && (r.status === 'pending' || r.status === 'waiting')).length,
        pendingRestructures: (db.restructureReqs || []).filter((r) => r && r.status === 'pending').length,
        pendingKyc: Object.values(db.kyc || {}).filter((k) => k && k.status === 'submitted' && !k.redo).length,
        pendingApps: (db.applications || []).filter((a) => a && a.status === 'pending').length
      };
      const focusMid = String(body.mid || '').trim();
      const focusMember = focusMid ? activeMembers.find((m) => m.id === focusMid) : null;
      const focusBal = focusMember ? (balancesByMid.get(focusMember.id) || computeBorrowerBalancesPaise(db, focusMember.id)) : null;
      const focusVillage = focusMember ? (villagesById.get(focusMember.vid) || { name: '-', day: '' }) : null;
      const focusPays = focusMember ? (db.txns || []).filter((t) => t && t.mid === focusMember.id && t.type === 'pay') : [];
      const focusLastPay = focusPays.length ? focusPays[focusPays.length - 1] : null;
      const focusLoans = focusMember ? (db.txns || []).filter((t) => t && t.mid === focusMember.id && t.type === 'loan') : [];
      const focusActiveLoan = focusLoans.length ? focusLoans[focusLoans.length - 1] : null;
      const focusPendingProofs = focusMember ? (db.proofs || []).filter((p) => p && p.mid === focusMember.id && p.status === 'pending').length : 0;
      const focusReceiptCount = focusMember ? (db.rcpts || []).filter((r) => r && r.mid === focusMember.id).length : 0;
      const focusKyc = focusMember && db.kyc ? (db.kyc[focusMember.id] || null) : null;
      const focusDeps = focusMember ? allDeps.filter((d) => d.mid === focusMember.id) : [];
      const focusDepProofs = focusMember ? allDepProofs.filter((p) => p.mid === focusMember.id) : [];
      const focusDepositSummary = focusMember ? summarizeDeposits(focusDeps, focusDepProofs, todayIst) : null;
      const focusRestructures = focusMember ? (db.restructureReqs || []).filter((r) => r && r.mid === focusMember.id) : [];
      const focusLateInfo = focusMember ? computeLateFeeInfo(focusActiveLoan, focusBal, db.settings, todayIst) : null;
      const focusUrgencyUsed = focusMember ? (db.reqs || []).some((r) => r && r.mid === focusMember.id && (r.isUrgent || r.kind === 'urgency') && r.status !== 'rejected' && r.quarterKey === qInfo.key) : false;
      const focusPendingLoanReqs = focusMember ? (db.reqs || []).filter((r) => r && r.mid === focusMember.id && (r.status === 'pending' || r.status === 'waiting')).length : 0;
      const focusPnotesCount = focusMember ? (db.pnotes || []).filter((n) => n && n.mid === focusMember.id).length : 0;
      ctx = {
        role: 'staff', summary, focusMember, focusBal, focusVillage, focusLastPay, focusPendingProofs,
        focusReceiptCount, focusKyc, focusDepositSummary, focusRestructures, focusLateInfo,
        focusUrgencyUsed, focusPendingLoanReqs, focusPnotesCount, quarterKey: qInfo.key
      };
      systemContext = focusMember
        ? `You are Gangaya Finance Staff AI Assistant answering ONLY about borrower ${focusMember.name} (${focusMember.phone || '-'}, ${focusVillage.name || '-'}). Verified facts ONLY: Principal=${inr(focusBal.activePrincipalRs)}, Paid=${inr(focusBal.totalPaidRs)}, Due=${inr(focusBal.dueRs)}, Weekly=${inr(focusBal.activeInstRs)}, Receipts=${focusReceiptCount}, KYC=${focusKyc && focusKyc.status ? focusKyc.status : 'pending'}, PendingProofs=${focusPendingProofs}, Deposits=${focusDepositSummary.count} (${focusDepositSummary.details.join('; ') || 'none'}), LateFee=${inr(focusLateInfo.lateFeeRs)}, Restructures=${focusRestructures.length}${focusLastPay ? `, LastPay=${inr(focusLastPay.amt)} on ${focusLastPay.d}` : ''}. Answer the exact question asked in under 90 words.`
        : `You are Gangaya Finance Staff AI Assistant. Use ONLY these verified live figures: ${JSON.stringify(summary)}. Keep answers under 90 words.`;
    } else {
      const demoSrc = isDemoMember(custMember) ? await loadDemoSandbox(db) : null;
      const srcDb = demoSrc || db;
      const bal = computeBorrowerBalancesPaise(srcDb, custMember.id);
      const village = (srcDb.villages || []).find((v) => v && v.id === custMember.vid) || { name: '-', day: '' };
      const myPays = (srcDb.txns || []).filter((t) => t && t.mid === custMember.id && t.type === 'pay');
      const lastPay = myPays.length ? myPays[myPays.length - 1] : null;
      const myLoans = (srcDb.txns || []).filter((t) => t && t.mid === custMember.id && t.type === 'loan');
      const activeLoan = myLoans.length ? myLoans[myLoans.length - 1] : null;
      const myRcpts = (srcDb.rcpts || []).filter((r) => r && r.mid === custMember.id);
      const latestReceipt = myRcpts.length ? myRcpts[myRcpts.length - 1] : null;
      const pendingProofs = (srcDb.proofs || []).filter((p) => p && p.mid === custMember.id && p.status === 'pending').length;
      const kRec = srcDb.kyc && srcDb.kyc[custMember.id];
      const kycStatus = kRec && kRec.status ? (kRec.redo ? 'redo_required' : kRec.status) : 'pending';
      const myDeps = (srcDb.deposits || []).filter((d) => d && d.mid === custMember.id);
      const myDepProofs = (srcDb.depositProofs || []).filter((p) => p && p.mid === custMember.id);
      const depositSummary = summarizeDeposits(myDeps, myDepProofs, todayIst);
      const restructures = (srcDb.restructureReqs || []).filter((r) => r && r.mid === custMember.id);
      const lateInfo = computeLateFeeInfo(activeLoan, bal, srcDb.settings, todayIst);
      const urgencyUsed = (srcDb.reqs || []).some((r) => r && r.mid === custMember.id && (r.isUrgent || r.kind === 'urgency') && r.status !== 'rejected' && r.quarterKey === qInfo.key);
      ctx = {
        role: 'customer', member: custMember, bal, village, lastPay, receiptCount: myRcpts.length,
        latestReceipt, pendingProofs, kycStatus, depositSummary, restructures, lateInfo,
        urgencyUsed, quarterKey: qInfo.key
      };
      systemContext = `You are Gangaya Finance Borrower Assistant strictly scoped to ONLY ${custMember.name} (#${String(custMember.id || '').toUpperCase()}). NEVER reveal any other borrower or portfolio total. Verified self facts ONLY: Principal=${inr(bal.activePrincipalRs || bal.allPrincipalRs)}, Due=${inr(bal.dueRs)}, Paid=${inr(bal.totalPaidRs)}, Weekly=${inr(bal.activeInstRs)}, RemWeeks=${bal.remWeeks}, Receipts=${myRcpts.length}${latestReceipt ? ' (latest #' + latestReceipt.id + ')' : ''}${lastPay ? `, LastPay=${inr(lastPay.amt)} on ${lastPay.d}` : ''}, PendingProofs=${pendingProofs}, KYC=${kycStatus}, Deposits=${depositSummary.count} (${depositSummary.details.join('; ') || 'none'}), LateFee=${inr(lateInfo.lateFeeRs)}, Restructures=${restructures.length}, Village=${village.name} (${village.day}), LoanPreclosureFee=0%. Answer ONLY what the borrower asked in under 85 words.`;
    }

    const wantsJson = (req.query && String(req.query.json) === '1') || body.stream === false;
    if (wantsJson) {
      const answer = buildVerifiedReplyText(prompt, ctx);
      trace.finish({ status: 200 });
      return res.status(200).json({ ok: true, answer, source: 'verified_khata_engine' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (geminiKey) {
      try {
        await trace.traceSpan('ai_gemini_sse', () => streamGeminiSse(geminiKey, systemContext, prompt, res));
        trace.finish({ status: 200 });
        return;
      } catch (e) {}
    }

    const fallbackText = buildVerifiedReplyText(prompt, ctx);
    await trace.traceSpan('ai_local_sse', () => streamWordsAsSse(res, fallbackText, { source: 'verified_khata_engine' }));
    trace.finish({ status: 200 });
  } catch (err) {
    trace.finish({ status: 500 });
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, error: 'Streaming assistant unavailable' });
    }
    try { res.end(); } catch (e) {}
  }
};
