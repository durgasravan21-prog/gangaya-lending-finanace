/**
 * Zero-dependency schema validation utility (Zod-compatible fluent API)
 * Used across serverless API endpoints to enforce types, bounds, formats, and strip unknown fields.
 */

function makeSchema(kind, opts, checker) {
  const state = Object.assign({ kind, optional: false, nullable: false, defaultVal: undefined }, opts || {});
  const api = {
    optional() {
      return makeSchema(kind, Object.assign({}, state, { optional: true }), checker);
    },
    nullable() {
      return makeSchema(kind, Object.assign({}, state, { nullable: true }), checker);
    },
    default(val) {
      return makeSchema(kind, Object.assign({}, state, { defaultVal: val, optional: true }), checker);
    },
    safeParse(input) {
      if (input === undefined) {
        if (state.defaultVal !== undefined) {
          const d = typeof state.defaultVal === 'function' ? state.defaultVal() : state.defaultVal;
          return { ok: true, data: d };
        }
        if (state.optional) return { ok: true, data: undefined };
        return { ok: false, error: `${state.label || 'Field'} is required` };
      }
      if (input === null) {
        if (state.nullable) return { ok: true, data: null };
        if (state.optional && state.defaultVal !== undefined) return { ok: true, data: state.defaultVal };
        return { ok: false, error: `${state.label || 'Field'} cannot be null` };
      }
      return checker(input, state);
    }
  };
  api._meta = state;
  return api;
}

const z = {
  string(label) {
    let minLen = 0;
    let maxLen = 4096;
    let regex = null;
    let regexMsg = '';
    let shouldTrim = false;
    const build = () => makeSchema('string', { label }, (val) => {
      if (typeof val !== 'string') return { ok: false, error: `${label || 'Value'} must be a string` };
      const s = shouldTrim ? val.trim() : val;
      if (s.length < minLen) return { ok: false, error: `${label || 'Value'} must be at least ${minLen} characters` };
      if (s.length > maxLen) return { ok: false, error: `${label || 'Value'} must be at most ${maxLen} characters` };
      if (regex && !regex.test(s)) return { ok: false, error: regexMsg || `${label || 'Value'} has invalid format` };
      return { ok: true, data: s };
    });
    const chain = {
      trim() { shouldTrim = true; return chain; },
      min(n) { minLen = Number(n) || 0; return chain; },
      max(n) { maxLen = Number(n) || 4096; return chain; },
      regex(re, msg) { regex = re; regexMsg = msg || ''; return chain; },
      optional() { return build().optional(); },
      nullable() { return build().nullable(); },
      default(v) { return build().default(v); },
      safeParse(v) { return build().safeParse(v); }
    };
    return chain;
  },

  number(label) {
    let minVal = -Infinity;
    let maxVal = Infinity;
    let mustInt = false;
    let mustPositive = false;
    const build = () => makeSchema('number', { label }, (val) => {
      const n = typeof val === 'string' && val.trim() !== '' ? Number(val) : val;
      if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, error: `${label || 'Value'} must be a valid number` };
      if (mustInt && !Number.isSafeInteger(n)) return { ok: false, error: `${label || 'Value'} must be an integer` };
      if (mustPositive && n <= 0) return { ok: false, error: `${label || 'Value'} must be positive` };
      if (n < minVal) return { ok: false, error: `${label || 'Value'} must be >= ${minVal}` };
      if (n > maxVal) return { ok: false, error: `${label || 'Value'} must be <= ${maxVal}` };
      return { ok: true, data: n };
    });
    const chain = {
      int() { mustInt = true; return chain; },
      positive() { mustPositive = true; return chain; },
      min(n) { minVal = Number(n); return chain; },
      max(n) { maxVal = Number(n); return chain; },
      optional() { return build().optional(); },
      nullable() { return build().nullable(); },
      default(v) { return build().default(v); },
      safeParse(v) { return build().safeParse(v); }
    };
    return chain;
  },

  boolean(label) {
    return makeSchema('boolean', { label }, (val) => {
      if (typeof val !== 'boolean') return { ok: false, error: `${label || 'Value'} must be boolean` };
      return { ok: true, data: val };
    });
  },

  enum(values, label) {
    const allowed = Array.isArray(values) ? values : [];
    return makeSchema('enum', { label }, (val) => {
      if (!allowed.includes(val)) return { ok: false, error: `${label || 'Value'} must be one of: ${allowed.join(', ')}` };
      return { ok: true, data: val };
    });
  },

  array(itemSchema, maxItems, label) {
    const cap = Number(maxItems) || 1000;
    return makeSchema('array', { label }, (val) => {
      if (!Array.isArray(val)) return { ok: false, error: `${label || 'Value'} must be an array` };
      if (val.length > cap) return { ok: false, error: `${label || 'Array'} exceeds maximum length (${cap})` };
      const out = [];
      for (let i = 0; i < val.length; i++) {
        const res = itemSchema.safeParse(val[i]);
        if (!res.ok) return { ok: false, error: `${label || 'Item'}[${i}]: ${res.error}` };
        out.push(res.data);
      }
      return { ok: true, data: out };
    });
  },

  object(shape, opts) {
    const allowUnknown = Boolean(opts && opts.passthrough);
    const label = (opts && opts.label) || 'Object';
    return makeSchema('object', { label }, (val) => {
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        return { ok: false, error: `${label} must be a JSON object` };
      }
      const clean = {};
      if (allowUnknown) {
        for (const [k, v] of Object.entries(val)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          clean[k] = v;
        }
      }
      for (const [k, schema] of Object.entries(shape || {})) {
        const res = schema.safeParse(val[k]);
        if (!res.ok) return { ok: false, error: `${k}: ${res.error}` };
        if (res.data !== undefined) clean[k] = res.data;
      }
      return { ok: true, data: clean };
    });
  }
};

module.exports = { z };
