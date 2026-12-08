/**
 * Lightweight Serverless Error Monitoring & Telemetry Helper
 * Integrates optionally with Sentry (process.env.SENTRY_DSN) via standard envelope HTTP API
 * without external heavy SDK bloat, and maintains a bounded in-memory error ring buffer.
 */
const https = require('https');
const crypto = require('crypto');

const recentErrors = [];

function parseSentryDsn(dsn) {
  try {
    const u = new URL(String(dsn || '').trim());
    const pubKey = u.username;
    const projectId = u.pathname.replace(/^\/+|\/+$/g, '');
    if (!pubKey || !projectId || !u.hostname) return null;
    return {
      endpoint: `${u.protocol}//${u.host}/api/${projectId}/envelope/`,
      authHeader: `Sentry sentry_version=7, sentry_client=gangaya-node/1.0, sentry_key=${pubKey}`
    };
  } catch (e) {
    return null;
  }
}

function captureException(err, ctx) {
  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    ts: Date.now(),
    route: String((ctx && ctx.route) || 'unknown'),
    message: String((err && err.message) || err || 'Unknown error').slice(0, 200),
    ip: String((ctx && ctx.ip) || '')
  };
  recentErrors.unshift(entry);
  if (recentErrors.length > 50) recentErrors.length = 50;

  const parsedDsn = parseSentryDsn(process.env.SENTRY_DSN);
  if (!parsedDsn) return Promise.resolve({ recorded: true, sentry: false });

  const eventId = crypto.randomBytes(16).toString('hex');
  const envelope = [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString(), dsn: process.env.SENTRY_DSN }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify({
      event_id: eventId,
      level: 'error',
      platform: 'node',
      environment: process.env.VERCEL_ENV || 'production',
      message: entry.message,
      tags: { route: entry.route }
    })
  ].join('\n');

  return new Promise((resolve) => {
    try {
      const target = new URL(parsedDsn.endpoint);
      const req = https.request({
        hostname: target.hostname,
        path: target.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': parsedDsn.authHeader,
          'Content-Length': Buffer.byteLength(envelope)
        },
        timeout: 2500
      }, (res) => {
        res.resume();
        resolve({ recorded: true, sentry: res.statusCode >= 200 && res.statusCode < 300 });
      });
      req.on('error', () => resolve({ recorded: true, sentry: false }));
      req.on('timeout', () => { req.destroy(); resolve({ recorded: true, sentry: false }); });
      req.write(envelope);
      req.end();
    } catch (e) {
      resolve({ recorded: true, sentry: false });
    }
  });
}

function getRecentMonitorErrors() {
  return recentErrors.slice();
}

module.exports = {
  captureException,
  getRecentMonitorErrors
};
