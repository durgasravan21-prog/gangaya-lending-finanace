// Server-Side RBAC Staff Authentication, 2FA OTP, Logout Revocation & Admin IP Gate
const crypto = require('crypto');
const {
  loadDb, saveDb, normalizeIp, isLocalhostIp, clientIpOf, reqMeta, appendAuditLog,
  shouldUseStandaloneOtpStore, getOtpChallenge, putOtpChallenge, deleteOtpChallenge,
  checkOtpCooldownDistributed, touchOtpCooldownDistributed
} = require('../lib/store');
const {
  PASS_HASH, COLLECTOR_PASS_HASH, DEFAULT_ADMIN_EMAIL, OTP_COOLDOWN_MS,
  safeEqual, isValidAdminHash, isAdminRequest, parseJsonBody,
  setApiHeaders, parseCookies, setHttpOnlySessionCookie, clearHttpOnlySessionCookie,
  checkRateLimitAsync, checkDbCooldown, touchDbCooldown, verifyTurnstileToken, hashPasswordSha256, hashPasswordScrypt, verifyStoredPassword
} = require('../lib/security');
const { signActionToken, verifyActionToken, notifyAdminEvent, sendAdmin2faCodeEmail } = require('../lib/mailer');
const { getStaffSession, issueLoginCaptcha, verifyLoginCaptcha, touchSessionActivity, isNativeAppRequest } = require('../lib/session');
const { DEMO_PHONE, isDemoPortalOpen, clearDemoSandbox } = require('../lib/demoAccount');
const { z } = require('../lib/validate');
const { captureException } = require('../lib/monitor');
const { startRequestTrace } = require('../lib/otel');
const { getFirebaseWebConfig, verifyFirebaseIdToken } = require('../lib/firebaseAuth');

function isIpAllowed(db, ip) {
  const settings = (db && db.settings) || {};
  if (settings.adminIpLock === false) return true;
  if (isLocalhostIp(ip)) return true;
  const list = Array.isArray(settings.allowedAdminIps) ? settings.allowedAdminIps.map(normalizeIp).filter(Boolean) : [];
  if (!list.length) return true;
  return list.includes(normalizeIp(ip));
}

function verifyStaffCredential(role, rawPasskey, passHashIn, db) {
  const sha = passHashIn ? String(passHashIn).trim() : (rawPasskey ? hashPasswordSha256(rawPasskey) : '');
  if (role === 'a') {
    return Boolean(sha && isValidAdminHash(sha));
  }
  // Collector role: check custom Collector passhash first (scrypt or SHA-256), then env var, then fallback only if unset
  const dbColHash = db && db.settings && String(db.settings.collectorPassHash || '').trim();
  if (dbColHash) {
    return verifyStoredPassword(rawPasskey || '', sha, dbColHash);
  }
  if (COLLECTOR_PASS_HASH) {
    return Boolean(sha && safeEqual(sha, COLLECTOR_PASS_HASH));
  }
  return Boolean(sha && isValidAdminHash(sha));
}

const verifyPasskeySchema = z.object({
  action: z.string(),
  role: z.enum(['a', 'f']).default('a'),
  passkey: z.string().max(128).optional(),
  passHash: z.string().max(128).optional(),
  turnstileToken: z.string().max(4096).optional()
}, { passthrough: true });

