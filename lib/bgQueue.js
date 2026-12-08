// Non-Blocking Background Job Dispatcher (Vercel Runtime waitUntil + Local Queue)
const REQUEST_CTX_SYMBOL = Symbol.for('@vercel/request-context');

function runInBackground(taskFn, label) {
  if (typeof taskFn !== 'function') return false;
  const execPromise = Promise.resolve()
    .then(() => taskFn())
    .catch((err) => {
      try {
        console.warn('[BG_JOB_ERR]', label || 'task', err && err.message ? err.message : err);
      } catch (e) {}
    });

  try {
    const ctxStore = globalThis && globalThis[REQUEST_CTX_SYMBOL];
    const ctx = ctxStore && typeof ctxStore.get === 'function' ? ctxStore.get() : null;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(execPromise);
      return true;
    }
  } catch (e) {}

  return false;
}

module.exports = { runInBackground };
