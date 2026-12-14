// Zero-Dependency Firebase Storage Adapter (Realtime Database + Cloud Firestore REST)
const crypto = require('crypto');
const https = require('https');
const zlib = require('zlib');

function decodeCompressedBody(headers, chunks) {
  const buf = Buffer.concat(Array.isArray(chunks) ? chunks : [Buffer.from(String(chunks || ''))]);
  const enc = String((headers && headers['content-encoding']) || '').toLowerCase();
  try {
    if (enc.includes('gzip')) return zlib.gunzipSync(buf).toString('utf8');
    if (enc.includes('deflate')) return zlib.inflateSync(buf).toString('utf8');
    if (enc.includes('br') && typeof zlib.brotliDecompressSync === 'function') {
      return zlib.brotliDecompressSync(buf).toString('utf8');
    }
  } catch (e) {}
  return buf.toString('utf8');
}

const firebaseAgent = new https.Agent({ keepAlive: true, maxSockets: 12, timeout: 15000 });
let cachedOAuthToken = { token: '', expMs: 0, cacheKey: '' };

function sanitizeFirebaseKey(raw) {
  return String(raw || '').trim().replace(/[.#$\[\]\/\\?&=]/g, '_').slice(0, 128);
}

function parseServiceAccountFromEnv() {
  const rawJson = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (rawJson) {
    try {
      const jsonText = rawJson.startsWith('{') ? rawJson : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText);
      if (parsed && parsed.client_email && parsed.private_key && parsed.project_id) {
        return {
          projectId: String(parsed.project_id).trim(),
          clientEmail: String(parsed.client_email).trim(),
          privateKey: String(parsed.private_key).replace(/\\n/g, '\n')
        };
      }
    } catch (e) {}
  }
  const projectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }
  return null;
}

function getFirebaseConfig() {
  const databaseUrl = String(process.env.FIREBASE_DATABASE_URL || '').trim().replace(/\/+$/, '');
  const databaseSecret = String(process.env.FIREBASE_DATABASE_SECRET || '').trim();
  const sa = parseServiceAccountFromEnv();
  const projectId = (sa && sa.projectId) || String(process.env.FIREBASE_PROJECT_ID || '').trim();
  const forceFirestore = String(process.env.FIREBASE_STORAGE_KIND || '').trim().toLowerCase() === 'firestore';

  let kind = 'none';
  if (!forceFirestore && databaseUrl && (databaseSecret || sa)) {
    kind = 'rtdb';
  } else if (sa && projectId) {
    kind = 'firestore';
  } else if (databaseUrl) {
    kind = 'rtdb';
  }
  return { kind, databaseUrl, databaseSecret, projectId, sa };
}

function isFirebaseConfigured() {
  return getFirebaseConfig().kind !== 'none';
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function httpsJsonRequest(urlStr, opts) {
  const method = (opts && opts.method) || 'GET';
  const headers = Object.assign({ 'Accept-Encoding': 'gzip, deflate' }, (opts && opts.headers) || {});
  const bodyStr = opts && opts.body !== undefined
    ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body))
    : null;
  if (bodyStr !== null) {
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(bodyStr);
  }
  const timeoutMs = Number((opts && opts.timeoutMs) || 8000);
  return new Promise((resolve) => {
    try {
      const parsed = new URL(urlStr);
      const req = https.request({
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method,
        agent: firebaseAgent,
        headers,
        timeout: timeoutMs
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const out = decodeCompressedBody(res.headers, chunks);
          let json = null;
          try { if (out) json = JSON.parse(out); } catch (e) {}
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: json, raw: out });
        });
      });
      req.on('error', () => resolve({ ok: false, status: 0, data: null, raw: '' }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, data: null, raw: '' }); });
      if (bodyStr !== null) req.write(bodyStr);
      req.end();
    } catch (e) {
      resolve({ ok: false, status: 0, data: null, raw: '' });
    }
  });
}

async function getGoogleAccessToken(sa) {
  if (!sa || !sa.clientEmail || !sa.privateKey) return '';
  const now = Date.now();
  const cKey = `${sa.projectId}:${sa.clientEmail}`;
  if (cachedOAuthToken.token && cachedOAuthToken.cacheKey === cKey && now < cachedOAuthToken.expMs - 120000) {
    return cachedOAuthToken.token;
  }
  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.clientEmail,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
    aud: 'https://oauth2.googleapis.com/token',
    exp,
    iat
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  signer.end();
  const sig = b64url(signer.sign(sa.privateKey));
  const assertion = `${header}.${claim}.${sig}`;
  const form = `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`;
  const res = await httpsJsonRequest('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    timeoutMs: 8000
  });
  if (res.ok && res.data && res.data.access_token) {
    const ttl = Math.max(600, Number(res.data.expires_in || 3600)) * 1000;
    cachedOAuthToken = { token: String(res.data.access_token), expMs: now + ttl, cacheKey: cKey };
    return cachedOAuthToken.token;
  }
  return '';
}

function encodeFirestoreEnvelope(data, updatedAtIso) {
  return {
    fields: {
      payload: { stringValue: JSON.stringify(data || {}) },
      updated_at: { stringValue: String(updatedAtIso || new Date().toISOString()) },
      rev: { integerValue: String(Math.max(1, Number((data && data._rev) || 1))) }
    }
  };
}

function decodeFirestoreEnvelope(doc) {
  if (!doc || !doc.fields) return null;
  const f = doc.fields;
  const payloadStr = f.payload && typeof f.payload.stringValue === 'string' ? f.payload.stringValue : '';
  const updatedAt = (f.updated_at && typeof f.updated_at.stringValue === 'string' ? f.updated_at.stringValue : '') || String(doc.updateTime || '');
  if (!payloadStr) return null;
  try {
    return { data: JSON.parse(payloadStr), updatedAt };
  } catch (e) {
    return null;
  }
}

