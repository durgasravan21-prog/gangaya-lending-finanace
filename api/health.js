// Public Lightweight Health & Uptime Endpoint (Zero PII)
const { loadDb } = require('../lib/store');
const { setApiHeaders } = require('../lib/security');
const { isMailConfigured } = require('../lib/mailer');
const { getRecentMonitorErrors, captureException } = require('../lib/monitor');

module.exports = async (req, res) => {
  setApiHeaders(res, 'GET, OPTIONS', req);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  try {
    const db = await loadDb();
    return res.status(200).json({
      ok: true,
      status: 'healthy',
      rev: Number(db._rev || 1),
      mailConfigured: isMailConfigured(),
      recentErrorCount: getRecentMonitorErrors().length,
      ts: Date.now()
    });
  } catch (err) {
    await captureException(err, { route: '/api/health' });
    return res.status(503).json({ ok: false, status: 'degraded', error: 'Service check failed' });
  }
};
