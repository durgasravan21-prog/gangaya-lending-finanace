// Single-Use Borrower Email Portal Link Authenticator & Situational Link Replacement Handler
const { loadDb, saveDb, appendAuditLog, clientIpOf } = require('./store');
const {
  parseJsonBody, setApiHeaders, checkRateLimitAsync, setHttpOnlySessionCookie,
  isValidPhone, isValidEmail, parseValidDob, inr, OTP_COOLDOWN_MS, checkDbCooldown, touchDbCooldown
} = require('./security');
const { touchSessionActivity } = require('./session');
const { signActionToken, verifyActionToken, sendCustomerEmail } = require('./mailer');
const { computeBorrowerBalancesPaise } = require('./ledgerMath');
const { captureException } = require('./monitor');

function maskEmail(email) {
  const s = String(email || '').trim();
  if (!s.includes('@')) return '';
  return s.replace(/^([^@]{1,2})([^@]*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, Math.max(2, b.length))) + c);
}

function maskPhone(phone) {
  const s = String(phone || '').trim();
  if (s.length < 4) return '';
  return '******' + s.slice(-4);
}

function buildSituationInfo(tokenData, member, db) {
  const d = tokenData && typeof tokenData === 'object' ? tokenData : {};
  const targetTab = ['loan', 'passbook', 'agreement', 'helpdesk', 'profile'].includes(d.tab) ? d.tab : 'loan';
  let openPay = Boolean(d.openPay);
  let payAmt = Number(d.payAmt || 0);
  const receiptId = d.receiptId ? String(d.receiptId) : '';
  if (member && db) {
    const bal = computeBorrowerBalancesPaise(db, member.id);
    if (bal.dueRs <= 0) {
      openPay = false;
      payAmt = 0;
    } else if (openPay) {
      payAmt = Math.min(bal.dueRs, payAmt > 0 ? payAmt : (bal.activeInstRs > 0 ? bal.activeInstRs : bal.dueRs));
    }
  }
  const kind = openPay ? 'pay'
    : (receiptId || targetTab === 'passbook') ? 'receipt'
      : targetTab === 'helpdesk' ? 'helpdesk'
        : targetTab === 'agreement' ? 'agreement'
          : 'portal';
  return {
    kind,
    targetTab,
    openPay,
    payAmt,
    receiptId,
    needsDobCheck: !(member && d && d.mid),
    maskedPhone: member ? maskPhone(member.phone) : '',
    maskedEmail: member && isValidEmail(member.email) ? maskEmail(member.email) : ''
  };
}

