// Automated Daily Borrower Due Reminders & Admin Pending Queue Digest Endpoint
const crypto = require('crypto');
const { loadDb, saveDb, appendAuditLog, clientIpOf } = require('../lib/store');
const { DEFAULT_ADMIN_EMAIL, BASE_URL, inr, istDate, isValidEmail, parseJsonBody, setApiHeaders } = require('../lib/security');
const { isAdminOnlySession, isAuthorizedCron } = require('../lib/session');
const { computeBorrowerBalancesPaise, buildMemberBalancesMap } = require('../lib/ledgerMath');
const { isMailConfigured, sendCustomerEmail, sendResendEmail, buildPendingReminderAdminEmail } = require('../lib/mailer');
const { captureException } = require('../lib/monitor');

const WEEK_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function getIstWeekday(dayKey) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(dayKey || ''))) {
    const dt = new Date(`${dayKey}T00:00:00Z`);
    if (!isNaN(dt.getTime())) return WEEK_DAYS[dt.getUTCDay()];
  }
  const istNow = new Date(Date.now() + 330 * 60000);
  return WEEK_DAYS[istNow.getUTCDay()];
}

function daysBetweenDates(fromYmd, toYmd) {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  if (!isFinite(a) || !isFinite(b)) return 999;
  return Math.floor((b - a) / 86400000);
}

