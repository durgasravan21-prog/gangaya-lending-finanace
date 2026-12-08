// Lightweight OpenTelemetry-Compatible Request Tracer & Server-Timing Reporter
const crypto = require('crypto');

function parseTraceparent(headerVal) {
  const s = String(headerVal || '').trim();
  const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i.exec(s);
  if (!m) return null;
  return { traceId: m[1].toLowerCase(), parentSpanId: m[2].toLowerCase(), flags: m[3].toLowerCase() };
}

function startRequestTrace(routeName, req, res) {
  const startNs = process.hrtime.bigint();
  const headers = (req && req.headers) || {};
  const parent = parseTraceparent(headers.traceparent || headers['x-traceparent']);
  const traceId = parent ? parent.traceId : crypto.randomBytes(16).toString('hex');
  const spanId = crypto.randomBytes(8).toString('hex');
  const spans = [];

  if (res && typeof res.setHeader === 'function') {
    try {
      res.setHeader('traceparent', `00-${traceId}-${spanId}-01`);
    } catch (e) {}
  }

  let finished = false;
  let lastResult = { traceId, spanId, durationMs: 0, spans };
  function finish(extra) {
    if (finished) return lastResult;
    finished = true;
    const totalMs = Math.round((Number(process.hrtime.bigint() - startNs) / 1e6) * 100) / 100;
    const metrics = [`app;dur=${totalMs};desc="${String(routeName || 'api').replace(/[^a-zA-Z0-9_/-]/g, '')}"`];
    for (const sp of spans.slice(0, 8)) {
      metrics.push(`${sp.name.replace(/[^a-zA-Z0-9_-]/g, '_')};dur=${sp.durMs}`);
    }
    if (res && typeof res.setHeader === 'function' && !res.headersSent) {
      try {
        res.setHeader('Server-Timing', metrics.join(', '));
        res.setHeader('X-Trace-Id', traceId);
      } catch (e) {}
    }
    const thresholdMs = Number(process.env.OTEL_SLOW_MS || 700);
    if (totalMs >= thresholdMs) {
      const record = {
        otel: true,
        traceId,
        spanId,
        parentSpanId: parent ? parent.parentSpanId : undefined,
        route: routeName,
        durationMs: totalMs,
        spans,
        status: (extra && extra.status) || (res && res.statusCode) || 200,
        ts: Date.now()
      };
      try {
        console.warn('[OTEL_SLOW_TRACE]', JSON.stringify(record));
      } catch (e) {}
    }
    lastResult = { traceId, spanId, durationMs: totalMs, spans };
    return lastResult;
  }

  if (res && !res.__otelWrapped) {
    res.__otelWrapped = true;
    for (const m of ['json', 'send', 'end']) {
      if (typeof res[m] === 'function') {
        const orig = res[m].bind(res);
        res[m] = function (...args) {
          finish({ status: res.statusCode || 200 });
          return orig(...args);
        };
      }
    }
  }

  return {
    traceId,
    spanId,
    route: String(routeName || 'unknown'),
    async traceSpan(name, fn) {
      const s0 = process.hrtime.bigint();
      try {
        return await fn();
      } finally {
        const durMs = Number(process.hrtime.bigint() - s0) / 1e6;
        spans.push({ name: String(name || 'op'), durMs: Math.round(durMs * 100) / 100 });
      }
    },
    finish
  };
}

module.exports = { startRequestTrace };
