// Canonical Server-Side Session, CAPTCHA & RBAC Helpers (Staff & Customer)
const crypto = require('crypto');
const { safeEqual, isAdminRequest, parseCookies, hashPasswordSha256 } = require('./security');
const { signActionToken, verifyActionToken } = require('./mailer');
const { clientIpOf, normalizeIp, isLocalhostIp } = require('./store');
const { isDemoPhone, isDemoPortalOpen, getDemoMember, DEMO_MID } = require('./demoAccount');

function issueLoginCaptcha() {
  const a = crypto.randomInt(2, 19);
  const b = crypto.randomInt(1, 14);
  const sum = a + b;
  const question = `${a} + ${b} = ?`;
  const captchaToken = signActionToken({
    act: 'login_captcha',
    ansHash: hashPasswordSha256(String(sum))
  }, 10 * 60 * 1000);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="136" height="38" viewBox="0 0 136 38" role="img" aria-label="Security math challenge"><rect width="136" height="38" rx="6" fill="#181818" stroke="#3a3a3a"/><line x1="8" y1="29" x2="128" y2="9" stroke="#E50914" stroke-opacity="0.35" stroke-width="1.5"/><line x1="14" y1="9" x2="122" y2="30" stroke="#ffffff" stroke-opacity="0.15" stroke-width="1"/><text x="68" y="25" text-anchor="middle" font-family="monospace" font-size="18" font-weight="700" fill="#ffffff" letter-spacing="2" transform="rotate(-2 68 19)">${a} + ${b} = ?</text></svg>`;
  return { question, captchaToken, svg };
}

function verifyLoginCaptcha(captchaToken, captchaAnswer, db) {
  const tok = String(captchaToken || '').trim();
  const ans = String(captchaAnswer ?? '').trim();
  if (!tok || !ans) return { ok: false, error: 'Please enter the security CAPTCHA answer' };
  const parsed = verifyActionToken(tok);
  if (!parsed.ok || !parsed.data || parsed.data.act !== 'login_captcha') {
    return { ok: false, error: 'CAPTCHA expired or invalid. Refresh CAPTCHA and retry.' };
  }
  const used = Array.isArray(db && db.usedActionNonces) ? db.usedActionNonces : [];
  if (parsed.data.nonce && used.some((n) => n && n.nonce === parsed.data.nonce)) {
    return { ok: false, error: 'CAPTCHA already used. Refresh CAPTCHA and retry.' };
  }
  const ansHash = hashPasswordSha256(ans);
  if (!safeEqual(ansHash, String(parsed.data.ansHash || ''))) {
    return { ok: false, error: 'Incorrect CAPTCHA answer. Please retry.' };
  }
  if (db && parsed.data.nonce) {
    db.usedActionNonces = used.concat([{ nonce: parsed.data.nonce, ts: Date.now() }]).slice(-250);
  }
  return { ok: true };
}

const CUSTOMER_IDLE_TIMEOUT_MS = 30 * 86400 * 1000;
const STAFF_IDLE_TIMEOUT_MS = 7 * 86400 * 1000;
const BROWSER_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const IDLE_TIMEOUT_MS = CUSTOMER_IDLE_TIMEOUT_MS;

function isNativeAppRequest(req, body) {
  const h = (req && req.headers) || {};
  const ua = String(h['user-agent'] || '');
  const ref = String(h.referer || h.referrer || '');
  const hdrApp = String(h['x-gf-app'] || '').trim().toLowerCase();
  if (hdrApp === 'web' || hdrApp === 'browser' || hdrApp === 'pwa' || (body && body.isNativeApp === false)) {
    return false;
  }
  if (/GangayaFinanceApp/i.test(ua)) return true;
  if (ref.startsWith('android-app://')) return true;
  if (hdrApp === 'native' || (body && body.isNativeApp === true)) return true;
  return false;
}

function touchSessionActivity(db, rawTokenOrData) {
  if (!db || !rawTokenOrData) return;
  let data = null;
  if (typeof rawTokenOrData === 'string') {
    const v = verifyActionToken(rawTokenOrData);
    if (v && v.ok && v.data) data = v.data;
  } else if (typeof rawTokenOrData === 'object') {
    data = rawTokenOrData;
  }
  const nonce = data && data.nonce ? String(data.nonce).trim() : '';
  if (!nonce) return;
  db.sessionLastActive = (db.sessionLastActive && typeof db.sessionLastActive === 'object') ? db.sessionLastActive : {};
  db.sessionLastActive[nonce] = Date.now();
  const keys = Object.keys(db.sessionLastActive);
  if (keys.length > 200) {
    keys.sort((a, b) => Number(db.sessionLastActive[b] || 0) - Number(db.sessionLastActive[a] || 0));
    const pruned = {};
    for (const k of keys.slice(0, 180)) pruned[k] = db.sessionLastActive[k];
    db.sessionLastActive = pruned;
  }
}

function isSessionIdleExpired(tokenData, db) {
  if (!tokenData) return false;
  const isNativeToken = tokenData.app === 1;
  const maxIdle = isNativeToken
    ? (tokenData.act === 'staff_session' ? STAFF_IDLE_TIMEOUT_MS : CUSTOMER_IDLE_TIMEOUT_MS)
    : BROWSER_IDLE_TIMEOUT_MS;
  const sessionMap = (db && db.sessionLastActive && typeof db.sessionLastActive === 'object') ? db.sessionLastActive : null;
  const last = (tokenData.nonce && sessionMap) ? Number(sessionMap[tokenData.nonce] || 0) : 0;
  if (last > 0) {
    return (Date.now() - last) > maxIdle;
  }
  if (!isNativeToken && tokenData.iat) {
    return (Date.now() - Number(tokenData.iat)) > maxIdle;
  }
  return false;
}

function getStaffSession(req, body, db) {
  if (isAdminRequest(req, body)) {
    return { ok: true, role: 'a', via: 'adminHash' };
  }
  const h = (req && req.headers) || {};
  const cookies = parseCookies(req);
  const st = String(cookies.gf_staff_sess || h['x-staff-token'] || (body && body.staffToken) || '').trim();
  if (!st) return { ok: false };
  const res = verifyActionToken(st);
  if (!res.ok || !res.data || res.data.act !== 'staff_session') return { ok: false };
  if (res.data.role !== 'a' && res.data.role !== 'f') return { ok: false };
  const revoked = Array.isArray(db && db.revokedNonces) ? db.revokedNonces : [];
  if (res.data.nonce && revoked.includes(res.data.nonce)) return { ok: false };
  if (isSessionIdleExpired(res.data, db)) return { ok: false, idleExpired: true };
  if (res.data.role === 'a' && db && db.settings && db.settings.adminIpLock !== false) {
    const callerIp = clientIpOf(req);
    const allowedList = Array.isArray(db.settings.allowedAdminIps) ? db.settings.allowedAdminIps.map(normalizeIp).filter(Boolean) : [];
    if (callerIp && !isLocalhostIp(callerIp)) {
      if (allowedList.length > 0 && !allowedList.includes(callerIp)) {
        return { ok: false, ipRejected: true };
      }
      if (res.data.ip && !isLocalhostIp(res.data.ip) && normalizeIp(res.data.ip) !== callerIp) {
        return { ok: false, ipRejected: true };
      }
    } else if (process.env.VERCEL && !callerIp && allowedList.length > 0) {
      return { ok: false, ipRejected: true };
    }
  }
  return { ok: true, role: res.data.role, nonce: res.data.nonce, via: 'token' };
}

function isAdminOnlySession(req, body, db) {
  const sess = getStaffSession(req, body, db);
  return Boolean(sess.ok && sess.role === 'a');
}

function extractCustomerTokenFromReq(req, body) {
  const h = (req && req.headers) || {};
  const q = (req && req.query) || {};
  const cookies = parseCookies(req);
  if (cookies.gf_cust_sess) return String(cookies.gf_cust_sess).trim();
  const hdrTok = String(h['x-cust-token'] || '').trim();
  if (hdrTok) return hdrTok;
  if (body && body._auth && body._auth.custToken) return String(body._auth.custToken).trim();
  if (body && body.custToken) return String(body.custToken).trim();
  const authHdr = String(h.authorization || h.Authorization || '').trim();
  if (/^CustToken\s+/i.test(authHdr)) return authHdr.replace(/^CustToken\s+/i, '').trim();
  if (q.custToken) return String(q.custToken).trim();
  return '';
}

function verifyCustomerTokenWithDb(token, db) {
  if (!token) return null;
  const res = verifyActionToken(token);
  if (!res.ok || !res.data || res.data.act !== 'cust_session') return null;
  const revoked = Array.isArray(db && db.revokedNonces) ? db.revokedNonces : [];
  if (res.data.nonce && revoked.includes(res.data.nonce)) return null;
  if (isSessionIdleExpired(res.data, db)) return null;
  if (res.data.demo === true && isDemoPhone(res.data.phone) && res.data.mid === DEMO_MID) {
    if (!isDemoPortalOpen(db)) return null;
    if (Number(res.data.demoOpenedAt || 0) !== Number((db && db.settings && db.settings.demoOpenedAt) || 0)) return null;
    return { member: getDemoMember(), nonce: res.data.nonce || '', isDemo: true };
  }
  const m = (db && Array.isArray(db.members) ? db.members : []).find(
    (x) => x && x.id === res.data.mid && x.phone === res.data.phone && !x.arch
  );
  if (!m || m.blocked || (db && db.blockedPhones && db.blockedPhones[m.phone])) return null;
  if (m.secVer && Number(res.data.secVer || 1) !== Number(m.secVer)) return null;
  return { member: m, nonce: res.data.nonce || '' };
}

function isAuthorizedCron(req) {
  const headers = (req && req.headers) || {};
  const authHeader = String(headers.authorization || headers.Authorization || '');
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const isVercelCron = Boolean(headers['x-vercel-cron']) || (headers['user-agent'] && String(headers['user-agent']).includes('vercel-cron'));
  const hasCronSecret = Boolean(cronSecret && safeEqual(authHeader, `Bearer ${cronSecret}`));
  return cronSecret ? hasCronSecret : isVercelCron;
}

module.exports = {
  IDLE_TIMEOUT_MS,
  CUSTOMER_IDLE_TIMEOUT_MS,
  STAFF_IDLE_TIMEOUT_MS,
  BROWSER_IDLE_TIMEOUT_MS,
  isNativeAppRequest,
  touchSessionActivity,
  isSessionIdleExpired,
  getStaffSession,
  isAdminOnlySession,
  extractCustomerTokenFromReq,
  verifyCustomerTokenWithDb,
  isAuthorizedCron,
  issueLoginCaptcha,
  verifyLoginCaptcha
};
