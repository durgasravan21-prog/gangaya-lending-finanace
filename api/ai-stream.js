// Token-by-Token Streaming AI Khata Assistant (SSE text/event-stream)
const https = require('https');
const { loadDb, clientIpOf } = require('../lib/store');
const { parseJsonBody, setApiHeaders, checkRateLimitAsync, inr } = require('../lib/security');
const { getStaffSession, extractCustomerTokenFromReq, verifyCustomerTokenWithDb } = require('../lib/session');
const { isDemoMember, loadDemoSandbox } = require('../lib/demoAccount');
const { computeBorrowerBalancesPaise, indexDbCollections } = require('../lib/ledgerMath');
const { startRequestTrace } = require('../lib/otel');

function buildVerifiedReplyText(prompt, ctx) {
  const q = String(prompt || '').toLowerCase().trim();
  if (ctx.role === 'staff') {
    if (ctx.focusMember) {
      const fm = ctx.focusMember;
      const fb = ctx.focusBal;
      const fv = ctx.focusVillage;
      const fLastPay = ctx.focusLastPay;
      const fRcpts = Number(ctx.focusReceiptCount || 0);
      const fk = ctx.focusKyc || {};
      const kycTxt = fk.status === 'verified' ? 'Verified & Locked ✓' : fk.status === 'submitted' ? 'Submitted (Pending Admin Verify)' : 'Pending (Not Submitted)';
      const payNote = fLastPay ? `Last payment: ${inr(fLastPay.amt)} on ${fLastPay.d}${fLastPay.mode === 'upi' && fLastPay.utr ? ' (UTR ' + fLastPay.utr + ')' : ''}.` : 'No repayments recorded yet.';

      if (/kyc|aadhaar|xerox|doc|sign|verify/.test(q)) {
        return `KYC Status for ${fm.name}: ${kycTxt}. Aadhaar last 4: ${fm.aadhaarLast4 || fk.aadhaar || 'Not added'}. Review/lock docs in Admin Studio -> Verify.`;
      }
      if (/last pay|receipt|history|utr|recent|transaction|did he|did she/.test(q)) {
        return `Payment & Receipt History for ${fm.name}: ${fRcpts} official receipt(s) issued, Total Paid = ${inr(fb.totalPaidRs)}, Pending UPI proofs = ${ctx.focusPendingProofs}. ${payNote}`;
      }
      if (/principal|loan|repay|installment|weekly|week|tenure|cycle/.test(q)) {
        return `Loan Terms for ${fm.name} (${fv.name || '-'}): Active Principal = ${inr(fb.activePrincipalRs)}, Total Repayable = ${inr(fb.activeRepayableRs)}, Weekly Installment = ${fb.activeInstRs ? inr(fb.activeInstRs) : '-'}, Remaining = ${fb.dueRs > 0 ? inr(fb.dueRs) + ' (' + fb.remWeeks + ' wk left)' : 'Cleared (Rs. 0)'}.`;
      }
      if (/reply|draft|message|remind|whatsapp|send/.test(q)) {
        return `Suggested reply to ${fm.name}: "Namaskaram ${fm.name} garu, your current Gangaya Finance balance due is ${inr(fb.dueRs)}${fb.activeInstRs ? ' (weekly installment ' + inr(fb.activeInstRs) + ')' : ''}. Kindly pay via GangayaPay UPI or on ${fv.day || 'collection day'}. Thank you!"`;
      }
      if (/due|balance|owe|left|status|paid|pay/.test(q)) {
        return `Account Status for ${fm.name} (${fm.phone || '-'}, ${fv.name || '-'}): Current Balance Due = ${inr(fb.dueRs)}, Total Paid = ${inr(fb.totalPaidRs)}, Weekly = ${fb.activeInstRs ? inr(fb.activeInstRs) : '-'} (${fb.remWeeks} wk left). Pending UPI proofs: ${ctx.focusPendingProofs}. ${payNote}`;
      }
      if (/hi|hello|hey|help/.test(q)) {
        return `Viewing ${fm.name} (#${String(fm.id || '').toUpperCase()} · ${fv.name || '-'}). Ask me about their current balance due, last payment & UTR, KYC status (${kycTxt}), or ask to draft a polite reminder message.`;
      }
      return `Focus Borrower — ${fm.name} (${fv.name || '-'}, KYC: ${kycTxt}): Due = ${inr(fb.dueRs)}, Total Paid = ${inr(fb.totalPaidRs)}, Receipts = ${fRcpts}, Pending proofs = ${ctx.focusPendingProofs}. ${payNote}`;
    }

    const s = ctx.summary;
    if (/overdue|due|collect|portfolio|total|summary/.test(q)) {
      return `Portfolio Overview: ${s.activeMembers} active borrowers across ${s.villagesCount} village(s). Total Collected = ${inr(s.totalCollectedRs)}, Net Outstanding Due = ${inr(s.totalDueRs)}. Open Collect (#fa) for weekly route collections.`;
    }
    if (/pending|queue|proof|loan|app|verify|approval/.test(q)) {
      return `Pending Queues Right Now: ${s.pendingProofs} UPI payment proof(s) in Verify (#ac), ${s.pendingLoans} loan request(s) in New Loans (#nl), and ${s.pendingApps} onboarding application(s).`;
    }
    if (/reply|draft|message|remind/.test(q)) {
      return `General Reminder Draft: "Namaskaram from Gangaya Finance. Please check your Digital Khata for your current balance due and pay your weekly installment via GangayaPay UPI or on your village collection day. Thank you."`;
    }
    if (/hi|hello|hey|help/.test(q)) {
      return `Staff Assistant Ready: ${s.activeMembers} active borrowers tracked. Select a customer thread on the left to ask about that specific customer's payments, KYC, or dues, or ask about pending queues.`;
    }
    return `Staff Portfolio Summary: ${s.activeMembers} active borrowers · ${inr(s.totalDueRs)} outstanding · ${inr(s.totalCollectedRs)} collected · Queues: ${s.pendingLoans} loan req(s), ${s.pendingProofs} UPI proof(s), ${s.pendingApps} app(s). Select any customer on the left for borrower-specific answers.`;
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
    return `Namaskaram ${m.name}! I can answer questions strictly about your own Khata (#${String(m.id || '').toUpperCase()}): ask "What is my balance due?", "What is my loan principal?", "When was my last payment?", "Check my KYC status", or "How to pay via UPI?".`;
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
    return `Urgency Loans are available once per calendar quarter with supporting emergency proof documents (subject to KYC completion and limit eligibility). View your Trust Score & Quarterly Urgency card in My Khata.`;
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
  if (/pin|password|otp|email|profile|phone|dob/.test(q)) {
    return `Your profile (${m.name} · ${m.phone}) has email ${m.email ? m.email : 'not yet added'}. You can update your PIN, notification preferences, or email anytime inside the Profile tab.`;
  }
  return `For your account (${m.name} · #${String(m.id || '').toUpperCase()}): Due = ${inr(b.dueRs)}, Paid = ${inr(b.totalPaidRs)} (${rcptCount} receipts), Weekly = ${b.activeInstRs ? inr(b.activeInstRs) : 'Rs. 0'}, KYC = ${kycStatus.toUpperCase()}, Visit Day = ${v.day || '-'}. Ask a specific question about your balance, last payment, KYC, loan terms, or UPI payment steps.`;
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
    if (staffSess.ok) {
      const { villagesById, balancesByMid } = indexDbCollections(db);
      const activeMembers = (db.members || []).filter((m) => m && !m.arch);
      let totalDueRs = 0;
      let totalCollectedRs = 0;
      for (const m of activeMembers) {
        const b = balancesByMid.get(m.id);
        if (b) {
          totalDueRs += b.dueRs;
          totalCollectedRs += b.totalPaidRs;
        }
      }
      const summary = {
        activeMembers: activeMembers.length,
        villagesCount: villagesById.size,
        totalDueRs,
        totalCollectedRs,
        pendingProofs: (db.proofs || []).filter((p) => p && p.status === 'pending').length,
        pendingLoans: (db.reqs || []).filter((r) => r && (r.status === 'pending' || r.status === 'waiting')).length,
        pendingApps: (db.applications || []).filter((a) => a && a.status === 'pending').length
      };
      const focusMid = String(body.mid || '').trim();
      const focusMember = focusMid ? activeMembers.find((m) => m.id === focusMid) : null;
      const focusBal = focusMember ? (balancesByMid.get(focusMember.id) || computeBorrowerBalancesPaise(db, focusMember.id)) : null;
      const focusVillage = focusMember ? (villagesById.get(focusMember.vid) || { name: '-', day: '' }) : null;
      const focusPays = focusMember ? (db.txns || []).filter((t) => t && t.mid === focusMember.id && t.type === 'pay') : [];
      const focusLastPay = focusPays.length ? focusPays[focusPays.length - 1] : null;
      const focusPendingProofs = focusMember ? (db.proofs || []).filter((p) => p && p.mid === focusMember.id && p.status === 'pending').length : 0;
      const focusReceiptCount = focusMember ? (db.rcpts || []).filter((r) => r && r.mid === focusMember.id).length : 0;
      const focusKyc = focusMember && db.kyc ? (db.kyc[focusMember.id] || null) : null;
      ctx = { role: 'staff', summary, focusMember, focusBal, focusVillage, focusLastPay, focusPendingProofs, focusReceiptCount, focusKyc };
      systemContext = focusMember
        ? `You are Gangaya Finance Staff AI Assistant answering ONLY about borrower ${focusMember.name} (${focusMember.phone || '-'}, ${focusVillage.name || '-'}). Verified facts ONLY: Principal=${inr(focusBal.activePrincipalRs)}, Paid=${inr(focusBal.totalPaidRs)}, Due=${inr(focusBal.dueRs)}, Weekly=${inr(focusBal.activeInstRs)}, Receipts=${focusReceiptCount}, KYC=${focusKyc && focusKyc.status ? focusKyc.status : 'pending'}, PendingProofs=${focusPendingProofs}${focusLastPay ? `, LastPay=${inr(focusLastPay.amt)} on ${focusLastPay.d}` : ''}. Keep answers under 90 words and tailored to the exact question.`
        : `You are Gangaya Finance Staff AI Assistant. Use ONLY these verified live figures: ${JSON.stringify(summary)}. Keep answers under 90 words.`;
    } else {
      const demoSrc = isDemoMember(custMember) ? await loadDemoSandbox(db) : null;
      const srcDb = demoSrc || db;
      const bal = computeBorrowerBalancesPaise(srcDb, custMember.id);
      const village = (srcDb.villages || []).find((v) => v && v.id === custMember.vid) || { name: '-', day: '' };
      const myPays = (srcDb.txns || []).filter((t) => t && t.mid === custMember.id && t.type === 'pay');
      const lastPay = myPays.length ? myPays[myPays.length - 1] : null;
      const myRcpts = (srcDb.rcpts || []).filter((r) => r && r.mid === custMember.id);
      const latestReceipt = myRcpts.length ? myRcpts[myRcpts.length - 1] : null;
      const pendingProofs = (srcDb.proofs || []).filter((p) => p && p.mid === custMember.id && p.status === 'pending').length;
      const kRec = srcDb.kyc && srcDb.kyc[custMember.id];
      const kycStatus = kRec && kRec.status ? (kRec.redo ? 'redo_required' : kRec.status) : 'pending';
      ctx = { role: 'customer', member: custMember, bal, village, lastPay, receiptCount: myRcpts.length, latestReceipt, pendingProofs, kycStatus };
      systemContext = `You are Gangaya Finance Borrower Assistant strictly scoped to ONLY ${custMember.name} (#${String(custMember.id || '').toUpperCase()}). NEVER reveal any other borrower or portfolio total. Verified self facts ONLY: Principal=${inr(bal.activePrincipalRs || bal.allPrincipalRs)}, Due=${inr(bal.dueRs)}, Paid=${inr(bal.totalPaidRs)}, Weekly=${inr(bal.activeInstRs)}, RemWeeks=${bal.remWeeks}, Receipts=${myRcpts.length}${latestReceipt ? ' (latest #' + latestReceipt.id + ')' : ''}${lastPay ? `, LastPay=${inr(lastPay.amt)} on ${lastPay.d}` : ''}, PendingProofs=${pendingProofs}, KYC=${kycStatus}, Village=${village.name} (${village.day}), PreclosureFee=0%. Answer ONLY what the borrower asked in under 85 words.`;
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
