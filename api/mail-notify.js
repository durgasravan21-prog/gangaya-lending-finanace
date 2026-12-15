// Real-Time Event & Broadcast Email Dispatcher to Admin & Borrowers
const crypto = require('crypto');
const { loadDb, saveDb, clientIpOf } = require('../lib/store');
const { BASE_URL, inr, isValidEmail, verifyStoredPassword, parseJsonBody, setApiHeaders, checkRateLimitAsync, sanitizeFeedbackFormFields } = require('../lib/security');
const { getStaffSession, extractCustomerTokenFromReq, verifyCustomerTokenWithDb } = require('../lib/session');
const { isDemoMember, isDemoPhone, isDemoPortalOpen } = require('../lib/demoAccount');
const { computeBorrowerBalancesPaise } = require('../lib/ledgerMath');
const { isMailConfigured, sendCustomerEmail, notifyAdminEvent } = require('../lib/mailer');
const { captureException } = require('../lib/monitor');
const { startRequestTrace } = require('../lib/otel');

const ALLOWED_EVENTS = [
  'loan_request',
  'payment_proof',
  'kyc_upload',
  'pnote_submit',
  'bug_report',
  'support_message',
  'customer_notify',
  'reminder_single',
  'broadcast_customer_email',
  'test_email'
];

function computeMemberDue(db, mid) {
  const b = computeBorrowerBalancesPaise(db, mid);
  return {
    due: b.dueRs,
    balanceLeft: b.dueRs,
    totalPaid: b.totalPaidRs,
    principal: b.activePrincipalRs,
    totalRepayable: b.activeRepayableRs,
    allPrincipal: b.allPrincipalRs,
    allRepayable: b.allRepayableRs,
    inst: b.activeInstRs,
    remWeeks: b.remWeeks
  };
}