function buildPendingSummary(db, targetDay) {
  const todayDow = getIstWeekday(targetDay);
  const villagesMap = new Map((db.villages || []).filter(Boolean).map((v) => [v.id, v]));
  const lastPayByMid = new Map();
  for (const t of (db.txns || [])) {
    if (!t || t.type !== 'pay' || !t.mid || !t.d) continue;
    const prev = lastPayByMid.get(t.mid);
    if (!prev || String(t.d) > prev) lastPayByMid.set(t.mid, String(t.d));
  }

  let totalDueRs = 0;
  let dueTodayCount = 0;
  let overdueCount = 0;
  const dueTargets = [];

  const balancesByMid = buildMemberBalancesMap(db);
  for (const m of (db.members || [])) {
    if (!m || m.arch || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) continue;
    const bal = balancesByMid.get(m.id) || computeBorrowerBalancesPaise([], m.id);
    if (bal.dueRs <= 0) continue;
    totalDueRs += bal.dueRs;
    const v = villagesMap.get(m.vid) || { name: '-', day: '' };
    const isTodayDue = Boolean(v.day && String(v.day).trim().toLowerCase() === todayDow.toLowerCase());
    const lastPay = lastPayByMid.get(m.id);
    const isOverdue = !lastPay || daysBetweenDates(lastPay, targetDay) >= 7;
    if (isTodayDue) dueTodayCount++;
    if (isOverdue) overdueCount++;
    if (isTodayDue || isOverdue) {
      dueTargets.push({
        member: m,
        village: v.name || '-',
        villageDay: v.day || '',
        bal,
        isTodayDue,
        isOverdue,
        reason: isTodayDue && isOverdue ? 'Due Today + Overdue' : isTodayDue ? `Due Today (${v.day})` : 'Overdue (7d+)'
      });
    }
  }

  const pendingProofs = (db.proofs || []).filter((p) => p && p.status === 'pending').length;
  const pendingLoans = (db.reqs || []).filter((r) => r && r.status === 'pending').length;
  const pendingApps = (db.applications || []).filter((a) => a && a.status === 'pending').length;
  const pendingKyc = Object.values(db.kyc || {}).filter((k) => k && k.status === 'submitted').length;
  const pendingPnotes = (db.pnotes || []).filter((n) => n && n.status === 'pending_review').length;
  const pendingDpdp = (db.dpdpRequests || []).filter((d) => d && d.status === 'pending').length;
  const openBugs = (db.bugs || []).filter((b) => b && b.status === 'open').length;
  const activeLocks = Object.values(db.locks || {}).filter(Boolean).length;
  const totalPendingItems = pendingProofs + pendingLoans + pendingApps + pendingKyc + pendingPnotes + pendingDpdp + openBugs + activeLocks;

  return {
    targetDay,
    todayDow,
    totalDueRs,
    dueTodayCount,
    overdueCount,
    dueTargets,
    pendingProofs,
    pendingLoans,
    pendingApps,
    pendingKyc,
    pendingPnotes,
    pendingDpdp,
    openBugs,
    activeLocks,
    totalPendingItems,
    overdueSample: dueTargets
      .slice()
      .sort((a, b) => b.bal.dueRs - a.bal.dueRs)
      .slice(0, 12)
      .map((x) => ({ name: x.member.name, village: x.village, reason: x.reason, dueRs: x.bal.dueRs }))
  };
}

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
      return res.status(403).json({ ok: false, error: 'Unauthorized: valid Admin session or Cron trigger required' });
    }

    const targetDay = String((body && body.date) || (req.query && req.query.date) || istDate()).trim();
    const previewOnly = Boolean(req.method === 'GET' && req.query && req.query.previewOnly === '1') || Boolean(body && body.previewOnly);
    const force = Boolean(isAdmin && body && body.force === true);

    const summary = buildPendingSummary(db, targetDay);
    if (previewOnly) {
      const digest = buildPendingReminderAdminEmail(db, targetDay, summary);
      return res.status(200).json({
        ok: true,
        preview: true,
        dayKey: targetDay,
        summary: Object.assign({}, summary, { dueTargets: summary.dueTargets.length }),
        html: digest.html
      });
    }

    if (isCron && db.lastAutoReminderDayKey === targetDay) {
      return res.status(200).json({ ok: true, skipped: true, dayKey: targetDay, reason: 'Automated reminders already ran today' });
    }

    db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
    db.lastReminderEmailSent = db.lastReminderEmailSent && typeof db.lastReminderEmailSent === 'object' ? db.lastReminderEmailSent : {};

    let emailsAttempted = 0;
    let emailsSent = 0;
    let emailsFailed = 0;
    let skippedNoEmail = 0;
    let skippedAlreadySent = 0;
    let inAppSent = 0;

    for (const item of summary.dueTargets) {
      const m = item.member;
      const alreadySentToday = db.lastReminderEmailSent[m.id] === targetDay;
      if (alreadySentToday && !force) {
        skippedAlreadySent++;
        continue;
      }

      const alreadyNotifToday = db.notifs.some((n) => {
        if (!n || n.mid !== m.id || !n.ts) return false;
        const nDay = new Date(Number(n.ts) + 330 * 60000).toISOString().slice(0, 10);
        return nDay === targetDay && String(n.en || '').startsWith('Reminder:');
      });
      if (!alreadyNotifToday) {
        db.notifs.push({
          id: crypto.randomBytes(4).toString('hex'),
          mid: m.id,
          ts: Date.now(),
          read: false,
          en: `Reminder: due ${inr(item.bal.dueRs)} (${item.reason})`,
          te: `రిమైండర్: బకాయి ${inr(item.bal.dueRs)} (వాయిదా: ${inr(item.bal.activeInstRs)})`
        });
        inAppSent++;
      }

      const email = String(m.email || '').trim();
      if (!isValidEmail(email)) {
        skippedNoEmail++;
        continue;
      }

      emailsAttempted++;
      const pairs = [
        ['Borrower', m.name],
        ['Khata Account', '#' + String(m.id || '').toUpperCase()],
        ['Village & Visit Day', `${item.village}${item.villageDay ? ' (' + item.villageDay + ')' : ''}`],
        ['Reminder Status', item.reason],
        ['Balance Due', inr(item.bal.dueRs)],
        ['Weekly Installment', item.bal.activeInstRs > 0 ? `${inr(item.bal.activeInstRs)}/wk (${item.bal.remWeeks} weeks left)` : '-']
      ];
      const sendRes = await sendCustomerEmail(email, {
        member: m,
        openPay: true,
        payAmt: item.bal.activeInstRs > 0 ? Math.min(item.bal.dueRs, item.bal.activeInstRs) : item.bal.dueRs,
        targetTab: 'loan',
        badge: 'PAYMENT REMINDER',
        title: `Friendly Payment Reminder — ${m.name}`,
        subtitle: 'Gangaya Finance · Scheduled Due & Overdue Notice',
        subject: `[Gangaya Finance] Payment Reminder: ${inr(item.bal.dueRs)} Due`,
        pairs,
        ctaLabel: `Pay ${inr(item.bal.activeInstRs > 0 ? Math.min(item.bal.dueRs, item.bal.activeInstRs) : item.bal.dueRs)} via GangayaPay (One-Time Portal) →`
      }, db);

      if (sendRes && sendRes.ok) {
        emailsSent++;
        db.lastReminderEmailSent[m.id] = targetDay;
      } else {
        emailsFailed++;
      }
    }

    summary.emailsAttempted = emailsAttempted;
    summary.emailsSent = emailsSent;
    summary.emailsFailed = emailsFailed;
    summary.skippedNoEmail = skippedNoEmail;
    summary.skippedAlreadySent = skippedAlreadySent;
    summary.inAppSent = inAppSent;

    const toAdmin = ((db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL).trim();
    let adminDigestSent = { ok: false, skipped: true };
    if (summary.totalPendingItems > 0 || summary.dueTargets.length > 0 || !isCron) {
      const adminEmail = buildPendingReminderAdminEmail(db, targetDay, summary);
      adminDigestSent = await sendResendEmail({
        to: toAdmin,
        subject: adminEmail.subject,
        html: adminEmail.html
      });
      db.mailLogs = Array.isArray(db.mailLogs) ? db.mailLogs : [];
      db.mailLogs.unshift({
        id: Date.now().toString(36),
        ts: Date.now(),
        event: isCron ? 'auto_reminders_cron' : 'auto_reminders_manual',
        to: toAdmin,
        subject: adminEmail.subject.slice(0, 120),
        ok: Boolean(adminDigestSent && adminDigestSent.ok),
        code: (adminDigestSent && adminDigestSent.code) || (adminDigestSent && adminDigestSent.ok ? 'SENT' : 'FAILED'),
        error: (adminDigestSent && adminDigestSent.error) || ''
      });
      db.mailLogs = db.mailLogs.slice(0, 50);
    }

    if (isCron) {
      db.lastAutoReminderDayKey = targetDay;
    }

    appendAuditLog(db, {
      actor: isCron ? 'Cron Auto-Reminders' : 'Admin',
      ip: clientIpOf(req) || 'cron',
      action: 'auto_reminders_run',
      targetId: targetDay,
      details: `targets=${summary.dueTargets.length} emailed=${emailsSent} pending=${summary.totalPendingItems}`
    });

    await saveDb(db);

    return res.status(200).json({
      ok: true,
      dayKey: targetDay,
      configured: isMailConfigured(),
      matchedDueCount: summary.dueTargets.length,
      dueTodayCount: summary.dueTodayCount,
      overdueCount: summary.overdueCount,
      totalPendingItems: summary.totalPendingItems,
      emailsAttempted,
      emailsSent,
      emailsFailed,
      skippedNoEmail,
      skippedAlreadySent,
      inAppSent,
      adminDigestOk: Boolean(adminDigestSent && adminDigestSent.ok),
      adminDigestTo: toAdmin
    });
  } catch (err) {
    captureException(err, { endpoint: '/api/auto-reminders' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