async function rtdbAuthQuery(cfg) {
  if (cfg.databaseSecret) return `auth=${encodeURIComponent(cfg.databaseSecret)}`;
  if (cfg.sa) {
    const tok = await getGoogleAccessToken(cfg.sa);
    if (tok) return `access_token=${encodeURIComponent(tok)}`;
  }
  return '';
}

async function fetchFirebaseDoc(collection, docId, withMeta) {
  const cfg = getFirebaseConfig();
  if (cfg.kind === 'none') return null;
  const col = sanitizeFirebaseKey(collection || 'gangaya_db');
  const id = sanitizeFirebaseKey(docId || 'main');

  if (cfg.kind === 'rtdb') {
    const qAuth = await rtdbAuthQuery(cfg);
    const url = `${cfg.databaseUrl}/${encodeURIComponent(col)}/${encodeURIComponent(id)}.json${qAuth ? '?' + qAuth : ''}`;
    const res = await httpsJsonRequest(url, { timeoutMs: 8000 });
    if (!res.ok || !res.data || typeof res.data !== 'object') return null;
    const envelope = res.data;
    const actual = (envelope.data && typeof envelope.data === 'object') ? envelope.data : envelope;
    const updatedAt = String(envelope.updated_at || '');
    return withMeta ? { data: actual, updatedAt } : actual;
  }

  const tok = await getGoogleAccessToken(cfg.sa);
  if (!tok) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${encodeURIComponent(col)}/${encodeURIComponent(id)}`;
  const res = await httpsJsonRequest(url, { headers: { Authorization: `Bearer ${tok}` }, timeoutMs: 8000 });
  if (!res.ok || !res.data) return null;
  const decoded = decodeFirestoreEnvelope(res.data);
  if (!decoded) return null;
  return withMeta ? decoded : decoded.data;
}

async function fetchFirebaseMeta(collection, docId) {
  const cfg = getFirebaseConfig();
  if (cfg.kind === 'none') return '';
  const col = sanitizeFirebaseKey(collection || 'gangaya_db');
  const id = sanitizeFirebaseKey(docId || 'main');

  if (cfg.kind === 'rtdb') {
    const qAuth = await rtdbAuthQuery(cfg);
    const url = `${cfg.databaseUrl}/${encodeURIComponent(col)}/${encodeURIComponent(id)}/updated_at.json${qAuth ? '?' + qAuth : ''}`;
    const res = await httpsJsonRequest(url, { timeoutMs: 3500 });
    return (res.ok && typeof res.data === 'string') ? res.data : '';
  }

  const tok = await getGoogleAccessToken(cfg.sa);
  if (!tok) return '';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${encodeURIComponent(col)}/${encodeURIComponent(id)}?mask.fieldPaths=updated_at`;
  const res = await httpsJsonRequest(url, { headers: { Authorization: `Bearer ${tok}` }, timeoutMs: 3500 });
  const ua = res.ok && res.data && res.data.fields && res.data.fields.updated_at && res.data.fields.updated_at.stringValue;
  return ua ? String(ua) : '';
}

async function saveFirebaseDoc(collection, docId, payloadData, explicitIsoTs) {
  const cfg = getFirebaseConfig();
  if (cfg.kind === 'none') return false;
  const col = sanitizeFirebaseKey(collection || 'gangaya_db');
  const id = sanitizeFirebaseKey(docId || 'main');
  const updatedIso = String(explicitIsoTs || new Date().toISOString());

  if (cfg.kind === 'rtdb') {
    const qAuth = await rtdbAuthQuery(cfg);
    const url = `${cfg.databaseUrl}/${encodeURIComponent(col)}/${encodeURIComponent(id)}.json${qAuth ? '?' + qAuth : ''}`;
    const res = await httpsJsonRequest(url, {
      method: 'PUT',
      body: { id, data: payloadData, updated_at: updatedIso },
      timeoutMs: 12000
    });
    return Boolean(res.ok);
  }

  const tok = await getGoogleAccessToken(cfg.sa);
  if (!tok) return false;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${encodeURIComponent(col)}/${encodeURIComponent(id)}`;
  const res = await httpsJsonRequest(url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${tok}` },
    body: encodeFirestoreEnvelope(payloadData, updatedIso),
    timeoutMs: 12000
  });
  return Boolean(res.ok);
}

async function deleteFirebaseDoc(collection, docId) {
  const cfg = getFirebaseConfig();
  if (cfg.kind === 'none') return false;
  const col = sanitizeFirebaseKey(collection || 'gangaya_db');
  const id = sanitizeFirebaseKey(docId || 'main');

  if (cfg.kind === 'rtdb') {
    const qAuth = await rtdbAuthQuery(cfg);
    const url = `${cfg.databaseUrl}/${encodeURIComponent(col)}/${encodeURIComponent(id)}.json${qAuth ? '?' + qAuth : ''}`;
    const res = await httpsJsonRequest(url, { method: 'DELETE', timeoutMs: 5000 });
    return Boolean(res.ok);
  }

  const tok = await getGoogleAccessToken(cfg.sa);
  if (!tok) return false;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${encodeURIComponent(col)}/${encodeURIComponent(id)}`;
  const res = await httpsJsonRequest(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${tok}` },
    timeoutMs: 5000
  });
  return Boolean(res.ok || res.status === 404);
}

module.exports = {
  decodeCompressedBody,
  sanitizeFirebaseKey,
  getFirebaseConfig,
  isFirebaseConfigured,
  encodeFirestoreEnvelope,
  decodeFirestoreEnvelope,
  fetchFirebaseDoc,
  fetchFirebaseMeta,
  saveFirebaseDoc,
  deleteFirebaseDoc
};
