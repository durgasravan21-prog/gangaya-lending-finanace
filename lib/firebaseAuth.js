const https = require('https');
const { getFirebaseConfig } = require('./firebaseStore');

function getFirebaseWebConfig() {
  const apiKey = String(process.env.FIREBASE_WEB_API_KEY || '').trim();
  if (!apiKey) return null;
  const cfg = getFirebaseConfig();
  const projectId = String(process.env.FIREBASE_PROJECT_ID || cfg.projectId || 'gangaya-finance-lending').trim();
  const authDomain = String(process.env.FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`).trim();
  const appId = String(process.env.FIREBASE_WEB_APP_ID || '').trim();
  const messagingSenderId = String(process.env.FIREBASE_MESSAGING_SENDER_ID || '').trim();
  const storageBucket = String(process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`).trim();
  const out = { apiKey, authDomain, projectId };
  if (appId) out.appId = appId;
  if (messagingSenderId) out.messagingSenderId = messagingSenderId;
  if (storageBucket) out.storageBucket = storageBucket;
  if (cfg.databaseUrl) out.databaseURL = cfg.databaseUrl;
  return out;
}

function readJwtAudience(idToken) {
  try {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) return '';
    const pad = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(pad, 'base64').toString('utf8');
    const claims = JSON.parse(json);
    return claims && claims.aud ? String(claims.aud) : '';
  } catch (e) {
    return '';
  }
}

function verifyFirebaseIdToken(idToken) {
  const tok = String(idToken || '').trim();
  if (!tok || tok.length < 20 || tok.length > 8192) {
    return Promise.resolve({ ok: false, error: 'Invalid Firebase authentication token' });
  }
  const cfg = getFirebaseWebConfig();
  if (!cfg || !cfg.apiKey) {
    return Promise.resolve({ ok: false, error: 'Firebase Web configuration is not set on server' });
  }
  const aud = readJwtAudience(tok);
  if (aud && aud !== cfg.projectId) {
    return Promise.resolve({ ok: false, error: 'Firebase token belongs to a different project' });
  }

  if (!process.env.VERCEL && process.env.GF_LOCAL_TEST === '1' && typeof global.__gfMockFirebaseIdLookup === 'function') {
    return Promise.resolve(global.__gfMockFirebaseIdLookup(cfg.apiKey, tok, cfg));
  }

  return new Promise((resolve) => {
    const bodyStr = JSON.stringify({ idToken: tok });
    const req = https.request({
      hostname: 'identitytoolkit.googleapis.com',
      path: `/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr)
      },
      timeout: 8000
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw || '{}');
          const u = Array.isArray(parsed.users) ? parsed.users[0] : null;
          if (res.statusCode >= 200 && res.statusCode < 300 && u && u.localId) {
            const providers = Array.isArray(u.providerUserInfo)
              ? u.providerUserInfo.map((p) => String((p && p.providerId) || '')).filter(Boolean)
              : [];
            return resolve({
              ok: true,
              uid: String(u.localId),
              email: String(u.email || '').trim().toLowerCase(),
              emailVerified: Boolean(u.emailVerified),
              displayName: String(u.displayName || ''),
              providers
            });
          }
          return resolve({
            ok: false,
            error: (parsed && parsed.error && parsed.error.message) || 'Firebase session token is invalid or expired'
          });
        } catch (e) {
          return resolve({ ok: false, error: 'Invalid response from Firebase Authentication' });
        }
      });
    });
    req.on('error', () => resolve({ ok: false, error: 'Could not reach Firebase Authentication service' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Firebase Authentication verification timed out' });
    });
    req.write(bodyStr);
    req.end();
  });
}

module.exports = {
  getFirebaseWebConfig,
  verifyFirebaseIdToken
};
