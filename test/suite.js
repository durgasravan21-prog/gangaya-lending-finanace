// Industry Standards & Core Regression Test Suite for Gangaya Finance
process.env.GF_LOCAL_TEST = process.env.GF_LOCAL_TEST || '1';
const fs = require('fs');
const path = require('path');
try { if (fs.existsSync('/tmp/gangaya_test_db.json')) fs.unlinkSync('/tmp/gangaya_test_db.json'); } catch (e) {}
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');

console.log('1. Validating modular HTML / JS / CSS & JSON-LD syntax...');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'assets/app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'assets/app.css'), 'utf8');
const bootJs = fs.readFileSync(path.join(ROOT, 'assets/theme-boot.js'), 'utf8');
const qrJs = fs.readFileSync(path.join(ROOT, 'assets/qrcode.min.js'), 'utf8');
const pnJs = fs.readFileSync(path.join(ROOT, 'assets/pn-studio.js'), 'utf8');
const aiJs = fs.readFileSync(path.join(ROOT, 'assets/ai-assistant.js'), 'utf8');
const rumJs = fs.readFileSync(path.join(ROOT, 'assets/rum.js'), 'utf8');
assert.strictEqual(fs.existsSync(path.join(ROOT, 'Gangaya Finance.html')), false, 'Duplicate Gangaya Finance.html must stay removed');
assert.ok(indexHtml.includes('/assets/app.js') && indexHtml.includes('/assets/app.css'), 'index.html must reference extracted /assets/*');
assert.strictEqual(indexHtml.includes('fonts.googleapis.com'), false, 'External Google Fonts link must stay removed (self-hosted fonts)');
assert.ok(appCss.includes('/assets/fonts/plus-jakarta-sans.woff2') && appCss.includes('/assets/fonts/bebas-neue-400.woff2'), 'Self-hosted woff2 @font-face declarations required');

new vm.Script(bootJs, { filename: 'assets/theme-boot.js' });
new vm.Script(qrJs, { filename: 'assets/qrcode.min.js' });
new vm.Script(pnJs, { filename: 'assets/pn-studio.js' });
new vm.Script(aiJs, { filename: 'assets/ai-assistant.js' });
new vm.Script(rumJs, { filename: 'assets/rum.js' });
new vm.Script(appJs, { filename: 'assets/app.js' });

const scriptMatches = [...indexHtml.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
const ldBlock = scriptMatches.find((m) => (m[1] || '').includes('application/ld+json'));
assert.ok(ldBlock, 'JSON-LD script block must exist in index.html');
const schema = JSON.parse(ldBlock[2]);
assert.strictEqual(schema['@context'], 'https://schema.org');
assert.ok(Array.isArray(schema['@graph']) && schema['@graph'].length >= 4, 'JSON-LD @graph must include schemas');
console.log('[PASS] Modular JS/CSS syntax & JSON-LD validated.');

console.log('2. Verifying Zero Pictorial Emojis & Zero Client Secrets...');
const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{1FA00}-\u{1FAFF}]/u;
for (const f of ['index.html', 'assets/app.js', 'assets/pn-studio.js', 'assets/ai-assistant.js', 'assets/rum.js', 'assets/app.css', 'assets/theme-boot.js', 'api/db.js', 'api/admin-gate.js', 'api/backup.js', 'api/health.js', 'api/mail-action.js', 'api/payment-agent.js', 'api/evening-report.js', 'api/ai-stream.js', 'lib/mailer.js', 'lib/paymentAgent.js', 'lib/security.js', 'lib/session.js', 'lib/ledgerMath.js', 'lib/validate.js', 'lib/monitor.js']) {
  const content = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.strictEqual(emojiRegex.test(content), false, 'No pictorial emojis allowed in ' + f);
}
assert.strictEqual(appJs.includes('PASS_HASH') || indexHtml.includes('PASS_HASH'), false, 'PASS_HASH must never exist in client assets');
assert.strictEqual(appJs.includes('4f676a608e33b1c4a3a5fc86a7287c689672bcfce82a9cba319cf11122687673'), false, 'Admin hash hex must never exist in client JS');
console.log('[PASS] Zero Pictorial Emojis & Zero Client Secrets verified.');

