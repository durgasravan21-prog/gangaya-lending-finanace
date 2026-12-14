// Shared Persistent Cloud Database Layer (Firebase + Dual-Backend + Supabase + Local Fallback)
const fs = require('fs');
const path = require('path');
const https = require('https');
const {
  decodeCompressedBody,
  sanitizeFirebaseKey,
  isFirebaseConfigured,
  fetchFirebaseDoc,
  fetchFirebaseMeta,
  saveFirebaseDoc,
  deleteFirebaseDoc
} = require('./firebaseStore');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://digmxlceoejepixflqnh.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpZ214bGNlb2VqZXBpeGZscW5oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzNDAyNTMsImV4cCI6MjEwNjkxNjI1M30.LK3l8h7EnWcsKTzEJrRC-r7z9GY2UKThUQ8bmmCXwkk';
const DEFAULT_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'durgasravan21@gmail.com').trim();
const DEFAULT_ADMIN_IPS = ['117.251.86.156', '128.185.168.211'];

const LOCAL_DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const TMP_DB_PATH = path.join('/tmp', 'gangaya_db.json');
const TMP_META_PATH = path.join('/tmp', 'gangaya_db_meta.json');
const TMP_TEST_DB_PATH = path.join('/tmp', 'gangaya_test_db.json');
const supabaseKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 12, timeout: 15000 });
const REDIS_DB_KEY = 'gf:db:main:v1';
const L1_CACHE_TTL_MS = 60000;
const mediaBlobCache = new Map();
const ephemeralOtpCache = new Map();
const MAX_AUDIT_LOGS = 35;
const DEFAULT_DUAL_TRANSITION_IST = '2027-01-15';

function getDualTransitionDate() {
  const envDate = String(process.env.DUAL_BACKEND_FROM_DATE || DEFAULT_DUAL_TRANSITION_IST).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(envDate) ? envDate : DEFAULT_DUAL_TRANSITION_IST;
}

function getDbBackendMode(asOfIst) {
  if (isLocalTestEnv()) return 'local';
  const raw = String(process.env.DB_BACKEND || 'auto').trim().toLowerCase();
  const fbReady = isFirebaseConfigured();
  if (raw === 'firebase' || raw === 'fb') return fbReady ? 'firebase' : 'supabase';
  if (raw === 'both' || raw === 'hybrid' || raw === 'dual') return fbReady ? 'both' : 'supabase';
  if (raw === 'supabase' || raw === 'sb') return 'supabase';
  if (!fbReady) return 'supabase';
  const todayIst = (asOfIst && /^\d{4}-\d{2}-\d{2}$/.test(String(asOfIst)))
    ? String(asOfIst)
    : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return todayIst >= getDualTransitionDate() ? 'both' : 'firebase';
}

function backendUsesFirebase(mode) {
  return mode === 'firebase' || mode === 'both';
}

function backendUsesSupabase(mode) {
  return mode === 'supabase' || mode === 'both';
}

// Share cold reads proportionally to Spark (10 GB) vs Supabase Free (5 GB) egress: 2/3 Firebase, 1/3 Supabase
function getPreferredReadSource(mode, nowMs) {
  if (mode === 'firebase') return 'firebase';
  if (mode === 'supabase') return 'supabase';
  if (mode === 'both') {
    const ts = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const slot = Math.floor(ts / 60000) % 3;
    return slot === 2 ? 'supabase' : 'firebase';
  }
  return 'local';
}
const MAX_MAIL_LOGS = 15;
const MAX_AGENT_RUNS = 5;
const MAX_IDEMPOTENCY_KEYS = 20;
const MAX_ACTION_NONCES = 50;
const MAX_NOTIFS = 120;
const MAX_GATEWAY_ORDERS = 30;
const isHeavyMediaStr = (v) => typeof v === 'string' && v.length > 512 && v.startsWith('data:image/');
const isLocalTestEnv = () => Boolean(!process.env.VERCEL && process.env.GF_LOCAL_TEST === '1');

let cachedDb = null;
let cachedDbAt = 0;
let cachedDbRemoteUpdatedAt = '';
let inflightLoadPromise = null;

function emptyDB() {
  return {
    _rev: 1,
    updatedAt: 0,
    villages: [],
    members: [],
    txns: [],
    proofs: [],
    notifs: [],
    locks: {},
    blocked: {},
    blockedPhones: {},
    reqs: [],
    chats: {},
    bugs: [],
    rcpts: [],
    kyc: {},
    kycHistory: {},
    guarantorHistory: {},
    pnotes: [],
    deposits: [],
    depositProofs: [],
    restructureReqs: [],
    applications: [],
    announcements: [],
    customFields: [],
    agentRuns: [],
    auditLogs: [],
    loginFails: {},
    mailLogs: [],
    usedActionNonces: [],
    revokedNonces: [],
    backups: [],
    dpdpRequests: [],
    pending2fa: [],
    otpCooldowns: {},
    recentIdempotencyKeys: [],
    lastEveningReportKey: '',
    settings: {
      upiId: 'gangaya@upi',
      adminPhone: '9000000000',
      firm: 'Gangaya Finance',
      adminEmail: DEFAULT_ADMIN_EMAIL,
      emailAlerts: true,
      monthlyEmailReport: true,
      adminIpLock: true,
      admin2faEnabled: false,
      demoPortalEnabled: false,
      demoOpenedAt: 0,
      collectorPassHash: '',
      lateFeeConfig: { enabled: false, graceDays: 3, feePerWeekRs: 25, maxCapPct: 10 },
      allowedAdminIps: DEFAULT_ADMIN_IPS.slice()
    }
  };
}

