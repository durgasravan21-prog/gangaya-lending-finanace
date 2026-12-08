// Token-by-Token Streaming AI Khata Assistant (SSE text/event-stream)
const https = require('https');
const { loadDb, clientIpOf } = require('../lib/store');
const { parseJsonBody, setApiHeaders, checkRateLimitAsync, inr } = require('../lib/security');
const { getStaffSession, extractCustomerTokenFromReq, verifyCustomerTokenWithDb } = require('../lib/session');
const { computeBorrowerBalancesPaise, indexDbCollections } = require('../lib/ledgerMath');
const { startRequestTrace } = require('../lib/otel');

function buildVerifiedReplyText(prompt, ctx) {
  const q = String(prompt || '').toLowerCase();
  if (ctx.role === 'staff') {
    const s = ctx.summary;
    if (/overdue|due|collect|pending/.test(q)) {
      return `Live Portfolio Snapshot: There are ${s.activeMembers} active borrowers across ${s.villagesCount} villages with a combined outstanding balance of ${inr(s.totalDueRs)}. Currently pending verification: ${s.pendingProofs} UPI proof(s), ${s.pendingLoans} loan request(s), and ${s.pendingApps} onboarding application(s). Use Collect (#fa) for field recording and Verify (#ac) to issue receipts.`;
    }
    if (/reply|draft|message|remind/.test(q)) {
      return `Suggested polite reminder draft: "Namaskaram from Gangaya Finance. This is a gentle reminder for your weekly installment. Kindly pay via GangayaPay UPI inside your Digital Khata or keep cash ready on your village collection day. Thank you."`;
    }
    return `Gangaya Studio AI Summary: Portfolio tracks ${s.activeMembers} active borrowers (${inr(s.totalDueRs)} net due, ${inr(s.totalCollectedRs)} collected overall). Pending queues: ${s.pendingLoans} loan requests, ${s.pendingProofs} payment proofs. Ask about dues, reminders, or drafting customer messages.`;
  }

  const m = ctx.member;
  const b = ctx.bal;
  const v = ctx.village;
  if (/due|balance|left|repay|owe|how much/.test(q)) {
    if (b.dueRs <= 0) {
      return `Hello ${m.name}, your Khata account (#${String(m.id || '').toUpperCase()}) currently has Rs. 0 balance due. Total repaid so far is ${inr(b.totalPaidRs)} with 0% pre-closure penalty. You may request a fresh loan cycle from My Khata.`;
    }
    return `Hello ${m.name}, your current verified balance due is ${inr(b.dueRs)}. Weekly installment is ${b.activeInstRs ? inr(b.activeInstRs) : '-'} (${b.remWeeks} week(s) remaining), and total paid so far is ${inr(b.totalPaidRs)}. Early full closure carries 0% pre-closure penalty.`;
  }
  if (/pay|upi|utr|receipt|how to/.test(q)) {
    return `To pay your installment (${b.activeInstRs ? inr(b.activeInstRs) : inr(b.dueRs)}): open My Khata, tap Pay Installment Now to pay via GangayaPay UPI, submit your 12-digit UTR & payment screenshot, and Admin will verify it to issue an instant QR-verified GF receipt.`;
  }
  if (/visit|day|village|when/.test(q)) {
    return `Your registered village is ${v.name || '-'} and the weekly collection visit day is ${v.day || 'scheduled weekly'}. Verified receipts and due updates appear automatically in your Notifications and Passbook tabs.`;
  }
  return `Namaskaram ${m.name}! Account #${String(m.id || '').toUpperCase()} (${v.name || 'Member'}) — Current Balance Due: ${inr(b.dueRs)} | Total Paid: ${inr(b.totalPaidRs)} | Weekly Installment: ${b.activeInstRs ? inr(b.activeInstRs) : 'Rs. 0'} | Pre-closure fee: 0%. Ask me about your balance, UPI payment steps, receipts, or collection day.`;
}

function streamWordsAsSse(res, fullText, meta) {
  const words = String(fullText || '').match(/\S+\s*/g) || [String(fullText || '')];
  return new Promise((resolve) => {
    let i = 0;
    const step = () => {
      if (i >= words.length) {
        res.write(`data: ${JSON.stringify(Object.assign({ done: true }, meta || {}))}\n\n`);
        res.end();
        return resolve();
      }
      res.write(`data: ${JSON.stringify({ token: words[i], done: false })}\n\n`);
      i += 1;
      setTimeout(step, 16);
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
    const req = https.request({
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) },
      timeout: 12000
    }, (apiRes) => {
      if (apiRes.statusCode < 200 || apiRes.statusCode >= 300) {
        apiRes.resume();
        return reject(new Error('Upstream AI HTTP ' + apiRes.statusCode));
      }
      let buf = '';
      apiRes.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const ln of lines) {
          if (!ln.startsWith('data:')) continue;
          const raw = ln.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const parsed = JSON.parse(raw);
            const parts = parsed && parsed.candidates && parsed.candidates[0] && parsed.candidates[0].content && parsed.candidates[0].content.parts;
            const tok = Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : '';
            if (tok) res.write(`data: ${JSON.stringify({ token: tok, done: false })}\n\n`);
          } catch (e) {}
        }
      });
      apiRes.on('end', () => {
        res.write(`data: ${JSON.stringify({ done: true, source: 'gemini' })}\n\n`);
        res.end();
        resolve();
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('AI request timed out')); });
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
    const staffSess = getStaffSession(req, body, db);
    const custTok = !staffSess.ok ? extractCustomerTokenFromReq(req, body) : '';
    const custRes = custTok ? verifyCustomerTokenWithDb(custTok, db) : null;
    const custMember = custRes ? custRes.member : null;
    if (!staffSess.ok && !custMember) {
      return res.status(403).json({ ok: false, error: 'Sign in required to use Khata AI Assistant' });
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
      ctx = { role: 'staff', summary };
      systemContext = `You are Gangaya Finance Staff AI Assistant. Use ONLY these verified live figures: ${JSON.stringify(summary)}. Keep answers under 90 words.`;
    } else {
      const bal = computeBorrowerBalancesPaise(db, custMember.id);
      const village = (db.villages || []).find((v) => v && v.id === custMember.vid) || { name: '-', day: '' };
      ctx = { role: 'customer', member: custMember, bal, village };
      systemContext = `You are Gangaya Finance Borrower Assistant for ${custMember.name}. Verified facts ONLY: Due=${inr(bal.dueRs)}, Paid=${inr(bal.totalPaidRs)}, Weekly=${inr(bal.activeInstRs)}, RemWeeks=${bal.remWeeks}, Village=${village.name} (${village.day}), PreclosureFee=0%. Keep answers under 85 words.`;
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
