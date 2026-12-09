// Split Lazy Module: Token-by-Token SSE AI Khata Assistant
(function (global) {
  'use strict';
  var _activeCtrl = null;

  async function streamKhataAi(opts) {
    var o = opts || {};
    var prompt = String(o.prompt || '').trim();
    var outEl = o.outEl || null;
    var btnEl = o.btnEl || null;
    var statusEl = o.statusEl || null;
    var headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {});
    if (!prompt) return;

    if (_activeCtrl) {
      try { _activeCtrl.abort(); } catch (e) {}
    }
    _activeCtrl = typeof AbortController === 'function' ? new AbortController() : null;

    if (btnEl) {
      btnEl.disabled = true;
      btnEl.dataset.prevText = btnEl.dataset.prevText || btnEl.textContent;
      btnEl.textContent = o.loadingLabel || 'Streaming...';
    }
    if (statusEl) statusEl.textContent = o.thinkingLabel || 'Connecting to Khata AI...';
    if (outEl) {
      outEl.innerHTML = '<div class="gf-skel-line w-85"></div><div class="gf-skel-line w-60" style="margin-top:6px"></div>';
    }

    var accumulated = '';
    try {
      var res = await fetch('/api/ai-stream', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        signal: _activeCtrl ? _activeCtrl.signal : undefined,
        body: JSON.stringify(Object.assign({}, o.authBody || {}, { prompt: prompt }))
      });

      if (!res || !res.ok || !res.body || typeof res.body.getReader !== 'function') {
        var errJson = res ? await res.json().catch(function () { return null; }) : null;
        if (outEl) outEl.textContent = (errJson && errJson.error) || 'AI Assistant unavailable right now.';
        if (statusEl) statusEl.textContent = '';
        return;
      }

      if (statusEl) statusEl.textContent = o.streamingLabel || 'Streaming response token by token...';
      if (outEl) outEl.textContent = '';

      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buf = '';

      while (true) {
        var step = await reader.read();
        if (step.done) break;
        buf += decoder.decode(step.value, { stream: true });
        var events = buf.split('\n\n');
        buf = events.pop() || '';
        for (var i = 0; i < events.length; i++) {
          var line = events[i].trim();
          if (line.indexOf('data:') !== 0) continue;
          try {
            var payload = JSON.parse(line.slice(5).trim());
            if (payload.token) {
              accumulated += payload.token;
              if (outEl) outEl.textContent = accumulated;
            }
            if (payload.done) {
              if (statusEl) statusEl.textContent = 'Verified Khata Answer (' + (payload.source || 'live') + ')';
            }
          } catch (e) {}
        }
      }
      if (outEl && !accumulated) outEl.textContent = 'Completed.';
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        if (outEl) outEl.textContent = 'Connection interrupted. Please retry.';
      }
    } finally {
      _activeCtrl = null;
      if (btnEl) {
        btnEl.disabled = false;
        if (btnEl.dataset.prevText) btnEl.textContent = btnEl.dataset.prevText;
      }
    }
  }

  global.__GF_AI_ASSISTANT = { streamKhataAi: streamKhataAi };
})(typeof window !== 'undefined' ? window : globalThis);
