// Shared Persistent Cloud Database Layer (Supabase + Local Fallback)
const fs = require('fs');
const path = require('path');
const https = require('https');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://digmxlceoejepixflqnh.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpZ214bGNlb2VqZXBpeGZscW5oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzNDAyNTMsImV4cCI6MjEwNjkxNjI1M30.LK3l8h7EnWcsKTzEJrRC-r7z9GY2UKThUQ8bmmCXwkk';
const DEFAULT_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'durgasravan21@gmail.com').trim();
const DEFAULT_ADMIN_IPS = ['117.251.86.156', '128.185.168.211'];

const LOCAL_DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const TMP_DB_PATH = path.join('/tmp', 'gangaya_db.json');

let cachedDb = null;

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
    pnotes: [],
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
      collectorPassHash: '',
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
  return n === '127.0.0.1' || n === '::1' || n === 'localhost' || n === '';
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

function fetchSupabase() {
  return new Promise((resolve) => {
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?id=eq.main&select=*`;
    const req = https.get(url, {
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`
      },
      timeout: 4500
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const rows = JSON.parse(data);
            if (Array.isArray(rows) && rows.length > 0 && rows[0].data) {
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
}

function saveSupabase(payloadData) {
  return new Promise((resolve) => {
    const postBody = JSON.stringify({
      id: 'main',
      data: payloadData,
      updated_at: new Date().toISOString()
    });
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?on_conflict=id`;
    const parsed = new URL(url);
    const req = https.request({
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=representation',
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

function saveLocal(data) {
  let wrote = false;
  try {
    const str = JSON.stringify(data, null, 2);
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
      wrote = true;
    } catch (e) {}
  } catch (e) {}
  return wrote;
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
  if (!Array.isArray(out.agentRuns)) out.agentRuns = [];
  if (!Array.isArray(out.auditLogs)) out.auditLogs = [];
  if (!out.loginFails || typeof out.loginFails !== 'object') out.loginFails = {};
  if (!Array.isArray(out.mailLogs)) out.mailLogs = [];
  if (!Array.isArray(out.usedActionNonces)) out.usedActionNonces = [];
  if (!Array.isArray(out.revokedNonces)) out.revokedNonces = [];
  if (!Array.isArray(out.backups)) out.backups = [];
  if (!Array.isArray(out.dpdpRequests)) out.dpdpRequests = [];
  if (!Array.isArray(out.pending2fa)) out.pending2fa = [];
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
  db.auditLogs = db.auditLogs.slice(0, 500);
}

async function loadDb() {
  try {
    const cloudDb = await fetchSupabase();
    if (cloudDb && typeof cloudDb === 'object') {
      cachedDb = ensureDefaults(cloudDb);
      saveLocal(cachedDb);
      return cachedDb;
    }
  } catch (e) {}

  if (cachedDb) return ensureDefaults(cachedDb);

  try {
    if (fs.existsSync(TMP_DB_PATH)) {
      const data = fs.readFileSync(TMP_DB_PATH, 'utf8');
      cachedDb = ensureDefaults(JSON.parse(data));
      return cachedDb;
    }
  } catch (e) {}

  try {
    if (fs.existsSync(LOCAL_DB_PATH)) {
      const data = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
      cachedDb = ensureDefaults(JSON.parse(data));
      return cachedDb;
    }
  } catch (e) {}

  cachedDb = emptyDB();
  return cachedDb;
}

async function saveDb(data) {
  const normalized = ensureDefaults(data);
  normalized._rev = Math.max(Number(normalized._rev || 1), Number((cachedDb && cachedDb._rev) || 1)) + 1;
  normalized.updatedAt = Date.now();
  cachedDb = normalized;
  const localOk = saveLocal(normalized);
  let cloudOk = await saveSupabase(normalized);
  if (!cloudOk && (process.env.VERCEL || SUPABASE_KEY)) {
    cloudOk = await saveSupabase(normalized);
  }
  return { ok: Boolean(cloudOk || (localOk && !process.env.VERCEL)), cloud: Boolean(cloudOk), local: Boolean(localOk), _rev: normalized._rev };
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
  loadDb,
  saveDb
};