console.log('3. Checking SEO / AEO / GEO & Security Config...');
for (const token of [
  '<title>',
  'name="description"',
  'rel="canonical"',
  'property="og:title"',
  'name="twitter:card"',
  'aria-modal="true"'
]) {
  assert.ok(indexHtml.includes(token), 'Missing required HTML standard token: ' + token);
}
assert.ok(appCss.includes('prefers-reduced-motion') && appCss.includes('data-a11y="large"'), 'Missing reduced-motion or large-text a11y rules in CSS');
assert.strictEqual(appJs.includes('id="ap_gname"'), false, 'Guarantor name field must be removed from application');
assert.strictEqual(appJs.includes('id="ap_gph"'), false, 'Guarantor phone field must be removed from application');

for (const f of ['robots.txt', 'sitemap.xml', 'llms.txt', 'manifest.json', 'supabase/migrations/001_normalized_schema.sql']) {
  assert.ok(fs.existsSync(path.join(ROOT, f)), 'Missing required file: ' + f);
}
const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const hdrKeys = new Set();
(vercelCfg.headers || []).forEach((rule) => (rule.headers || []).forEach((h) => hdrKeys.add(h.key)));
for (const reqHdr of [
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  'Content-Security-Policy'
]) {
  assert.ok(hdrKeys.has(reqHdr), 'Missing Vercel security header: ' + reqHdr);
}
const llmsTxt = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8');
for (const pubContent of [indexHtml, appJs, llmsTxt]) {
  assert.strictEqual(/durgasravan21@gmail\.com/i.test(pubContent), false, 'Personal Gmail must never be exposed in public files');
}
const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
assert.ok(swJs.includes("url.pathname.startsWith('/api/')"), 'Service worker must exclude /api/* from caching');
assert.ok(Array.isArray(vercelCfg.crons) && vercelCfg.crons.some(c => c.path === '/api/evening-report' && c.schedule === '30 13 * * *'), 'Evening report cron must be scheduled at 30 13 * * * UTC');
assert.ok(vercelCfg.crons.some(c => c.path === '/api/backup' && c.schedule === '0 18 * * *'), 'Backup cron must be scheduled daily');
console.log('[PASS] SEO, PWA & Security configuration verified.');

async function runApiTests() {
  console.log('4. Testing core API responses...');
  const dbHandler = require('../api/db');
  const healthHandler = require('../api/health');
  let resData = null;
  let statusCode = 200;
  const mockRes = {
    setHeader() {},
    status(c) { statusCode = c; return this; },
    json(d) { resData = d; return this; },
    end() { return this; }
  };

  await dbHandler({ method: 'GET', headers: {}, query: {} }, mockRes);
  assert.strictEqual(statusCode, 200);
  const clientVerMatch = appJs.match(/CLIENT_APP_VER\s*=\s*'([^']+)'/);
  assert.ok(clientVerMatch && resData.appVer === clientVerMatch[1], 'Server appVer must match CLIENT_APP_VER to avoid reload loops');
  assert.ok(Array.isArray(resData.members));
  assert.ok(Array.isArray(resData.villages));
  assert.strictEqual(resData.applications.length, 0, 'Unauthenticated GET must redact applications');
  assert.strictEqual(resData.mailLogs.length, 0, 'Unauthenticated GET must redact mailLogs');
  assert.strictEqual(resData.settings.allowedAdminIps, undefined, 'Unauthenticated GET must redact admin IPs');

  statusCode = 200; resData = null;
  await dbHandler({ method: 'GET', headers: {}, query: { blockedPath: '1' } }, mockRes);
  assert.strictEqual(statusCode, 404, 'Blocked static paths must return 404');

  statusCode = 200; resData = null;
  await healthHandler({ method: 'GET', headers: {} }, mockRes);
  assert.strictEqual(statusCode, 200);
  assert.strictEqual(resData.ok, true, '/api/health must return ok: true');
  console.log('[PASS] /api/db GET, blockedPath 404 & /api/health verified.');
  console.log('ALL STANDARD SUITE CHECKS PASSED! ✓');
}

runApiTests().catch((err) => {
  console.error('[TEST FAILURE]:', err);
  process.exit(1);
});
