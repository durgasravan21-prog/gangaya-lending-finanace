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
    var doneSource = '';
    var parseEventsChunk = function (chunkStr, flushAll) {
      buf += chunkStr;
      var events = buf.split(/\r?\n\r?\n/);
      buf = flushAll ? '' : (events.pop() || '');
      if (flushAll && !events.length && buf) {
        events = [buf];
        buf = '';
      }
      for (var i = 0; i < events.length; i++) {
        var rawBlock = events[i].trim();
        if (!rawBlock) continue;
        var lines = rawBlock.split(/\r?\n/);
        for (var j = 0; j < lines.length; j++) {
          var line = lines[j].trim();
          if (line.indexOf('data:') !== 0) continue;
          try {
            var payload = JSON.parse(line.slice(5).trim());
            if (payload.token) {
              accumulated += payload.token;
              if (outEl) outEl.textContent = accumulated;
            }
            if (payload.done) {
              doneSource = payload.source || 'live';
              if (statusEl) statusEl.textContent = 'Verified Khata Answer (' + doneSource + ')';
            }
          } catch (e) {}
        }
      }
    };

    var runJsonFallback = async function () {
      var fbRes = await fetch('/api/ai-stream?json=1', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        signal: _activeCtrl ? _activeCtrl.signal : undefined,
        body: JSON.stringify(Object.assign({}, o.authBody || {}, { prompt: prompt, stream: false }))
      });
      var fbJson = fbRes ? await fbRes.json().catch(function () { return null; }) : null;
      if (!fbRes || !fbRes.ok || !fbJson || !fbJson.answer) {
        if (outEl) outEl.textContent = (fbJson && fbJson.error) || 'Could not reach Khata AI. Please try again.';
        if (statusEl) statusEl.textContent = fbRes && fbRes.status === 403 ? 'Sign-in required' : 'Retry needed';
        return false;
      }
      accumulated = String(fbJson.answer || '');
      if (outEl) outEl.textContent = accumulated;
      if (statusEl) statusEl.textContent = 'Verified Khata Answer (' + (fbJson.source || 'verified_khata_engine') + ')';
      return true;
    };

    try {
      var res = await fetch('/api/ai-stream', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        signal: _activeCtrl ? _activeCtrl.signal : undefined,
        body: JSON.stringify(Object.assign({}, o.authBody || {}, { prompt: prompt }))
      });

      if (!res || !res.ok) {
        var errJson = res ? await res.json().catch(function () { return null; }) : null;
        if (outEl) outEl.textContent = (errJson && errJson.error) || 'AI Assistant unavailable right now.';
        if (statusEl) statusEl.textContent = '';
        return;
      }

      var ctype = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
      if (ctype.indexOf('application/json') !== -1 || !res.body || typeof res.body.getReader !== 'function') {
        var directJson = await res.json().catch(function () { return null; });
        if (directJson && directJson.answer) {
          if (outEl) outEl.textContent = directJson.answer;
          if (statusEl) statusEl.textContent = 'Verified Khata Answer (' + (directJson.source || 'verified_khata_engine') + ')';
        } else {
          await runJsonFallback();
        }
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
        parseEventsChunk(decoder.decode(step.value, { stream: true }), false);
      }
      parseEventsChunk(decoder.decode(), true);

      if (!accumulated.trim()) {
        await runJsonFallback();
      } else if (!doneSource && statusEl) {
        statusEl.textContent = 'Verified Khata Answer (live)';
      }
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        try {
          if (accumulated.trim()) {
            if (statusEl) statusEl.textContent = 'Verified Khata Answer (partial)';
          } else {
            if (statusEl) statusEl.textContent = 'Switching to direct Khata answer...';
            await runJsonFallback();
          }
        } catch (fbErr) {
          if (fbErr && fbErr.name !== 'AbortError') {
            if (outEl) outEl.textContent = 'Connection interrupted. Please retry.';
            if (statusEl) statusEl.textContent = 'Connection lost';
          }
        }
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
