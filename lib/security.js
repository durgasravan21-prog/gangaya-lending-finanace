/**
 * Shared Security, Cryptography, Validation, Rate-Limiting & Formatting Utilities
 * Centralized module used across all Vercel Serverless API handlers and mailer.
 */
const crypto = require('crypto');

const BASE_URL = (process.env.APP_BASE_URL || 'https://gangaya-money-lending.vercel.app').replace(/\/+$/, '');
const PASS_HASH = (process.env.ADMIN_PASS_HASH || '4f676a608e33b1c4a3a5fc86a7287c689672bcfce82a9cba319cf11122687673').trim();
const COLLECTOR_PASS_HASH = (process.env.COLLECTOR_PASS_HASH || '').trim();
const DEFAULT_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'durgasravan21@gmail.com').trim();
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * Constant-time equality comparison using SHA-256 digests so lengths never leak.
 */
function safeEqual(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  if (!sa || !sb) return false;
  const da = crypto.createHash('sha256').update(sa, 'utf8').digest();
  const db = crypto.createHash('sha256').update(sb, 'utf8').digest();
  return crypto.timingSafeEqual(da, db);
}

/**
 * Extracts admin credential hash from Authorization Bearer header, body, or query fallback.
 */
function extractAdminHash(req, body) {
  const headers = (req && req.headers) || {};
  const authHdr = String(headers.authorization || headers.Authorization || '').trim();
  if (/^Bearer\s+/i.test(authHdr)) {
    return authHdr.replace(/^Bearer\s+/i, '').trim();
  }
  if (body && typeof body === 'object' && body.adminHash) {
    return String(body.adminHash).trim();
  }
  if (req && req.query && req.query.adminHash) {
    return String(req.query.adminHash).trim();
  }
  return '';
}

function parseCookies(req) {
  const out = {};
  const raw = req && req.headers ? String(req.headers.cookie || '') : '';
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
  }
  return out;
}

function appendSetCookie(res, cookieStr) {
  if (!res || typeof res.setHeader !== 'function') return;
  const prev = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  const arr = Array.isArray(prev) ? prev.slice() : (prev ? [String(prev)] : []);
  arr.push(cookieStr);
  res.setHeader('Set-Cookie', arr);
}