module.exports = async (req, res) => {
  startRequestTrace('/api/mail-notify', req, res);
  setApiHeaders(res, 'POST, OPTIONS', req);

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const parsed = parseJsonBody(req);
    if (!parsed.ok) return res.status(parsed.status).json({ ok: false, error: parsed.error });
    const body = parsed.body;

    const event = String(body.event || '').trim();
    if (!ALLOWED_EVENTS.includes(event)) {
      return res.status(400).json({ ok: false, error: 'Unsupported email event type' });
    }

    const callerIp = clientIpOf(req) || 'local';
    const db = await loadDb();
    const staffSess = getStaffSession(req, body, db);
    const isStaffCall = Boolean(staffSess.ok);
    const isAdminOnly = Boolean(staffSess.ok && staffSess.role === 'a');
    if (!isStaffCall) {
      const rl = await checkRateLimitAsync(`mail:${callerIp}:${event}`, 20, 5 * 60 * 1000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ ok: false, error: 'Too many notification requests. Try again shortly.' });
      }
    }

    if ((event === 'test_email' || event === 'customer_notify' || event === 'reminder_single' || event === 'broadcast_customer_email') && !isAdminOnly) {
      return res.status(403).json({ ok: false, error: 'Unauthorized: Admin credentials required for broadcast or test email' });
    }

    const payload = (body.payload && typeof body.payload === 'object') ? body.payload : {};

    if (event === 'customer_notify' || event === 'reminder_single') {
      const m = payload.mid ? (db.members || []).find((x) => x && x.id === payload.mid) : null;
      const toEmail = String(payload.email || (m && m.email) || '').trim();
      if (!toEmail || !isValidEmail(toEmail)) {
        return res.status(200).json({ ok: false, skipped: true, reason: 'Customer has no valid registered email' });
      }
      if (event === 'reminder_single' && m) {
        const bal = computeMemberDue(db, m.id);
        const v = (db.villages || []).find((vv) => vv && vv.id === m.vid) || {};
        const reminderPairs = [
          ['Borrower', m.name],
          ['Khata Account', '#' + String(m.id || '').toUpperCase()],
          ['Village & Day', `${v.name || '-'}${v.day ? ' (' + v.day + ')' : ''}`],
          ['Balance Due', bal.due > 0 ? inr(bal.due) : 'Rs. 0'],
          ['Weekly Installment', bal.inst > 0 ? `${inr(bal.inst)}/wk (${bal.remWeeks} wks remaining)` : '-'],
          ['Message', String(payload.message || `Friendly reminder for your Gangaya Finance balance due ${inr(bal.due)}.`).slice(0, 800)]
        ];
        const remRes = await sendCustomerEmail(toEmail, {
          member: m,
          openPay: bal.due > 0,
          payAmt: bal.inst > 0 ? Math.min(bal.due, bal.inst) : bal.due,
          targetTab: 'loan',
          badge: 'PAYMENT REMINDER',
          title: `Payment Reminder — ${m.name}`,
          subtitle: 'Gangaya Finance · Automated / Manual Due Reminder',
          subject: `[Gangaya Finance] Payment Reminder: ${inr(bal.due)} Due`,
          pairs: reminderPairs,
          ctaLabel: 'Pay Directly via GangayaPay (One-Time Portal) →'
        }, db);
        if (remRes && remRes.ok) {
          db.lastReminderEmailSent = db.lastReminderEmailSent && typeof db.lastReminderEmailSent === 'object' ? db.lastReminderEmailSent : {};
          const { istDate } = require('../lib/security');
          db.lastReminderEmailSent[m.id] = istDate();
        }
        await saveDb(db);
        return res.status(200).json(Object.assign({ event, configured: isMailConfigured() }, remRes));
      }
      const custRes = await sendCustomerEmail(toEmail, Object.assign({ member: m || null }, payload), db);
      await saveDb(db);
      return res.status(200).json(Object.assign({ event, configured: isMailConfigured() }, custRes));
    }

    if (event === 'broadcast_customer_email') {
      const vid = String(payload.vid || 'all').trim();
      const filterMode = String(payload.filterMode || 'all').trim();
      const selectedIds = Array.isArray(payload.memberIds) && payload.memberIds.length ? new Set(payload.memberIds.map(String)) : null;
      const subjectBase = String(payload.subject || 'Gangaya Finance Important Notice').trim().slice(0, 120);
      const badge = String(payload.badge || 'OFFICIAL NOTICE').trim().slice(0, 40).toUpperCase();
      const message = String(payload.message || '').trim().slice(0, 1000);
      const messageTe = String(payload.messageTe || message).trim().slice(0, 1000);
      const includeLoanSummary = payload.includeLoanSummary !== false;
      const fIn = (payload.fields && typeof payload.fields === 'object') ? payload.fields : {};
      const fOpts = {
        balanceLeft: fIn.balanceLeft !== undefined ? Boolean(fIn.balanceLeft) : includeLoanSummary,
        totalPaid: fIn.totalPaid !== undefined ? Boolean(fIn.totalPaid) : false,
        loanPrincipal: fIn.loanPrincipal !== undefined ? Boolean(fIn.loanPrincipal) : false,
        installment: fIn.installment !== undefined ? Boolean(fIn.installment) : includeLoanSummary,
        villageDay: fIn.villageDay !== undefined ? Boolean(fIn.villageDay) : true,
        summaryNote: fIn.summaryNote !== undefined ? Boolean(fIn.summaryNote) : false
      };
      const requireFeedback = payload.requireFeedback === true;
      const feedbackQuestion = String(payload.feedbackQuestion || '').trim().slice(0, 240);
      const feedbackOptions = Array.isArray(payload.feedbackOptions)
        ? payload.feedbackOptions.map((x) => String(x || '').trim().slice(0, 60)).filter(Boolean).slice(0, 6)
        : [];
      const feedbackFormFields = sanitizeFeedbackFormFields(payload.feedbackFormFields);
      const sendEmail = payload.sendEmail !== false;
      const sendInApp = requireFeedback ? true : (payload.sendInApp !== false);

      if (!subjectBase || !message) {
        return res.status(400).json({ ok: false, error: 'Subject and notification message are required' });
      }
      if (requireFeedback && feedbackFormFields.length === 0 && !feedbackQuestion && feedbackOptions.length === 0) {
        return res.status(400).json({ ok: false, error: 'Add at least one custom question / field for the mandatory form' });
      }

      const villagesMap = new Map((db.villages || []).filter(Boolean).map((v) => [v.id, v]));
      const targeted = (db.members || []).filter((m) => {
        if (!m || m.arch) return false;
        if (selectedIds && !selectedIds.has(m.id)) return false;
        if (vid !== 'all' && m.vid !== vid) return false;
        if (filterMode === 'with_email' && !isValidEmail(m.email)) return false;
        if (filterMode === 'missing_app' && m.email && m.appSubmitted) return false;
        if (filterMode === 'due' && computeMemberDue(db, m.id).due <= 0) return false;
        return true;
      });

      if (!targeted.length) {
        return res.status(400).json({ ok: false, error: 'No borrowers matched your selected filter' });
      }

      db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
      db.adminNotices = Array.isArray(db.adminNotices) ? db.adminNotices : [];
      const requireAck = requireFeedback ? true : (payload.requireAck === true);
      if (sendInApp && requireAck && targeted.length) {
        db.adminNotices.unshift({
          id: 'antc_' + crypto.randomBytes(4).toString('hex'),
          title: subjectBase,
          titleTe: subjectBase,
          message,
          messageTe,
          tone: requireFeedback ? 'urgent' : 'warn',
          targetMode: vid !== 'all' && !selectedIds ? 'village' : (targeted.length === 1 || selectedIds || filterMode !== 'all') ? 'member' : 'all',
          targetVid: vid !== 'all' ? vid : '',
          targetMid: targeted.length === 1 ? targeted[0].id : '',
          targetMids: targeted.map((x) => x.id),
          requireAck: true,
          requireFeedback,
          feedbackQuestion,
          feedbackOptions,
          feedbackFormFields,
          active: true,
          sentBy: 'Admin',
          createdAt: Date.now(),
          acknowledgedBy: {},
          feedbackBy: {}
        });
        db.adminNotices = db.adminNotices.slice(0, 80);
      }
      let emailsAttempted = 0;
      let emailsSent = 0;
      let emailsFailed = 0;
      let skippedNoEmail = 0;
      let inAppSent = 0;
      let firstError = '';
      const hasMailKey = isMailConfigured();

      const dispatchJobs = [];
      for (const m of targeted) {
        const v = villagesMap.get(m.vid) || { name: '-', day: '' };
        const bal = computeMemberDue(db, m.id);
        const summaryParts = [];
        if (fOpts.loanPrincipal && (bal.principal > 0 || bal.allPrincipal > 0)) {
          summaryParts.push(`Loan Given: ${inr(bal.principal || bal.allPrincipal)} (Repayable: ${inr(bal.totalRepayable || bal.allRepayable)})`);
        }
        if (fOpts.totalPaid) {
          summaryParts.push(`Paid: ${inr(bal.totalPaid)}`);
        }
        if (fOpts.balanceLeft) {
          summaryParts.push(`Balance Left: ${inr(bal.balanceLeft)}`);
        }
        if (fOpts.installment && bal.due > 0 && bal.inst > 0) {
          summaryParts.push(`Weekly Installment: ${inr(bal.inst)}${bal.remWeeks ? ` (${bal.remWeeks} wks left)` : ''}`);
        }
        const summaryLine = (fOpts.summaryNote && summaryParts.length) ? ` [${summaryParts.join(' · ')}]` : '';

        if (sendInApp) {
          db.notifs.push({
            id: crypto.randomBytes(4).toString('hex'),
            mid: m.id,
            ts: Date.now(),
            read: false,
            en: `${subjectBase}: ${message}${summaryLine}`,
            te: `${subjectBase}: ${messageTe}${summaryLine}`
          });
          inAppSent++;
        }

        if (sendEmail) {
          const email = String(m.email || '').trim();
          if (!isValidEmail(email)) {
            skippedNoEmail++;
            continue;
          }
          emailsAttempted++;
          const fullMsg = summaryLine ? `${message}\n\nAccount Summary: ${summaryParts.join(' · ')}` : message;
          const pairs = [
            ['Borrower', m.name],
            ['Khata Account', '#' + String(m.id || '').toUpperCase()]
          ];
          if (fOpts.villageDay) {
            pairs.push(['Village & Visit Day', `${v.name || '-'}${v.day ? ' (' + v.day + ')' : ''}`]);
          }
          pairs.push(['Message', fullMsg]);
          if (fOpts.loanPrincipal && (bal.principal > 0 || bal.allPrincipal > 0)) {
            pairs.push(['Loan Principal / Total Repayable', `${inr(bal.principal || bal.allPrincipal)} / ${inr(bal.totalRepayable || bal.allRepayable)}`]);
          }
          if (fOpts.totalPaid) {
            pairs.push(['Total Paid Amount', inr(bal.totalPaid)]);
          }
          if (fOpts.balanceLeft) {
            pairs.push(['Balance Due (Amount Left)', bal.balanceLeft > 0 ? inr(bal.balanceLeft) : 'Rs. 0 (Loan Cleared ✓)']);
          }
          if (fOpts.installment && bal.due > 0 && bal.inst > 0) {
            pairs.push(['Weekly Installment & Left', `${inr(bal.inst)}/wk (${bal.remWeeks} weeks remaining)`]);
          }
          const isPayMail = Boolean(bal.due > 0 && (badge.includes('REMINDER') || /reminder|due|pay/i.test(subjectBase)));
          dispatchJobs.push(() => sendCustomerEmail(email, {
            member: m,
            openPay: isPayMail,
            payAmt: isPayMail ? (bal.inst > 0 ? Math.min(bal.due, bal.inst) : bal.due) : 0,
            targetTab: isPayMail ? 'loan' : 'helpdesk',
            badge,
            title: `Hello ${m.name}, ${subjectBase}`,
            subtitle: `Gangaya Finance · Official Customer Notification`,
            subject: `[Gangaya Finance] ${subjectBase}`,
            pairs,
            ctaLabel: requireFeedback
              ? 'Open Portal & Submit Mandatory Feedback →'
              : (isPayMail
                ? `Pay ${inr(bal.inst > 0 ? Math.min(bal.due, bal.inst) : bal.due)} via GangayaPay (One-Time Link) →`
                : (!m.appSubmitted ? 'Open Your Portal & Complete Application →' : 'Open Your Portal (One-Time Link) →')),
            ctaUrl: (!m.appSubmitted ? undefined : undefined)
          }, db).catch((err) => ({ ok: false, error: (err && err.message) || 'Mail dispatch failed' })));
        }
      }

      if (dispatchJobs.length) {
        const results = await Promise.allSettled(dispatchJobs.map((fn) => fn()));
        for (const r of results) {
          const emailRes = r.status === 'fulfilled' ? r.value : { ok: false, error: 'Mail dispatch rejected' };
          if (emailRes && emailRes.ok) {
            emailsSent++;
          } else {
            emailsFailed++;
            if (!firstError && emailRes && emailRes.error) firstError = emailRes.error;
          }
        }
      }

      await saveDb(db);
      return res.status(200).json({
        ok: true,
        event,
        configured: hasMailKey,
        matchedCount: targeted.length,
        emailsAttempted,
        emailsSent,
        emailsFailed,
        skippedNoEmail,
        inAppSent,
        adminNotices: db.adminNotices,
        firstError
      });
    }

    if (!isStaffCall) {
      const auth = (body._auth && typeof body._auth === 'object') ? body._auth : {};
      const rawCustTok = extractCustomerTokenFromReq(req, body);
      const tokRes = rawCustTok ? verifyCustomerTokenWithDb(rawCustTok, db) : null;
      if (isDemoPhone(auth.phone) || isDemoMember(tokRes && tokRes.member)) {
        if (!isDemoPortalOpen(db)) {
          return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed by Admin.' });
        }
        return res.status(200).json({ ok: true, event, demoSuppressed: true, mailSent: false });
      }
      let authedMid = '';
      if (tokRes && tokRes.member && tokRes.member.id) {
        authedMid = tokRes.member.id;
      }
      const m = (db.members || []).find((x) => x && !x.arch && ((authedMid && x.id === authedMid) || (!authedMid && auth.phone && x.phone === auth.phone)));
      if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
        return res.status(403).json({ ok: false, error: 'Unauthorized notification caller' });
      }
      const passOk = Boolean(authedMid && m.id === authedMid) || Boolean(m.pass && verifyStoredPassword(auth.password, auth.passHash, m.pass));
      if (!passOk) {
        return res.status(403).json({ ok: false, error: 'Customer authentication required' });
      }
    }

    const result = await notifyAdminEvent(event, payload, db, { force: event === 'test_email' });
    await saveDb(db);
    return res.status(200).json(Object.assign({ event, configured: isMailConfigured() }, result));
  } catch (err) {
    captureException(err, { endpoint: '/api/mail-notify' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
