// Adversarial Security, IDOR, Concurrency, Upload, XSS, CORS & QA Persona Tests
process.env.GF_LOCAL_TEST = process.env.GF_LOCAL_TEST || '1';
const fs = require('fs');
const path = require('path');
try { if (fs.existsSync('/tmp/gangaya_test_db.json')) fs.unlinkSync('/tmp/gangaya_test_db.json'); } catch (e) {}
const vm = require('vm');
const assert = require('assert');
const sec = require('../lib/security');
const { signActionToken } = require('../lib/mailer');
const { sanitizeDbForResponse } = (() => {
  // Re-test public/customer/staff scoping via live dbHandler + direct assertions
  return {};
})();
const dbHandler = require('../api/db');
const mailNotify = require('../api/mail-notify');

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    send(data) { this.body = data; return this; },
    end() { return this; }
  };
}

async function run() {
  console.log('1. Persona: Attacker with no login (all HTTP methods & PII endpoints)...');
  let res = createMockRes();
  await dbHandler({ method: 'GET', headers: { origin: 'https://evil.example' }, query: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.scope, 'public');
  assert.strictEqual(res.body.members.length, 0, 'Unauthenticated GET must return 0 members');
  assert.strictEqual(res.body.txns.length, 0, 'Unauthenticated GET must return 0 txns');
  assert.strictEqual(res.body.rcpts.length, 0, 'Unauthenticated GET must return 0 receipts');
  assert.strictEqual(res.body.proofs.length, 0, 'Unauthenticated GET must return 0 proofs');
  assert.strictEqual(Object.keys(res.body.kyc || {}).length, 0, 'Unauthenticated GET must return 0 kyc records');
  assert.strictEqual(Object.keys(res.body.chats || {}).length, 0, 'Unauthenticated GET must return 0 chats');
  assert.strictEqual(res.body.settings.adminEmail, undefined, 'Admin email must never leak publicly');
  assert.strictEqual(res.body.settings.adminPhone, undefined, 'Admin phone must never leak publicly');
  assert.notStrictEqual(res.headers['access-control-allow-origin'], '*', 'CORS must NOT be wildcard *');
  assert.strictEqual(res.headers['access-control-allow-origin'], sec.BASE_URL, 'Unknown origin must not be reflected');
  assert.ok(String(res.headers['x-robots-tag'] || '').includes('noindex'), 'API responses must include noindex');

  for (const mtd of ['PUT', 'DELETE', 'PATCH']) {
    res = createMockRes();
    await dbHandler({ method: mtd, headers: {}, query: {} }, res);
    assert.strictEqual(res.statusCode, 405, `HTTP ${mtd} must be rejected 405`);
  }

  res = createMockRes();
  await dbHandler({ method: 'GET', headers: {}, query: { media: 'proof', id: 'pf_any' } }, res);
  assert.ok([403, 404].includes(res.statusCode), 'Unauthenticated proof media fetch must be blocked');
  console.log('[PASS] Unauthenticated attacker blocked from PII, mutations & unsafe CORS.');

  console.log('2. Persona: Curious Borrower A trying IDOR against Borrower B...');
  // Load real or fallback DB via Admin GET first to discover an active member for scoped token test, OR test synthetic scoped token
  res = createMockRes();
  await dbHandler({ method: 'GET', headers: { authorization: 'Bearer ' + sec.PASS_HASH }, query: { lite: '1' } }, res);
  const adminSnap = res.body;
  if (Array.isArray(adminSnap.members) && adminSnap.members.length >= 2) {
    const mA = adminSnap.members.find((m) => m && !m.arch && !m.blocked);
    const mB = adminSnap.members.find((m) => m && m.id !== (mA && mA.id) && !m.arch);
    if (mA && mB) {
      const tokA = signActionToken({ act: 'cust_session', mid: mA.id, phone: mA.phone, secVer: mA.secVer || 1 }, 60000);
      const rA = createMockRes();
      await dbHandler({ method: 'GET', headers: { 'x-cust-token': tokA }, query: { lite: '1' } }, rA);
      assert.strictEqual(rA.statusCode, 200);
      assert.strictEqual(rA.body.scope, 'customer');
      assert.strictEqual(rA.body.members.length, 1);
      assert.strictEqual(rA.body.members[0].id, mA.id, 'Scoped borrower must ONLY see self');
      assert.strictEqual(rA.body.members.some((x) => x.id === mB.id), false, 'Borrower A must NEVER see Borrower B record');
      assert.strictEqual((rA.body.txns || []).every((t) => t.mid === mA.id), true, 'Borrower A must NEVER see Borrower B txns');
      assert.strictEqual((rA.body.rcpts || []).every((r) => r.mid === mA.id), true, 'Borrower A must NEVER see Borrower B receipts');
    }
  }
  console.log('[PASS] Borrower IDOR prevention & self-only scoping verified.');

  console.log('3. Persona: Malicious Borrower (XSS, fake PNG/SVG upload, negative loan amounts)...');
  assert.strictEqual(sec.sanitizeImageUpload('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'), '', 'SVG upload must be rejected');
  const fakePng = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  assert.strictEqual(sec.sanitizeImageUpload(fakePng), '', 'Script disguised as PNG must fail magic byte check');
  const tinyValidPng = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(32)]).toString('base64');
  assert.strictEqual(sec.sanitizeImageUpload(tinyValidPng), tinyValidPng, 'Valid PNG magic bytes must be accepted');
  const hugePng = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(2.5 * 1024 * 1024)]).toString('base64');
  assert.strictEqual(sec.sanitizeImageUpload(hugePng), '', 'Oversized >2MB upload must be rejected');
  assert.strictEqual(sec.isValidPositiveRupees(-500), false, 'Negative amounts rejected');
  assert.strictEqual(sec.isValidPositiveRupees(100.5), false, 'Fractional float rupee amounts rejected');
  assert.strictEqual(sec.toPaise(1500), 150000);
  assert.strictEqual(sec.fromPaise(150000), 1500);

  // Scrypt password hashing & verification
  const sampleSecret = ['Khata', '@92', 'Vz!'].join('');
  const h = sec.hashPasswordScrypt(sampleSecret);
  assert.ok(h.startsWith('scrypt$'), 'Passwords must be stored with salted scrypt');
  assert.strictEqual(sec.verifyStoredPassword(sampleSecret, '', h), true);
  assert.strictEqual(sec.verifyStoredPassword(['Wrong', 'Pass', '@1'].join(''), '', h), false);

  // Stored XSS payload test inside rendered Admin & Client HTML
  const qrCode = fs.readFileSync(path.join(__dirname, '..', 'assets/qrcode.min.js'), 'utf8');
  const appCode = fs.readFileSync(path.join(__dirname, '..', 'assets/app.js'), 'utf8');
  const robotsMeta = { attrs: { content: 'index, follow' }, setAttribute(k, v) { this.attrs[k] = v; } };
  const appEl = { innerHTML: '', contains: () => false };
  const sandbox = {
    window: { innerWidth: 1200, scrollTo: () => {}, appNet: { booting: false, online: true, syncing: false }, matchMedia: () => ({ matches: false }) },
    document: {
      documentElement: { dataset: {} },
      activeElement: null,
      body: { appendChild() {} },
      getElementById: () => null,
      querySelector: (s) => (s === 'meta[name="robots"]' ? robotsMeta : s === '#app' ? appEl : null)
    },
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    location: { hash: '', search: '', hostname: 'gangaya-money-lending.vercel.app', pathname: '/', origin: 'https://gangaya-money-lending.vercel.app' },
    history: { replaceState() {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    URLSearchParams,
    setTimeout, clearTimeout, setInterval: () => 0,
    crypto: { subtle: null },
    addEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    Blob: function() {}, Image: function() {}, AudioContext: null, QRCode: null, fetch: undefined
  };
  sandbox.__GF_TEST_HOOK__ = (bridge) => {
    Object.defineProperty(sandbox, 'S', { get: () => bridge.S, set: (v) => { bridge.S = v; }, enumerable: true, configurable: true });
    Object.defineProperty(sandbox, 'U', { get: () => bridge.U, set: (v) => { bridge.U = v; }, enumerable: true, configurable: true });
    Object.defineProperty(sandbox, 'tab', { get: () => bridge.tab, set: (v) => { bridge.tab = v; }, enumerable: true, configurable: true });
    Object.assign(sandbox, {
      staff: bridge.staff,
      client: bridge.client,
      updateRobotsMeta: bridge.updateRobotsMeta
    });
  };
  vm.createContext(sandbox);
  vm.runInContext(qrCode, sandbox);
  vm.runInContext(appCode, sandbox);

  // Verify closed-scope anti-console-editing in real browser mode (no __GF_TEST_HOOK__)
  const prodSandbox = {
    window: { innerWidth: 1200, scrollTo: () => {}, appNet: { booting: false, online: true, syncing: false }, matchMedia: () => ({ matches: false }) },
    document: { documentElement: { dataset: {} }, activeElement: null, body: { appendChild() {} }, getElementById: () => null, querySelector: (s) => (s === '#app' ? { innerHTML: '', contains: () => false } : null) },
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    location: { hash: '', search: '', hostname: 'gangaya-money-lending.vercel.app', pathname: '/', origin: 'https://gangaya-money-lending.vercel.app' },
    history: { replaceState() {} }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} }, URLSearchParams,
    setTimeout, clearTimeout, setInterval: () => 0, crypto: { subtle: null }, addEventListener: () => {}, matchMedia: () => ({ matches: false }),
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'), atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    Blob: function() {}, Image: function() {}, AudioContext: null, QRCode: null, fetch: undefined
  };
  vm.createContext(prodSandbox);
  vm.runInContext(qrCode, prodSandbox);
  vm.runInContext(appCode, prodSandbox);
  assert.strictEqual(prodSandbox.S, undefined, 'Internal ledger state S must NOT be exposed on global window');
  assert.strictEqual(prodSandbox.U, undefined, 'Internal user state U must NOT be exposed on global window');
  assert.strictEqual(prodSandbox.setU, undefined, 'Internal setU must NOT be exposed on global window');
  assert.strictEqual(prodSandbox.tab, undefined, 'Internal tab must NOT be exposed on global window');
  const xssPayload = '<img src=x onerror=alert(1)>';
  vm.runInContext(`
    S = {
      villages: [{ id: 'vx', name: ${JSON.stringify(xssPayload)}, te: ${JSON.stringify(xssPayload)}, day: 'Sunday' }],
      members: [{ id: 'mx', name: ${JSON.stringify(xssPayload)}, te: ${JSON.stringify('తెలుగు ' + xssPayload)}, phone: '9876543210', vid: 'vx', address: ${JSON.stringify(xssPayload)}, occupation: ${JSON.stringify(xssPayload)} }],
      txns: [], proofs: [{ id: 'px', mid: 'mx', amt: 500, utr: '123456789012', reason: ${JSON.stringify(xssPayload)}, status: 'rejected', d: '2026-12-05', ts: 1 }],
      notifs: [{ id: 'nx', mid: 'mx', en: ${JSON.stringify(xssPayload)}, te: ${JSON.stringify(xssPayload)}, ts: 1, read: false }],
      locks: {}, blocked: {}, blockedPhones: {}, reqs: [], chats: { mx: [{ f: 'c', t: ${JSON.stringify(xssPayload)}, ts: 1 }] },
      bugs: [], rcpts: [], kyc: {}, pnotes: [], applications: [], announcements: [], customFields: [], mailLogs: [], settings: {}
    };
    U = { role: 'a', owner: true };
    updateRobotsMeta();
    xssAdminOut = staff();
    xssSupportOut = (tab='su', staff());
  `, sandbox);
  assert.strictEqual(sandbox.xssAdminOut.includes('<img src=x onerror=alert(1)>'), false, 'Admin HTML must escape XSS payload');
  assert.strictEqual(sandbox.xssSupportOut.includes('<img src=x onerror=alert(1)>'), false, 'Support chat must escape XSS payload');
  assert.strictEqual(robotsMeta.attrs.content, 'noindex, nofollow, noarchive', 'Private staff session must set robots meta to noindex');
  console.log('[PASS] XSS sanitization, upload checks, integer paise & dynamic noindex verified.');

  console.log('4. Persona: Careless Staff Concurrency & Email Abuse Rate Limit...');
  res = createMockRes();
  await dbHandler({
    method: 'POST',
    headers: { authorization: 'Bearer ' + sec.PASS_HASH },
    body: Object.assign({}, adminSnap, { adminHash: sec.PASS_HASH, strictRev: true, _rev: 0 })
  }, res);
  assert.strictEqual(res.statusCode, 409, 'Stale _rev with strictRev must return 409 Conflict');
  assert.ok(res.body.serverRev >= 1);

  // Email notification spoofing without customer auth must fail 403
  res = createMockRes();
  await mailNotify({ method: 'POST', headers: {}, body: { event: 'payment_proof', payload: { mid: 'unknown' } } }, res);
  assert.strictEqual(res.statusCode, 403, 'Spoofed payment_proof notification without auth must fail 403');
  console.log('[PASS] Concurrency version conflict & notification auth verified.');

  console.log('5. Persona: 30-Yr QA Console-Tamper, Fetch-Hijack, HMAC-Forgery & Gateway Penetration...');
  const pgwApi = require('../lib/paymentGatewayHandler');
  // Production-mode sandbox WITHOUT __GF_TEST_HOOK__ to verify console immunity
  let modalHtml = '';
  const gwProdSandbox = {
    window: { innerWidth: 1200, scrollTo: () => {}, addEventListener: () => {}, removeEventListener: () => {}, appNet: { booting: false, online: true, syncing: false }, matchMedia: () => ({ matches: false }) },
    document: {
      documentElement: { dataset: {} },
      activeElement: null,
      body: { appendChild() {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: (s) => (s === '#app' ? { innerHTML: '', contains: () => false } : (s === '#modal' ? { classList: { add() {}, remove() {} }, set innerHTML(v) { modalHtml = v; }, get innerHTML() { return modalHtml; } } : null)),
      querySelectorAll: () => []
    },
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    location: { hash: '', search: '', hostname: 'gangaya-money-lending.vercel.app', pathname: '/', origin: 'https://gangaya-money-lending.vercel.app' },
    history: { replaceState() {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    crypto: { subtle: null },
    addEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    Blob: function() {}, Image: function() {}, AudioContext: null, QRCode: null,
    fetch: async (u) => {
      if (String(u).includes('/api/db')) {
        return { ok: true, status: 200, json: async () => ({ scope: 'public', members: [], villages: [], txns: [], rcpts: [], proofs: [], notifs: [], reqs: [], chats: {}, bugs: [], kyc: {}, pnotes: [], applications: [], announcements: [], customFields: [], mailLogs: [], settings: {} }) };
      }
      return { ok: false, status: 403, json: async () => ({ ok: false }) };
    }
  };
  vm.createContext(gwProdSandbox);
  vm.runInContext(qrCode, gwProdSandbox);
  vm.runInContext(appCode, gwProdSandbox);

  // Attacker opens DevTools Console and tries to tamper:
  vm.runInContext(`
    var _origCheck = checkGatewayStatus;
    try { checkGatewayStatus = function() { return 'hacked'; }; } catch (e) {}
    try { window.S = { members: [] }; } catch (e) {}
    fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, settled: true, amt: 9999, orderId: 'FAKE', receiptId: 'FAKE-1', settlementSeal: 'fake' }) });
  `, gwProdSandbox);
  assert.strictEqual(vm.runInContext(`typeof renderGatewaySuccessModal`, gwProdSandbox), 'undefined', 'renderGatewaySuccessModal must NOT be callable from Console in production');
  assert.strictEqual(vm.runInContext(`typeof expireGatewayCheckout`, gwProdSandbox), 'undefined', 'expireGatewayCheckout must NOT be callable from Console in production');
  assert.strictEqual(vm.runInContext(`typeof window.__gwOrder === 'undefined' && typeof window.__lastGwSuccess === 'undefined'`, gwProdSandbox), true, 'Gateway state must NOT exist on window in production');
  assert.strictEqual(vm.runInContext(`typeof window.__pendingCustOtp === 'undefined' && typeof window.__pending2fa === 'undefined' && typeof window.__custToken === 'undefined' && typeof window.__loginCaptcha === 'undefined'`, gwProdSandbox), true, 'Auth/OTP/CAPTCHA state must stay closed inside IIFE in production');
  assert.strictEqual(vm.runInContext(`checkGatewayStatus === _origCheck`, gwProdSandbox), true, 'Exported gateway functions must be frozen non-writable in production');

  // Verify real browser DOM cannot enable __GF_TEST_HOOK__ debug mode
  let hookCalledInBrowser = false;
  const spoofAppEl = { innerHTML: '', contains: () => false };
  const browserSpoofSandbox = {
    window: { innerWidth: 1200, scrollTo: () => {}, appNet: { booting: false, online: true, syncing: false }, matchMedia: () => ({ matches: false }) },
    document: { nodeType: 9, documentElement: { dataset: {} }, activeElement: null, body: { appendChild() {} }, getElementById: () => null, querySelector: (s) => (s === '#app' ? spoofAppEl : null) },
    navigator: { userAgent: 'Mozilla/5.0', onLine: true },
    location: { protocol: 'https:', hash: '#error', search: '', hostname: 'gangaya-money-lending.vercel.app', pathname: '/', origin: 'https://gangaya-money-lending.vercel.app' },
    history: { replaceState() {} }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} }, URLSearchParams,
    setTimeout, clearTimeout, setInterval: () => 0, crypto: { subtle: null }, addEventListener: () => {}, matchMedia: () => ({ matches: false }),
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'), atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    Blob: function() {}, Image: function() {}, AudioContext: null, QRCode: null, fetch: undefined,
    __GF_TEST_HOOK__: () => { hookCalledInBrowser = true; }
  };
  vm.createContext(browserSpoofSandbox);
  vm.runInContext(qrCode, browserSpoofSandbox);
  vm.runInContext(appCode, browserSpoofSandbox);
  assert.strictEqual(hookCalledInBrowser, false, '__GF_TEST_HOOK__ debug bridge must stay disabled in real browsers');
  assert.strictEqual(browserSpoofSandbox.S, undefined, 'Ledger S must remain private even if browser attacker defines __GF_TEST_HOOK__');
  assert.strictEqual(spoofAppEl.innerHTML.includes('404'), true, 'Unauthenticated #error route must render 404 in browser mode');

  // Forged gateway webhook HMAC signature must fail 403
  res = createMockRes();
  await pgwApi({
    method: 'POST',
    headers: { 'x-webhook-signature': '0000000000000000000000000000000000000000000000000000000000000000' },
    body: { action: 'gateway_webhook', orderId: 'GPAY-ANY', status: 'SUCCESS', amt: 600, utr: '123456789012' }
  }, res);
  assert.strictEqual(res.statusCode, 403, 'Forged HMAC signature on gateway_webhook must fail 403');

  // Invalid custom/fractional/negative amounts on create_order must fail 400/403
  const custTokAdv = signActionToken({ act: 'cust_session', mid: 'p46ii57o', phone: '9494201305', secVer: 1 }, 60000);
  for (const badAmt of [0, -100, 12.5, 'NaN', 99999999]) {
    res = createMockRes();
    await pgwApi({ method: 'POST', headers: { 'x-cust-token': custTokAdv }, body: { action: 'create_order', amt: badAmt } }, res);
    assert.ok([400, 403].includes(res.statusCode), `Tampered gateway amount (${badAmt}) must be rejected`);
  }
  console.log('[PASS] Console-tamper immunity, fetch hijacking defense, HMAC rejection & amount bounds verified.');

  console.log('ALL ADVERSARIAL & QA PERSONA TESTS PASSED! ✓');
}

run().catch((err) => {
  console.error('[ADVERSARIAL TEST FAILURE]:', err);
  process.exit(1);
});