module.exports = async (req, res) => {
  setApiHeaders(res, 'POST, OPTIONS', req);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  try {
    const callerIp = clientIpOf(req) || 'unknown';
    const parsed = parseJsonBody(req);
    if (!parsed.ok) return res.status(parsed.status).json({ ok: false, error: parsed.error });
    const body = parsed.body || {};
    const action = String(body.action || 'consume').trim();
    const pt = String(body.pt || body.token || '').trim();

    if (action === 'request_replacement_link') {
      const rl = await checkRateLimitAsync(`portal_reissue:${callerIp}`, 5, 10 * 60 * 1000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ ok: false, error: `Please wait ${rl.retryAfterSec}s before requesting another email link.` });
      }
      const cleanPhone = String(body.phone || '').replace(/\D+/g, '').slice(-10);
      if (!isValidPhone(cleanPhone)) {
        return res.status(400).json({ ok: false, error: 'Enter your registered 10-digit mobile number to confirm.' });
      }
      const db = await loadDb();
      const v = pt ? verifyActionToken(pt) : { ok: false };
      const signedData = ((v.ok || v.expired) && v.data && v.data.act === 'email_portal') ? v.data : null;

      let m = null;
      if (signedData && signedData.mid) {
        m = (db.members || []).find((x) => x && x.id === signedData.mid && x.phone === cleanPhone && !x.arch) || null;
        if (!m) {
          return res.status(403).json({ ok: false, error: 'Mobile number does not match the member for this link.' });
        }
      } else {
        const dobParsed = parseValidDob(body.dob);
        if (!dobParsed) {
          return res.status(400).json({ ok: false, needsDob: true, error: 'Enter a valid Date of Birth (YYYY-MM-DD) along with your mobile number.' });
        }
        m = (db.members || []).find((x) => x && x.phone === cleanPhone && !x.arch) || null;
        if (!m || !m.dob || m.dob !== dobParsed.dob) {
          return res.status(403).json({ ok: false, needsDob: true, error: 'Mobile number or Date of Birth does not match registered record.' });
        }
      }

      if (m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
        return res.status(403).json({ ok: false, blocked: true, error: 'Account unavailable or restricted by Administrator.' });
      }
      if (!m.email || !isValidEmail(m.email)) {
        return res.status(400).json({ ok: false, error: 'No verified email address on file for this account. Please sign in and add your email.' });
      }

      const cd = checkDbCooldown(db, `portal_reissue:${m.id}`, OTP_COOLDOWN_MS);
      if (!cd.allowed) {
        res.setHeader('Retry-After', String(cd.retryAfterSec));
        return res.status(429).json({ ok: false, retryAfterSec: cd.retryAfterSec, error: `A fresh link was just emailed. Please wait ${cd.retryAfterSec}s before requesting again.` });
      }
      db.lastPortalReplacementAt = (db.lastPortalReplacementAt && typeof db.lastPortalReplacementAt === 'object') ? db.lastPortalReplacementAt : {};
      const lastAt = Number(db.lastPortalReplacementAt[m.id] || 0);
      if (Date.now() - lastAt < OTP_COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - (Date.now() - lastAt)) / 1000));
        res.setHeader('Retry-After', String(waitSec));
        return res.status(429).json({ ok: false, retryAfterSec: waitSec, error: `A fresh link was just requested. Please wait ${waitSec}s and check Inbox / Spam.` });
      }
      touchDbCooldown(db, `portal_reissue:${m.id}`);

      const situation = buildSituationInfo(signedData, m, db);
      const bal = computeBorrowerBalancesPaise(db, m.id);
      const isPay = situation.openPay && bal.dueRs > 0;
      const mailTitle = isPay
        ? `Fresh Payment Link — ${inr(situation.payAmt || bal.dueRs)}`
        : situation.kind === 'receipt'
          ? `Fresh Receipt & Passbook Link`
          : situation.kind === 'helpdesk'
            ? `Fresh Notices & Support Portal Link`
            : `Fresh Digital Khata Portal Link`;
      const pairs = [
        ['Borrower', m.name],
        ['Khata Account', '#' + String(m.id || '').toUpperCase()],
        ['Link Purpose', isPay ? `Installment Payment (${inr(situation.payAmt)})` : situation.kind === 'receipt' ? 'Passbook & Receipts' : 'Digital Khata Access']
      ];
      if (bal.dueRs > 0) pairs.push(['Current Balance Due', inr(bal.dueRs)]);

      db.lastPortalReplacementAt[m.id] = Date.now();
      const mailRes = await sendCustomerEmail(m.email, {
        member: m,
        targetTab: situation.targetTab,
        openPay: isPay,
        payAmt: situation.payAmt,
        receiptId: situation.receiptId,
        useOneTimePortalLink: true,
        badge: isPay ? 'FRESH PAYMENT LINK' : 'FRESH PORTAL LINK',
        title: mailTitle,
        subtitle: 'Gangaya Finance · Newly Requested Single-Use Link',
        subject: `[Gangaya Finance] Fresh One-Time Portal Link${isPay ? ' (' + inr(situation.payAmt) + ')' : ''}`,
        pairs,
        ctaLabel: isPay ? `Pay ${inr(situation.payAmt)} via GangayaPay (Fresh Link) →` : 'Open Your Digital Khata (Fresh Link) →'
      }, db).catch(() => ({ ok: false, code: 'MAIL_EXCEPTION' }));

      appendAuditLog(db, {
        actor: m.name || m.id,
        ip: callerIp,
        action: 'portal_link_reissued',
        targetId: m.id,
        details: `kind=${situation.kind} sent=${Boolean(mailRes && mailRes.ok)}`
      });
      await saveDb(db);

      return res.status(200).json({
        ok: true,
        sent: Boolean(mailRes && mailRes.ok),
        mailStatus: (mailRes && mailRes.ok) ? 'SENT' : 'DELIVERY_ISSUE',
        maskedEmail: maskEmail(m.email),
        situation
      });
    }

    const rl = await checkRateLimitAsync(`portal_link:${callerIp}`, 25, 10 * 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'Too many portal link attempts. Try again shortly.' });
    }
    if (!pt) {
      return res.status(400).json({ ok: false, reasonCode: 'INVALID', canRequestAnother: true, situation: buildSituationInfo(null, null, null), error: 'Missing one-time portal token' });
    }

    const db = await loadDb();
    db.usedActionNonces = Array.isArray(db.usedActionNonces) ? db.usedActionNonces : [];
    db.revokedNonces = Array.isArray(db.revokedNonces) ? db.revokedNonces : [];

    const v = verifyActionToken(pt);
    if (!v.ok) {
      const isSignedExp = Boolean(v.expired && v.data && v.data.act === 'email_portal' && v.data.mid);
      const expMember = isSignedExp
        ? (db.members || []).find((x) => x && x.id === v.data.mid && x.phone === v.data.phone && !x.arch) || null
        : null;
      const blocked = Boolean(expMember && (expMember.blocked || (db.blockedPhones && db.blockedPhones[expMember.phone])));
      return res.status(isSignedExp ? 410 : 400).json({
        ok: false,
        expired: isSignedExp,
        reasonCode: isSignedExp ? (blocked ? 'BLOCKED' : 'EXPIRED') : 'INVALID',
        canRequestAnother: !blocked && (!expMember || Boolean(expMember.email && isValidEmail(expMember.email))),
        situation: buildSituationInfo(isSignedExp ? v.data : null, expMember, db),
        error: isSignedExp
          ? 'This one-time email link has expired. Ask for another link below according to your request.'
          : 'This email link is invalid or corrupted. Confirm your mobile & DOB below to get a fresh link.'
      });
    }

    if (!v.data || v.data.act !== 'email_portal' || !v.data.mid || !v.data.phone) {
      return res.status(400).json({
        ok: false,
        reasonCode: 'INVALID',
        canRequestAnother: true,
        situation: buildSituationInfo(null, null, null),
        error: 'Invalid email portal token payload'
      });
    }

    const m = (db.members || []).find((x) => x && x.id === v.data.mid && x.phone === v.data.phone && !x.arch);
    if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
      return res.status(403).json({
        ok: false,
        reasonCode: 'BLOCKED',
        canRequestAnother: false,
        error: 'Account unavailable or restricted by Administrator'
      });
    }

    const nonce = String(v.data.nonce || '').trim();
    if (!nonce || db.usedActionNonces.some((n) => n && n.nonce === nonce) || db.revokedNonces.includes(nonce)) {
      return res.status(410).json({
        ok: false,
        used: true,
        expired: true,
        reasonCode: 'ALREADY_USED',
        canRequestAnother: Boolean(m.email && isValidEmail(m.email)),
        situation: buildSituationInfo(v.data, m, db),
        error: 'This one-time email link was already opened in mail and has now expired for your security. Ask for a fresh link below.'
      });
    }

    if (m.secVer && Number(v.data.secVer || 1) !== Number(m.secVer)) {
      return res.status(401).json({
        ok: false,
        used: true,
        reasonCode: 'SESSION_CHANGED',
        canRequestAnother: Boolean(m.email && isValidEmail(m.email)),
        situation: buildSituationInfo(v.data, m, db),
        error: 'Password or device security changed after this email was sent. Ask for a fresh link or sign in.'
      });
    }

    // Consume single-use email link permanently BEFORE issuing ephemeral session
    db.usedActionNonces.push({ nonce, ts: Date.now(), type: 'email_portal', mid: m.id });
    if (db.usedActionNonces.length > 500) db.usedActionNonces = db.usedActionNonces.slice(-500);

    const custToken = signActionToken({
      act: 'cust_session',
      mid: m.id,
      phone: m.phone,
      secVer: Number(m.secVer || 1),
      ephemeral: true,
      app: 0
    }, 4 * 60 * 60 * 1000);
    touchSessionActivity(db, custToken);

    const situation = buildSituationInfo(v.data, m, db);

    appendAuditLog(db, {
      actor: m.name || m.id,
      ip: callerIp,
      action: 'portal_link_consumed',
      targetId: m.id,
      details: `tab=${situation.targetTab} openPay=${situation.openPay}`
    });

    await saveDb(db);

    // Ephemeral browser-session cookie (null Max-Age -> expires when tab/browser closes)
    setHttpOnlySessionCookie(res, 'gf_cust_sess', custToken, null, req);

    return res.status(200).json({
      ok: true,
      ephemeral: true,
      custToken,
      mid: m.id,
      phone: m.phone,
      name: m.name,
      secVer: Number(m.secVer || 1),
      targetTab: situation.targetTab,
      openPay: situation.openPay,
      payAmt: situation.payAmt,
      receiptId: situation.receiptId
    });
  } catch (err) {
    captureException(err, { endpoint: '/api/portal-link' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