function setHttpOnlySessionCookie(res, name, token, maxAgeSec, req) {
  const isHttps = Boolean((req && req.headers && String(req.headers['x-forwarded-proto'] || '').includes('https')) || /^https:\/\//i.test(BASE_URL));
  const isEphemeral = (maxAgeSec === null || maxAgeSec === undefined);
  const age = isEphemeral ? null : Math.max(0, Number(maxAgeSec) || 0);
  const parts = [
    `${name}=${encodeURIComponent(String(token || ''))}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (!isEphemeral) {
    parts.push(`Max-Age=${age}`);
    if (age === 0) {
      parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    }
  }
  if (isHttps && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(String((req && req.headers && req.headers.origin) || ''))) {
    parts.push('Secure');
  }
  appendSetCookie(res, parts.join('; '));
}

function clearHttpOnlySessionCookie(res, name, req) {
  setHttpOnlySessionCookie(res, name, '', 0, req);
}

function isValidAdminHash(candidate) {
  return safeEqual(String(candidate || '').trim(), PASS_HASH);
}

function isAdminRequest(req, body) {
  return isValidAdminHash(extractAdminHash(req, body));
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function inr(n) {
  return 'Rs. ' + Number(n || 0).toLocaleString('en-IN');
}

function istDate(d) {
  return new Date(d || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

const URGENCY_CATEGORIES = [
  'medical',
  'education',
  'funeral_family',
  'crop_business',
  'housing_repair'
];

function getIstQuarterInfo(d) {
  const ymd = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.trim())
    ? d.trim()
    : istDate(d);
  const year = Number(ymd.slice(0, 4)) || new Date().getUTCFullYear();
  const month = Number(ymd.slice(5, 7)) || 1;
  const quarter = Math.floor((month - 1) / 3) + 1;
  const spans = ['', 'Jan-Mar', 'Apr-Jun', 'Jul-Sep', 'Oct-Dec'];
  const nextQuarter = quarter === 4 ? 1 : quarter + 1;
  const nextYear = quarter === 4 ? year + 1 : year;
  const nextStartMonths = ['', '01', '04', '07', '10'];
  const nextMonthNames = ['', 'Jan 1', 'Apr 1', 'Jul 1', 'Oct 1'];
  return {
    ymd,
    year,
    quarter,
    key: `${year}-Q${quarter}`,
    label: `Q${quarter} ${year} (${spans[quarter]})`,
    nextQuarterKey: `${nextYear}-Q${nextQuarter}`,
    nextQuarterStart: `${nextYear}-${nextStartMonths[nextQuarter]}-01`,
    nextQuarterLabel: `Q${nextQuarter} ${nextYear} (${nextMonthNames[nextQuarter]})`
  };
}

function sanitizeUrgencyLoanFields(item, sanitizeImgFn, fallbackDate) {
  if (!item || typeof item !== 'object') return { ok: false, error: 'Missing urgency request payload' };
  const rawU = (item.urgency && typeof item.urgency === 'object') ? item.urgency : item;
  const category = String(rawU.category || item.urgencyCategory || '').trim().toLowerCase();
  if (!URGENCY_CATEGORIES.includes(category)) {
    return { ok: false, error: 'Select a valid urgency category.' };
  }
  const reason = String(rawU.reason || item.urgencyReason || '').trim().slice(0, 500);
  if (reason.length < 15) {
    return { ok: false, error: 'Detailed urgency explanation must be at least 15 characters.' };
  }
  const issuer = String(rawU.issuer || item.urgencyIssuer || '').trim().slice(0, 120);
  if (issuer.length < 2) {
    return { ok: false, error: 'Hospital, institution, or issuing authority name is required.' };
  }
  const docRef = String(rawU.docRef || item.urgencyDocRef || '').trim().slice(0, 80);
  if (docRef.length < 2) {
    return { ok: false, error: 'Official bill, receipt, or reference number is required.' };
  }
  const incidentDate = String(rawU.incidentDate || item.urgencyIncidentDate || '').trim();
  const neededBy = String(rawU.neededBy || item.urgencyNeededBy || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(incidentDate) || !/^\d{4}-\d{2}-\d{2}$/.test(neededBy)) {
    return { ok: false, error: 'Valid Incident Date and Needed-By Date (YYYY-MM-DD) are required.' };
  }
  const payoutRaw = String(rawU.payoutMode || item.urgencyPayoutMode || 'cash_today').trim().toLowerCase();
  const payoutMode = payoutRaw === 'upi_instant' ? 'upi_instant' : 'cash_today';
  const contactName = String(rawU.contactName || item.urgencyContactName || '').trim().slice(0, 80);
  const contactPhone = String(rawU.contactPhone || item.urgencyContactPhone || '').replace(/\D+/g, '').slice(-10);
  if (contactName.length < 2 || !/^[6-9]\d{9}$/.test(contactPhone)) {
    return { ok: false, error: 'Emergency verification contact name and 10-digit mobile number are required.' };
  }
  const declared = Boolean(rawU.declared === true || item.urgencyDeclared === true);
  if (!declared) {
    return { ok: false, error: 'Borrower declaration confirming proof authenticity is mandatory.' };
  }
  const imgFn = typeof sanitizeImgFn === 'function' ? sanitizeImgFn : (s) => sanitizeImageUpload(s, 2 * 1024 * 1024);
  const proofImg = imgFn(item.urgencyProofImg || rawU.proofImg || '');
  if (!proofImg) {
    return { ok: false, error: 'Valid primary urgency proof document photo (JPG/PNG/WebP) is mandatory.' };
  }
  const proofImg2Raw = item.urgencyProofImg2 || rawU.proofImg2 || '';
  const proofImg2 = proofImg2Raw ? imgFn(proofImg2Raw) : '';
  const qInfo = getIstQuarterInfo(fallbackDate || item.d || istDate());
  return {
    ok: true,
    qInfo,
    urgency: {
      category,
      reason,
      issuer,
      docRef,
      incidentDate,
      neededBy,
      payoutMode,
      contactName,
      contactPhone,
      declared: true,
      declaredAt: Number(rawU.declaredAt) || Date.now()
    },
    urgencyProofImg: proofImg,
    urgencyProofImg2: proofImg2
  };
}

function isValidEmail(email) {
  const s = String(email || '').trim();
  return s.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

function isValidPhone(phone) {
  return /^\d{10}$/.test(String(phone || '').trim());
}

/**
 * Safely parses JSON request body with size check.
 */
function parseJsonBody(req) {
  if (!req) return { ok: true, body: {} };
  let body;
  try {
    body = req.body;
  } catch (e) {
    return { ok: false, status: 400, error: 'Malformed JSON payload' };
  }
  if (body === undefined || body === null || body === '') return { ok: true, body: {} };
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Request payload exceeds maximum limit' };
    }
    try {
      body = JSON.parse(body);
    } catch (e) {
      return { ok: false, status: 400, error: 'Malformed JSON payload' };
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object' };
  }
  return { ok: true, body };
}

/**
 * Checks whether an HTTP Origin header is allowed for credentialed CORS.
 */
function isAllowedCorsOrigin(origin) {
  const o = String(origin || '').trim();
  if (!o) return false;
  if ([
    'https://gangaya-money-lending.vercel.app',
    'https://gangayafinance.vercel.app',
    'https://gangayamoneylending.vercel.app',
    'https://fffffffffff-durgasravan21-5868s-projects.vercel.app',
    'https://fffffffffff-one.vercel.app'
  ].includes(o)) return true;
  if (/^https:\/\/fffffffffff-[a-z0-9-]+-durgasravan21-5868s-projects\.vercel\.app$/i.test(o)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o)) return true;
  return false;
}

/**
 * Applies standard security + restricted CORS headers to JSON API responses.
 */
function setApiHeaders(res, methods, req) {
  const origin = req && req.headers ? String(req.headers.origin || '').trim() : '';
  res.setHeader('Vary', 'Origin');
  if (isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', BASE_URL);
  }
  res.setHeader('Access-Control-Allow-Methods', methods || 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Cust-Token, X-Staff-Token');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * In-memory sliding-window rate limiter with bounded bucket pruning.
 */
const rateBuckets = new Map();
const MAX_RATE_BUCKETS = 2000;

function checkRateLimit(key, maxHits, windowMs) {
  const k = String(key || 'global');
  const now = Date.now();
  const win = Math.max(1000, Number(windowMs) || 60000);
  const limit = Math.max(1, Number(maxHits) || 30);

  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [bk, entry] of rateBuckets.entries()) {
      if (!entry || entry.resetAt <= now) rateBuckets.delete(bk);
    }
  }

  let bucket = rateBuckets.get(k);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + win };
    rateBuckets.set(k, bucket);
  }
  bucket.count += 1;
  const remaining = Math.max(0, limit - bucket.count);
  const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return {
    allowed: bucket.count <= limit,
    remaining,
    retryAfterSec
  };
}

function resetRateLimits() {
  rateBuckets.clear();
}

/**
 * Distributed rate limiter supporting Upstash Redis REST when configured,
 * cleanly falling back to in-memory sliding windows locally/offline.
 */
async function checkRateLimitAsync(key, maxHits, windowMs) {
  const redisUrl = String(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const redisTok = String(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!redisUrl || !redisTok) {
    return checkRateLimit(key, maxHits, windowMs);
  }
  const https = require('https');
  const k = 'gf_rl:' + String(key || 'global');
  const ttlSec = Math.max(1, Math.ceil((Number(windowMs) || 60000) / 1000));
  const limit = Math.max(1, Number(maxHits) || 30);
  try {
    const parsed = new URL(redisUrl + '/pipeline');
    const body = JSON.stringify([['INCR', k], ['EXPIRE', k, String(ttlSec), 'NX']]);
    const count = await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: parsed.hostname,
        path: parsed.pathname,
        method: 'POST',
        headers: { Authorization: `Bearer ${redisTok}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        timeout: 2000
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try {
            const arr = JSON.parse(data);
            resolve(Number(arr && arr[0] && arr[0].result) || 1);
          } catch (e) { reject(e); }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
      req.write(body);
      req.end();
    });
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfterSec: ttlSec
    };
  } catch (e) {
    return checkRateLimit(key, maxHits, windowMs);
  }
}