module.exports = async (req, res) => {
  startRequestTrace('/api/admin-gate', req, res);
  setApiHeaders(res, 'GET, POST, OPTIONS', req);

  if (req.method === 'OPTIONS') return res.status(200).end();

  const callerIp = clientIpOf(req);
  try {
    const db = await loadDb(req.method === 'POST' ? { fresh: true } : undefined);
    const allowed = isIpAllowed(db, callerIp);
    const lockEnabled = !(db.settings && db.settings.adminIpLock === false);

    if (req.method === 'GET') {
      const q = req.query || {};
      if (q.captcha === '1') {
        const cap = issueLoginCaptcha();
        return res.status(200).json(Object.assign({ ok: true }, cap));
      }
      const sess = getStaffSession(req, null, db);
      const staffRoleAuthed = (sess.ok && !(sess.role === 'a' && !allowed)) ? sess.role : null;
      if (sess.ok && sess.role === 'a' && !allowed) {
        clearHttpOnlySessionCookie(res, 'gf_staff_sess', req);
      }
      const revealIps = allowed && sess.ok && sess.role === 'a';
      const pendingIpRequests = revealIps && Array.isArray(db.ipRequests)
        ? db.ipRequests.filter((r) => r && r.status === 'pending').sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
        : undefined;
      return res.status(200).json({
        ok: true,
        ip: callerIp || '127.0.0.1',
        allowed,
        lockEnabled,
        authenticatedRole: staffRoleAuthed,
        hasDedicatedCollectorKey: Boolean((db.settings && db.settings.collectorPassHash) || COLLECTOR_PASS_HASH),
        admin2faEnabled: Boolean(db.settings && db.settings.admin2faEnabled),
        customerOtpEnabled: !(db.settings && db.settings.customerOtpEnabled === false),
        firebaseWebConfig: getFirebaseWebConfig() || undefined,
        demoPortalEnabled: revealIps ? isDemoPortalOpen(db) : undefined,
        demoOpenedAt: revealIps ? Number((db.settings && db.settings.demoOpenedAt) || 0) : undefined,
        demoPhone: revealIps ? DEMO_PHONE : undefined,
        allowedIps: revealIps ? (db.settings.allowedAdminIps || []) : undefined,
        pendingIpRequests
      });
    }

    if (req.method === 'POST') {
      const parsed = parseJsonBody(req);
      if (!parsed.ok) return res.status(parsed.status).json({ ok: false, error: parsed.error });
      const body = parsed.body;
      const act = String(body.action || '').trim();

      if (act === 'logout') {
        const h = (req && req.headers) || {};
        const cookies = parseCookies(req);
        const tokens = [cookies.gf_staff_sess, h['x-staff-token'], body.staffToken]
          .map((x) => String(x || '').trim())
          .filter(Boolean);
        let dirty = false;
        for (const st of tokens) {
          const v = verifyActionToken(st);
          if (v.ok && v.data && v.data.nonce) {
            db.revokedNonces = Array.isArray(db.revokedNonces) ? db.revokedNonces : [];
            if (!db.revokedNonces.includes(v.data.nonce)) {
              db.revokedNonces.unshift(v.data.nonce);
              dirty = true;
            }
          }
        }
        if (dirty) {
          db.revokedNonces = db.revokedNonces.slice(0, 500);
          await saveDb(db);
        }
        clearHttpOnlySessionCookie(res, 'gf_staff_sess', req);
        return res.status(200).json({ ok: true, loggedOut: true });
      }

      if (act === 'request_ip_email' || act === 'request_ip_access') {
        const rl = await checkRateLimitAsync(`ip_email:${callerIp || 'local'}`, 5, 10 * 60 * 1000);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          return res.status(429).json({ ok: false, error: `Too many approval requests. Try again in ${rl.retryAfterSec}s.` });
        }
        const meta = reqMeta(req);
        const reqIp = normalizeIp(callerIp || 'unknown') || 'unknown';
        const nowTs = Date.now();
        db.ipRequests = Array.isArray(db.ipRequests) ? db.ipRequests : [];
        let existingReq = db.ipRequests.find((r) => r && r.status === 'pending' && normalizeIp(r.ip) === reqIp);
        if (existingReq) {
          existingReq.ts = nowTs;
          existingReq.ua = meta.uaRaw || existingReq.ua || '';
          existingReq.city = meta.city || existingReq.city || '';
          existingReq.region = meta.region || existingReq.region || '';
          existingReq.country = meta.country || existingReq.country || '';
          existingReq.requestCount = Number(existingReq.requestCount || 1) + 1;
        } else {
          existingReq = {
            id: 'ipr_' + crypto.randomBytes(6).toString('hex'),
            ip: reqIp,
            status: 'pending',
            ua: meta.uaRaw || '',
            city: meta.city || '',
            region: meta.region || '',
            country: meta.country || '',
            ts: nowTs,
            requestCount: 1
          };
          db.ipRequests.unshift(existingReq);
        }
        db.ipRequests = db.ipRequests.slice(0, 60);
        appendAuditLog(db, { actor: 'public', ip: reqIp, action: 'ip_access_requested', details: `Pending Admin approval for IP ${reqIp}` });
        const sent = await notifyAdminEvent('ip_authorize_request', {
          ip: reqIp,
          ua: meta.uaRaw,
          city: meta.city,
          region: meta.region,
          country: meta.country
        }, db, { force: true });
        await saveDb(db);
        return res.status(200).json(Object.assign({ ok: true, ip: reqIp, ipRequestId: existingReq.id, recorded: true }, sent));
      }

      if (act === 'verify_passkey') {
        const rl = await checkRateLimitAsync(`passkey:${callerIp || 'local'}`, 15, 5 * 60 * 1000);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          return res.status(429).json({ ok: false, error: `Too many passkey attempts. Wait ${rl.retryAfterSec}s.` });
        }
        const vBody = verifyPasskeySchema.safeParse(body);
        if (!vBody.ok) return res.status(400).json({ ok: false, error: vBody.error });

        const tsSecret = String(process.env.TURNSTILE_SECRET_KEY || '').trim();
        const capChk = tsSecret
          ? await verifyTurnstileToken(vBody.data.turnstileToken, callerIp)
          : verifyLoginCaptcha(body.captchaToken, body.captchaAnswer, db);
        if (!capChk.ok) {
          return res.status(403).json({ ok: false, error: capChk.error, captchaError: true });
        }

        const role = vBody.data.role === 'f' ? 'f' : 'a';
        if (role === 'a' && !allowed) {
          clearHttpOnlySessionCookie(res, 'gf_staff_sess', req);
          return res.status(403).json({ ok: false, ipBlocked: true, ip: callerIp, error: 'Admin login blocked from unauthorized IP' });
        }
        const credOk = verifyStaffCredential(role, vBody.data.passkey || '', vBody.data.passHash || '', db);
        if (!credOk) {
          return res.status(403).json({ ok: false, error: 'Incorrect passkey', ip: callerIp, allowed });
        }

        // Admin Email 2FA challenge when enabled (strict 60s anti-spam cooldown + single-code reuse)
        if (role === 'a' && db.settings && db.settings.admin2faEnabled) {
          const to = (db.settings.adminEmail || DEFAULT_ADMIN_EMAIL).trim();
          const maskedEmail = to.replace(/^([^@]{1,2})([^@]*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, Math.max(2, b.length))) + c);
          const now = Date.now();
          const useStandaloneOtp = shouldUseStandaloneOtpStore();
          db.pending2fa = Array.isArray(db.pending2fa) ? db.pending2fa.filter((c) => c && c.exp > now).slice(-10) : [];

          const latestPtr = await getOtpChallenge('admin2fa_latest', 'latest_admin', null);
          const activeFromStandalone = (latestPtr && latestPtr.challengeId && Number(latestPtr.exp || 0) > now)
            ? await getOtpChallenge('admin2fa', latestPtr.challengeId, db.pending2fa)
            : null;
          const activeExisting = (activeFromStandalone && Number(activeFromStandalone.tries || 0) < 5 && (now - Number(activeFromStandalone.lastSentAt || 0)) < OTP_COOLDOWN_MS)
            ? activeFromStandalone
            : db.pending2fa.slice().reverse().find((c) => c && Number(c.tries || 0) < 5 && (now - Number(c.lastSentAt || 0)) < OTP_COOLDOWN_MS);
          if (activeExisting) {
            const waitSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - (now - Number(activeExisting.lastSentAt || 0))) / 1000));
            return res.status(200).json({
              ok: true,
              requires2fa: true,
              challengeId: activeExisting.id,
              maskedEmail,
              emailSent: true,
              alreadySent: true,
              resendCooldownSec: waitSec,
              cooldownSec: waitSec,
              ip: callerIp,
              allowed
            });
          }

          const cdChk = await checkOtpCooldownDistributed(`admin2fa:${to.toLowerCase()}`, OTP_COOLDOWN_MS, db.otpCooldowns);
          if (!cdChk.allowed) {
            res.setHeader('Retry-After', String(cdChk.retryAfterSec));
            return res.status(429).json({
              ok: false,
              retryAfterSec: cdChk.retryAfterSec,
              error: `One 2FA code was already emailed. Please wait ${cdChk.retryAfterSec}s before requesting a new code.`
            });
          }

          const code = String(crypto.randomInt(100000, 1000000));
          const challengeId = '2fa_' + crypto.randomBytes(8).toString('hex');
          const chObj = {
            id: challengeId,
            codeHash: hashPasswordSha256(code),
            ip: callerIp,
            tries: 0,
            lastSentAt: now,
            exp: now + 10 * 60 * 1000
          };
          await putOtpChallenge('admin2fa', chObj, db.pending2fa);
          await putOtpChallenge('admin2fa_latest', { id: 'latest_admin', challengeId, exp: chObj.exp }, null);
          await touchOtpCooldownDistributed(`admin2fa:${to.toLowerCase()}`, now, db.otpCooldowns);
          touchDbCooldown(db, `admin2fa:${to.toLowerCase()}`, now);
          const mailRes = await sendAdmin2faCodeEmail(to, code, reqMeta(req), db).catch((err) => ({ ok: false, code: 'MAIL_EXCEPTION', error: (err && err.message) || 'Mail send error' }));
          if (!useStandaloneOtp) await saveDb(db);
          const cdSec = Math.ceil(OTP_COOLDOWN_MS / 1000);
          return res.status(200).json({
            ok: true,
            requires2fa: true,
            challengeId,
            maskedEmail,
            emailSent: Boolean(mailRes && mailRes.ok),
            resendCooldownSec: cdSec,
            cooldownSec: cdSec,
            mailError: (mailRes && !mailRes.ok) ? String(mailRes.error || mailRes.reason || 'Email delivery failed') : '',
            mailCode: (mailRes && mailRes.code) || '',
            mailProvider: (mailRes && mailRes.provider) || '',
            ip: callerIp,
            allowed
          });
        }

        const isNative = isNativeAppRequest(req, body);
        const staffToken = signActionToken({ act: 'staff_session', role, ip: callerIp, app: isNative ? 1 : 0 }, isNative ? 7 * 86400 * 1000 : 12 * 3600 * 1000);
        touchSessionActivity(db, staffToken);
        setHttpOnlySessionCookie(res, 'gf_staff_sess', staffToken, isNative ? 7 * 86400 : null, req);
        appendAuditLog(db, { actor: role === 'f' ? 'collector' : 'admin', ip: callerIp, action: 'staff_login', details: `Verified ${role === 'f' ? 'Collector' : 'Admin'} passkey` });
        await saveDb(db);
        return res.status(200).json({ ok: true, ip: callerIp, allowed, staffToken, role });
      }

      if (act === 'verify_google_admin') {
        const rl = await checkRateLimitAsync(`passkey:${callerIp || 'local'}`, 15, 5 * 60 * 1000);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          return res.status(429).json({ ok: false, error: `Too many sign-in attempts. Wait ${rl.retryAfterSec}s.` });
        }
        if (!allowed) {
          clearHttpOnlySessionCookie(res, 'gf_staff_sess', req);
          return res.status(403).json({ ok: false, ipBlocked: true, ip: callerIp, error: 'Admin Google sign-in blocked from unauthorized IP' });
        }
        const fbRes = await verifyFirebaseIdToken(body.firebaseIdToken);
        if (!fbRes.ok || !fbRes.email) {
          return res.status(403).json({ ok: false, error: fbRes.error || 'Google authentication verification failed' });
        }
        if (!fbRes.emailVerified) {
          return res.status(403).json({ ok: false, error: 'Verified email required for Admin access.' });
        }
        const cfgEmail = String((db.settings && db.settings.adminEmail) || '').trim().toLowerCase();
        const defEmail = String(DEFAULT_ADMIN_EMAIL || '').trim().toLowerCase();
        const envGoogle = String(process.env.ADMIN_GOOGLE_EMAIL || '').trim().toLowerCase();
        const allowedEmails = [cfgEmail, defEmail, envGoogle].filter(Boolean);
        if (!allowedEmails.includes(fbRes.email)) {
          return res.status(403).json({ ok: false, error: `Google account (${fbRes.email}) is not authorized as Gangaya Finance Admin.` });
        }
        const isNative = isNativeAppRequest(req, body);
        const staffToken = signActionToken({ act: 'staff_session', role: 'a', ip: callerIp, app: isNative ? 1 : 0 }, isNative ? 7 * 86400 * 1000 : 12 * 3600 * 1000);
        touchSessionActivity(db, staffToken);
        setHttpOnlySessionCookie(res, 'gf_staff_sess', staffToken, isNative ? 7 * 86400 : null, req);
        appendAuditLog(db, { actor: 'admin', ip: callerIp, action: 'staff_login_google', details: `Verified Admin Google sign-in (${fbRes.email})` });
        await saveDb(db);
        return res.status(200).json({ ok: true, ip: callerIp, allowed, staffToken, role: 'a', googleEmail: fbRes.email });
      }

      if (act === 'resend_2fa') {
        const rl = await checkRateLimitAsync(`resend_2fa:${callerIp || 'local'}`, 8, 5 * 60 * 1000);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          return res.status(429).json({ ok: false, error: `Too many resend attempts. Wait ${rl.retryAfterSec}s.` });
        }
        const challengeId = String(body.challengeId || body.challengeToken || '').trim();
        const useStandaloneOtp = shouldUseStandaloneOtpStore();
        db.pending2fa = Array.isArray(db.pending2fa) ? db.pending2fa : [];
        const ch = await getOtpChallenge('admin2fa', challengeId, db.pending2fa);
        if (!ch) return res.status(400).json({ ok: false, error: '2FA challenge not found or expired' });
        if (Date.now() > Number(ch.exp || 0)) {
          await deleteOtpChallenge('admin2fa', challengeId, db.pending2fa);
          if (!useStandaloneOtp) await saveDb(db);
          return res.status(400).json({ ok: false, error: '2FA code expired. Please sign in again.' });
        }
        if (Number(ch.tries || 0) >= 5) {
          await deleteOtpChallenge('admin2fa', challengeId, db.pending2fa);
          if (!useStandaloneOtp) await saveDb(db);
          return res.status(429).json({ ok: false, error: 'Too many invalid 2FA attempts. Sign in again.' });
        }
        const now = Date.now();
        const elapsed = now - Number(ch.lastSentAt || 0);
        if (elapsed < OTP_COOLDOWN_MS) {
          const waitSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000));
          res.setHeader('Retry-After', String(waitSec));
          return res.status(429).json({
            ok: false,
            retryAfterSec: waitSec,
            error: `Please wait ${waitSec}s before resending 2FA code.`
          });
        }
        const to = ((db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL).trim();
        const cdChk = await checkOtpCooldownDistributed(`admin2fa:${to.toLowerCase()}`, OTP_COOLDOWN_MS, db.otpCooldowns);
        if (!cdChk.allowed) {
          res.setHeader('Retry-After', String(cdChk.retryAfterSec));
          return res.status(429).json({
            ok: false,
            retryAfterSec: cdChk.retryAfterSec,
            error: `Please wait ${cdChk.retryAfterSec}s before resending 2FA code.`
          });
        }
        const code = String(crypto.randomInt(100000, 1000000));
        ch.codeHash = hashPasswordSha256(code);
        ch.lastSentAt = now;
        ch.exp = now + 10 * 60 * 1000;
        await putOtpChallenge('admin2fa', ch, db.pending2fa);
        await touchOtpCooldownDistributed(`admin2fa:${to.toLowerCase()}`, now, db.otpCooldowns);
        touchDbCooldown(db, `admin2fa:${to.toLowerCase()}`, now);
        const mailRes = await sendAdmin2faCodeEmail(to, code, reqMeta(req), db).catch((err) => ({ ok: false, code: 'MAIL_EXCEPTION', error: (err && err.message) || 'Mail send error' }));
        if (!useStandaloneOtp) await saveDb(db);
        const maskedEmail = to.replace(/^([^@]{1,2})([^@]*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, Math.max(2, b.length))) + c);
        const cdSec = Math.ceil(OTP_COOLDOWN_MS / 1000);
        return res.status(200).json({
          ok: true,
          challengeId,
          maskedEmail,
          emailSent: Boolean(mailRes && mailRes.ok),
          resendCooldownSec: cdSec,
          cooldownSec: cdSec,
          mailError: (mailRes && !mailRes.ok) ? String(mailRes.error || mailRes.reason || 'Email delivery failed') : '',
          mailCode: (mailRes && mailRes.code) || '',
          mailProvider: (mailRes && mailRes.provider) || ''
        });
      }

      if (act === 'verify_2fa') {
        if (!allowed) {
          clearHttpOnlySessionCookie(res, 'gf_staff_sess', req);
          return res.status(403).json({ ok: false, ipBlocked: true, ip: callerIp, error: 'Admin 2FA blocked from unauthorized IP' });
        }
        const challengeId = String(body.challengeId || body.challengeToken || '').trim();
        const code = String(body.code || '').trim();
        const useStandaloneOtp = shouldUseStandaloneOtpStore();
        db.pending2fa = Array.isArray(db.pending2fa) ? db.pending2fa : [];
        const ch = await getOtpChallenge('admin2fa', challengeId, db.pending2fa);
        if (!ch) return res.status(400).json({ ok: false, error: '2FA challenge not found or expired' });
        if (ch.ip && callerIp && normalizeIp(ch.ip) !== callerIp) {
          return res.status(403).json({ ok: false, ipBlocked: true, ip: callerIp, error: '2FA code must be verified from the same authorized IP that requested it.' });
        }
        if (Date.now() > Number(ch.exp || 0)) {
          await deleteOtpChallenge('admin2fa', challengeId, db.pending2fa);
          if (!useStandaloneOtp) await saveDb(db);
          return res.status(400).json({ ok: false, error: '2FA code expired. Please sign in again.' });
        }
        if (Number(ch.tries || 0) >= 5) {
          await deleteOtpChallenge('admin2fa', challengeId, db.pending2fa);
          if (!useStandaloneOtp) await saveDb(db);
          return res.status(429).json({ ok: false, error: 'Too many invalid 2FA attempts. Sign in again.' });
        }
        if (!safeEqual(hashPasswordSha256(code), ch.codeHash)) {
          ch.tries = Number(ch.tries || 0) + 1;
          await putOtpChallenge('admin2fa', ch, db.pending2fa);
          if (!useStandaloneOtp) await saveDb(db);
          return res.status(403).json({ ok: false, error: 'Invalid 2FA verification code' });
        }
        await deleteOtpChallenge('admin2fa', challengeId, db.pending2fa);
        await deleteOtpChallenge('admin2fa_latest', 'latest_admin', null);
        const isNative = isNativeAppRequest(req, body);
        const staffToken = signActionToken({ act: 'staff_session', role: 'a', ip: callerIp, app: isNative ? 1 : 0 }, isNative ? 7 * 86400 * 1000 : 12 * 3600 * 1000);
        touchSessionActivity(db, staffToken);
        setHttpOnlySessionCookie(res, 'gf_staff_sess', staffToken, isNative ? 7 * 86400 : null, req);
        appendAuditLog(db, { actor: 'admin', ip: callerIp, action: 'staff_login_2fa', details: 'Verified Admin passkey + 2FA' });
        await saveDb(db);
        return res.status(200).json({ ok: true, ip: callerIp, allowed, staffToken, role: 'a' });
      }

      // Admin-only management actions below (Collectors blocked 403)
      const sess = getStaffSession(req, body, db);
      if (!sess.ok || sess.role !== 'a' || !allowed) {
        return res.status(403).json({ ok: false, error: 'Unauthorized IP or Admin credentials required', ip: callerIp, allowed });
      }

      db.settings = db.settings || {};
      db.settings.allowedAdminIps = Array.isArray(db.settings.allowedAdminIps) ? db.settings.allowedAdminIps : [];

      if (act === 'set_collector_passkey') {
        const pass = String(body.collectorPasskey || body.passkey || '').trim();
        if (pass.length < 6 || pass.length > 64) {
          return res.status(400).json({ ok: false, error: 'Collector passkey must be 6-64 characters long' });
        }
        db.settings.collectorPassHash = hashPasswordScrypt(pass);
        appendAuditLog(db, { actor: 'admin', ip: callerIp, action: 'collector_key_rotated', details: 'Updated separate Collector passkey' });
        await saveDb(db);
        return res.status(200).json({ ok: true, hasDedicatedCollectorKey: true });
      }

      if (act === 'toggle_2fa') {
        db.settings.admin2faEnabled = Boolean(body.enabled);
        appendAuditLog(db, { actor: 'admin', ip: callerIp, action: 'toggle_2fa', details: `enabled=${db.settings.admin2faEnabled}` });
        await saveDb(db);
        return res.status(200).json({ ok: true, admin2faEnabled: db.settings.admin2faEnabled });
      }

      if (act === 'toggle_customer_otp') {
        db.settings.customerOtpEnabled = Boolean(body.enabled);
        appendAuditLog(db, { actor: 'admin', ip: callerIp, action: 'toggle_customer_otp', details: `enabled=${db.settings.customerOtpEnabled}` });
        await saveDb(db);
        return res.status(200).json({ ok: true, customerOtpEnabled: db.settings.customerOtpEnabled });
      }

      if (act === 'add_ip') {
        const target = normalizeIp(body.ip || callerIp);
        if (!target || target.length < 3 || !/^[a-fA-F0-9:.]+$/.test(target)) {
          return res.status(400).json({ ok: false, error: 'Enter a valid IPv4 or IPv6 address' });
        }
        let dirty = false;
        if (!db.settings.allowedAdminIps.includes(target)) {
          db.settings.allowedAdminIps.push(target);
          dirty = true;
        }
        if (Array.isArray(db.ipRequests)) {
          db.ipRequests.forEach((r) => {
            if (r && r.status === 'pending' && normalizeIp(r.ip) === target) {
              r.status = 'approved';
              r.resolvedAt = Date.now();
              r.resolvedBy = 'admin_manual_add';
              dirty = true;
            }
          });
        }
        if (dirty) await saveDb(db);
        const pendingIpRequests = Array.isArray(db.ipRequests) ? db.ipRequests.filter((r) => r && r.status === 'pending') : [];
        return res.status(200).json({ ok: true, ip: callerIp, allowedIps: db.settings.allowedAdminIps, pendingIpRequests, lockEnabled: db.settings.adminIpLock !== false });
      }

      if (act === 'approve_ip_request' || act === 'reject_ip_request') {
        const reqId = String(body.requestId || '').trim();
        const targetIp = normalizeIp(body.ip || '');
        db.ipRequests = Array.isArray(db.ipRequests) ? db.ipRequests : [];
        const matched = db.ipRequests.filter((r) => r && r.status === 'pending' && ((reqId && r.id === reqId) || (targetIp && normalizeIp(r.ip) === targetIp)));
        const resolvedIp = targetIp || (matched[0] ? normalizeIp(matched[0].ip) : '');
        if (!matched.length && !resolvedIp) {
          return res.status(404).json({ ok: false, error: 'Pending IP request not found' });
        }
        const isApprove = act === 'approve_ip_request';
        if (isApprove) {
          if (!resolvedIp || resolvedIp.length < 3 || !/^[a-fA-F0-9:.]+$/.test(resolvedIp)) {
            return res.status(400).json({ ok: false, error: 'Invalid requested IP address' });
          }
          if (!db.settings.allowedAdminIps.includes(resolvedIp)) {
            db.settings.allowedAdminIps.push(resolvedIp);
          }
        }
        const nowTs = Date.now();
        db.ipRequests.forEach((r) => {
          if (!r || r.status !== 'pending') return;
          if ((reqId && r.id === reqId) || (resolvedIp && normalizeIp(r.ip) === resolvedIp)) {
            r.status = isApprove ? 'approved' : 'rejected';
            r.resolvedAt = nowTs;
            r.resolvedBy = 'admin_dashboard';
          }
        });
        appendAuditLog(db, {
          actor: 'admin',
          ip: callerIp,
          action: isApprove ? 'ip_request_approved' : 'ip_request_rejected',
          targetId: reqId || resolvedIp,
          details: `${isApprove ? 'Approved' : 'Rejected'} IP ${resolvedIp}`
        });
        await saveDb(db);
        const pendingIpRequests = db.ipRequests.filter((r) => r && r.status === 'pending');
        return res.status(200).json({ ok: true, ip: callerIp, allowedIps: db.settings.allowedAdminIps, pendingIpRequests, lockEnabled: db.settings.adminIpLock !== false });
      }

      if (act === 'remove_ip') {
        const target = normalizeIp(body.ip);
        const remaining = db.settings.allowedAdminIps.filter((x) => normalizeIp(x) !== target);
        if (remaining.length === 0) {
          return res.status(400).json({ ok: false, error: 'Cannot remove the last authorized IP while IP lock is enabled.' });
        }
        db.settings.allowedAdminIps = remaining;
        await saveDb(db);
        return res.status(200).json({ ok: true, ip: callerIp, allowedIps: db.settings.allowedAdminIps, lockEnabled: db.settings.adminIpLock !== false });
      }

      if (act === 'remove_ips') {
        const toRemove = new Set((Array.isArray(body.ips) ? body.ips : []).map(normalizeIp).filter(Boolean));
        if (!toRemove.size) {
          return res.status(400).json({ ok: false, error: 'Select at least one IP address to remove' });
        }
        const remaining = db.settings.allowedAdminIps.filter((x) => !toRemove.has(normalizeIp(x)));
        db.settings.allowedAdminIps = remaining;
        let lockDisabledOnEmpty = false;
        if (remaining.length === 0 && db.settings.adminIpLock !== false) {
          db.settings.adminIpLock = false;
          lockDisabledOnEmpty = true;
        }
        appendAuditLog(db, { actor: 'admin', ip: callerIp, action: 'remove_selected_ips', details: `removed=${toRemove.size} remaining=${remaining.length}` });
        await saveDb(db);
        return res.status(200).json({ ok: true, ip: callerIp, allowedIps: db.settings.allowedAdminIps, lockEnabled: db.settings.adminIpLock !== false, lockDisabledOnEmpty });
      }

      if (act === 'toggle_lock') {
        db.settings.adminIpLock = Boolean(body.enabled);
        await saveDb(db);
        return res.status(200).json({ ok: true, ip: callerIp, allowedIps: db.settings.allowedAdminIps, lockEnabled: db.settings.adminIpLock !== false });
      }

      if (act === 'open_demo') {
        db.settings.demoPortalEnabled = true;
        db.settings.demoOpenedAt = Date.now();
        await clearDemoSandbox();
        await saveDb(db);
        return res.status(200).json({
          ok: true,
          demoPortalEnabled: true,
          demoOpenedAt: db.settings.demoOpenedAt,
          demoPhone: DEMO_PHONE
        });
      }

      if (act === 'close_demo') {
        db.settings.demoPortalEnabled = false;
        db.settings.demoOpenedAt = 0;
        await clearDemoSandbox();
        await saveDb(db);
        return res.status(200).json({
          ok: true,
          demoPortalEnabled: false,
          demoOpenedAt: 0,
          demoPhone: DEMO_PHONE
        });
      }

      return res.status(400).json({ ok: false, error: 'Unknown admin-gate action' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    await captureException(err, { route: '/api/admin-gate', ip: callerIp });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
