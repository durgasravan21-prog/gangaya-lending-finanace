// Public Lightweight Health & Real-User Core Web Vitals RUM Endpoint (Zero PII)
const { loadDbMeta, getDbBackendMode, getDualTransitionDate } = require('../lib/store');
const { isFirebaseConfigured } = require('../lib/firebaseStore');
const { setApiHeaders, parseJsonBody } = require('../lib/security');
const { isMailConfigured } = require('../lib/mailer');
const { getRecentMonitorErrors, captureException } = require('../lib/monitor');
const { startRequestTrace } = require('../lib/otel');

module.exports = async (req, res) => {
  const trace = startRequestTrace('/api/health', req, res);
  setApiHeaders(res, 'GET, POST, OPTIONS', req);
  if (req.method === 'OPTIONS') {
    trace.finish({ status: 200 });
    return res.status(200).end();
  }

  if (req.method === 'POST' && req.query && req.query.rum === '1') {
    const parsed = parseJsonBody(req);
    if (parsed.ok && parsed.body && typeof parsed.body === 'object') {
      const b = parsed.body;
      const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 120000) ? Math.round(v * 1000) / 1000 : null;
      console.log('[RUM_CWV]', JSON.stringify({
        lcp: numOrNull(b.lcp),
        cls: numOrNull(b.cls),
        inp: numOrNull(b.inp),
        fcp: numOrNull(b.fcp),
        ttfb: numOrNull(b.ttfb),
        net: String(b.effectiveType || '').slice(0, 16),
        path: String(b.path || '/').slice(0, 64)
      }));
    }
    trace.finish({ status: 204 });
    return res.status(204).end();
  }

  if (req.method !== 'GET') {
    trace.finish({ status: 405 });
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const meta = await trace.traceSpan('db_meta', () => loadDbMeta());
    if (typeof res.setHeader === 'function') {
      try { res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=120, stale-while-revalidate=300'); } catch (e) {}
    }
    trace.finish({ status: 200 });
    return res.status(200).json({
      ok: true,
      status: 'healthy',
      rev: Number((meta && meta.rev) || 1),
      dbBackend: getDbBackendMode(),
      dualFromDate: getDualTransitionDate(),
      firebaseReady: isFirebaseConfigured(),
      mailConfigured: isMailConfigured(),
      recentErrorCount: getRecentMonitorErrors().length,
      ts: Date.now()
    });
  } catch (err) {
    await captureException(err, { route: '/api/health' });
    trace.finish({ status: 503 });
    return res.status(503).json({ ok: false, status: 'degraded', error: 'Service check failed' });
  }
};
