// Automated Daily Evening Reconciliation, Receipts & Activity Report Endpoint
const { loadDb, saveDb } = require('../lib/store');
const { DEFAULT_ADMIN_EMAIL, istDate, parseJsonBody, setApiHeaders } = require('../lib/security');
const { isAdminOnlySession, isAuthorizedCron } = require('../lib/session');
const { isMailConfigured, buildEveningReportEmail, sendResendEmail, sendReceiptEmail } = require('../lib/mailer');
const { runPaymentVerificationAgent, memberBalance } = require('../lib/paymentAgent');
const { captureException } = require('../lib/monitor');

module.exports = async (req, res) => {
  setApiHeaders(res, 'GET, POST, OPTIONS', req);

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const parsed = parseJsonBody(req);
    const body = parsed.ok ? parsed.body : {};
    const db = await loadDb();
    const isAdmin = isAdminOnlySession(req, body, db);
    const isCron = isAuthorizedCron(req);

    if (!isAdmin && !isCron) {
      return res.status(403).json({ ok: false, error: 'Unauthorized: valid Admin passkey or Cron trigger required' });
    }
    const targetDay = String((body && body.date) || (req.query && req.query.date) || istDate()).trim();
    const previewOnly = Boolean(req.method === 'GET' && (req.query && req.query.previewOnly === '1')) || Boolean(body && body.previewOnly);

    if (previewOnly) {
      const report = buildEveningReportEmail(db, targetDay, (db.agentRuns || [])[0] || null);
      return res.status(200).json({ ok: true, preview: true, dayKey: report.dayKey, summary: report.summary, html: report.html });
    }

    if (isCron && db.lastEveningReportKey === targetDay) {
      return res.status(200).json({ ok: true, skipped: true, dayKey: targetDay, reason: 'Evening report already sent today' });
    }

    // Run reconciliation/verification agent first so today's accepted receipts are 100% credited
    const agentRes = runPaymentVerificationAgent(db, {
      autoApprovePending: body.autoVerifyPending !== false,
      actor: isCron ? 'Evening Auto-Agent' : 'Admin Evening Agent'
    });

    for (const item of agentRes.creditedReceipts) {
      if (item && item.member && item.member.email) {
        await sendReceiptEmail(item.member, item.receipt, memberBalance(db, item.member.id), db).catch(() => {});
      }
    }

    const report = buildEveningReportEmail(db, targetDay, agentRes);
    const to = ((db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL).trim();
    const sent = await sendResendEmail({ to, subject: report.subject, html: report.html });

    db.mailLogs = Array.isArray(db.mailLogs) ? db.mailLogs : [];
    db.mailLogs.unshift({
      id: Date.now().toString(36),
      ts: Date.now(),
      event: isCron ? 'evening_report_auto' : 'evening_report_manual',
      to,
      subject: report.subject.slice(0, 120),
      ok: Boolean(sent.ok),
      code: sent.code || (sent.ok ? 'SENT' : 'FAILED'),
      error: sent.error || ''
    });
    db.mailLogs = db.mailLogs.slice(0, 50);

    if (isCron && sent.ok) {
      db.lastEveningReportKey = report.dayKey;
    }
    await saveDb(db);

    return res.status(200).json(Object.assign({
      dayKey: report.dayKey,
      to,
      summary: report.summary,
      agent: {
        verifiedCount: agentRes.verifiedCount,
        reconciledCount: agentRes.reconciledCount,
        flaggedCount: agentRes.flaggedCount,
        totalCredited: agentRes.totalCredited
      },
      configured: isMailConfigured()
    }, sent));
  } catch (err) {
    captureException(err, { endpoint: '/api/evening-report' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