/**
 * Verifies Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured in Vercel Env.
 */
async function verifyTurnstileToken(token, remoteIp) {
  const secret = String(process.env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) return { ok: true, skipped: true };
  const tok = String(token || '').trim();
  if (!tok) return { ok: false, error: 'Security verification (CAPTCHA) required' };
  const https = require('https');
  const form = `secret=${encodeURIComponent(secret)}&response=${encodeURIComponent(tok)}&remoteip=${encodeURIComponent(remoteIp || '')}`;
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'challenges.cloudflare.com',
      path: '/turnstile/v0/siteverify',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) },
      timeout: 4000
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed && parsed.success ? { ok: true } : { ok: false, error: 'CAPTCHA check failed. Please retry.' });
        } catch (e) {
          resolve({ ok: false, error: 'CAPTCHA verification error' });
        }
      });
    });
    req.on('error', () => resolve({ ok: false, error: 'CAPTCHA network error' }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'CAPTCHA timed out' }); });
    req.write(form);
    req.end();
  });
}

function hashPasswordSha256(pw) {
  return crypto.createHash('sha256').update(String(pw ?? ''), 'utf8').digest('hex');
}

/**
 * Validates Date of Birth (YYYY-MM-DD, age between 18 and 110).
 */
function parseValidDob(dobStr) {
  const s = String(dobStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d)) age--;
  if (age < 18 || age > 110) return null;
  return { dob: s, y: m[1], m: m[2], d: m[3] };
}

