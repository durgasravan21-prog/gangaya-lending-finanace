// Automated Monthly Cron + Admin Manual Whole-Month Report Endpoint
const { loadDb, saveDb } = require('../lib/store');
const { DEFAULT_ADMIN_EMAIL, parseJsonBody, setApiHeaders } = require('../lib/security');
const { isAdminOnlySession, isAuthorizedCron } = require('../lib/session');
const { isMailConfigured, getPreviousMonthKey, buildMonthlyReportEmail, sendResendEmail } = require('../lib/mailer');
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
    const isAdminCall = isAdminOnlySession(req, body, db);
    const isScheduledCron = isAuthorizedCron(req);

    if (!isAdminCall && !isScheduledCron) {
      return res.status(403).json({ ok: false, error: 'Unauthorized: valid Admin passkey or Cron trigger required' });
    }
    const isAuto = !isAdminCall && isScheduledCron;
    const targetMonth = (body && body.month) || (req.query && req.query.month) || (isAuto ? getPreviousMonthKey() : '');
    const report = buildMonthlyReportEmail(db, targetMonth);

    if (isAdminCall && (req.method === 'GET' || (body && body.previewOnly))) {
      return res.status(200).json({ ok: true, preview: true, monthKey: report.monthKey, summary: report.summary, html: report.html });
    }

    if (isAuto && db.settings && db.settings.monthlyEmailReport === false) {
      return res.status(200).json({ ok: true, skipped: true, reason: 'Monthly auto-report disabled in settings' });
    }

    if (isAuto && db.lastMonthlyReportKey === report.monthKey) {
      return res.status(200).json({ ok: true, skipped: true, monthKey: report.monthKey, reason: 'Monthly report already sent for this month' });
    }

    const to = ((db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL).trim();
    const sent = await sendResendEmail({ to, subject: report.subject, html: report.html });
    db.mailLogs = Array.isArray(db.mailLogs) ? db.mailLogs : [];
    db.mailLogs.unshift({
      id: Date.now().toString(36),
      ts: Date.now(),
      event: isAuto ? 'monthly_report_auto' : 'monthly_report_manual',
      to,
      subject: report.subject.slice(0, 120),
      ok: Boolean(sent.ok),
      code: sent.code || (sent.ok ? 'SENT' : 'FAILED'),
      error: sent.error || ''
    });
    db.mailLogs = db.mailLogs.slice(0, 50);
    if (isAuto && sent.ok) {
      db.lastMonthlyReportKey = report.monthKey;
    }
    await saveDb(db);

    return res.status(200).json(Object.assign({
      monthKey: report.monthKey,
      to,
      summary: report.summary,
      auto: isAuto,
      configured: isMailConfigured()
    }, sent));
  } catch (err) {
    captureException(err, { endpoint: '/api/monthly-report' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
