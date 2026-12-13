// Automated Daily Checksummed Database Backup & Tested Restore Verification Endpoint
const crypto = require('crypto');
const { loadDb, saveDb, appendAuditLog, clientIpOf } = require('../lib/store');
const { safeEqual, parseJsonBody, setApiHeaders, istDate } = require('../lib/security');
const { isAdminOnlySession, isAuthorizedCron } = require('../lib/session');
const { captureException } = require('../lib/monitor');

function buildSnapshotEnvelope(db) {
  const cleanData = Object.assign({}, db);
  delete cleanData.backups; // Do not nest backup history recursively
  const jsonStr = JSON.stringify(cleanData);
  const sha256 = crypto.createHash('sha256').update(jsonStr, 'utf8').digest('hex');
  return {
    id: 'bk_' + istDate() + '_' + crypto.randomBytes(3).toString('hex'),
    dayKey: istDate(),
    ts: Date.now(),
    sha256,
    bytes: Buffer.byteLength(jsonStr, 'utf8'),
    counts: {
      villages: (db.villages || []).length,
      members: (db.members || []).length,
      txns: (db.txns || []).length,
      rcpts: (db.rcpts || []).length,
      proofs: (db.proofs || []).length,
      applications: (db.applications || []).length
    },
    snapshotJson: jsonStr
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
      return res.status(403).json({ ok: false, error: 'Unauthorized: Admin credentials or Cron required' });
    }

    if (req.method === 'GET') {
      const q = req.query || {};
      const list = Array.isArray(db.backups) ? db.backups : [];
      if (q.downloadId) {
        const found = list.find((b) => b && b.id === String(q.downloadId));
        if (!found || !found.snapshotJson) {
          return res.status(404).json({ ok: false, error: 'Backup snapshot not found' });
        }
        return res.status(200).json({ ok: true, backup: found });
      }
      return res.status(200).json({
        ok: true,
        backups: list.map(({ id, dayKey, ts, sha256, bytes, counts }) => ({ id, dayKey, ts, sha256, bytes, counts }))
      });
    }

    const action = String(body.action || 'create_backup');
    if (action === 'restore_verify') {
      const targetId = String(body.backupId || '');
      const list = Array.isArray(db.backups) ? db.backups : [];
      const bk = targetId ? list.find((b) => b && b.id === targetId) : list[0];
      if (!bk || !bk.snapshotJson) {
        return res.status(404).json({ ok: false, error: 'No stored backup snapshot available to verify' });
      }
      const actualHash = crypto.createHash('sha256').update(String(bk.snapshotJson), 'utf8').digest('hex');
      const parsedSnap = JSON.parse(bk.snapshotJson);
      const valid = safeEqual(actualHash, bk.sha256) && Array.isArray(parsedSnap.members) && Array.isArray(parsedSnap.txns);
      return res.status(200).json({
        ok: valid,
        verified: valid,
        backupId: bk.id,
        dayKey: bk.dayKey,
        sha256Match: safeEqual(actualHash, bk.sha256),
        counts: bk.counts
      });
    }

    const snap = buildSnapshotEnvelope(db);
    if (!isAdmin && isCron && Number(db._rev || 1) === Number(db.lastBackupRev || 0)) {
      return res.status(200).json({
        ok: true,
        skippedUnchanged: true,
        backupId: snap.id,
        dayKey: snap.dayKey,
        sha256: snap.sha256,
        bytes: snap.bytes,
        counts: snap.counts
      });
    }
    db.lastBackupRev = Number(db._rev || 1) + 1;
    appendAuditLog(db, {
      actor: isCron ? 'daily_cron' : 'Admin',
      ip: clientIpOf(req),
      action: 'backup_created',
      targetId: snap.id,
      details: `sha256=${snap.sha256.slice(0, 12)} bytes=${snap.bytes}`
    });
    await saveDb(db);

    return res.status(200).json({
      ok: true,
      backupId: snap.id,
      dayKey: snap.dayKey,
      sha256: snap.sha256,
      bytes: snap.bytes,
      counts: snap.counts
    });
  } catch (err) {
    await captureException(err, { route: '/api/backup', ip: clientIpOf(req) });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