/**
 * Enforces customer password complexity & blocks personal info (name, phone, DOB).
 */
function validateStrongPassword(password, ctx) {
  const pw = String(password ?? '');
  const info = ctx || {};
  const parsedDob = parseValidDob(info.dob);
  if (!parsedDob) {
    return { ok: false, error: 'Valid Date of Birth (18+ years, YYYY-MM-DD) is mandatory.' };
  }
  if (pw.length < 8 || pw.length > 64) {
    return { ok: false, error: 'Password must be between 8 and 64 characters long.' };
  }
  if (!/[A-Z]/.test(pw)) {
    return { ok: false, error: 'Password must include at least 1 uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(pw)) {
    return { ok: false, error: 'Password must include at least 1 lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(pw)) {
    return { ok: false, error: 'Password must include at least 1 number (0-9).' };
  }
  if (!/[^A-Za-z0-9\s]/.test(pw)) {
    return { ok: false, error: 'Password must include at least 1 special character (e.g. @ # $ ! %).' };
  }

  const lowerPw = pw.toLowerCase();
  const nameTokens = String((info.name || '') + ' ' + (info.te || ''))
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  const compactName = String(info.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (compactName.length >= 3 && lowerPw.includes(compactName)) {
    return { ok: false, error: 'Password cannot contain your name.' };
  }
  for (const tok of nameTokens) {
    if (lowerPw.includes(tok)) {
      return { ok: false, error: 'Password cannot contain your name or name parts.' };
    }
  }

  const phone = String(info.phone || '').replace(/\D+/g, '');
  const pwDigits = pw.replace(/\D+/g, '');
  if (phone.length >= 6) {
    if (lowerPw.includes(phone)) {
      return { ok: false, error: 'Password cannot contain your phone number.' };
    }
    for (let i = 0; i <= phone.length - 6; i++) {
      const sub = phone.slice(i, i + 6);
      if (lowerPw.includes(sub) || pwDigits.includes(sub)) {
        return { ok: false, error: 'Password cannot use digits from your phone number.' };
      }
    }
  }

  const dobTokens = [
    parsedDob.dob,
    `${parsedDob.y}${parsedDob.m}${parsedDob.d}`,
    `${parsedDob.d}${parsedDob.m}${parsedDob.y}`,
    `${parsedDob.d}${parsedDob.m}${parsedDob.y.slice(-2)}`,
    `${parsedDob.y}`,
    `${parsedDob.d}${parsedDob.m}`
  ];
  for (const dt of dobTokens) {
    if (dt && dt.length >= 4 && lowerPw.includes(dt.toLowerCase())) {
      return { ok: false, error: 'Password cannot contain your Date of Birth.' };
    }
  }

  return { ok: true, dob: parsedDob.dob };
}

function hashPasswordScrypt(secret) {
  const raw = String(secret ?? '');
  if (!raw || raw.length > 128) {
    throw new Error('Password length out of bounds');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyStoredPassword(rawPassword, candidateSha256, storedHash) {
  const stored = String(storedHash || '').trim();
  if (!stored) return false;
  const raw = String(rawPassword ?? '');
  if (raw.length > 128) return false;
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hex] = parts;
    if (!raw || !salt || !hex) return false;
    try {
      const derived = crypto.scryptSync(raw, salt, 64);
      const expected = Buffer.from(hex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch (e) {
      return false;
    }
  }
  const sha = String(candidateSha256 || (rawPassword ? hashPasswordSha256(rawPassword) : '')).trim();
  return Boolean((rawPassword && safeEqual(rawPassword, stored)) || (sha && safeEqual(sha, stored)));
}

const OTP_COOLDOWN_MS = 60 * 1000;

function checkDbCooldown(db, key, cooldownMs) {
  const waitMs = Math.max(1000, Number(cooldownMs) || OTP_COOLDOWN_MS);
  if (!db || typeof db !== 'object') return { allowed: true, retryAfterSec: 0 };
  db.otpCooldowns = (db.otpCooldowns && typeof db.otpCooldowns === 'object') ? db.otpCooldowns : {};
  const k = String(key || 'global').slice(0, 140);
  const now = Date.now();
  const lastAt = Number(db.otpCooldowns[k] || 0);
  const elapsed = now - lastAt;
  if (lastAt > 0 && elapsed >= 0 && elapsed < waitMs) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((waitMs - elapsed) / 1000)),
      remainingMs: waitMs - elapsed
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function touchDbCooldown(db, key, nowMs) {
  if (!db || typeof db !== 'object') return;
  db.otpCooldowns = (db.otpCooldowns && typeof db.otpCooldowns === 'object') ? db.otpCooldowns : {};
  const now = Number(nowMs) || Date.now();
  const k = String(key || 'global').slice(0, 140);
  db.otpCooldowns[k] = now;
  const entries = Object.entries(db.otpCooldowns);
  if (entries.length > 300) {
    entries.sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0));
    const pruned = {};
    for (const [ek, ev] of entries.slice(0, 200)) pruned[ek] = ev;
    db.otpCooldowns = pruned;
  }
}

/**
 * Validates uploaded image Data URL with strict MIME, byte size cap (default 2MB),
 * script-tag rejection, and binary magic-byte verification (PNG / JPEG / WebP / AVIF).
 */
function sanitizeImageUpload(src, maxBytes) {
  const limit = Math.max(1024, Number(maxBytes) || (2 * 1024 * 1024));
  const s = String(src || '').trim();
  if (!s) return '';
  const m = /^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=]+)$/i.exec(s);
  if (!m) return '';
  const mime = m[1].toLowerCase();
  const b64 = m[2];
  if (Math.floor(b64.length * 0.75) > limit + 16) return '';
  let buf;
  try {
    buf = Buffer.from(b64, 'base64');
  } catch (e) {
    return '';
  }
  if (!buf || buf.length < 12 || buf.length > limit) return '';
  const headTxt = buf.slice(0, Math.min(buf.length, 512)).toString('utf8').toLowerCase();
  if (headTxt.includes('<script') || headTxt.includes('<svg') || headTxt.includes('<html') || headTxt.includes('<?php')) {
    return '';
  }
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 && buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A;
  const isJpg = buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  const isWebp = buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  const ftyp = buf.slice(4, 12).toString('ascii');
  const isAvif = ftyp.startsWith('ftyp') && (ftyp.includes('avif') || ftyp.includes('avis') || buf.slice(8, 24).toString('ascii').includes('avif'));
  if (mime === 'png' && !isPng) return '';
  if ((mime === 'jpeg' || mime === 'jpg') && !isJpg) return '';
  if (mime === 'webp' && !isWebp) return '';
  if (mime === 'avif' && !isAvif) return '';
  return s;
}

function toPaise(rupees) {
  const num = Number(rupees);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromPaise(paise) {
  const num = Number(paise);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num / 100);
}

function isValidPositiveRupees(val, maxRupees) {
  const n = Number(val);
  return Number.isSafeInteger(n) && n > 0 && n <= (Number(maxRupees) || 5000000);
}

const ALLOWED_FEEDBACK_FIELD_TYPES = ['choices', 'yesno', 'rating', 'text', 'textarea', 'select', 'number', 'date'];

function sanitizeFeedbackFormFields(rawFields) {
  if (!Array.isArray(rawFields)) return [];
  const out = [];
  for (let i = 0; i < rawFields.length && out.length < 15; i++) {
    const f = rawFields[i];
    if (!f || typeof f !== 'object') continue;
    const label = String(f.label || f.question || '').trim().slice(0, 180);
    if (!label) continue;
    const rawType = String(f.type || 'text').trim().toLowerCase();
    const type = ALLOWED_FEEDBACK_FIELD_TYPES.includes(rawType) ? rawType : 'text';
    let options = Array.isArray(f.options)
      ? f.options.map((x) => String(x || '').trim().slice(0, 80)).filter(Boolean).slice(0, 10)
      : (typeof f.options === 'string'
        ? f.options.split(/[,;\n]/).map((x) => x.trim().slice(0, 80)).filter(Boolean).slice(0, 10)
        : []);
    if (type === 'yesno') options = ['Yes', 'No'];
    if ((type === 'choices' || type === 'select') && options.length === 0) continue;
    const id = String(f.id || ('ff_' + (i + 1) + '_' + crypto.randomBytes(2).toString('hex'))).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || ('ff_' + (i + 1));
    out.push({
      id,
      label,
      type,
      options,
      required: f.required !== false
    });
  }
  return out;
}

module.exports = {
  BASE_URL,
  PASS_HASH,
  COLLECTOR_PASS_HASH,
  DEFAULT_ADMIN_EMAIL,
  MAX_BODY_BYTES,
  safeEqual,
  extractAdminHash,
  parseCookies,
  setHttpOnlySessionCookie,
  clearHttpOnlySessionCookie,
  isValidAdminHash,
  isAdminRequest,
  esc,
  inr,
  istDate,
  isValidEmail,
  isValidPhone,
  parseJsonBody,
  isAllowedCorsOrigin,
  setApiHeaders,
  checkRateLimit,
  checkRateLimitAsync,
  resetRateLimits,
  OTP_COOLDOWN_MS,
  checkDbCooldown,
  touchDbCooldown,
  verifyTurnstileToken,
  hashPasswordSha256,
  hashPasswordScrypt,
  verifyStoredPassword,
  sanitizeImageUpload,
  toPaise,
  fromPaise,
  isValidPositiveRupees,
  parseValidDob,
  validateStrongPassword,
  URGENCY_CATEGORIES,
  getIstQuarterInfo,
  sanitizeUrgencyLoanFields,
  sanitizeFeedbackFormFields
};