function normalizeIp(raw) {
  let ip = String(raw || '').split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function isLocalhostIp(ip) {
  const n = normalizeIp(ip);
  if (!n) return !process.env.VERCEL;
  return n === '127.0.0.1' || n === '::1' || n === 'localhost';
}

function clientIpOf(req) {
  const h = (req && req.headers) || {};
  return normalizeIp(h['x-real-ip'] || h['x-vercel-forwarded-for'] || h['x-forwarded-for'] || (req && req.socket && req.socket.remoteAddress) || '');
}

function reqMeta(req) {
  const h = (req && req.headers) || {};
  const fwd = normalizeIp(h['x-real-ip'] || h['x-vercel-forwarded-for'] || h['x-forwarded-for'] || '');
  const decodeHdr = v => { try { return v ? decodeURIComponent(String(v)) : ''; } catch (e) { return String(v || ''); } };
  return {
    ip: fwd,
    city: decodeHdr(h['x-vercel-ip-city']),
    region: decodeHdr(h['x-vercel-ip-country-region']),
    country: decodeHdr(h['x-vercel-ip-country']),
    uaRaw: String(h['user-agent'] || '').slice(0, 250)
  };
}

function getRedisCreds() {
  const url = String(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const tok = String(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  return (url && tok) ? { url, tok } : null;
}

function redisRequest(methodPath, jsonBody, timeoutMs) {
  const rc = getRedisCreds();
  if (!rc) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const parsed = new URL(rc.url + methodPath);
      const bodyStr = jsonBody ? JSON.stringify(jsonBody) : null;
      const req = https.request({
        hostname: parsed.hostname,
        path: parsed.pathname + parsed.search,
        method: bodyStr ? 'POST' : 'GET',
        agent: supabaseKeepAliveAgent,
        headers: Object.assign(
          { Authorization: `Bearer ${rc.tok}` },
          bodyStr ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) } : {}
        ),
        timeout: Number(timeoutMs) || 1200
      }, (res) => {
        let out = '';
        res.on('data', (c) => { out += c; });
        res.on('end', () => {
          try {
            if (res.statusCode >= 200 && res.statusCode < 300) return resolve(JSON.parse(out));
          } catch (e) {}
          resolve(null);
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      if (bodyStr) req.write(bodyStr);
      req.end();
    } catch (e) {
      resolve(null);
    }
  });
}

async function fetchRedisDbCache() {
  if (!getRedisCreds()) return null;
  const res = await redisRequest(`/get/${encodeURIComponent(REDIS_DB_KEY)}`, null, 1500);
  if (res && typeof res.result === 'string' && res.result.length > 2) {
    try {
      const parsed = JSON.parse(res.result);
      if (parsed && typeof parsed === 'object') {
        if (parsed.data && typeof parsed.data === 'object') return parsed;
        return { data: parsed, updatedAt: '' };
      }
    } catch (e) {}
  }
  return null;
}

async function fetchRedisDbMeta() {
  if (!getRedisCreds()) return null;
  const rMeta = await redisRequest('/get/gf%3Adb%3Ameta%3Av1', null, 800).catch(() => null);
  if (rMeta && typeof rMeta.result === 'string' && rMeta.result.length > 2) {
    try {
      const pm = JSON.parse(rMeta.result);
      if (pm && pm.rev) return { rev: Number(pm.rev), updatedAt: String(pm.updatedAt || '') };
    } catch (e) {}
  }
  return null;
}

async function invalidateRedisDbCache() {
  if (!getRedisCreds()) return false;
  try {
    await redisRequest('/pipeline', [['DEL', REDIS_DB_KEY], ['DEL', 'gf:db:meta:v1']], 1000);
    return true;
  } catch (e) {
    return false;
  }
}

async function writeRedisDbCache(payloadData, remoteUpdatedAt) {
  if (!getRedisCreds()) return false;
  try {
    const metaPayload = JSON.stringify({ rev: Number((payloadData && payloadData._rev) || 1), updatedAt: String(remoteUpdatedAt || '') });
    const serialized = JSON.stringify({ updatedAt: String(remoteUpdatedAt || ''), data: payloadData });
    const res = await redisRequest('/pipeline', [
      ['SET', REDIS_DB_KEY, serialized, 'EX', '1800'],
      ['SET', 'gf:db:meta:v1', metaPayload, 'EX', '1800']
    ], 1800);
    return Boolean(res);
  } catch (e) {
    return false;
  }
}

function fetchSupabaseMeta(rowId) {
  if (isLocalTestEnv()) return Promise.resolve('');
  const targetId = String(rowId || 'main').trim() || 'main';
  return new Promise((resolve) => {
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?id=eq.${encodeURIComponent(targetId)}&select=updated_at`;
    const req = https.get(url, {
      agent: supabaseKeepAliveAgent,
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Accept-Encoding': 'gzip, deflate'
      },
      timeout: 3500
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const rows = JSON.parse(decodeCompressedBody(res.headers, chunks));
            if (Array.isArray(rows) && rows.length > 0 && rows[0].updated_at) {
              return resolve(String(rows[0].updated_at));
            }
          }
        } catch (e) {}
        resolve('');
      });
    });
    req.on('error', () => resolve(''));
    req.on('timeout', () => { req.destroy(); resolve(''); });
  });
}

function fetchSupabase(rowId, withMeta) {
  if (isLocalTestEnv()) return Promise.resolve(null);
  const targetId = String(rowId || 'main').trim() || 'main';
  const tryOnce = () => new Promise((resolve) => {
    // Select strictly the required columns + gzip compression (-77% wire egress)
    const selectCols = withMeta ? 'data,updated_at' : 'data';
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?id=eq.${encodeURIComponent(targetId)}&select=${selectCols}`;
    const req = https.get(url, {
      agent: supabaseKeepAliveAgent,
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Accept-Encoding': 'gzip, deflate'
      },
      timeout: 8000
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const rows = JSON.parse(decodeCompressedBody(res.headers, chunks));
            if (Array.isArray(rows) && rows.length > 0 && rows[0].data) {
              if (withMeta) {
                return resolve({ data: rows[0].data, updatedAt: String(rows[0].updated_at || '') });
              }
              return resolve(rows[0].data);
            }
          }
        } catch (e) {}
        resolve(null);
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
  return tryOnce().then((res) => res || tryOnce());
}

function saveSupabase(payloadData, rowId, explicitIsoTs) {
  if (isLocalTestEnv()) return Promise.resolve(true);
  const targetId = String(rowId || 'main').trim() || 'main';
  const updatedIso = explicitIsoTs || new Date().toISOString();
  return new Promise((resolve) => {
    const postBody = JSON.stringify({
      id: targetId,
      data: payloadData,
      updated_at: updatedIso
    });
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?on_conflict=id`;
    const parsed = new URL(url);
    const req = https.request({
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: 'POST',
      agent: supabaseKeepAliveAgent,
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=minimal',
        'Content-Length': Buffer.byteLength(postBody)
      },
      timeout: 15000
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.write(postBody);
    req.end();
  });
}

function extractMediaOpsForMain(db) {
  const ops = [];
  const cloned = Object.assign({}, db);

  if (Array.isArray(cloned.proofs)) {
    cloned.proofs = cloned.proofs.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const c = Object.assign({}, p);
      if (isHeavyMediaStr(c.img)) {
        const midKey = 'm_pf_' + c.id;
        mediaBlobCache.set(midKey, { img: c.img });
        ops.push({ key: midKey, data: { img: c.img } });
        c.hasImg = true;
        delete c.img;
      }
      return c;
    });
  }

  if (Array.isArray(cloned.depositProofs)) {
    cloned.depositProofs = cloned.depositProofs.map((dp) => {
      if (!dp || typeof dp !== 'object') return dp;
      const c = Object.assign({}, dp);
      if (isHeavyMediaStr(c.img)) {
        const midKey = 'm_dpf_' + c.id;
        mediaBlobCache.set(midKey, { img: c.img });
        ops.push({ key: midKey, data: { img: c.img } });
        c.hasImg = true;
        delete c.img;
      }
      return c;
    });
  }

  if (Array.isArray(cloned.reqs)) {
    cloned.reqs = cloned.reqs.map((r) => {
      if (!r || typeof r !== 'object') return r;
      const c = Object.assign({}, r);
      const has1 = isHeavyMediaStr(c.urgencyProofImg);
      const has2 = isHeavyMediaStr(c.urgencyProofImg2);
      if (has1 || has2) {
        const midKey = 'm_urg_' + c.id;
        const blob = {};
        if (has1) { blob.proofImg = c.urgencyProofImg; c.hasUrgencyProof = true; delete c.urgencyProofImg; }
        if (has2) { blob.proofImg2 = c.urgencyProofImg2; c.hasUrgencyProof2 = true; delete c.urgencyProofImg2; }
        mediaBlobCache.set(midKey, blob);
        ops.push({ key: midKey, data: blob });
      }
      return c;
    });
  }

  if (cloned.kyc && typeof cloned.kyc === 'object') {
    const nextKyc = {};
    for (const [mid, k] of Object.entries(cloned.kyc)) {
      if (!k || typeof k !== 'object') continue;
      const c = Object.assign({}, k);
      const blob = {};
      let dirty = false;
      if (isHeavyMediaStr(c.photo)) { blob.photo = c.photo; c.hasPhoto = true; delete c.photo; dirty = true; }
      if (isHeavyMediaStr(c.aadharPhoto)) { blob.aadharPhoto = c.aadharPhoto; c.hasAadhar = true; delete c.aadharPhoto; dirty = true; }
      if (isHeavyMediaStr(c.xeroxPhoto)) { blob.xeroxPhoto = c.xeroxPhoto; c.hasXerox = true; delete c.xeroxPhoto; dirty = true; }
      if (isHeavyMediaStr(c.digSign)) { blob.digSign = c.digSign; c.hasSign = true; delete c.digSign; dirty = true; }
      if (dirty) {
        const midKey = 'm_kyc_' + mid;
        const mergedBlob = Object.assign({}, mediaBlobCache.get(midKey) || {}, blob);
        mediaBlobCache.set(midKey, mergedBlob);
        ops.push({ key: midKey, data: mergedBlob });
      }
      nextKyc[mid] = c;
    }
    cloned.kyc = nextKyc;
  }

  return { mainData: cloned, mediaOps: ops };
}

async function loadMediaBlob(mediaKey) {
  const key = String(mediaKey || '').trim();
  if (!key) return null;
  if (mediaBlobCache.has(key)) return mediaBlobCache.get(key);
  if (getRedisCreds()) {
    const rMedia = await redisRequest(`/get/${encodeURIComponent('gf:db:media:' + key)}`, null, 1200).catch(() => null);
    if (rMedia && typeof rMedia.result === 'string' && rMedia.result.length > 2) {
      try {
        const parsed = JSON.parse(rMedia.result);
        if (parsed && typeof parsed === 'object') {
          mediaBlobCache.set(key, parsed);
          return parsed;
        }
      } catch (e) {}
    }
  }
  const mode = getDbBackendMode();
  let remote = null;
  if (backendUsesFirebase(mode)) {
    remote = await fetchFirebaseDoc('gangaya_db', key, false).catch(() => null);
  }
  if (!remote && backendUsesSupabase(mode)) {
    remote = await fetchSupabase(key).catch(() => null);
  }
  if (remote && typeof remote === 'object') {
    mediaBlobCache.set(key, remote);
    if (getRedisCreds()) {
      redisRequest('/pipeline', [['SET', 'gf:db:media:' + key, JSON.stringify(remote), 'EX', '3600']], 1500).catch(() => {});
    }
    return remote;
  }
  return null;
}

function shouldUseStandaloneOtpStore() {
  return !isLocalTestEnv() && (isFirebaseConfigured() || Boolean(getRedisCreds()));
}

async function getOtpChallenge(kind, challengeId, dbArr) {
  const cid = String(challengeId || '').trim();
  if (!cid) return null;
  const docId = `otp_${sanitizeFirebaseKey(kind)}_${sanitizeFirebaseKey(cid)}`;
  const cached = ephemeralOtpCache.get(docId);
  if (cached && (!cached.exp || Date.now() <= Number(cached.exp))) return cached;
  if (getRedisCreds()) {
    const rr = await redisRequest(`/get/${encodeURIComponent('gf:otp:' + docId)}`, null, 1000).catch(() => null);
    if (rr && typeof rr.result === 'string' && rr.result.length > 2) {
      try {
        const parsed = JSON.parse(rr.result);
        if (parsed && typeof parsed === 'object') {
          ephemeralOtpCache.set(docId, parsed);
          return parsed;
        }
      } catch (e) {}
    }
  }
  if (!isLocalTestEnv() && isFirebaseConfigured()) {
    const fb = await fetchFirebaseDoc('gangaya_otps', docId, false).catch(() => null);
    if (fb && typeof fb === 'object' && fb.id) {
      ephemeralOtpCache.set(docId, fb);
      return fb;
    }
  }
  if (Array.isArray(dbArr)) {
    return dbArr.find((c) => c && c.id === cid) || null;
  }
  return null;
}

async function putOtpChallenge(kind, ch, dbArr) {
  if (!ch || !ch.id) return false;
  const docId = `otp_${sanitizeFirebaseKey(kind)}_${sanitizeFirebaseKey(ch.id)}`;
  ephemeralOtpCache.set(docId, ch);
  if (ephemeralOtpCache.size > 200) {
    const firstKey = ephemeralOtpCache.keys().next().value;
    if (firstKey) ephemeralOtpCache.delete(firstKey);
  }
  let storedOut = false;
  if (getRedisCreds()) {
    const ttlSec = Math.max(60, Math.ceil((Number(ch.exp || Date.now() + 600000) - Date.now()) / 1000) + 60);
    await redisRequest('/pipeline', [['SET', 'gf:otp:' + docId, JSON.stringify(ch), 'EX', String(ttlSec)]], 1200).catch(() => {});
    storedOut = true;
  }
  if (!isLocalTestEnv() && isFirebaseConfigured()) {
    const ok = await saveFirebaseDoc('gangaya_otps', docId, ch, new Date().toISOString()).catch(() => false);
    if (ok) storedOut = true;
  }
  if (!storedOut && Array.isArray(dbArr)) {
    const idx = dbArr.findIndex((c) => c && c.id === ch.id);
    if (idx >= 0) dbArr[idx] = ch;
    else dbArr.push(ch);
  }
  return storedOut;
}

async function deleteOtpChallenge(kind, challengeId, dbArr) {
  const cid = String(challengeId || '').trim();
  if (!cid) return;
  const docId = `otp_${sanitizeFirebaseKey(kind)}_${sanitizeFirebaseKey(cid)}`;
  ephemeralOtpCache.delete(docId);
  if (Array.isArray(dbArr)) {
    const idx = dbArr.findIndex((c) => c && c.id === cid);
    if (idx >= 0) dbArr.splice(idx, 1);
  }
  const tasks = [];
  if (getRedisCreds()) {
    tasks.push(redisRequest('/pipeline', [['DEL', 'gf:otp:' + docId]], 1000).catch(() => {}));
  }
  if (!isLocalTestEnv() && isFirebaseConfigured()) {
    tasks.push(deleteFirebaseDoc('gangaya_otps', docId).catch(() => {}));
  }
  if (tasks.length) await Promise.all(tasks);
}

async function checkOtpCooldownDistributed(key, windowMs, dbCooldowns) {
  const docId = `cd_${sanitizeFirebaseKey(key)}`;
  const now = Date.now();
  let lastTs = Number(ephemeralOtpCache.get(docId) || 0);
  if (!lastTs && getRedisCreds()) {
    const rr = await redisRequest(`/get/${encodeURIComponent('gf:otp:' + docId)}`, null, 800).catch(() => null);
    if (rr && rr.result) lastTs = Number(rr.result) || 0;
  }
  if (!lastTs && !isLocalTestEnv() && isFirebaseConfigured()) {
    const fb = await fetchFirebaseDoc('gangaya_otps', docId, false).catch(() => null);
    if (fb && fb.ts) lastTs = Number(fb.ts) || 0;
  }
  if (!lastTs && dbCooldowns && typeof dbCooldowns === 'object') {
    lastTs = Number(dbCooldowns[key] || 0);
  }
  const elapsed = now - lastTs;
  if (lastTs > 0 && elapsed < windowMs) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - elapsed) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

async function touchOtpCooldownDistributed(key, nowTs, dbCooldowns) {
  const ts = Number(nowTs || Date.now());
  const docId = `cd_${sanitizeFirebaseKey(key)}`;
  ephemeralOtpCache.set(docId, ts);
  if (dbCooldowns && typeof dbCooldowns === 'object') dbCooldowns[key] = ts;
  const tasks = [];
  if (getRedisCreds()) {
    tasks.push(redisRequest('/pipeline', [['SET', 'gf:otp:' + docId, String(ts), 'EX', '300']], 1000).catch(() => {}));
  }
  if (!isLocalTestEnv() && isFirebaseConfigured()) {
    tasks.push(saveFirebaseDoc('gangaya_otps', docId, { ts }, new Date(ts).toISOString()).catch(() => {}));
  }
  if (tasks.length) await Promise.all(tasks);
  return Boolean(tasks.length > 0);
}

function saveLocal(data, remoteUpdatedAt) {
  let wrote = false;
  try {
    const str = JSON.stringify(data, null, 2);
    if (isLocalTestEnv()) {
      try {
        fs.writeFileSync(TMP_TEST_DB_PATH, str, 'utf8');
        wrote = true;
      } catch (e) {}
      return wrote;
    }
    if (!process.env.VERCEL) {
      try {
        const dir = path.dirname(LOCAL_DB_PATH);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(LOCAL_DB_PATH, str, 'utf8');
        wrote = true;
      } catch (e) {}
    }
    try {
      fs.writeFileSync(TMP_DB_PATH, str, 'utf8');
      if (remoteUpdatedAt) {
        fs.writeFileSync(TMP_META_PATH, JSON.stringify({ updatedAt: String(remoteUpdatedAt), rev: Number(data._rev || 1) }), 'utf8');
      }
      wrote = true;
    } catch (e) {}
  } catch (e) {}
  return wrote;
}

function readLocalMeta() {
  try {
    if (cachedDbRemoteUpdatedAt) return cachedDbRemoteUpdatedAt;
    if (fs.existsSync(TMP_META_PATH)) {
      const m = JSON.parse(fs.readFileSync(TMP_META_PATH, 'utf8'));
      if (m && m.updatedAt) {
        cachedDbRemoteUpdatedAt = String(m.updatedAt);
        return cachedDbRemoteUpdatedAt;
      }
    }
  } catch (e) {}
  return '';
}

function readWarmSnapshot() {
  if (cachedDb) return cachedDb;
  try {
    if (fs.existsSync(TMP_DB_PATH)) {
      return ensureDefaults(JSON.parse(fs.readFileSync(TMP_DB_PATH, 'utf8')));
    }
  } catch (e) {}
  return null;
}

function dedupeApplications(list) {
  if (!Array.isArray(list)) return [];
  const byKey = new Map();
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    const ph = String(a.phone || '').trim();
    const key = ph || String(a.id || '');
    if (!key) continue;
    const prev = byKey.get(key);
    const curTs = Math.max(Number(a.updatedAt || 0), Number(a.ts || 0));
    const prevTs = prev ? Math.max(Number(prev.updatedAt || 0), Number(prev.ts || 0)) : -1;
    if (!prev || curTs >= prevTs) {
      byKey.set(key, prev ? Object.assign({}, prev, a, {
        email: a.email || prev.email || '',
        amt: Number(a.amt || 0) || Number(prev.amt || 0)
      }) : a);
    }
  }
  return [...byKey.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

function ensureDefaults(db) {
  const base = emptyDB();
  const out = Object.assign(base, db && typeof db === 'object' ? db : {});
  out.settings = Object.assign({}, base.settings, out.settings || {});
  if (!out.settings.adminEmail) out.settings.adminEmail = DEFAULT_ADMIN_EMAIL;
  if (!Array.isArray(out.settings.allowedAdminIps) || out.settings.allowedAdminIps.length === 0) {
    out.settings.allowedAdminIps = DEFAULT_ADMIN_IPS.slice();
  } else {
    out.settings.allowedAdminIps = [...new Set(out.settings.allowedAdminIps.map(normalizeIp).filter(Boolean))];
  }
  if (out.settings.adminIpLock === undefined) out.settings.adminIpLock = true;
  if (!Array.isArray(out.applications)) out.applications = [];
  else out.applications = dedupeApplications(out.applications);
  if (!Array.isArray(out.announcements)) out.announcements = [];
  if (!Array.isArray(out.customFields)) out.customFields = [];
  if (!Array.isArray(out.deposits)) out.deposits = [];
  if (!Array.isArray(out.depositProofs)) out.depositProofs = [];
  if (!Array.isArray(out.restructureReqs)) out.restructureReqs = [];
  if (!out.kycHistory || typeof out.kycHistory !== 'object' || Array.isArray(out.kycHistory)) out.kycHistory = {};
  if (!out.guarantorHistory || typeof out.guarantorHistory !== 'object' || Array.isArray(out.guarantorHistory)) out.guarantorHistory = {};
  if (!out.settings.lateFeeConfig || typeof out.settings.lateFeeConfig !== 'object') {
    out.settings.lateFeeConfig = { enabled: false, graceDays: 3, feePerWeekRs: 25, maxCapPct: 10 };
  }
  // Strictly strip any volatile demo sandbox items so demo receipts/entries NEVER lodge in persistent Admin DB
  const isDemoLeakItem = (x) => Boolean(x && (x.isDemo === true || x.isDemoAccount === true || String(x.mid || '').startsWith('demo_') || String(x.id || '').startsWith('DEMO-') || String(x.id || '').startsWith('demo_')));
  if (Array.isArray(out.members)) out.members = out.members.filter((m) => m && m.id !== 'demo_9000000001' && !isDemoLeakItem(m));
  if (Array.isArray(out.txns)) out.txns = out.txns.filter((t) => !isDemoLeakItem(t));
  if (Array.isArray(out.rcpts)) out.rcpts = out.rcpts.filter((r) => !isDemoLeakItem(r));
  if (Array.isArray(out.proofs)) out.proofs = out.proofs.filter((p) => !isDemoLeakItem(p));
  if (Array.isArray(out.reqs)) out.reqs = out.reqs.filter((r) => !isDemoLeakItem(r));
  if (Array.isArray(out.notifs)) out.notifs = out.notifs.filter((n) => !isDemoLeakItem(n));
  if (Array.isArray(out.bugs)) out.bugs = out.bugs.filter((b) => !isDemoLeakItem(b));
  if (Array.isArray(out.deposits)) out.deposits = out.deposits.filter((d) => !isDemoLeakItem(d));
  if (Array.isArray(out.depositProofs)) out.depositProofs = out.depositProofs.filter((dp) => !isDemoLeakItem(dp));
  if (Array.isArray(out.restructureReqs)) out.restructureReqs = out.restructureReqs.filter((rr) => !isDemoLeakItem(rr));
  if (out.kyc && out.kyc.demo_9000000001) delete out.kyc.demo_9000000001;
  if (out.chats && out.chats.demo_9000000001) delete out.chats.demo_9000000001;
  if (out.kycHistory && out.kycHistory.demo_9000000001) delete out.kycHistory.demo_9000000001;
  if (out.guarantorHistory && out.guarantorHistory.demo_9000000001) delete out.guarantorHistory.demo_9000000001;
  if (!Array.isArray(out.agentRuns)) out.agentRuns = [];
  else if (out.agentRuns.length > MAX_AGENT_RUNS) out.agentRuns = out.agentRuns.slice(-MAX_AGENT_RUNS);
  if (!Array.isArray(out.auditLogs)) out.auditLogs = [];
  else if (out.auditLogs.length > MAX_AUDIT_LOGS) out.auditLogs = out.auditLogs.slice(0, MAX_AUDIT_LOGS);
  if (!out.loginFails || typeof out.loginFails !== 'object') out.loginFails = {};
  else {
    const cutoffFail = Date.now() - 86400000;
    for (const fk of Object.keys(out.loginFails)) {
      const fv = out.loginFails[fk];
      if (!fv || (Number(fv.lastTs || fv.ts || 0) > 0 && Number(fv.lastTs || fv.ts || 0) < cutoffFail)) delete out.loginFails[fk];
    }
  }
  if (!Array.isArray(out.mailLogs)) out.mailLogs = [];
  else {
    out.mailLogs = out.mailLogs.slice(-MAX_MAIL_LOGS).map((ml) => {
      if (!ml || typeof ml !== 'object') return ml;
      const c = Object.assign({}, ml);
      if (c.html) delete c.html;
      if (typeof c.error === 'string' && c.error.length > 90) c.error = c.error.slice(0, 90);
      return c;
    });
  }
  if (!Array.isArray(out.notifs)) out.notifs = [];
  else {
    const cleanedNotifs = out.notifs.filter((n) => n && typeof n === 'object').map((n) => {
      const c = Object.assign({}, n);
      delete c._justViewed;
      return c;
    });
    if (cleanedNotifs.length > MAX_NOTIFS) {
      const unread = cleanedNotifs.filter((n) => !n.read);
      const readKeep = cleanedNotifs.filter((n) => n.read).slice(-Math.max(20, MAX_NOTIFS - unread.length));
      out.notifs = unread.concat(readKeep).slice(-MAX_NOTIFS);
    } else {
      out.notifs = cleanedNotifs;
    }
  }
  if (Array.isArray(out.ipRequests) && out.ipRequests.length > 10) {
    const pendIp = out.ipRequests.filter((r) => r && r.status === 'pending');
    const resolvedIp = out.ipRequests.filter((r) => r && r.status !== 'pending').slice(-5);
    out.ipRequests = pendIp.concat(resolvedIp);
  }
  if (Array.isArray(out.gatewayOrders) && out.gatewayOrders.length > MAX_GATEWAY_ORDERS) {
    const pendGw = out.gatewayOrders.filter((g) => g && (g.status === 'pending' || g.status === 'awaiting_admin'));
    const doneGw = out.gatewayOrders.filter((g) => g && g.status !== 'pending' && g.status !== 'awaiting_admin').slice(-MAX_GATEWAY_ORDERS);
    out.gatewayOrders = pendGw.concat(doneGw).slice(-MAX_GATEWAY_ORDERS);
  }
  const nowPrune = Date.now();
  if (!Array.isArray(out.usedActionNonces)) out.usedActionNonces = [];
  else {
    const dayAgo = nowPrune - 86400000;
    out.usedActionNonces = out.usedActionNonces.filter((x) => !x || typeof x !== 'object' || !x.ts || Number(x.ts) >= dayAgo).slice(-MAX_ACTION_NONCES);
  }
  if (!Array.isArray(out.revokedNonces)) out.revokedNonces = [];
  else if (out.revokedNonces.length > 50) out.revokedNonces = out.revokedNonces.slice(-50);
  out.backups = [];
  if (!Array.isArray(out.dpdpRequests)) out.dpdpRequests = [];
  if (!Array.isArray(out.pending2fa)) out.pending2fa = [];
  if (!out.otpCooldowns || typeof out.otpCooldowns !== 'object') out.otpCooldowns = {};
  else {
    for (const okKey of Object.keys(out.otpCooldowns)) {
      if (nowPrune - Number(out.otpCooldowns[okKey] || 0) > 86400000) delete out.otpCooldowns[okKey];
    }
  }
  if (out.sessionLastActive && typeof out.sessionLastActive === 'object') {
    for (const sk of Object.keys(out.sessionLastActive)) {
      if (nowPrune - Number(out.sessionLastActive[sk] || 0) > 30 * 86400000) {
        delete out.sessionLastActive[sk];
      }
    }
  }
  if (!Array.isArray(out.recentIdempotencyKeys)) out.recentIdempotencyKeys = [];
  else {
    out.recentIdempotencyKeys = out.recentIdempotencyKeys
      .filter((x) => x && (nowPrune - Number(x.ts || 0)) < 120000)
      .slice(0, MAX_IDEMPOTENCY_KEYS);
  }
  if (out.kycHistory && typeof out.kycHistory === 'object') {
    for (const mid of Object.keys(out.kycHistory)) {
      if (Array.isArray(out.kycHistory[mid])) {
        out.kycHistory[mid] = out.kycHistory[mid].slice(-10).map((hv) => {
          if (!hv || typeof hv !== 'object') return hv;
          const c = Object.assign({}, hv);
          delete c.photo; delete c.aadharPhoto; delete c.xeroxPhoto; delete c.digSign;
          return c;
        });
      }
    }
  }
  if (out.guarantorHistory && typeof out.guarantorHistory === 'object') {
    for (const mid of Object.keys(out.guarantorHistory)) {
      if (Array.isArray(out.guarantorHistory[mid])) {
        out.guarantorHistory[mid] = out.guarantorHistory[mid].slice(-25);
      }
    }
  }
  out._rev = Math.max(1, Number(out._rev || 1));
  return out;
}

function appendAuditLog(db, entry) {
  if (!db || typeof db !== 'object') return;
  db.auditLogs = Array.isArray(db.auditLogs) ? db.auditLogs : [];
  db.auditLogs.unshift({
    id: 'aud_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
    ts: Date.now(),
    ist: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
    actor: String((entry && entry.actor) || 'system').slice(0, 60),
    ip: String((entry && entry.ip) || '').slice(0, 64),
    action: String((entry && entry.action) || 'update').slice(0, 60),
    targetId: String((entry && entry.targetId) || '').slice(0, 60),
    details: String((entry && entry.details) || '').slice(0, 300)
  });
  db.auditLogs = db.auditLogs.slice(0, MAX_AUDIT_LOGS);
}

async function loadDb(opts) {
  if (isLocalTestEnv()) {
    if (cachedDb) return ensureDefaults(cachedDb);
    try {
      if (fs.existsSync(TMP_TEST_DB_PATH)) {
        cachedDb = ensureDefaults(JSON.parse(fs.readFileSync(TMP_TEST_DB_PATH, 'utf8')));
        cachedDbAt = Date.now();
        return cachedDb;
      }
    } catch (e) {}
    try {
      if (fs.existsSync(LOCAL_DB_PATH)) {
        cachedDb = ensureDefaults(JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8')));
        cachedDbAt = Date.now();
        saveLocal(cachedDb);
        return cachedDb;
      }
    } catch (e) {}
    cachedDb = emptyDB();
    cachedDbAt = Date.now();
    return cachedDb;
  }
  const bypassCache = Boolean(opts && opts.fresh);
  const now = Date.now();
  const l1Age = now - cachedDbAt;
  if (!bypassCache && cachedDb && l1Age < L1_CACHE_TTL_MS) {
    let l1Fresh = l1Age < 2500;
    if (!l1Fresh) {
      if (getRedisCreds()) {
        const rMeta = await fetchRedisDbMeta().catch(() => null);
        if (rMeta && Number(rMeta.rev || 0) === Number(cachedDb._rev || 1) && (!rMeta.updatedAt || !cachedDbRemoteUpdatedAt || rMeta.updatedAt === cachedDbRemoteUpdatedAt)) {
          l1Fresh = true;
        }
      } else if (getDbBackendMode() === 'firebase') {
        const fbMetaTs = await fetchFirebaseMeta('gangaya_db', 'main').catch(() => '');
        if (fbMetaTs && cachedDbRemoteUpdatedAt && fbMetaTs === cachedDbRemoteUpdatedAt) {
          l1Fresh = true;
        }
      }
    }
    if (l1Fresh) return ensureDefaults(cachedDb);
  }
  if (!bypassCache && inflightLoadPromise) {
    return inflightLoadPromise;
  }

  inflightLoadPromise = (async () => {
    try {
      const redisSnap = getRedisCreds() ? await fetchRedisDbCache() : null;
      if (!bypassCache && redisSnap && redisSnap.data && typeof redisSnap.data === 'object') {
        cachedDb = ensureDefaults(redisSnap.data);
        cachedDbAt = Date.now();
        if (redisSnap.updatedAt) cachedDbRemoteUpdatedAt = String(redisSnap.updatedAt);
        return cachedDb;
      }
      // Conditional egress shield: check tiny updated_at against warm RAM/tmp OR Redis snapshot before downloading full main row
      const mode = getDbBackendMode();
      const useFb = backendUsesFirebase(mode);
      const useSb = backendUsesSupabase(mode);
      const pref = getPreferredReadSource(mode);
      const localMetaTs = readLocalMeta() || (redisSnap && redisSnap.updatedAt ? String(redisSnap.updatedAt) : '');
      const warmSnap = localMetaTs ? (readWarmSnapshot() || (redisSnap && redisSnap.data)) : null;
      if (localMetaTs && warmSnap) {
        const remoteMetaTs = (pref === 'supabase' && useSb)
          ? ((await fetchSupabaseMeta('main')) || (useFb ? await fetchFirebaseMeta('gangaya_db', 'main') : ''))
          : useFb
            ? ((await fetchFirebaseMeta('gangaya_db', 'main')) || (useSb ? await fetchSupabaseMeta('main') : ''))
            : await fetchSupabaseMeta('main');
        if (remoteMetaTs && remoteMetaTs === localMetaTs) {
          cachedDb = ensureDefaults(warmSnap);
          cachedDbAt = Date.now();
          cachedDbRemoteUpdatedAt = String(localMetaTs);
          return cachedDb;
        }
      }
      let fetched = null;
      if (pref === 'supabase' && useSb) {
        fetched = await fetchSupabase('main', true).catch(() => null);
        if ((!fetched || !fetched.data) && useFb) {
          fetched = await fetchFirebaseDoc('gangaya_db', 'main', true).catch(() => null);
        }
      } else {
        if (useFb) fetched = await fetchFirebaseDoc('gangaya_db', 'main', true).catch(() => null);
        if ((!fetched || !fetched.data) && useSb) fetched = await fetchSupabase('main', true).catch(() => null);
      }
      const cloudDb = fetched && fetched.data ? fetched.data : null;
      if (cloudDb && typeof cloudDb === 'object') {
        cachedDb = ensureDefaults(cloudDb);
        cachedDbAt = Date.now();
        if (fetched.updatedAt) cachedDbRemoteUpdatedAt = String(fetched.updatedAt);
        saveLocal(cachedDb, cachedDbRemoteUpdatedAt);
        writeRedisDbCache(cachedDb, cachedDbRemoteUpdatedAt).catch(() => {});
        return cachedDb;
      }
    } catch (e) {}

    if (cachedDb) return ensureDefaults(cachedDb);

    try {
      if (fs.existsSync(TMP_DB_PATH)) {
        const data = fs.readFileSync(TMP_DB_PATH, 'utf8');
        cachedDb = ensureDefaults(JSON.parse(data));
        cachedDbAt = Date.now();
        return cachedDb;
      }
    } catch (e) {}

    try {
      if (fs.existsSync(LOCAL_DB_PATH)) {
        const data = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
        // Never poison warm L1 cache TTL on cloud fallback failure
        cachedDbAt = 0;
        return ensureDefaults(JSON.parse(data));
      }
    } catch (e) {}

    cachedDbAt = 0;
    return emptyDB();
  })();

  try {
    return await inflightLoadPromise;
  } finally {
    inflightLoadPromise = null;
  }
}

async function saveDb(data) {
  const normalized = ensureDefaults(data);
  normalized._rev = Math.max(Number(normalized._rev || 1), Number((cachedDb && cachedDb._rev) || 1)) + 1;
  normalized.updatedAt = Date.now();
  const { mainData, mediaOps } = extractMediaOpsForMain(normalized);
  cachedDb = mainData;
  cachedDbAt = Date.now();
  if (isLocalTestEnv()) {
    const localTestOk = saveLocal(mainData);
    return { ok: Boolean(localTestOk), cloud: false, local: Boolean(localTestOk), _rev: mainData._rev, compactedBytes: JSON.stringify(mainData).length };
  }
  const mode = getDbBackendMode();
  const useFb = backendUsesFirebase(mode);
  const useSb = backendUsesSupabase(mode);
  const prevMs = cachedDbRemoteUpdatedAt ? Date.parse(cachedDbRemoteUpdatedAt) : 0;
  const writeIso = new Date(Math.max(Date.now(), Number.isFinite(prevMs) ? (prevMs + 1) : 0)).toISOString();
  const localOk = saveLocal(mainData, writeIso);

  const fbMediaWrites = useFb ? mediaOps.map((op) => saveFirebaseDoc('gangaya_db', op.key, op.data, writeIso).catch(() => false)) : [];
  // In 'both' mode (from Jan 15 onwards), store heavy KYC/proof media & OTPs on Firebase while mirroring lean main ledger to both DBs
  const sbMediaWrites = (useSb && mode !== 'both') ? mediaOps.map((op) => saveSupabase(op.data, op.key, writeIso).catch(() => false)) : [];

  const [fbMainFirst, sbMainFirst, _fbMetaOk, redisOk] = await Promise.all([
    useFb ? saveFirebaseDoc('gangaya_db', 'main', mainData, writeIso).catch(() => false) : Promise.resolve(false),
    useSb ? saveSupabase(mainData, 'main', writeIso).catch(() => false) : Promise.resolve(false),
    useFb ? saveFirebaseDoc('gangaya_db', 'main_meta', { rev: mainData._rev, updatedAt: writeIso }, writeIso).catch(() => false) : Promise.resolve(false),
    writeRedisDbCache(mainData, writeIso).catch(() => false),
    ...fbMediaWrites,
    ...sbMediaWrites
  ]);
  if (getRedisCreds() && !redisOk) {
    await invalidateRedisDbCache().catch(() => false);
  }

  let fbOk = fbMainFirst;
  let sbOk = sbMainFirst;
  if (useFb && !fbOk) fbOk = await saveFirebaseDoc('gangaya_db', 'main', mainData, writeIso).catch(() => false);
  if (useSb && !sbOk && !fbOk) sbOk = await saveSupabase(mainData, 'main', writeIso).catch(() => false);

  const cloudOk = Boolean(fbOk || sbOk);
  if (cloudOk) {
    cachedDbRemoteUpdatedAt = writeIso;
    saveLocal(mainData, writeIso);
  }
  return {
    ok: Boolean(cloudOk || (localOk && !process.env.VERCEL)),
    cloud: cloudOk,
    firebase: Boolean(fbOk),
    supabase: Boolean(sbOk),
    backend: mode,
    local: Boolean(localOk),
    _rev: mainData._rev,
    compactedBytes: JSON.stringify(mainData).length
  };
}

async function loadDbMeta() {
  if (isLocalTestEnv()) {
    const db = await loadDb();
    return { rev: Number((db && db._rev) || 1), updatedAt: '' };
  }
  if (cachedDb && (Date.now() - cachedDbAt) < L1_CACHE_TTL_MS) {
    return { rev: Number(cachedDb._rev || 1), updatedAt: cachedDbRemoteUpdatedAt || '' };
  }
  if (getRedisCreds()) {
    const rMeta = await redisRequest('/get/gf%3Adb%3Ameta%3Av1', null, 1000).catch(() => null);
    if (rMeta && typeof rMeta.result === 'string' && rMeta.result.length > 2) {
      try {
        const pm = JSON.parse(rMeta.result);
        if (pm && pm.rev) return { rev: Number(pm.rev), updatedAt: String(pm.updatedAt || '') };
      } catch (e) {}
    }
  }
  const mode = getDbBackendMode();
  const pref = getPreferredReadSource(mode);
  if (backendUsesFirebase(mode) && (pref === 'firebase' || mode === 'firebase')) {
    const tinyMeta = await fetchFirebaseDoc('gangaya_db', 'main_meta', false).catch(() => null);
    if (tinyMeta && tinyMeta.rev) {
      return { rev: Math.max(1, Number(tinyMeta.rev)), updatedAt: String(tinyMeta.updatedAt || '') };
    }
    const fbUpdated = await fetchFirebaseMeta('gangaya_db', 'main').catch(() => '');
    if (fbUpdated) {
      return { rev: Number((cachedDb && cachedDb._rev) || 1), updatedAt: fbUpdated };
    }
    if (mode === 'firebase') {
      return { rev: Number((cachedDb && cachedDb._rev) || 1), updatedAt: '' };
    }
  }
  return new Promise((resolve) => {
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?id=eq.main&select=updated_at,rev:data-%3E%3E_rev`;
    const req = https.get(url, {
      agent: supabaseKeepAliveAgent,
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Accept-Encoding': 'gzip, deflate'
      },
      timeout: 4500
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const rows = JSON.parse(decodeCompressedBody(res.headers, chunks));
            if (Array.isArray(rows) && rows.length > 0) {
              const revNum = Math.max(1, Number(rows[0].rev || (cachedDb && cachedDb._rev) || 1));
              return resolve({ rev: revNum, updatedAt: String(rows[0].updated_at || '') });
            }
          }
        } catch (e) {}
        resolve({ rev: Number((cachedDb && cachedDb._rev) || 1), updatedAt: '' });
      });
    });
    req.on('error', () => resolve({ rev: Number((cachedDb && cachedDb._rev) || 1), updatedAt: '' }));
    req.on('timeout', () => { req.destroy(); resolve({ rev: Number((cachedDb && cachedDb._rev) || 1), updatedAt: '' }); });
  });
}

module.exports = {
  SUPABASE_URL,
  SUPABASE_KEY,
  DEFAULT_ADMIN_EMAIL,
  DEFAULT_ADMIN_IPS,
  normalizeIp,
  isLocalhostIp,
  clientIpOf,
  emptyDB,
  dedupeApplications,
  appendAuditLog,
  reqMeta,
  getDualTransitionDate,
  getDbBackendMode,
  backendUsesFirebase,
  backendUsesSupabase,
  getPreferredReadSource,
  getRedisCreds,
  redisRequest,
  loadDb,
  loadDbMeta,
  saveDb,
  ensureDefaults,
  loadMediaBlob,
  shouldUseStandaloneOtpStore,
  getOtpChallenge,
  putOtpChallenge,
  deleteOtpChallenge,
  checkOtpCooldownDistributed,
  touchOtpCooldownDistributed
};
