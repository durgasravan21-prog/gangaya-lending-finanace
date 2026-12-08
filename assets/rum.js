// Core Web Vitals Real-User Telemetry Tracker (Loaded Defer After Page)
(function (global) {
  'use strict';
  if (typeof window === 'undefined' || typeof PerformanceObserver !== 'function') return;
  var vitals = { lcp: null, cls: 0, inp: null, fcp: null, ttfb: null, updatedAt: Date.now() };
  global.__GF_WEB_VITALS = vitals;

  try {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav) vitals.ttfb = Math.round(nav.responseStart - nav.requestStart);
  } catch (e) {}

  function observe(type, cb) {
    try {
      var po = new PerformanceObserver(function (list) {
        cb(list.getEntries() || []);
      });
      po.observe({ type: type, buffered: true });
    } catch (e) {}
  }

  observe('paint', function (entries) {
    entries.forEach(function (e) {
      if (e.name === 'first-contentful-paint') vitals.fcp = Math.round(e.startTime);
    });
  });

  observe('largest-contentful-paint', function (entries) {
    var last = entries[entries.length - 1];
    if (last) vitals.lcp = Math.round(last.startTime);
    vitals.updatedAt = Date.now();
  });

  observe('layout-shift', function (entries) {
    entries.forEach(function (e) {
      if (!e.hadRecentInput) vitals.cls = Math.round((vitals.cls + e.value) * 1000) / 1000;
    });
  });

  observe('event', function (entries) {
    entries.forEach(function (e) {
      if (typeof e.duration === 'number') {
        vitals.inp = vitals.inp === null ? Math.round(e.duration) : Math.max(vitals.inp, Math.round(e.duration));
      }
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
