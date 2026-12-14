// One-Command Migration: Copies ALL gangaya_db rows (main + KYC/proof media blobs) from Supabase -> Firebase
const https = require('https');
const { SUPABASE_URL, SUPABASE_KEY } = require('../lib/store');
const { isFirebaseConfigured, getFirebaseConfig, saveFirebaseDoc, fetchFirebaseDoc } = require('../lib/firebaseStore');

function fetchAllSupabaseRows() {
  return new Promise((resolve, reject) => {
    const url = `${SUPABASE_URL}/rest/v1/gangaya_db?select=id,updated_at,data`;
    const req = https.get(url, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`
      },
      timeout: 20000
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`Supabase HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
        }
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Supabase fetch timed out')); });
  });
}

async function run() {
  if (!isFirebaseConfigured()) {
    console.error('[ERR] Firebase credentials not configured. Set FIREBASE_DATABASE_URL (+ FIREBASE_DATABASE_SECRET or FIREBASE_SERVICE_ACCOUNT_JSON) or Firestore FIREBASE_SERVICE_ACCOUNT_JSON.');
    process.exit(1);
  }
  const cfg = getFirebaseConfig();
  console.log(`[MIGRATE] Target Firebase backend: kind=${cfg.kind}, project=${cfg.projectId || '(rtdb)'}`);

  const rows = await fetchAllSupabaseRows();
  console.log(`[MIGRATE] Fetched ${rows.length} row(s) from Supabase gangaya_db.`);

  let okCount = 0;
  for (const r of rows) {
    if (!r || !r.id || !r.data) continue;
    const ok = await saveFirebaseDoc('gangaya_db', r.id, r.data, r.updated_at || new Date().toISOString());
    if (!ok) {
      throw new Error(`Failed migrating row id=${r.id} to Firebase`);
    }
    okCount += 1;
    console.log(`  ✓ Migrated ${r.id} (${Buffer.byteLength(JSON.stringify(r.data))} bytes)`);
  }

  const verifyMain = await fetchFirebaseDoc('gangaya_db', 'main', true);
  if (!verifyMain || !verifyMain.data || !Array.isArray(verifyMain.data.members)) {
    throw new Error('Verification read-back of Firebase main document failed!');
  }
  const d = verifyMain.data;
  console.log(`[MIGRATE_OK] Migrated ${okCount}/${rows.length} rows -> Firebase. Members=${d.members.length}, KYC keys=${Object.keys(d.kyc || {}).join(',')}, Deposits=${(d.deposits || []).length}, Receipts=${(d.rcpts || []).length}, Rev=${d._rev}`);
}

run().catch((err) => {
  console.error('[MIGRATE_FAIL]', err && err.message ? err.message : err);
  process.exit(1);
});
