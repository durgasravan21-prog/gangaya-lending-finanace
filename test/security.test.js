// Security, Auth, Rate-Limiting & Endpoint Contract Tests
process.env.GF_LOCAL_TEST = process.env.GF_LOCAL_TEST || '1';
const fs = require('fs');
try { if (fs.existsSync('/tmp/gangaya_test_db.json')) fs.unlinkSync('/tmp/gangaya_test_db.json'); } catch (e) {}
const assert = require('assert');
const sec = require('../lib/security');
const { dedupeApplications } = require('../lib/store');
const { runPaymentVerificationAgent } = require('../lib/paymentAgent');
const { signActionToken, verifyActionToken, isMailConfigured, sendGmailSmtp, buildEveningReportEmail, buildCustomerEmailHtml, wrapEmailLayout } = require('../lib/mailer');
const adminGate = require('../api/admin-gate');
const dbHandler = require('../api/db');
const mailAction = require('../api/mail-action');
const mailNotify = require('../api/mail-notify');
const monthlyReport = require('../api/monthly-report');
const paymentAgentApi = require('../api/payment-agent');
const eveningReportApi = require('../api/evening-report');
const assetlinks = require('../api/assetlinks');
const aiStreamApi = require('../api/ai-stream');

function createMockRes() {
  const headers = {};
  const chunks = [];
  return {
    statusCode: 200,
    headers,
    chunks,
    headersSent: false,
    body: null,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    flushHeaders() { this.headersSent = true; },
    write(c) { this.headersSent = true; chunks.push(String(c)); return true; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    send(data) { this.body = data; return this; },
    end() { return this; }
  };
}

async function run() {
  console.log('A. Testing constant-time auth & validators...');
  assert.strictEqual(sec.safeEqual('abc123', 'abc123'), true);
  assert.strictEqual(sec.safeEqual('abc123', 'abc124'), false);
  assert.strictEqual(sec.safeEqual('short', 'muchlongerstring'), false);
  assert.strictEqual(sec.safeEqual('', ''), false);
  assert.strictEqual(sec.isValidAdminHash(sec.PASS_HASH), true);
  assert.strictEqual(sec.isValidAdminHash('wronghash'), false);
  assert.strictEqual(sec.isAdminRequest({ headers: { authorization: 'Bearer ' + sec.PASS_HASH } }), true);
  assert.strictEqual(sec.isValidEmail('user@example.com'), true);
  assert.strictEqual(sec.isValidEmail('bad-email'), false);
  assert.strictEqual(sec.isValidPhone('9494201305'), true);
  assert.strictEqual(sec.isValidPhone('12345'), false);

  const badJson = sec.parseJsonBody({ body: '{broken json' });
  assert.strictEqual(badJson.ok, false);
  assert.strictEqual(badJson.status, 400);
  const getterThrowReq = {};
  Object.defineProperty(getterThrowReq, 'body', { get() { throw new SyntaxError('Invalid JSON'); } });
  const badGetter = sec.parseJsonBody(getterThrowReq);
  assert.strictEqual(badGetter.ok, false);
  assert.strictEqual(badGetter.status, 400);
  const arrJson = sec.parseJsonBody({ body: '[]' });
  assert.strictEqual(arrJson.ok, false);
  assert.strictEqual(arrJson.status, 400);
  console.log('[PASS] Auth, timing-safe comparison & input validation verified.');

  console.log('B. Testing rate limiter...');
  sec.resetRateLimits();
  assert.strictEqual(sec.checkRateLimit('k1', 2, 60000).allowed, true);
  assert.strictEqual(sec.checkRateLimit('k1', 2, 60000).allowed, true);
  const third = sec.checkRateLimit('k1', 2, 60000);
  assert.strictEqual(third.allowed, false);
  assert.ok(third.retryAfterSec >= 1);
  sec.resetRateLimits();
  console.log('[PASS] Sliding-window rate limiter verified.');

  console.log('C. Testing HMAC action token signing & tamper rejection...');
  const tok = signActionToken({ act: 'loan_approve', id: 'req1', mid: 'mem1' });
  const verified = verifyActionToken(tok);
  assert.strictEqual(verified.ok, true);
  assert.strictEqual(verified.data.act, 'loan_approve');
  const tampered = tok.slice(0, -1) + (tok.endsWith('a') ? 'b' : 'a');
  assert.strictEqual(verifyActionToken(tampered).ok, false);
  const expired = signActionToken({ act: 'test' }, -5000);
  assert.strictEqual(verifyActionToken(expired).ok, false);
  console.log('[PASS] HMAC action tokens & expiry verified.');

  console.log('D. Testing /api/admin-gate endpoint...');
  let res = createMockRes();
  await adminGate({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.allowedIps, undefined, 'allowedIps hidden when unauthenticated');

  res = createMockRes();
  await adminGate({ method: 'GET', headers: { authorization: 'Bearer ' + sec.PASS_HASH } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(Array.isArray(res.body.allowedIps), 'allowedIps returned for authorized admin Bearer header');

  res = createMockRes();
  await adminGate({ method: 'POST', headers: {}, body: { action: 'verify_passkey', role: 'a', passHash: 'invalid' } }, res);
  assert.strictEqual(res.statusCode, 403);

  res = createMockRes();
  await adminGate({ method: 'POST', headers: {}, body: { action: 'add_ip', ip: '8.8.8.8' } }, res);
  assert.strictEqual(res.statusCode, 403);
  console.log('[PASS] /api/admin-gate contracts verified.');

  console.log('E. Testing /api/db auth guards...');
  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: '{bad_json' }, res);
  assert.strictEqual(res.statusCode, 400);

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { members: [], villages: [] } }, res);
  assert.strictEqual(res.statusCode, 403);

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'ask_existing_applicants' } }, res);
  assert.strictEqual(res.statusCode, 403);
  console.log('[PASS] /api/db auth & validation guards verified.');

  console.log('F. Testing /api/mail-notify, /api/monthly-report, /api/mail-action & assetlinks...');
  res = createMockRes();
  await mailNotify({ method: 'POST', headers: {}, body: { event: 'test_email' } }, res);
  assert.strictEqual(res.statusCode, 403);

  res = createMockRes();
  await mailNotify({ method: 'POST', headers: {}, body: { event: 'broadcast_customer_email', payload: { subject: 'Hi', message: 'Test' } } }, res);
  assert.strictEqual(res.statusCode, 403);

  res = createMockRes();
  await monthlyReport({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.statusCode, 403);

  res = createMockRes();
  await mailAction({ method: 'GET', query: { token: 'invalid.token' } }, res);
  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(res.headers['x-frame-options'], 'DENY');
  assert.strictEqual(res.headers['referrer-policy'], 'no-referrer');
  assert.ok(String(res.headers['content-security-policy'] || '').includes("frame-ancestors 'none'"));

  res = createMockRes();
  assetlinks({ method: 'GET' }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body[0].target.package_name, 'in.gangayafinance.app');
  assert.strictEqual(typeof isMailConfigured(), 'boolean');
  const prevPass = process.env.GMAIL_APP_PASSWORD;
  delete process.env.GMAIL_APP_PASSWORD;
  const noCreds = await sendGmailSmtp({ to: 'test@example.com', subject: 'Hi', html: '<p>Hi</p>' });
  assert.strictEqual(noCreds.code, 'NO_GMAIL_CREDS');
  if (prevPass !== undefined) process.env.GMAIL_APP_PASSWORD = prevPass;
  console.log('[PASS] Mail, report, CSP & assetlinks contracts verified.');

  console.log('G. Testing Strong Password / DOB rules, Application Deduplication, Payment Agent & Evening Report...');
  assert.strictEqual(Boolean(sec.parseValidDob('1995-05-12')), true);
  assert.strictEqual(sec.parseValidDob('2018-01-01'), null, 'Under-18 DOB must be rejected');
  assert.strictEqual(sec.parseValidDob(''), null, 'Empty DOB must be rejected');
  assert.strictEqual(sec.validateStrongPassword(['Dinesh', '@1995!'].join(''), { name: 'dinesh', phone: '6300000079', dob: '1995-05-12' }).ok, false, 'Password containing name/year must be rejected');
  assert.strictEqual(sec.validateStrongPassword(['6300000079', '@Ab'].join(''), { name: 'dinesh', phone: '6300000079', dob: '1995-05-12' }).ok, false, 'Password containing phone must be rejected');
  assert.strictEqual(sec.validateStrongPassword(['weak', '1234'].join(''), { name: 'dinesh', phone: '6300000079', dob: '1995-05-12' }).ok, false, 'Missing upper/special must be rejected');
  assert.strictEqual(sec.validateStrongPassword(['Khata', '@92', 'Vz!'].join(''), { name: 'dinesh', phone: '6300000079', dob: '1995-05-12' }).ok, true);

  const deduped = dedupeApplications([
    { id: 'GFAPP1', name: 'dinesh', phone: '6300000079', email: 'old@gmail.com', ts: 1000, status: 'pending' },
    { id: 'GFAPP2', name: 'dinesh', phone: '6300000079', email: 'new@gmail.com', ts: 2000, status: 'completed' }
  ]);
  assert.strictEqual(deduped.length, 1, 'Duplicate applications for same phone must collapse');
  assert.strictEqual(deduped[0].email, 'new@gmail.com');

  const todayIst = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const agentDb = {
    villages: [{ id: 'v1', name: 'Guntur', day: 0 }],
    members: [{ id: 'm1', name: 'Test Borrower', phone: '9000000001', email: 'test@example.com', vid: 'v1', arch: false }],
    txns: [{ id: 'l1', mid: 'm1', type: 'loan', amt: 5000, repay: 6000, inst: 300, d: todayIst, ts: Date.now() - 50000 }],
    rcpts: [],
    proofs: [
      { id: 'pf1', mid: 'm1', amt: 300, utr: '123456789012', img: 'data:image/jpeg;base64,AA==', status: 'pending', d: todayIst, ts: Date.now() - 1000 },
      { id: 'pf2', mid: 'm1', amt: 99999, utr: 'badutr', img: 'data:image/jpeg;base64,AA==', status: 'pending', d: todayIst, ts: Date.now() - 500 }
    ],
    notifs: [],
    agentRuns: []
  };
  const agentRes = runPaymentVerificationAgent(agentDb, { actor: 'test_agent' });
  assert.strictEqual(agentRes.verifiedCount, 1, 'Eligible pending proof must be verified and credited');
  assert.strictEqual(agentRes.flaggedCount, 1, 'Overpayment/invalid UTR proof must be flagged for manual review');
  assert.strictEqual(agentDb.txns.filter(t => t.type === 'pay').length, 1);
  assert.strictEqual(agentDb.rcpts.length, 1);
  assert.strictEqual(agentDb.proofs[0].status, 'verified');

  const evRep = buildEveningReportEmail(agentDb, todayIst, agentRes);
  assert.ok(evRep.html.includes('GF') && evRep.subject.includes('Evening Report'), 'Evening report must summarize credited receipts');

  res = createMockRes();
  await paymentAgentApi({ method: 'POST', headers: {}, body: {} }, res);
  assert.strictEqual(res.statusCode, 403, '/api/payment-agent must reject unauthenticated calls');

  res = createMockRes();
  await eveningReportApi({ method: 'POST', headers: {}, body: {} }, res);
  assert.strictEqual(res.statusCode, 403, '/api/evening-report must reject unauthenticated calls');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'customer_setup_security', phone: '9494201305', dob: '2020-01-01', password: 'Weak' } }, res);
  assert.ok([400, 403, 404, 409].includes(res.statusCode), 'Underage/mismatched setup security request must be rejected');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'complete_password_reset', token: 'invalid.token', dob: '1995-05-12', password: ['Khata', '@92', 'Vz!'].join('') } }, res);
  assert.strictEqual(res.statusCode, 400, 'Tampered reset token must fail 400');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'request_password_reset', phone: '9494201305', dob: '' } }, res);
  assert.strictEqual(res.statusCode, 400, 'Reset password without valid DOB must fail 400');
  console.log('[PASS] Password/DOB policy, Dedupe, Payment Agent, Evening Report & endpoints verified.');

  console.log('H. Testing RBAC (Collector vs Admin), Logout Revocation, Validator, Mail Header Sanitizer & Backup...');
  const { z } = require('../lib/validate');
  const { sanitizeMailHeader } = require('../lib/mailer');
  const backupApi = require('../api/backup');

  const valRes = z.object({ name: z.string().min(2), amt: z.number().int().positive() }).safeParse({ name: 'Adeep', amt: 500 });
  assert.strictEqual(valRes.ok, true);
  assert.strictEqual(z.object({ amt: z.number().int().positive() }).safeParse({ amt: -10 }).ok, false);
  assert.strictEqual(sanitizeMailHeader("Alert\r\nBcc: evil@attacker.com\0"), 'Alert Bcc: evil@attacker.com');

  const collectorTok = signActionToken({ act: 'staff_session', role: 'f' }, 60000);
  for (const [epName, fn, reqObj] of [
    ['/api/payment-agent', paymentAgentApi, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { dryRun: true } }],
    ['/api/evening-report', eveningReportApi, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { previewOnly: true } }],
    ['/api/monthly-report', monthlyReport, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { previewOnly: true } }],
    ['/api/backup', backupApi, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { action: 'create_backup' } }],
    ['/api/mail-notify', mailNotify, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { event: 'test_email' } }],
    ['/api/admin-gate', adminGate, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { action: 'add_ip', ip: '1.2.3.4' } }],
    ['/api/db', dbHandler, { method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { action: 'ask_existing_applicants' } }]
  ]) {
    const cr = createMockRes();
    await fn(reqObj, cr);
    assert.strictEqual(cr.statusCode, 403, `Collector role must be blocked 403 from Admin endpoint ${epName}`);
  }

  // Backup unauthenticated check & Admin restore verification check
  res = createMockRes();
  await backupApi({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.statusCode, 403, '/api/backup GET without Admin must fail 403');

  // Verify token revocation & login CAPTCHA in lib/session
  const { getStaffSession, issueLoginCaptcha, verifyLoginCaptcha } = require('../lib/session');
  const revTok = signActionToken({ act: 'staff_session', role: 'f' }, 60000);
  const actualNonce = verifyActionToken(revTok).data.nonce;
  assert.strictEqual(getStaffSession({ headers: { 'x-staff-token': revTok } }, null, { revokedNonces: [] }).ok, true);
  assert.strictEqual(getStaffSession({ headers: { 'x-staff-token': revTok } }, null, { revokedNonces: [actualNonce] }).ok, false, 'Revoked nonce must be rejected');

  res = createMockRes();
  await adminGate({ method: 'GET', headers: {}, query: { captcha: '1' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.body.captchaToken && res.body.svg && res.body.question, 'CAPTCHA endpoint must return challenge + SVG');

  const capObj = issueLoginCaptcha();
  const parts = capObj.question.match(/^(\d+)\s*\+\s*(\d+)/);
  const rightAns = String(Number(parts[1]) + Number(parts[2]));
  const fakeCapDb = { usedActionNonces: [] };
  assert.strictEqual(verifyLoginCaptcha(capObj.captchaToken, '999999', fakeCapDb).ok, false, 'Wrong CAPTCHA answer must fail');
  assert.strictEqual(verifyLoginCaptcha(capObj.captchaToken, rightAns, fakeCapDb).ok, true, 'Correct CAPTCHA answer must pass');
  assert.strictEqual(verifyLoginCaptcha(capObj.captchaToken, rightAns, fakeCapDb).ok, false, 'Replayed CAPTCHA token must fail');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'customer_login', phone: '9494201305', password: 'x' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Customer login without CAPTCHA must fail 403');
  assert.strictEqual(res.body.captchaError, true);

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'verify_customer_otp', challengeId: 'cotp_invalid', code: '123456' } }, res);
  assert.strictEqual(res.statusCode, 400, 'Invalid/expired customer OTP challenge must fail 400');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'resend_customer_otp', challengeId: 'cotp_invalid' } }, res);
  assert.strictEqual(res.statusCode, 400, 'Invalid/expired resend_customer_otp must fail 400');

  res = createMockRes();
  await adminGate({ method: 'POST', headers: {}, body: { action: 'resend_2fa', challengeId: '2fa_invalid' } }, res);
  assert.strictEqual(res.statusCode, 400, 'Invalid/expired resend_2fa must fail 400');

  res = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { action: 'toggle_customer_otp', enabled: false } }, res);
  assert.strictEqual(res.statusCode, 403, 'Collector role must fail 403 on toggle_customer_otp');

  const { sendCustomerLoginOtpEmail: sendCustOtpFn, sendAdmin2faCodeEmail: sendAdm2faFn } = require('../lib/mailer');
  const otpLogDb = { mailLogs: [], settings: { adminEmail: 'durgasravan21@gmail.com' } };
  const otpRes = await sendCustOtpFn({ name: 'Test', phone: '9494201305', email: 'test@example.com' }, '654321', { ip: '127.0.0.1' }, otpLogDb);
  const twoFaRes = await sendAdm2faFn('durgasravan21@gmail.com', '654321', { ip: '127.0.0.1' }, otpLogDb);
  assert.strictEqual(otpLogDb.mailLogs.length, 2, 'OTP and 2FA dispatches must be logged into db.mailLogs');
  assert.strictEqual(otpLogDb.mailLogs[0].event, 'admin_2fa_otp');
  assert.strictEqual(otpLogDb.mailLogs[1].event, 'customer_login_otp');
  assert.ok(otpRes && twoFaRes && (otpRes.ok || otpRes.error), 'OTP mailer must return structured status/error');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'customer_change_password', phone: '9494201305', newPassword: ['Valid', '@92', 'Secret!'].join('') } }, res);
  assert.strictEqual(res.statusCode, 403, 'Password change without valid session or current password must fail 403');

  // Verify /api/admin-gate logout sets Max-Age=0 + Expires=1970 cookie clear & authenticatedRole stays null
  const logoutRes = createMockRes();
  await adminGate({ method: 'POST', headers: {}, body: { action: 'logout' } }, logoutRes);
  assert.strictEqual(logoutRes.statusCode, 200);
  const sc = [].concat(logoutRes.getHeader('set-cookie') || []).join('; ');
  assert.ok(sc.includes('gf_staff_sess=;') || sc.includes('gf_staff_sess='), 'Logout must clear gf_staff_sess cookie');
  assert.ok(sc.includes('Max-Age=0') && sc.includes('Expires=Thu, 01 Jan 1970'), 'Logout cookie clear must include Max-Age=0 and Expires=1970');
  const postLogoutGate = createMockRes();
  await adminGate({ method: 'GET', headers: {} }, postLogoutGate);
  assert.strictEqual(postLogoutGate.body.authenticatedRole, null, 'Post-logout GET /api/admin-gate must report authenticatedRole: null');

  // Verify /api/auto-reminders security, chat spoofing guard, oversized password guard & reminder digest builder
  const autoRemApi = require('../api/auto-reminders');
  const { buildPendingReminderAdminEmail } = require('../lib/mailer');
  const { hashPasswordScrypt, verifyStoredPassword } = require('../lib/security');

  res = createMockRes();
  await autoRemApi({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.statusCode, 403, '/api/auto-reminders unauthenticated GET must fail 403');

  res = createMockRes();
  await autoRemApi({ method: 'POST', headers: { 'x-staff-token': collectorTok }, body: {} }, res);
  assert.strictEqual(res.statusCode, 403, '/api/auto-reminders must block Collector role 403');

  res = createMockRes();
  await mailNotify({ method: 'POST', headers: { 'x-staff-token': collectorTok }, body: { event: 'reminder_single', payload: { mid: 'm1' } } }, res);
  assert.strictEqual(res.statusCode, 403, '/api/mail-notify reminder_single must block Collector role 403');

  assert.throws(() => hashPasswordScrypt('A'.repeat(200)), /out of bounds/i, 'Oversized password must be rejected before scrypt');
  assert.strictEqual(verifyStoredPassword('A'.repeat(200), '', 'scrypt$00$00'), false, 'Oversized login password must fail fast');

  const cloudSample = {
    members: [{ id: 'm1', phone: '9494201305', trustedDevices: [] }],
    chats: { m1: [{ f: 'a', t: 'Official notice', ts: 1000 }] }
  };
  dbHandler._applyScopedCustomerUpdate(cloudSample, cloudSample.members[0], {
    members: [{ id: 'm1', trustedDevices: ['dev1', 'x'.repeat(80), 123] }],
    chats: {
      m1: [
        { f: 'a', t: 'Fake Admin Override', ts: 2000 },
        { f: 'm', t: 'Borrower legitimate reply', ts: 3000 }
      ]
    }
  }, '127.0.0.1');
  assert.strictEqual(cloudSample.members[0].trustedDevices.length, 1, 'Oversized/non-string trustedDevices must be stripped');
  assert.strictEqual(cloudSample.chats.m1[0].f, 'a', 'Existing Admin chat message must remain untouched');
  assert.strictEqual(cloudSample.chats.m1.filter((c) => c.t === 'Fake Admin Override')[0].f, 'm', 'Borrower cannot spoof f:a admin sender');
  assert.strictEqual(cloudSample.chats.m1.length, 3, 'Existing + new sanitized messages preserved');

  const digestEmail = buildPendingReminderAdminEmail({}, '2026-12-06', {
    pendingProofs: 2,
    pendingLoans: 1,
    totalPendingItems: 3,
    dueTodayCount: 4,
    overdueCount: 2,
    totalDueRs: 18500,
    emailsSent: 5,
    overdueSample: [{ name: 'Rama Rao', village: 'Guntur', reason: 'Overdue (7d+)', dueRs: 4500 }]
  });
  assert.ok(digestEmail.subject.includes('3 Pending') && digestEmail.html.includes('Rama Rao'), 'Admin pending reminder email must summarize queue & overdue accounts');

  console.log('[PASS] RBAC, token revocation, CAPTCHA, auto-reminders auth, chat anti-spoof & scrypt bounds verified.');

  console.log('I. Testing Quarterly Urgency Loan Quota, Proof Packet Validation, Media Gate & Priority Email...');
  const { getIstQuarterInfo, sanitizeUrgencyLoanFields } = require('../lib/security');
  const { buildEventEmail } = require('../lib/mailer');
  const samplePngB64 = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52]).toString('base64');

  const q4 = getIstQuarterInfo('2026-12-06');
  assert.strictEqual(q4.key, '2026-Q4');
  assert.strictEqual(q4.nextQuarterKey, '2027-Q1');
  assert.strictEqual(sanitizeUrgencyLoanFields({ isUrgent: true, urgency: { category: 'medical', reason: 'short' } }).ok, false, 'Short reason / missing proof fields must be rejected');
  assert.strictEqual(sanitizeUrgencyLoanFields({
    isUrgent: true,
    urgency: {
      category: 'medical',
      reason: 'Emergency surgery admission deposit needed urgently today',
      issuer: 'GGH Guntur Hospital',
      docRef: 'IP-98123',
      incidentDate: '2026-12-06',
      neededBy: '2026-12-07',
      payoutMode: 'cash_today',
      contactName: 'Dr. Prasad',
      contactPhone: '9876543210',
      declared: true
    },
    urgencyProofImg: samplePngB64
  }).ok, true, 'Complete urgency packet with valid PNG magic bytes must pass');

  const urgDb = {
    members: [{ id: 'm1', name: 'Rama Rao', phone: '9494201305', trustedDevices: [] }],
    reqs: [],
    auditLogs: []
  };
  const validUrgItem = {
    id: 'urg_1',
    mid: 'm1',
    amt: 5000,
    repay: 6000,
    inst: 600,
    tenure: 10,
    isUrgent: true,
    kind: 'urgency',
    urgency: {
      category: 'medical',
      reason: 'Emergency surgery admission deposit needed urgently today',
      issuer: 'GGH Guntur Hospital',
      docRef: 'IP-98123',
      incidentDate: '2026-12-06',
      neededBy: '2026-12-07',
      payoutMode: 'cash_today',
      contactName: 'Dr. Prasad',
      contactPhone: '9876543210',
      declared: true
    },
    urgencyProofImg: samplePngB64
  };
  dbHandler._applyScopedCustomerUpdate(urgDb, urgDb.members[0], { reqs: [validUrgItem] }, '127.0.0.1');
  assert.strictEqual(urgDb.reqs.length, 1, 'First urgency loan in quarter must be stored');
  assert.strictEqual(urgDb.reqs[0].isUrgent, true);
  assert.ok(urgDb.reqs[0].quarterKey, 'Quarter key must be stamped server-side');

  // Attempt a 2nd urgency loan in the SAME quarter -> must be blocked!
  dbHandler._applyScopedCustomerUpdate(urgDb, urgDb.members[0], { reqs: [Object.assign({}, validUrgItem, { id: 'urg_2', amt: 8000, repay: 9600 })] }, '127.0.0.1');
  assert.strictEqual(urgDb.reqs.length, 1, 'Second urgency loan in the same quarter must be blocked');

  const urgEmail = buildEventEmail('loan_request', urgDb.reqs[0], urgDb);
  assert.ok(urgEmail.subject.includes('URGENT QUARTERLY LOAN') && urgEmail.html.includes('GGH Guntur Hospital') && urgEmail.html.includes('IP-98123'), 'Admin email must show URGENT badge and proof fields');

  res = createMockRes();
  await dbHandler({ method: 'GET', headers: {}, query: { media: 'urgency', id: 'nonexistent' } }, res);
  assert.ok(res.statusCode === 403 || res.statusCode === 404, 'Unauthenticated urgency media fetch must fail 403/404');

  console.log('[PASS] Quarterly urgency loan quota, full proof packet validation, media guard & email alert verified.');

  console.log('J. Testing Single-Use Portal Link, Ephemeral Session Cookie & Custom GangayaPay UPI Gateway...');
  const portalLinkApi = require('../lib/portalLinkHandler');
  const pgwApi = require('../lib/paymentGatewayHandler');
  const { issueCustomerPortalLink } = require('../lib/mailer');
  const { setHttpOnlySessionCookie } = require('../lib/security');

  const ptPayUrl = issueCustomerPortalLink({ id: 'm1', phone: '9494201305', secVer: 1 }, { openPay: true, payAmt: 600, targetTab: 'loan' });
  assert.ok(ptPayUrl.includes('?pt=') && ptPayUrl.includes('&pay=1'), 'Payment email portal link must carry signed ?pt= token & pay=1 flag');
  const ptGenUrl = issueCustomerPortalLink({ id: 'm1', phone: '9494201305', secVer: 1 }, { openPay: false, targetTab: 'helpdesk' });
  assert.ok(ptGenUrl.includes('?pt=') && !ptGenUrl.includes('pay=1'), 'General notice link must carry ?pt= without forcing pay modal');

  res = createMockRes();
  await portalLinkApi({ method: 'POST', headers: {}, body: { pt: '' } }, res);
  assert.strictEqual(res.statusCode, 400, 'Missing portal token must fail 400');

  res = createMockRes();
  await portalLinkApi({ method: 'POST', headers: {}, body: { pt: 'tampered.token' } }, res);
  assert.strictEqual(res.statusCode, 400, 'Tampered portal token must fail 400');

  res = createMockRes();
  await pgwApi({ method: 'POST', headers: {}, body: { action: 'create_order', amt: 500 } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated payment gateway order creation must fail 403');

  res = createMockRes();
  await pgwApi({ method: 'POST', headers: {}, body: { action: 'submit_payment', amt: 500, utr: '123456789012', img: samplePngB64 } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated payment gateway submission must fail 403');

  const epRes = createMockRes();
  setHttpOnlySessionCookie(epRes, 'gf_cust_sess', 'ephem_tok', null, { headers: {} });
  const epCookie = [].concat(epRes.getHeader('set-cookie') || []).join('; ');
  assert.ok(epCookie.includes('HttpOnly') && !epCookie.includes('Max-Age=') && !epCookie.includes('Expires='), 'Ephemeral email session cookie must omit Max-Age/Expires so it expires on tab/browser close');

  const gwMail = buildEventEmail('payment_proof', {
    id: 'pf_gw1',
    mid: 'm1',
    amt: 600,
    utr: '432109876543',
    d: '2026-12-06',
    gateway: 'gangaya_direct',
    gatewayApp: 'PhonePe',
    gatewayOrderId: 'GPAY-TEST1',
    submissionReceiptNo: 'GPRC-20261206-AA11'
  }, urgDb);
  assert.ok(gwMail.subject.includes('GangayaPay Confirmation') && gwMail.html.includes('PhonePe') && gwMail.html.includes('GPRC-20261206-AA11'), 'Admin email must include GangayaPay app, Order ID & Submission Receipt');

  // Verify customer tab (?role=c) cannot receive staff scope or stall even when staff cookie is present
  const admTokSample = signActionToken({ act: 'staff_session', role: 'a' }, 60000);
  res = createMockRes();
  await dbHandler({ method: 'GET', headers: { cookie: `gf_staff_sess=${encodeURIComponent(admTokSample)}` }, query: { role: 'c', lite: '1' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.scope, 'public', 'Customer tab request (?role=c) must not receive staff scope from ambient Admin cookie');

  // Verify fixed non-editable amount options, gateway_webhook auth & 15-min inactivity timeout
  assert.deepStrictEqual(pgwApi._getAllowedFixedAmounts({ dueRs: 12600, activeInstRs: 600 }), [600, 1200, 12600], 'Fixed payable tiers must be strictly [1wk, 2wk, fullDue]');
  res = createMockRes();
  await pgwApi({ method: 'POST', headers: {}, body: { action: 'gateway_webhook', orderId: 'GPAY-1', utr: '123456789012' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated gateway_webhook must fail 403');
  res = createMockRes();
  await pgwApi({ method: 'POST', headers: {}, body: { action: 'check_status', orderId: 'GPAY-1' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated check_status must fail 403');

  const { CUSTOMER_IDLE_TIMEOUT_MS, STAFF_IDLE_TIMEOUT_MS, BROWSER_IDLE_TIMEOUT_MS, isNativeAppRequest, verifyCustomerTokenWithDb } = require('../lib/session');
  assert.strictEqual(CUSTOMER_IDLE_TIMEOUT_MS, 30 * 86400 * 1000, 'Native installed app customer session must persist for 30 days');
  assert.strictEqual(STAFF_IDLE_TIMEOUT_MS, 7 * 86400 * 1000, 'Native installed app staff session must persist for 7 days');
  assert.strictEqual(BROWSER_IDLE_TIMEOUT_MS, 15 * 60 * 1000, 'Browser & Add-to-Home-Screen idle timeout must be 15 minutes');
  assert.strictEqual(isNativeAppRequest({ headers: { 'x-gf-app': 'web' } }, {}), false, 'Browser header must NOT be treated as native installed app');
  assert.strictEqual(isNativeAppRequest({ headers: { 'user-agent': 'Mozilla/5.0 Chrome/130' } }, {}), false, 'Chrome desktop UA must NOT be treated as native installed app');
  assert.strictEqual(isNativeAppRequest({ headers: { 'user-agent': 'GangayaFinanceApp/1.0' } }, {}), true, 'GangayaFinanceApp UA must be recognized as native installed app');
  assert.strictEqual(isNativeAppRequest({ headers: { referer: 'android-app://in.gangayafinance.app' } }, {}), true, 'TWA android-app referrer must be recognized as native installed app');

  // Native installed app tokens (app: 1) remain valid across 4h/2d leaves up to 7d/30d
  const idleTok = signActionToken({ act: 'staff_session', role: 'f', app: 1 }, 7 * 86400 * 1000);
  const idleNonce = verifyActionToken(idleTok).data.nonce;
  assert.strictEqual(getStaffSession({ headers: { 'x-staff-token': idleTok } }, null, { revokedNonces: [], sessionLastActive: { [idleNonce]: Date.now() - (4 * 3600 * 1000) } }).ok, true, 'Native app staff session left idle 4h must remain logged in');
  const expiredStaffDb = { revokedNonces: [], sessionLastActive: { [idleNonce]: Date.now() - (8 * 86400 * 1000) } };
  assert.strictEqual(getStaffSession({ headers: { 'x-staff-token': idleTok } }, null, expiredStaffDb).ok, false, 'Native app staff session idle > 7d must expire');

  const idleCustTok = signActionToken({ act: 'cust_session', mid: 'm1', phone: '9494201305', secVer: 1, app: 1 }, 30 * 86400 * 1000);
  const idleCustNonce = verifyActionToken(idleCustTok).data.nonce;
  assert.ok(verifyCustomerTokenWithDb(idleCustTok, {
    revokedNonces: [],
    members: [{ id: 'm1', phone: '9494201305', secVer: 1 }],
    sessionLastActive: { [idleCustNonce]: Date.now() - (2 * 86400 * 1000) }
  }), 'Native app customer session left idle for 2 days must remain logged in');
  assert.strictEqual(verifyCustomerTokenWithDb(idleCustTok, {
    revokedNonces: [],
    members: [{ id: 'm1', phone: '9494201305', secVer: 1 }],
    sessionLastActive: { [idleCustNonce]: Date.now() - (31 * 86400 * 1000) }
  }), null, 'Native app customer session idle > 30d must expire');

  // Browser & Add-to-Home-Screen tokens (app: 0) MUST expire at 15 minutes idle!
  const webStaffTok = signActionToken({ act: 'staff_session', role: 'f', app: 0 }, 12 * 3600 * 1000);
  const webStaffNonce = verifyActionToken(webStaffTok).data.nonce;
  assert.strictEqual(getStaffSession({ headers: { 'x-staff-token': webStaffTok } }, null, { revokedNonces: [], sessionLastActive: { [webStaffNonce]: Date.now() - (5 * 60 * 1000) } }).ok, true, 'Browser staff session active within 15m stays valid');
  assert.strictEqual(getStaffSession({ headers: { 'x-staff-token': webStaffTok } }, null, { revokedNonces: [], sessionLastActive: { [webStaffNonce]: Date.now() - (16 * 60 * 1000) } }).ok, false, 'Browser staff session idle > 15m MUST expire');

  const webCustTok = signActionToken({ act: 'cust_session', mid: 'm1', phone: '9494201305', secVer: 1, app: 0 }, 12 * 3600 * 1000);
  const webCustNonce = verifyActionToken(webCustTok).data.nonce;
  assert.ok(verifyCustomerTokenWithDb(webCustTok, {
    revokedNonces: [],
    members: [{ id: 'm1', phone: '9494201305', secVer: 1 }],
    sessionLastActive: { [webCustNonce]: Date.now() - (5 * 60 * 1000) }
  }), 'Browser/A2HS customer session active within 15m stays valid');
  assert.strictEqual(verifyCustomerTokenWithDb(webCustTok, {
    revokedNonces: [],
    members: [{ id: 'm1', phone: '9494201305', secVer: 1 }],
    sessionLastActive: { [webCustNonce]: Date.now() - (16 * 60 * 1000) }
  }), null, 'Browser/A2HS customer session idle > 15m MUST expire');

  const { PASS_HASH } = require('../lib/security');
  const fs = require('fs');
  const pgwSrc = fs.readFileSync(require.resolve('../lib/paymentGatewayHandler'), 'utf8');
  assert.strictEqual(pgwSrc.includes('GangayaPay App Callback'), false, 'Untrusted browser URL callback auto-settlement must not exist');
  assert.ok(pgwSrc.includes('x-webhook-signature') && pgwSrc.includes('amtMatches') && pgwSrc.includes('buildSettlementSeal'), 'Gateway verification must require server/PSP cryptographic verification, amount match, and settlement seal');
  assert.ok(pgwSrc.includes("status: 'EXPIRED'") && pgwSrc.includes("url.protocol !== 'https:'"), 'Gateway backend must enforce order expiration and HTTPS-only PSP status endpoints');

  const appSrc = fs.readFileSync(require.resolve('../assets/app.js'), 'utf8');
  assert.strictEqual(appSrc.includes('window.__gwOrder'), false, 'Gateway order state must stay inside private closure, not window.__gwOrder');
  assert.strictEqual(appSrc.includes('window.__lastGwSuccess'), false, 'Gateway success state must stay inside private closure, not window.__lastGwSuccess');
  assert.strictEqual(/window\.__(pendingCustOtp|pending2fa|custToken|custAuthHash|loginCaptcha|ephemeralEmailSession)/.test(appSrc), false, 'Auth/OTP state must stay inside private closure, not window');
  assert.strictEqual(appSrc.includes('gw_utr'), false, 'Manual UTR input must be absent from Checkout');
  assert.ok(appSrc.includes('_nativeFetch') && appSrc.includes('_GW_VERIFIED_SYM'), 'Client gateway must resist console fetch/function spoofing');
  assert.ok(appSrc.includes('safeJson') && !/\bfetch\(['"`]\/api\//.test(appSrc), 'All client /api/ calls must use hardened safeFetch');

  const dbSrc = fs.readFileSync(require.resolve('../api/db'), 'utf8');
  assert.strictEqual(/action\s*===\s*['"]customer_login['"][\s\S]{0,2500}mailError/.test(dbSrc), false, 'Public customer_login must not expose raw mailError');
  const mailerSrc = fs.readFileSync(require.resolve('../lib/mailer'), 'utf8');
  assert.strictEqual(/\?ac=adm/.test(mailerSrc), false, 'Admin notification emails must use /admin route instead of ?ac=adm');
  assert.strictEqual(/ctaHref:\s*['"]#(vr|co)['"]/.test(mailerSrc), false, 'Admin pending reminder email must not contain broken #vr/#co routes');
  const redirSrc = fs.readFileSync(require.resolve('../redirect.html'), 'utf8');
  assert.ok(redirSrc.includes('window.location.replace(target)'), 'redirect.html must automatically redirect visitors');
  const robotsTxt = fs.readFileSync(require.resolve('../robots.txt'), 'utf8');
  assert.ok(robotsTxt.includes('Disallow: /admin'), 'robots.txt must disallow /admin');

  // Verify NPCI raw-@ UPI QR links never percent-encode '@' to '%40' and manualQr omits am= & tn= to avoid bank P2P limits
  const pgwMod = require('../lib/paymentGatewayHandler');
  if (typeof pgwMod._buildUpiAppLinks === 'function') {
    const sampleLinks = pgwMod._buildUpiAppLinks({ vpa: '9398011913@superyes', firm: 'Gangaya Finance', amt: 1500, orderId: 'GPAY-TEST1', mid: 'm1', custName: 'Raju' });
    assert.ok(sampleLinks.manualQr.includes('pa=9398011913@superyes') && !sampleLinks.manualQr.includes('%40'), 'UPI QR pa= must keep raw @ (never %40)');
    assert.ok(!sampleLinks.manualQr.includes('&am=') && !sampleLinks.manualQr.includes('&tn='), 'Default No-Limit manualQr must omit am= & tn= when unverified');
  }

  // Verify expired signed gateway order is strictly rejected on check_status & submit_payment using a real active member
  const { computeBorrowerBalancesPaise } = require('../lib/ledgerMath');
  const admDbRes = createMockRes();
  await dbHandler({ method: 'GET', headers: { authorization: 'Bearer ' + PASS_HASH }, query: { lite: '1' } }, admDbRes);
  const admData = admDbRes.body || {};
  const liveM = (admData.members || []).find((x) => x && !x.arch && !x.blocked && computeBorrowerBalancesPaise(admData, x.id).dueRs > 0);
  if (liveM) {
    const liveBal = computeBorrowerBalancesPaise(admData, liveM.id);
    const liveAmt = pgwApi._getAllowedFixedAmounts(liveBal)[0] || liveBal.dueRs;
    const expOrdTok = signActionToken({ act: 'gpay_order', orderId: 'GPAY-EXP1', mid: liveM.id, amt: liveAmt, vpa: 'gangaya@upi', expiresAt: Date.now() - 60000 }, 300000);
    const custExpTok = signActionToken({ act: 'cust_session', mid: liveM.id, phone: liveM.phone, secVer: liveM.secVer || 1 }, 300000);
    res = createMockRes();
    await pgwApi({ method: 'POST', headers: { 'x-cust-token': custExpTok }, body: { action: 'check_status', orderId: 'GPAY-EXP1', orderToken: expOrdTok } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.expired, true, 'Expired gateway order check_status must return expired: true');
    assert.strictEqual(res.body.settled, false, 'Expired gateway order must NEVER settle');
    assert.strictEqual(res.body.status, 'EXPIRED');

    res = createMockRes();
    await pgwApi({ method: 'POST', headers: { 'x-cust-token': custExpTok }, body: { action: 'submit_payment', orderId: 'GPAY-EXP1', orderToken: expOrdTok, amt: liveAmt, utr: '123456789012', img: samplePngB64 } }, res);
    assert.strictEqual(res.statusCode, 410, 'Expired gateway order submit_payment must fail 410');
  }

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'record_payment', mid: 'p46ii57o', amt: 600, mode: 'cash' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated record_payment must fail 403');
  if (liveM) {
    res = createMockRes();
    await dbHandler({ method: 'POST', headers: { authorization: 'Bearer ' + PASS_HASH }, body: { action: 'record_payment', mid: liveM.id, amt: 9999999, mode: 'cash' } }, res);
    assert.strictEqual(res.statusCode, 400, 'Overpayment via record_payment must fail 400');
  }

  const { buildUpiAppLinks: _unusedBuild } = pgwApi;
  assert.strictEqual(pgwSrc.includes('tez://upi/pay?'), false, 'Google Pay intent must avoid blocked P2P tez:// scheme when unverified');

  // Verify Option 2 RBAC & expiry checks: unauth / Collector / Borrower blocked from admin_confirm_order; expired order blocked from request_admin_confirm
  res = createMockRes();
  await pgwApi({ method: 'POST', headers: {}, body: { action: 'request_admin_confirm', orderId: 'GPAY-ANY' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated request_admin_confirm must fail 403');
  const collTok = signActionToken({ act: 'staff_session', role: 'f' }, 60000);
  res = createMockRes();
  await pgwApi({ method: 'POST', headers: { 'x-staff-token': collTok }, body: { action: 'admin_confirm_order', orderId: 'GPAY-ANY' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Collector role must fail 403 on admin_confirm_order');
  res = createMockRes();
  await pgwApi({ method: 'POST', headers: { 'x-staff-token': collTok }, body: { action: 'admin_reject_order', orderId: 'GPAY-ANY' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Collector role must fail 403 on admin_reject_order');
  if (liveM) {
    const liveBal2 = computeBorrowerBalancesPaise(admData, liveM.id);
    const liveAmt2 = pgwApi._getAllowedFixedAmounts(liveBal2)[0] || liveBal2.dueRs;
    const expOrdTok2 = signActionToken({ act: 'gpay_order', orderId: 'GPAY-EXP2', mid: liveM.id, amt: liveAmt2, vpa: 'gangaya@upi', expiresAt: Date.now() - 60000 }, 300000);
    const custTok2 = signActionToken({ act: 'cust_session', mid: liveM.id, phone: liveM.phone, secVer: liveM.secVer || 1 }, 300000);
    res = createMockRes();
    await pgwApi({ method: 'POST', headers: { 'x-cust-token': custTok2 }, body: { action: 'request_admin_confirm', orderId: 'GPAY-EXP2', orderToken: expOrdTok2 } }, res);
    assert.strictEqual(res.statusCode, 410, 'Expired order cannot trigger request_admin_confirm (410)');
  }

  // Public unauthenticated /api/db must never expose backup VPA or bank account numbers
  res = createMockRes();
  await dbHandler({ method: 'GET', headers: {}, query: { lite: '1' } }, res);
  assert.strictEqual(res.body.settings.bankAcc, undefined, 'Public DB response must redact bankAcc');
  assert.strictEqual(res.body.settings.bankIfsc, undefined, 'Public DB response must redact bankIfsc');
  assert.strictEqual(res.body.settings.upiId2, undefined, 'Public DB response must redact upiId2');

  res = createMockRes();
  await pgwApi({ method: 'POST', headers: {}, body: { action: 'gateway_webhook', adminHash: PASS_HASH, orderId: 'nonexistent_order', status: 'FAILED', utr: '123456789012' } }, res);
  assert.strictEqual(res.statusCode, 404, 'Unknown order webhook must fail 404 even with Admin hash');

  console.log('K. Testing Situational Expired Email Links, Mandatory Server Field Requests & Admin Notice Acknowledgements...');
  // Expired email portal token returns 410 + situation details (pay) without leaking private fields
  const expPtPay = signActionToken({ act: 'email_portal', mid: (liveM && liveM.id) || 'm_x', phone: (liveM && liveM.phone) || '9494201305', tab: 'loan', openPay: true, payAmt: 600 }, -60000);
  res = createMockRes();
  await portalLinkApi({ method: 'POST', headers: {}, body: { pt: expPtPay } }, res);
  assert.strictEqual(res.statusCode, 410, 'Expired portal link must return 410');
  assert.strictEqual(res.body.reasonCode, 'EXPIRED');
  assert.ok(res.body.situation && res.body.situation.kind === 'pay', 'Expired portal link must report exact situation from HMAC token');

  // Replacement request must reject wrong phone against HMAC payload on server
  res = createMockRes();
  await portalLinkApi({ method: 'POST', headers: {}, body: { action: 'request_replacement_link', pt: expPtPay, phone: '9999999999' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Replacement link with mismatched mobile must fail 403 on server');

  // Expired cust_activate on /api/mail-action returns 410 Expiry Screen with fresh activation form
  const expActTok = signActionToken({ act: 'cust_activate', mid: 'p46ii57o', phone: '9494201305', email: 'test@example.com' }, -60000);
  res = createMockRes();
  await mailAction({ method: 'GET', query: { token: expActTok } }, res);
  assert.strictEqual(res.statusCode, 410, 'Expired activation link GET /api/mail-action must return 410');
  assert.ok(String(res.body).includes('Activation Link Expired') && String(res.body).includes('reissue'), 'Expired activation link must offer fresh link request');

  // RBAC & Server-side verification for create_field_request, submit_field_request, send_admin_notice, acknowledge_admin_notice
  for (const act of ['create_field_request', 'close_field_request', 'send_admin_notice', 'close_admin_notice']) {
    res = createMockRes();
    await dbHandler({ method: 'POST', headers: { 'x-staff-token': collTok }, body: { action: act, title: 'T', message: 'M', fields: ['std:email'] } }, res);
    assert.strictEqual(res.statusCode, 403, `Collector role must be blocked 403 on ${act}`);
  }
  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'submit_field_request', requestId: 'freq_1', values: {} } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated submit_field_request must fail 403');
  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'acknowledge_admin_notice', noticeId: 'antc_1', acknowledged: true } }, res);
  assert.strictEqual(res.statusCode, 403, 'Unauthenticated acknowledge_admin_notice must fail 403');

  if (liveM) {
    const cTokLive = signActionToken({ act: 'cust_session', mid: liveM.id, phone: liveM.phone, secVer: liveM.secVer || 1 }, 60000);
    // Reject unticked acknowledge even when authenticated
    res = createMockRes();
    await dbHandler({ method: 'POST', headers: { 'x-cust-token': cTokLive }, body: { action: 'acknowledge_admin_notice', noticeId: 'antc_nonexistent', acknowledged: false } }, res);
    assert.strictEqual(res.statusCode, 400, 'Acknowledge without acknowledged===true must fail 400 server-side');

    // Public DB & scoped borrower must never allow borrower to tamper adminNotices or normal loan repay math
    const secDbSample = {
      members: [{ id: 'm1', phone: '9494201305', trustedDevices: [] }],
      txns: [],
      reqs: [],
      bugs: [],
      adminNotices: [{ id: 'antc_1', targetMode: 'all', requireAck: true, active: true, acknowledgedBy: {} }],
      fieldRequests: [{ id: 'freq_1', targetMode: 'all', active: true, fields: [], fulfilledBy: {} }]
    };
    dbHandler._applyScopedCustomerUpdate(secDbSample, secDbSample.members[0], {
      reqs: [{ id: 'tamper_req', mid: 'm1', amt: 5000, repay: 100, inst: 1, tenure: 20, by: 'Admin' }],
      adminNotices: [],
      fieldRequests: []
    }, '127.0.0.1');
    assert.strictEqual(secDbSample.adminNotices.length, 1, 'Borrower write must NOT erase server adminNotices');
    assert.strictEqual(secDbSample.fieldRequests.length, 1, 'Borrower write must NOT erase server fieldRequests');
    assert.strictEqual(secDbSample.reqs[0].by, 'Borrower', 'Server must overwrite tampered reqs[].by to Borrower');
    assert.ok(secDbSample.reqs[0].repay >= 6000, 'Server must recompute repayable strictly using calculateLoanMetricsPaise');

    const reqCfDb = {
      customFields: [{ id: 'fld_father', label: 'Father Number', type: 'number', required: true, active: true, ts: 123 }],
      fieldRequests: []
    };
    const pendingWithMissing = dbHandler._computePendingFieldRequests(reqCfDb, { id: 'm1', customData: {} });
    assert.ok(pendingWithMissing.length === 1 && pendingWithMissing[0].id === 'req_required_custom_fields' && pendingWithMissing[0].fields[0].customId === 'fld_father', 'Active required custom fields missing on member must enforce req_required_custom_fields');
    const pendingAfterFill = dbHandler._computePendingFieldRequests(reqCfDb, { id: 'm1', customData: { fld_father: '9876543210' } });
    assert.strictEqual(pendingAfterFill.length, 0, 'Once required custom field is populated, pending requests clear');
  }

  console.log('[PASS] Single-use portal links, fixed amounts, true PSP/bank verification guards, situational expiry & server-enforced prompts verified.');

  console.log('L. Testing Customer Email Footer Privacy, 60s OTP Cooldown, /api/db Pagination & SSE AI Streaming...');
  const custEmailHtml = wrapEmailLayout('CUSTOMER NOTICE', 'Hello Borrower', 'Sub', '<p>Details</p>', [], 'Footer note', { isCustomer: true });
  assert.ok(!custEmailHtml.includes('Open Admin Studio') && !custEmailHtml.includes('/admin'), 'Customer emails must NOT include Open Admin Studio or /admin link');
  const defaultLayoutHtml = wrapEmailLayout('BORROWER NOTICE', 'Default Layout', 'Sub', '<p>Details</p>', [], 'Footer note');
  assert.ok(!defaultLayoutHtml.includes('Open Admin Studio') && !defaultLayoutHtml.includes('/admin'), 'Default wrapEmailLayout without opts must remain customer-safe without Open Admin Studio');
  const sanitizedCustMail = buildCustomerEmailHtml('borrower@example.com', {
    badge: 'OFFICIAL NOTICE',
    title: 'Hello Borrower',
    subtitle: 'Gangaya Finance Admin Studio Alert',
    ctaLabel: 'Open Admin Studio Now',
    ctaUrl: 'https://gangaya-money-lending.vercel.app/admin#fa',
    footerNote: 'Click Open Admin Studio to inspect'
  }, { members: [], settings: {} });
  assert.ok(!/admin\s*studio|\/admin\b|\?ac=adm/i.test(sanitizedCustMail.html), 'buildCustomerEmailHtml must strip any Admin Studio text or /admin URL from customer emails');
  const admEmailHtml = wrapEmailLayout('ADMIN ALERT', 'Admin Notice', 'Sub', '<p>Details</p>', [], 'Footer note', { isCustomer: false });
  assert.ok(admEmailHtml.includes('Open Admin Studio') && admEmailHtml.includes('/admin'), 'Admin emails must retain Open Admin Studio link');

  assert.strictEqual(sec.OTP_COOLDOWN_MS, 60000, 'Strict OTP cooldown must be 60000ms (1 minute)');
  const coolDb = { otpCooldowns: {} };
  assert.strictEqual(sec.checkDbCooldown(coolDb, 'otp:test').allowed, true);
  sec.touchDbCooldown(coolDb, 'otp:test');
  const coolBlocked = sec.checkDbCooldown(coolDb, 'otp:test', 60000);
  assert.strictEqual(coolBlocked.allowed, false, 'Repeated OTP send within 60s must be blocked');
  assert.ok(coolBlocked.retryAfterSec >= 55 && coolBlocked.retryAfterSec <= 60, 'retryAfterSec must report ~60s countdown');

  // Verify /api/db GET section pagination for Staff
  res = createMockRes();
  await dbHandler({ method: 'GET', headers: { authorization: 'Bearer ' + PASS_HASH }, query: { section: 'members', page: '1', limit: '1' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.section, 'members');
  assert.ok(Array.isArray(res.body.items) && res.body.items.length <= 1, 'Paginated GET members limit=1 must return at most 1 item');
  assert.ok(res.body.pagination && res.body.pagination.limit === 1 && res.body.pagination.page === 1, 'Paginated response must include pagination metadata');

  // Verify /api/ai-stream rejects unauthenticated requests & streams SSE tokens for authenticated customer
  res = createMockRes();
  await aiStreamApi({ method: 'POST', headers: {}, body: { prompt: 'What is my due?' } }, res);
  assert.strictEqual(res.statusCode, 403, '/api/ai-stream must block unauthenticated calls with 403');

  if (liveM) {
    const cTokAi = signActionToken({ act: 'cust_session', mid: liveM.id, phone: liveM.phone, secVer: liveM.secVer || 1 }, 60000);
    const admLeakTok = signActionToken({ act: 'staff_session', role: 'a', ip: '47.15.155.46' }, 60000);
    // Even if a staff cookie is present, scope:'client' MUST ignore staff session and isolate purely to the borrower!
    res = createMockRes();
    await aiStreamApi({ method: 'POST', headers: { 'x-cust-token': cTokAi, cookie: `gf_staff_sess=${encodeURIComponent(admLeakTok)}` }, body: { scope: 'client', prompt: 'How much is my due?' } }, res);
    assert.strictEqual(res.statusCode, 200, 'Authenticated customer AI stream must return 200 SSE');
    assert.ok(String(res.getHeader('content-type') || '').includes('text/event-stream'), 'AI stream response Content-Type must be text/event-stream');
    const joinedSse = res.chunks.join('');
    assert.ok(joinedSse.includes('"token"') && joinedSse.includes('"done":true'), 'AI stream must emit token chunks followed by done:true');
    assert.ok(!joinedSse.includes('Portfolio Overview') && !joinedSse.includes('Staff Assistant'), 'Client AI scope must NEVER leak Admin portfolio data even with lingering staff cookie');

    // Asking a different question (KYC) must produce a different intent-specific answer (not the same reply)
    const resKyc = createMockRes();
    await aiStreamApi({ method: 'POST', headers: { 'x-cust-token': cTokAi }, body: { scope: 'client', prompt: 'What is my KYC status?' } }, resKyc);
    const joinedKyc = resKyc.chunks.join('');
    assert.notStrictEqual(joinedSse, joinedKyc, 'Distinct borrower questions must return tailored answers, not identical static text');

    // Asking "any fd ??" in Staff Support or Client scope must return an FD/RD deposit answer (not generic due/payment dump)
    const resFdClient = createMockRes();
    await aiStreamApi({ method: 'POST', query: { json: '1' }, headers: { 'x-cust-token': cTokAi }, body: { scope: 'client', prompt: 'any fd ??', stream: false } }, resFdClient);
    assert.strictEqual(resFdClient.statusCode, 200);
    assert.ok(String(resFdClient.body.answer || '').includes('FD') || String(resFdClient.body.answer || '').includes('Fixed Deposit'), 'FD question must receive an FD/RD-specific answer');

    const resFdStaff = createMockRes();
    await aiStreamApi({ method: 'POST', query: { json: '1' }, headers: { 'x-staff-token': admLeakTok }, body: { scope: 'staff', mid: liveM.id, prompt: 'any fd ??', stream: false } }, resFdStaff);
    assert.strictEqual(resFdStaff.statusCode, 200);
    assert.ok(String(resFdStaff.body.answer || '').includes('FD') || String(resFdStaff.body.answer || '').includes('Fixed Deposit'), 'Staff Focus Borrower FD question must receive FD/RD summary, not generic balance');

    // Asking "any late payment?" must return Late Payment & Overdue Check (not generic balance/payment dump)
    const resLateStaff = createMockRes();
    await aiStreamApi({ method: 'POST', query: { json: '1' }, headers: { 'x-staff-token': admLeakTok }, body: { scope: 'staff', mid: liveM.id, prompt: 'any late payment?', stream: false } }, resLateStaff);
    assert.strictEqual(resLateStaff.statusCode, 200);
    assert.ok(String(resLateStaff.body.answer || '').includes('Late Payment & Overdue Check'), 'Staff "any late payment?" query must receive Late Payment & Overdue Check answer');

    // Cross-borrower IDOR on /api/ai-stream client scope must return 403
    const resIdorAi = createMockRes();
    await aiStreamApi({ method: 'POST', headers: { 'x-cust-token': cTokAi }, body: { scope: 'client', mid: 'other_member_id', prompt: 'How much do they owe?' } }, resIdorAi);
    assert.strictEqual(resIdorAi.statusCode, 403, 'Client AI scope with mismatched mid must fail 403');

    // Direct JSON fallback mode (?json=1 / stream:false) for dropped SSE networks must work cleanly with identical isolation
    const resAiJson = createMockRes();
    await aiStreamApi({ method: 'POST', query: { json: '1' }, headers: { 'x-cust-token': cTokAi }, body: { scope: 'client', prompt: 'What is my due amount?', stream: false } }, resAiJson);
    assert.strictEqual(resAiJson.statusCode, 200, '/api/ai-stream?json=1 must return 200 JSON fallback');
    assert.strictEqual(resAiJson.body.ok, true);
    assert.ok(typeof resAiJson.body.answer === 'string' && resAiJson.body.answer.length > 10 && !resAiJson.body.answer.includes('Portfolio Overview'), 'JSON fallback must return borrower-scoped Khata answer');
  }

  // Verify mail-action authorize_ip proof page does NOT expose allowedAdminIps allowlist
  const authIpTok = signActionToken({ act: 'authorize_ip', id: '203.0.113.55' }, 60000);
  const resIpMail = createMockRes();
  await mailAction({ method: 'GET', query: { token: authIpTok } }, resIpMail);
  assert.ok(!String(resIpMail.body || '').includes('Authorized IPs'), 'Mail action page must NOT expose Authorized Admin IPs list');

  // Verify Admin login & session IP enforcement (unauthorized external IP blocked)
  const capForIp = issueLoginCaptcha();
  const pIp = capForIp.question.match(/^(\d+)\s*\+\s*(\d+)/);
  res = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-forwarded-for': '8.8.8.8' }, body: { action: 'verify_passkey', role: 'a', passHash: PASS_HASH, captchaToken: capForIp.captchaToken, captchaAnswer: String(Number(pIp[1]) + Number(pIp[2])) } }, res);
  assert.strictEqual(res.statusCode, 403, 'Admin verify_passkey from unauthorized IP must fail 403');
  assert.strictEqual(res.body.ipBlocked, true, 'Unauthorized IP must return ipBlocked: true');

  const ipTok = signActionToken({ act: 'staff_session', role: 'a', ip: '47.15.155.46' }, 60000);
  const sessBadIp = getStaffSession({ headers: { 'x-staff-token': ipTok, 'x-forwarded-for': '8.8.8.8' } }, null, { revokedNonces: [], settings: { adminIpLock: true, allowedAdminIps: ['47.15.155.46'] } });
  assert.strictEqual(sessBadIp.ok, false, 'Admin session token used from unallowed/changed IP must be rejected');

  // Verify unauthorized IP request records pending db.ipRequests & Admin can view + accept/reject on dashboard via /api/admin-gate
  const beforeIpRes = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-forwarded-for': '203.0.113.77' }, body: { action: 'request_ip_email' } }, beforeIpRes);
  assert.strictEqual(beforeIpRes.statusCode, 200);
  assert.strictEqual(beforeIpRes.body.recorded, true, 'request_ip_email must record pending request in db.ipRequests');

  const { loadDb: loadLiveDbForIp } = require('../lib/store');
  const dbWithReq = await loadLiveDbForIp({ fresh: true });
  const allowedIpForAdmin = (dbWithReq.settings && Array.isArray(dbWithReq.settings.allowedAdminIps) && dbWithReq.settings.allowedAdminIps[0]) || '47.15.155.46';
  const admIpSessTok = signActionToken({ act: 'staff_session', role: 'a', ip: allowedIpForAdmin }, 60000);

  const listIpReqRes = createMockRes();
  await adminGate({ method: 'GET', headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admIpSessTok } }, listIpReqRes);
  assert.strictEqual(listIpReqRes.statusCode, 200);
  const matchingPending = (listIpReqRes.body.pendingIpRequests || []).find((r) => r && r.ip === '203.0.113.77');
  assert.ok(matchingPending, 'Admin GET /api/admin-gate must return pending IP requests for dashboard');

  // Reject test request so we don't leave test IP in live allowlist!
  const rejIpReqRes = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admIpSessTok }, body: { action: 'reject_ip_request', requestId: matchingPending.id, ip: '203.0.113.77' } }, rejIpReqRes);
  assert.strictEqual(rejIpReqRes.statusCode, 200);
  assert.strictEqual((rejIpReqRes.body.pendingIpRequests || []).some((r) => r && r.id === matchingPending.id), false, 'Rejected IP request must disappear from pendingIpRequests');

  // Verify Core Web Vitals RUM beacon endpoint on /api/health?rum=1
  const healthApi = require('../api/health');
  res = createMockRes();
  await healthApi({ method: 'POST', query: { rum: '1' }, headers: {}, body: { lcp: 820, cls: 0.01, inp: 35, fcp: 420, ttfb: 85, effectiveType: '3g', path: '/' } }, res);
  assert.strictEqual(res.statusCode, 204, '/api/health?rum=1 RUM beacon must return 204 No Content');

  // Verify Admin-Controlled Demo Client Portal Account (9000000001 / hashed password / fixed OTP)
  sec.resetRateLimits();
  const { DEMO_PHONE, DEMO_MID, DEMO_PASS_SHA256, loadDemoSandbox } = require('../lib/demoAccount');
  const paymentGateway = require('../lib/paymentGatewayHandler');
  const memberCountBeforeDemo = (await loadLiveDbForIp({ fresh: true })).members.length;
  const proofCountBeforeDemo = ((await loadLiveDbForIp({ fresh: true })).proofs || []).length;
  const reqCountBeforeDemo = ((await loadLiveDbForIp({ fresh: true })).reqs || []).length;

  // 1) Start with Demo CLOSED ("no demo" default) -> 9000000001 returns exists:false and login is denied 403
  res = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admIpSessTok }, body: { action: 'close_demo' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.demoPortalEnabled, false);

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'customer_phone_status', phone: DEMO_PHONE } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.exists, false);
  assert.strictEqual(res.body.demoClosed, true, 'Closed demo must return demoClosed: true on phone status');

  const demoCapClosed = issueLoginCaptcha();
  const pDemoClosed = demoCapClosed.question.match(/^(\d+)\s*\+\s*(\d+)/);
  res = createMockRes();
  await dbHandler({
    method: 'POST', headers: {},
    body: { action: 'customer_login', phone: DEMO_PHONE, passHash: DEMO_PASS_SHA256, captchaToken: demoCapClosed.captchaToken, captchaAnswer: String(Number(pDemoClosed[1]) + Number(pDemoClosed[2])) }
  }, res);
  assert.strictEqual(res.statusCode, 403, 'Closed demo account must reject login 403');
  assert.strictEqual(res.body.demoClosed, true);

  // 2) Admin clicks "Open Demo Account" -> Demo Portal opens
  res = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admIpSessTok }, body: { action: 'open_demo' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.demoPortalEnabled, true);

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'customer_phone_status', phone: DEMO_PHONE } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.exists, true);
  assert.strictEqual(res.body.isDemoAccount, true);

  const demoCap1 = issueLoginCaptcha();
  const pDemo1 = demoCap1.question.match(/^(\d+)\s*\+\s*(\d+)/);
  res = createMockRes();
  await dbHandler({
    method: 'POST', headers: {},
    body: { action: 'customer_login', phone: DEMO_PHONE, password: 'WrongPass1!', captchaToken: demoCap1.captchaToken, captchaAnswer: String(Number(pDemo1[1]) + Number(pDemo1[2])) }
  }, res);
  assert.strictEqual(res.statusCode, 403, 'Demo account must reject wrong password');

  const demoCap2 = issueLoginCaptcha();
  const pDemo2 = demoCap2.question.match(/^(\d+)\s*\+\s*(\d+)/);
  res = createMockRes();
  await dbHandler({
    method: 'POST', headers: {},
    body: { action: 'customer_login', phone: DEMO_PHONE, passHash: DEMO_PASS_SHA256, captchaToken: demoCap2.captchaToken, captchaAnswer: String(Number(pDemo2[1]) + Number(pDemo2[2])) }
  }, res);
  assert.strictEqual(res.statusCode, 200, 'Open demo account must accept verified passHash and issue OTP challenge');
  assert.strictEqual(res.body.requiresOtp, true);
  assert.strictEqual(res.body.mailCode, 'DEMO_OTP');
  assert.strictEqual(res.body.isDemoAccount, true);
  const demoChal = res.body.challengeId;

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'resend_customer_otp', challengeId: demoChal } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.mailCode, 'DEMO_OTP');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'verify_customer_otp', challengeId: demoChal, code: '000000' } }, res);
  assert.strictEqual(res.statusCode, 403, 'Demo account must reject OTP codes other than 123456');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: {}, body: { action: 'verify_customer_otp', challengeId: demoChal, code: '123456' } }, res);
  assert.strictEqual(res.statusCode, 200, 'Demo account must verify fixed OTP 123456');
  assert.strictEqual(res.body.isDemoAccount, true);
  assert.strictEqual(res.body.mid, DEMO_MID);
  const demoCustTok = res.body.custToken;
  assert.ok(demoCustTok, 'Demo OTP verification must return signed custToken');

  // 3) While Demo is OPEN, ALL Client Portal actions succeed visibly inside isolated sandbox
  res = createMockRes();
  await dbHandler({
    method: 'POST',
    headers: { 'x-cust-token': demoCustTok },
    body: {
      custToken: demoCustTok,
      members: [{ id: DEMO_MID, phone: DEMO_PHONE, email: 'inspect@demo.local' }],
      proofs: [{ id: 'demo_pf_test1', mid: DEMO_MID, amt: 600, mode: 'upi', utr: '998877665544', status: 'pending', d: '2026-12-09' }],
      chats: { [DEMO_MID]: [{ f: 'c', t: 'Testing demo chat', ts: Date.now() }] }
    }
  }, res);
  assert.strictEqual(res.statusCode, 200, 'Open Demo Client must be permitted to save proofs & chat in isolated sandbox');
  assert.strictEqual(res.body.isDemoAccount, true);

  res = createMockRes();
  await dbHandler({
    method: 'POST',
    headers: { 'x-cust-token': demoCustTok },
    body: { action: 'submit_application', custToken: demoCustTok, phone: DEMO_PHONE, name: 'Demo Client Account', email: 'inspect@demo.local', dob: '1995-05-05', address: 'Demo St', isLoanRequest: true, amt: 5000, weeks: 10 }
  }, res);
  assert.strictEqual(res.statusCode, 200, 'Open Demo Client must be permitted to update profile & request loan inside sandbox');
  assert.strictEqual(res.body.isDemoAccount, true);

  res = createMockRes();
  await paymentGateway({ method: 'POST', headers: { 'x-cust-token': demoCustTok }, body: { action: 'create_order', custToken: demoCustTok, mid: DEMO_MID, amount: 600, gatewayApp: 'PhonePe' } }, res);
  assert.strictEqual(res.statusCode, 200, 'Open Demo Client must be permitted to test payment gateway order inside sandbox');
  assert.strictEqual(res.body.isDemoAccount, true);

  res = createMockRes();
  await dbHandler({ method: 'GET', headers: { 'x-cust-token': demoCustTok }, query: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.scope, 'customer');
  assert.strictEqual(res.body.isDemoAccount, true);
  assert.ok(res.body.proofs.some((p) => p && p.id === 'demo_pf_test1'), 'Demo GET /api/db must show newly submitted demo proof visibly');
  assert.ok(res.body.reqs.length >= 1, 'Demo GET /api/db must show newly requested demo loan visibly');

  res = createMockRes();
  await mailNotify({ method: 'POST', headers: { 'x-cust-token': demoCustTok }, body: { event: 'payment_proof', custToken: demoCustTok, mid: DEMO_MID, phone: DEMO_PHONE } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.demoSuppressed, true, 'Demo notifications must return 200 demoSuppressed without emailing Admin');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: { 'x-cust-token': demoCustTok }, body: { action: 'dpdp_request', reqType: 'export', custToken: demoCustTok } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.isDemoAccount, true);

  res = createMockRes();
  await aiStreamApi({ method: 'POST', query: { json: '1' }, headers: { 'x-cust-token': demoCustTok }, body: { scope: 'client', prompt: 'What is my due amount?', stream: false } }, res);
  assert.strictEqual(res.statusCode, 200, 'Demo client AI fallback must answer against isolated demo sandbox');
  assert.strictEqual(res.body.ok, true);
  assert.ok(typeof res.body.answer === 'string' && !res.body.answer.includes('Portfolio Overview'), 'Demo AI response must never leak Admin portfolio data');

  // Demo STILL has ZERO Admin or Staff privileges
  res = createMockRes();
  await adminGate({ method: 'GET', headers: { 'x-cust-token': demoCustTok, 'x-forwarded-for': allowedIpForAdmin } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.authenticatedRole, null, 'Demo client token must NEVER authenticate staff/admin role');
  assert.strictEqual(res.body.allowedIps, undefined, 'Demo client token must NEVER reveal allowed Admin IPs');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: { 'x-cust-token': demoCustTok }, body: { action: 'record_payment', custToken: demoCustTok, mid: 'm1', amt: 500 } }, res);
  assert.strictEqual(res.statusCode, 403, 'Demo client token must be blocked 403 from staff actions');

  // Verify ZERO real DB records were touched
  const dbDuringDemo = await loadLiveDbForIp({ fresh: true });
  assert.strictEqual(dbDuringDemo.members.length, memberCountBeforeDemo, 'Demo account must NEVER add rows to persistent db.members');
  assert.strictEqual((dbDuringDemo.proofs || []).length, proofCountBeforeDemo, 'Demo actions must NEVER add rows to persistent db.proofs');
  assert.strictEqual((dbDuringDemo.reqs || []).length, reqCountBeforeDemo, 'Demo actions must NEVER add rows to persistent db.reqs');
  assert.strictEqual(dbDuringDemo.members.some((m) => m && (m.phone === DEMO_PHONE || m.id === DEMO_MID)), false, 'Persistent DB must contain zero records for 9000000001');

  // 4) Admin clicks "Close Demo Account Now" -> ALL demo data is wiped & token rejected
  res = createMockRes();
  await adminGate({ method: 'POST', headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admIpSessTok }, body: { action: 'close_demo' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.demoPortalEnabled, false);

  const clearedSb = await loadDemoSandbox(await loadLiveDbForIp({ fresh: true }));
  assert.strictEqual(clearedSb, null, 'Closing Demo in Admin must immediately wipe volatile demo sandbox');

  res = createMockRes();
  await dbHandler({ method: 'GET', headers: { 'x-cust-token': demoCustTok }, query: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.scope, 'public', 'After Admin closes Demo, stale demo token must immediately lose customer scope');

  res = createMockRes();
  await dbHandler({ method: 'POST', headers: { 'x-cust-token': demoCustTok }, body: { custToken: demoCustTok, members: [{ id: DEMO_MID, phone: DEMO_PHONE }] } }, res);
  assert.strictEqual(res.statusCode, 403, 'After Admin closes Demo, demo mutations must fail 403');

  console.log('[PASS] Customer email footer privacy, 60s OTP cooldown, paginated GET, RUM beacon, SSE AI streaming & Admin Open/Close Demo Sandbox verified.');

  console.log('K. Testing Admin Receipt Demo Isolation, FD/RD Deposit Workflow, Certificate Verification & Restructure Endpoints...');
  const { ensureDefaults } = require('../lib/store');
  const leakDb = ensureDefaults({
    members: [{ id: 'm1', name: 'Rama', phone: '9876543211' }, { id: DEMO_MID, name: 'Demo', phone: DEMO_PHONE, isDemo: true }],
    rcpts: [
      { id: 'RCPT-REAL1', mid: 'm1', amt: 600, mode: 'cash', d: '2026-12-10' },
      { id: 'DEMO-RCPT-99', mid: DEMO_MID, amt: 600, mode: 'upi', d: '2026-12-10', isDemo: true },
      { id: 'demo_rcpt_2', mid: 'demo_9000000001', amt: 500, mode: 'cash', d: '2026-12-10' }
    ]
  });
  assert.strictEqual(leakDb.members.length, 1, 'ensureDefaults must scrub demo members from real DB');
  assert.strictEqual(leakDb.rcpts.length, 1, 'ensureDefaults must scrub DEMO-RCPT-* & demo_* receipts from Admin DB');
  assert.strictEqual(leakDb.rcpts[0].id, 'RCPT-REAL1');

  // Verify Free-Tier Supabase Compaction caps (for 200-300 members under 500MB/5GB free plan)
  const bloatDb = ensureDefaults({
    auditLogs: Array.from({ length: 150 }, (_, i) => ({ id: 'a' + i, ts: Date.now() })),
    mailLogs: Array.from({ length: 80 }, (_, i) => ({ id: 'm' + i, ts: Date.now(), html: '<b>huge html</b>' })),
    notifs: Array.from({ length: 200 }, (_, i) => ({ id: 'n' + i, ts: Date.now(), read: true, _justViewed: true })),
    ipRequests: Array.from({ length: 40 }, (_, i) => ({ id: 'ip' + i, status: i === 0 ? 'pending' : 'rejected', ip: '1.2.3.' + i })),
    backups: [{ id: 'old_bak', data: 'x'.repeat(10000) }]
  });
  assert.ok(bloatDb.auditLogs.length <= 35, 'auditLogs must stay capped at <=35 for Supabase free tier');
  assert.ok(bloatDb.mailLogs.length <= 15 && !bloatDb.mailLogs[0].html, 'mailLogs capped <=15 & html stripped');
  assert.ok(bloatDb.notifs.length <= 120 && bloatDb.notifs[0]._justViewed === undefined, 'notifs capped <=120 & transient flags stripped');
  assert.ok(bloatDb.ipRequests.length <= 6 && bloatDb.ipRequests.some((r) => r.status === 'pending'), 'resolved ipRequests pruned to <=5 while keeping pending');
  assert.strictEqual(bloatDb.backups.length, 0, 'redundant inline backups cleared');

  // Inject an active real customer for live FD/RD & Restructure API verification and restore cleanly in finally
  const bankDb = await loadLiveDbForIp({ fresh: true });
  const prevLateFeeCfg = bankDb.settings && bankDb.settings.lateFeeConfig ? Object.assign({}, bankDb.settings.lateFeeConfig) : undefined;
  const testCustPhone = '9876500099';
  let testCust = (bankDb.members || []).find((m) => m && m.phone === testCustPhone);
  if (!testCust) {
    testCust = { id: 'm_fd_test1', name: 'Lakshmi Devi', phone: testCustPhone, vid: (bankDb.villages[0] && bankDb.villages[0].id) || 'v_test', secVer: 1, trustedDevices: ['dev_fd'] };
    bankDb.members.push(testCust);
  }
  bankDb.txns.push({ id: 'ln_fd_test', mid: testCust.id, type: 'loan', amt: 10000, repay: 12000, inst: 600, tenure: 20, d: '2026-11-01', ts: Date.now() - 86400000 });
  bankDb.applications = bankDb.applications || [];
  bankDb.applications.push({ id: 'app_track_1', mid: testCust.id, name: 'Lakshmi Devi', phone: testCustPhone, amt: 10000, status: 'pending', ts: Date.now() });
  await require('../lib/store').saveDb(bankDb);
  const custSessTok = signActionToken({ act: 'cust_session', mid: testCust.id, phone: testCust.phone, secVer: Number(testCust.secVer || 1) }, 30 * 86400 * 1000);

  try {
    // 0) Creating FD without confirming Terms & Foreclosure Policy must fail 400
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'create_deposit', type: 'fd', planCode: 'FD-12M', amount: 15000, utr: '998877665544', img: samplePngB64, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 400, 'Deposit creation without termsAccepted:true must fail 400');

    // 1) Customer confirms Terms & submits FD + payment proof
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'create_deposit', type: 'fd', planCode: 'FD-12M', amount: 15000, utr: '998877665544', img: samplePngB64, termsAccepted: true, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 200, 'Customer must be able to create FD and upload proof directly once termsAccepted');
    const createdDep = res.body.deposit;
    assert.ok(createdDep && createdDep.certNo && createdDep.ratePa >= 8.0 && createdDep.ratePa <= 9.0 && createdDep.expectedMaturityAmt > 15000);
    assert.strictEqual(createdDep.totalDeposited, 0, 'Deposit balance must stay Rs.0 BEFORE Admin verification');
    assert.strictEqual(createdDep.certIssued, false, 'Official Certificate must NOT be issued BEFORE Admin verification');
    assert.strictEqual(createdDep.status, 'pending_verify');

    // 2) Public ?verifyCert= endpoint returns verified: false while pending Admin verification
    res = createMockRes();
    await dbHandler({ method: 'GET', headers: {}, query: { verifyCert: createdDep.certNo } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.ok, true);
    assert.strictEqual(res.body.verified, false, 'Unverified pending_verify deposit must NOT show verified:true on ?verifyCert');
    assert.strictEqual(res.body.certIssued, false, 'Unverified deposit must show certIssued:false');
    assert.strictEqual(res.body.certNo, createdDep.certNo);

    // 3) Admin verifies deposit proof -> becomes active, credits totalDeposited, and issues Certificate
    const admTokK = signActionToken({ act: 'staff_session', role: 'a', ip: allowedIpForAdmin }, 180000);
    const postCreateDb = await loadLiveDbForIp({ fresh: true });
    const createdProof = (postCreateDb.depositProofs || []).find((p) => p && p.depositId === createdDep.id);
    assert.ok(createdProof, 'Deposit proof must exist in DB');
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'verify_deposit_proof', proofId: createdProof.id, decision: 'approve' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.deposit.status, 'active');
    assert.strictEqual(res.body.deposit.certIssued, true, 'Official Certificate must become issued AFTER Admin verifies payment');
    assert.strictEqual(res.body.deposit.totalDeposited, 15000);
    assert.strictEqual(res.body.depositProof.hasImg, true, 'verify_deposit_proof must preserve hasImg:true after media extraction');
    assert.ok(res.body.metrics && res.body.metrics.effectiveStatus === 'active', 'verify_deposit_proof must return updated deposit metrics');

    // 3b) Same-browser dual-tab test: Customer submits RD proof WHILE Admin gf_staff_sess cookie is also present
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: {
        'x-forwarded-for': allowedIpForAdmin,
        'cookie': `gf_staff_sess=${admTokK}`,
        'x-cust-token': custSessTok
      },
      body: { action: 'create_deposit', type: 'rd', planCode: 'RD-40W', amount: 500, termsAccepted: true, _auth: { role: 'c', phone: testCust.phone, custToken: custSessTok } }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.deposit && res.body.deposit.id, 'Customer create_deposit must succeed even when gf_staff_sess cookie is present in browser');
    const rdDepId = res.body.deposit.id;

    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: {
        'x-forwarded-for': allowedIpForAdmin,
        'cookie': `gf_staff_sess=${admTokK}`,
        'x-cust-token': custSessTok
      },
      body: { action: 'submit_deposit_proof', depositId: rdDepId, amt: 500, utr: '998877665545', img: samplePngB64, _auth: { role: 'c', phone: testCust.phone, custToken: custSessTok } }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.depositProof && res.body.depositProof.id, 'submit_deposit_proof must persist & return depositProof even when Admin cookie exists in same browser');
    const dbAfterDualTab = await loadLiveDbForIp({ fresh: true });
    assert.ok((dbAfterDualTab.depositProofs || []).some((dp) => dp && dp.depositId === rdDepId && dp.status === 'pending'), 'Dual-tab FD/RD proof must be saved in server depositProofs for Admin');

    // 3c) Rejecting RD proof resets unactivated RD to pending_proof and notifies borrower
    const rdPendingProof = (dbAfterDualTab.depositProofs || []).find((dp) => dp && dp.depositId === rdDepId && dp.status === 'pending');
    assert.ok(rdPendingProof);
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'verify_deposit_proof', proofId: rdPendingProof.id, decision: 'reject' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.depositProof.status, 'rejected');
    assert.strictEqual(res.body.depositProof.hasImg, true, 'Rejected proof response must preserve hasImg:true');
    assert.strictEqual(res.body.deposit.status, 'pending_proof', 'Rejecting sole pending proof must revert deposit status to pending_proof');

    // 3d) Resubmitting & approving RD proof increments paidInstallments, totalDeposited, and activates RD
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'submit_deposit_proof', depositId: rdDepId, amt: 500, utr: '998877665546', img: samplePngB64, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.deposit.status, 'pending_verify');
    const rdProof2Id = res.body.depositProof.id;
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'verify_deposit_proof', proofId: rdProof2Id, decision: 'approve' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.deposit.status, 'active');
    assert.strictEqual(res.body.deposit.totalDeposited, 500);
    assert.strictEqual(res.body.deposit.paidInstallments, 1);

    // 3e) Firebase-only check: backendUsesFirebase/backendUsesSupabase in firebase mode
    const storeCheckMod = require('../lib/store');
    assert.strictEqual(storeCheckMod.backendUsesFirebase('firebase'), true);
    assert.strictEqual(storeCheckMod.backendUsesSupabase('firebase'), false, 'Firebase-only mode must never call Supabase');
    assert.strictEqual(storeCheckMod.getPreferredReadSource('firebase'), 'firebase');

    // Unsupported action must fail 400 (never silently succeed)
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'unknown_bad_action' }
    }, res);
    assert.strictEqual(res.statusCode, 400, 'Unhandled action must return 400 instead of silently saving');

    // 4a) 15-Day FD Lock-In Enforcement: newly-opened FD (< 15 days) CANNOT be closed
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'close_deposit', depositId: createdDep.id, foreclosureAccepted: true, payoutMode: 'upi', upiId: 'cust99@okaxis', custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 400, 'FD within first 15 days must be rejected 400');
    assert.ok(String(res.body.error || '').includes('15 days'), '15-day lock rejection must mention 15 days');

    // Backdate createdDep.startDate AND activatedDate by 20 days to test post-lock-in closure & Bank/UPI payout checks
    const dbUnlock = await loadLiveDbForIp({ fresh: true });
    const targetDepUnlock = (dbUnlock.deposits || []).find((d) => d && d.id === createdDep.id);
    assert.ok(targetDepUnlock);
    const backDateIso = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
    targetDepUnlock.startDate = backDateIso;
    targetDepUnlock.activatedDate = backDateIso;
    await require('../lib/store').saveDb(dbUnlock);

    // 4b) Customer closing without confirming Foreclosure Terms or without Bank/UPI payout fails 400
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'close_deposit', depositId: createdDep.id, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 400, 'Deposit foreclosure without foreclosureAccepted:true must fail 400');

    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'close_deposit', depositId: createdDep.id, foreclosureAccepted: true, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 400, 'Deposit closure without valid Bank/UPI payout destination must fail 400');

    // 4c) Closing unlocked FD (>= 15d) with valid UPI payout succeeds, deducts 2% penalty, stores closureBreakdown & schedules 24-48h deposit
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'close_deposit', depositId: createdDep.id, foreclosureAccepted: true, payoutMode: 'upi', upiId: 'cust99@okaxis', holderName: 'Sec FD Tester', custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.deposit.status, 'closed_early');
    assert.strictEqual(res.body.deposit.penaltyCharged, 300, '2% premature penalty on Rs.15,000 FD must equal Rs.300');
    assert.ok(res.body.deposit.closureBreakdown && res.body.deposit.closureBreakdown.depositedRs === 15000 && res.body.deposit.closureBreakdown.netPayoutRs === res.body.deposit.finalPayout, 'close_deposit must persist exact closureBreakdown');
    assert.strictEqual(res.body.deposit.payoutStatus, 'scheduled_24_48h');
    assert.strictEqual(res.body.deposit.payoutDetails && res.body.deposit.payoutDetails.upiId, 'cust99@okaxis');

    // 4d) Admin marks Foreclosure Settlement as Deposited / Settled
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'settle_deposit_payout', depositId: createdDep.id, payoutUtr: 'UTR9988776655' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.deposit.payoutStatus, 'settled');
    assert.strictEqual(res.body.deposit.payoutUtr, 'UTR9988776655');
    const dbSettled = await loadLiveDbForIp({ fresh: true });
    assert.ok((dbSettled.notifs || []).some((n) => n && n.mid === testCust.id && String(n.en || '').includes('UTR9988776655')), 'settle_deposit_payout must notify borrower with UTR reference');

    // 5) Customer saves Co-Borrower / Guarantor (updates + archives versioned history) & Admin views history
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'save_guarantor', mid: testCust.id, guarantor: { name: 'Rama Rao', phone: '9888877771', relation: 'Spouse', address: 'Main St' }, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.guarantor.name, 'Rama Rao');
    assert.strictEqual(res.body.guarantorHistory.length, 1);

    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'save_guarantor', mid: testCust.id, guarantor: { name: 'Suresh Babu', phone: '9888877772', relation: 'Brother', address: 'East St' }, custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.guarantor.name, 'Suresh Babu');
    assert.strictEqual(res.body.guarantorHistory.length, 2, 'Updating co-borrower must preserve full guarantorHistory audit log');

    const admDbG = createMockRes();
    await dbHandler({ method: 'GET', headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK }, query: { lite: '1' } }, admDbG);
    assert.ok(Array.isArray(admDbG.body.guarantorHistory && admDbG.body.guarantorHistory[testCust.id]) && admDbG.body.guarantorHistory[testCust.id].length === 2, 'Admin panel GET must include borrower guarantorHistory');

    // 5b) Customer requests Loan Restructuring (1 per loan amount) -> Admin approves -> Dates update & loan locks
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'request_restructure', restructureType: 'payment_holiday', extraWeeks: 6, holidayWeeks: 2, reason: 'Crop harvest delay hardship extension request', custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    const rrId = res.body.restructureReq.id;
    assert.ok(res.body.restructureReq.newEndDate && res.body.restructureReq.holidayUntilDate, 'request_restructure must compute newEndDate and holidayUntilDate');

    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'resolve_restructure', requestId: rrId, decision: 'approve' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.restructureReq.status, 'approved');
    assert.strictEqual(res.body.restructureReq.lockedUntilEnd, true);
    assert.ok(res.body.loanTxn && res.body.loanTxn.restructureLocked === true && res.body.loanTxn.dueEndDate, 'resolve_restructure must update loan dueEndDate, holidayUntilDate & lock loan');

    // Second restructure request on the SAME active loan must be rejected 409
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custSessTok },
      body: { action: 'request_restructure', restructureType: 'tenure_extension', extraWeeks: 4, reason: 'Trying second restructure on same loan', custToken: custSessTok }
    }, res);
    assert.strictEqual(res.statusCode, 409, 'Second restructure request on the same active loan must be rejected 409');

    // 6) Admin updates application tracking status to under_review & saves Late Fee config
    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'update_application_status', applicationId: 'app_track_1', status: 'under_review' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.application.status, 'under_review');

    res = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': allowedIpForAdmin, 'x-staff-token': admTokK },
      body: { action: 'save_late_fee_config', lateFeeConfig: { enabled: true, graceDays: 4, feePerWeekRs: 50, maxCapPct: 10 } }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.lateFeeConfig.feePerWeekRs, 50);
  } finally {
    const cleanupDb = await loadLiveDbForIp({ fresh: true });
    cleanupDb.members = (cleanupDb.members || []).filter((m) => m.id !== testCust.id);
    cleanupDb.txns = (cleanupDb.txns || []).filter((t) => t.mid !== testCust.id);
    cleanupDb.notifs = (cleanupDb.notifs || []).filter((n) => n.mid !== testCust.id);
    cleanupDb.deposits = (cleanupDb.deposits || []).filter((d) => d.mid !== testCust.id);
    cleanupDb.depositProofs = (cleanupDb.depositProofs || []).filter((p) => p.mid !== testCust.id);
    cleanupDb.restructureReqs = (cleanupDb.restructureReqs || []).filter((r) => r.mid !== testCust.id);
    if (cleanupDb.guarantorHistory) delete cleanupDb.guarantorHistory[testCust.id];
    cleanupDb.applications = (cleanupDb.applications || []).filter((a) => a.id !== 'app_track_1');
    if (cleanupDb.settings) {
      if (prevLateFeeCfg) cleanupDb.settings.lateFeeConfig = prevLateFeeCfg;
      else delete cleanupDb.settings.lateFeeConfig;
    }
    await require('../lib/store').saveDb(cleanupDb);
  }

  // Test Vercel Marketplace KV_REST_API_* and UPSTASH_REDIS_REST_* env resolution in getRedisCreds()
  const storeMod = require('../lib/store');
  const prevRedisEnv = {
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    KV_REST_API_URL: process.env.KV_REST_API_URL,
    KV_REST_API_TOKEN: process.env.KV_REST_API_TOKEN
  };
  try {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.KV_REST_API_URL = 'https://kv-test.upstash.io';
    process.env.KV_REST_API_TOKEN = 'kv_tok_123';
    const kvCreds = storeMod.getRedisCreds();
    assert.strictEqual(kvCreds && kvCreds.url, 'https://kv-test.upstash.io', 'getRedisCreds must resolve KV_REST_API_URL');
    assert.strictEqual(kvCreds && kvCreds.tok, 'kv_tok_123', 'getRedisCreds must resolve KV_REST_API_TOKEN');
  } finally {
    for (const [k, v] of Object.entries(prevRedisEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // Regression check: staff POST /api/db omitting `kyc` must NEVER wipe existing cloudDb.kyc records
  const storeKyc = require('../lib/store');
  const kycBeforeSave = await storeKyc.loadDb({ fresh: true });
  kycBeforeSave.kyc = kycBeforeSave.kyc || {};
  kycBeforeSave.kyc.m_kyc_keep = { addr: 'Guntur Main', aadhaar: '4236', status: 'verified', locked: true, hasAadhar: true, aadharPhoto: samplePngB64 };
  await storeKyc.saveDb(kycBeforeSave);
  const admTokKycGuard = signActionToken({ act: 'staff_session', role: 'a', ip: '127.0.0.1' }, 60000);
  res = createMockRes();
  await dbHandler({
    method: 'POST',
    headers: { 'x-forwarded-for': '127.0.0.1', 'x-staff-token': admTokKycGuard },
    body: { members: kycBeforeSave.members, villages: kycBeforeSave.villages }
  }, res);
  assert.strictEqual(res.statusCode, 200);
  const kycAfterSave = await storeKyc.loadDb({ fresh: true });
  assert.ok(kycAfterSave.kyc && kycAfterSave.kyc.m_kyc_keep && kycAfterSave.kyc.m_kyc_keep.status === 'verified', 'Staff POST /api/db without kyc field must preserve existing verified KYC records');
  // Cleanup synthetic test member KYC
  delete kycAfterSave.kyc.m_kyc_keep;
  await storeKyc.saveDb(kycAfterSave);

  // Test Firebase adapter codec, Dual-Backend mode resolution ('firebase' vs 'both' vs 'supabase'), and lightweight OTP store
  const fbStore = require('../lib/firebaseStore');
  const prevFbEnv = {
    DB_BACKEND: process.env.DB_BACKEND,
    FIREBASE_DATABASE_URL: process.env.FIREBASE_DATABASE_URL,
    FIREBASE_DATABASE_SECRET: process.env.FIREBASE_DATABASE_SECRET,
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY
  };
  try {
    const sampleDoc = { _rev: 42, members: [{ id: 'm1', name: 'Adeep' }] };
    const fsEnv = fbStore.encodeFirestoreEnvelope(sampleDoc, '2026-12-14T11:00:00.000Z');
    const fsDec = fbStore.decodeFirestoreEnvelope({ fields: fsEnv.fields });
    assert.strictEqual(fsDec && fsDec.data && fsDec.data._rev, 42);
    assert.strictEqual(fsDec && fsDec.updatedAt, '2026-12-14T11:00:00.000Z');
    assert.strictEqual(fbStore.sanitizeFirebaseKey('a.b$c[1]/d#e'), 'a_b_c_1__d_e');

    process.env.FIREBASE_DATABASE_URL = 'https://gangaya-test-rtdb.firebaseio.com/';
    process.env.FIREBASE_DATABASE_SECRET = 'sec_demo_123';
    assert.strictEqual(fbStore.getFirebaseConfig().kind, 'rtdb');
    assert.strictEqual(fbStore.isFirebaseConfigured(), true);

    const prevLocalTestFlag = process.env.GF_LOCAL_TEST;
    delete process.env.GF_LOCAL_TEST;
    delete process.env.DB_BACKEND;
    assert.strictEqual(storeMod.getDbBackendMode('2026-12-14'), 'firebase', 'Auto schedule before 2027-01-15 must route 100% to Firebase');
    assert.strictEqual(storeMod.getDbBackendMode('2027-01-14'), 'firebase', 'Auto schedule on 2027-01-14 must still use Firebase only');
    assert.strictEqual(storeMod.getDbBackendMode('2027-01-15'), 'both', 'Auto schedule from 2027-01-15 onwards must switch to Dual-Backend (both)');
    process.env.DB_BACKEND = 'firebase';
    assert.strictEqual(storeMod.getDbBackendMode(), 'firebase');
    assert.strictEqual(storeMod.getPreferredReadSource('firebase', 0), 'firebase');
    process.env.DB_BACKEND = 'both';
    assert.strictEqual(storeMod.getDbBackendMode(), 'both');
    assert.strictEqual(storeMod.getPreferredReadSource('both', 0), 'firebase');
    assert.strictEqual(storeMod.getPreferredReadSource('both', 60000), 'firebase');
    assert.strictEqual(storeMod.getPreferredReadSource('both', 120000), 'supabase');
    process.env.DB_BACKEND = 'supabase';
    assert.strictEqual(storeMod.getDbBackendMode(), 'supabase');
    assert.strictEqual(storeMod.getPreferredReadSource('supabase', 0), 'supabase');

    const gzBuf = require('zlib').gzipSync(Buffer.from('{"ok":true,"rev":42}'));
    assert.strictEqual(fbStore.decodeCompressedBody({ 'content-encoding': 'gzip' }, [gzBuf]), '{"ok":true,"rev":42}');
    process.env.GF_LOCAL_TEST = prevLocalTestFlag || '1';

    const otpArr = [];
    const otpRec = { id: 'cotp_test_1', mid: 'p46ii57o', codeHash: 'hash1', lastSentAt: Date.now(), exp: Date.now() + 60000 };
    await storeMod.putOtpChallenge('cust_otp', otpRec, otpArr);
    const loadedOtp = await storeMod.getOtpChallenge('cust_otp', 'cotp_test_1', otpArr);
    assert.strictEqual(loadedOtp && loadedOtp.mid, 'p46ii57o', 'OTP store must persist & retrieve lightweight challenge');
    await storeMod.deleteOtpChallenge('cust_otp', 'cotp_test_1', otpArr);
    assert.strictEqual(await storeMod.getOtpChallenge('cust_otp', 'cotp_test_1', otpArr), null);

    const cdMap = {};
    await storeMod.touchOtpCooldownDistributed('cust_otp:test', Date.now(), cdMap);
    const cdCheck = await storeMod.checkOtpCooldownDistributed('cust_otp:test', 60000, cdMap);
    assert.strictEqual(cdCheck.allowed, false, 'Distributed OTP cooldown must enforce 60s wait window');
  } finally {
    for (const [k, v] of Object.entries(prevFbEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  console.log('X. Testing Evening Report Collector Activity Sharing...');
  {
    const dayKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const colDb = {
      villages: [{ id: 'v1', name: 'Guntur', day: 0 }],
      members: [
        { id: 'm1', name: 'Test Borrower', phone: '9000000001', vid: 'v1' },
        { id: 'm2', name: 'Collector Added Member', phone: '9000000002', vid: 'v1', createdBy: 'Collector', ts: Date.now() }
      ],
      txns: [
        { id: 'l1', mid: 'm1', type: 'loan', amt: 5000, repay: 6000, inst: 300, d: dayKey, ts: Date.now() - 20000 },
        { id: 'p1', mid: 'm1', type: 'pay', amt: 600, mode: 'Cash', d: dayKey, by: 'Collector', ts: Date.now() - 10000 },
        { id: 'p2', mid: 'm1', type: 'pay', amt: 300, mode: 'UPI', d: dayKey, by: 'Admin', ts: Date.now() - 5000 }
      ],
      rcpts: [{ id: 'r1', no: 'GF-COL-1', mid: 'm1', amt: 600, mode: 'Cash', d: dayKey, by: 'Collector' }],
      pnotes: [{ id: 'pn1', mid: 'm2', amt: 4000, d: dayKey, createdBy: 'Collector', ts: Date.now() - 4000 }],
      upiProofs: [],
      auditLogs: [
        { id: 'a1', ist: dayKey, actor: 'collector', action: 'collector_payment', targetId: 'm1', details: 'Collector Cash Rs 600', ts: Date.now() - 9000 },
        { id: 'a2', ist: dayKey, actor: 'collector', action: 'collector_member_added', targetId: 'm2', details: 'Added Collector Added Member', ts: Date.now() - 8000 }
      ]
    };
    const evRep = buildEveningReportEmail(colDb, dayKey, { checked: 1, autoVerified: 0, flagged: 0, autoRejected: 0 });
    assert.ok(evRep.subject.includes('Collector:'), 'Evening report subject must highlight Collector collection total');
    assert.ok(evRep.html.includes('Collector Field Activity Breakdown'), 'Evening report HTML must include Collector Field Activity Breakdown section');
    assert.ok(evRep.html.includes('Test Borrower') && evRep.html.includes('Collector Added Member'), 'Evening report HTML must show Collector actions & members');
    assert.strictEqual(evRep.summary.collectorSummary.collectedTotal, 600);
    assert.strictEqual(evRep.summary.collectorSummary.cashTotal, 600);
    assert.strictEqual(evRep.summary.collectorSummary.receiptsCount, 1);
    assert.strictEqual(evRep.summary.collectorSummary.pnotesCount, 1);
    assert.strictEqual(evRep.summary.collectorSummary.eventsCount, 4);
  }

  console.log('Y. Testing Firebase Google Sign-In & Email/Password Auth...');
  {
    const storeMod = require('../lib/store');
    const prevKey = process.env.FIREBASE_WEB_API_KEY;
    const prevProj = process.env.FIREBASE_PROJECT_ID;
    const prevMock = global.__gfMockFirebaseIdLookup;
    try {
      process.env.FIREBASE_WEB_API_KEY = 'AIzaSyTestFirebaseKey999';
      process.env.FIREBASE_PROJECT_ID = 'gangaya-finance-lending';

      const dbi = await storeMod.loadDb();
      dbi.settings = dbi.settings || {};
      dbi.settings.allowedAdminIps = ['127.0.0.1'];
      dbi.settings.adminIpLock = true;
      dbi.settings.adminEmail = 'gf.admin.test@example.com';
      dbi.members = dbi.members || [];
      if (!dbi.members.some((m) => m && m.id === 'm_fb_test_1')) {
        dbi.members.push({ id: 'm_fb_test_1', name: 'Google Borrower', phone: '9888877776', email: 'borrower.google@example.com', vid: 'v1', arch: false });
      }
      await storeMod.saveDb(dbi);

      // GET /api/admin-gate exposes public firebaseWebConfig
      const gateGet = createMockRes();
      await adminGate({ method: 'GET', headers: { 'x-forwarded-for': '127.0.0.1' } }, gateGet);
      assert.strictEqual(gateGet.statusCode, 200);
      assert.strictEqual(gateGet.body.firebaseWebConfig && gateGet.body.firebaseWebConfig.projectId, 'gangaya-finance-lending');

      // 1) Customer unverified Email/Password login rejected 403
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u1', email: 'borrower.google@example.com', emailVerified: false, providers: ['password'] });
      const unverifiedRes = createMockRes();
      await dbHandler({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'customer_firebase_login', firebaseIdToken: 'mock_tok_12345678901234567890' } }, unverifiedRes);
      assert.strictEqual(unverifiedRes.statusCode, 403, 'Unverified email must be blocked from customer_firebase_login');

      // 2) Unknown Google user rejected 403
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u2', email: 'stranger@example.com', emailVerified: true, providers: ['google.com'] });
      const strangerRes = createMockRes();
      await dbHandler({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'customer_firebase_login', firebaseIdToken: 'mock_tok_stranger_1234567890' } }, strangerRes);
      assert.strictEqual(strangerRes.statusCode, 403, 'Unknown Gmail must not bypass borrower allowlist');

      // 3) Matching borrower Gmail signs in cleanly 200 even if stale cached phone was passed
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u3', email: 'borrower.google@example.com', emailVerified: true, providers: ['google.com'] });
      const custOk = createMockRes();
      await dbHandler({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'customer_firebase_login', firebaseIdToken: 'mock_tok_cust_ok_1234567890', phone: '9999900000', dev: 'dev_test_fb' } }, custOk);
      assert.strictEqual(custOk.statusCode, 200);
      assert.strictEqual(custOk.body.ok, true);
      assert.strictEqual(custOk.body.mid, 'm_fb_test_1');
      assert.ok(custOk.body.custToken);

      // 3b) Borrower whose email lives on applications maps cleanly to member and backfills email
      const dbiApp = await storeMod.loadDb();
      dbiApp.members = dbiApp.members || [];
      if (!dbiApp.members.some((m) => m && m.id === 'm_fb_test_app')) {
        dbiApp.members.push({ id: 'm_fb_test_app', name: 'App Email Borrower', phone: '9777766665', vid: 'v1', arch: false });
      }
      dbiApp.applications = dbiApp.applications || [];
      if (!dbiApp.applications.some((a) => a && a.id === 'app_fb_test_1')) {
        dbiApp.applications.push({ id: 'app_fb_test_1', name: 'App Email Borrower', phone: '9777766665', email: 'app.borrower@example.com', status: 'completed', ts: Date.now() });
      }
      await storeMod.saveDb(dbiApp);
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u3b', email: 'app.borrower@example.com', emailVerified: true, providers: ['google.com'] });
      const custAppOk = createMockRes();
      await dbHandler({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'customer_firebase_login', firebaseIdToken: 'mock_tok_cust_app_1234567890', dev: 'dev_test_fb' } }, custAppOk);
      assert.strictEqual(custAppOk.statusCode, 200);
      assert.strictEqual(custAppOk.body.mid, 'm_fb_test_app');

      // 4) Admin Google Sign-In blocks unauthorized IP
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u_adm', email: 'gf.admin.test@example.com', emailVerified: true, providers: ['google.com'] });
      const badIpAdm = createMockRes();
      await adminGate({ method: 'POST', headers: { 'x-forwarded-for': '8.8.4.4' }, body: { action: 'verify_google_admin', firebaseIdToken: 'mock_tok_adm_1234567890' } }, badIpAdm);
      assert.strictEqual(badIpAdm.statusCode, 403);
      assert.strictEqual(badIpAdm.body.ipBlocked, true);

      // 5) Admin Google Sign-In blocks unauthorized Google email even from allowed IP
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u_bad_adm', email: 'notadmin@example.com', emailVerified: true, providers: ['google.com'] });
      const badEmailAdm = createMockRes();
      await adminGate({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'verify_google_admin', firebaseIdToken: 'mock_tok_adm_bad_1234567890' } }, badEmailAdm);
      assert.strictEqual(badEmailAdm.statusCode, 403);

      // 6) Valid Admin Gmail from allowed IP succeeds
      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u_adm', email: 'gf.admin.test@example.com', emailVerified: true, providers: ['google.com'] });
      const goodAdm = createMockRes();
      await adminGate({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'verify_google_admin', firebaseIdToken: 'mock_tok_adm_ok_1234567890' } }, goodAdm);
      assert.strictEqual(goodAdm.statusCode, 200);
      assert.strictEqual(goodAdm.body.ok, true);
      assert.strictEqual(goodAdm.body.role, 'a');
      assert.ok(goodAdm.body.staffToken);
      // 7) Verify Google Sign-In in Browser/A2HS mints session cookie (NO Max-Age) with app:0, while Native App mints persistent cookie with app:1
      const browserAdmCookieHeaders = (goodAdm.headers && (goodAdm.headers['set-cookie'] || goodAdm.headers['Set-Cookie'])) || [];
      const browserAdmCookieStr = Array.isArray(browserAdmCookieHeaders) ? browserAdmCookieHeaders.join(';') : String(browserAdmCookieHeaders);
      assert.strictEqual(/Max-Age=/i.test(browserAdmCookieStr), false, 'Browser/A2HS admin cookie MUST be a session cookie (no Max-Age)');
      assert.strictEqual(verifyActionToken(goodAdm.body.staffToken).data.app, 0, 'Browser/A2HS staff token must carry app: 0');

      const nativeAdmRes = createMockRes();
      await adminGate({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1', 'user-agent': 'GangayaFinanceApp/1.0', 'x-gf-app': 'native' }, body: { action: 'verify_google_admin', firebaseIdToken: 'mock_tok_adm_ok_1234567890', isNativeApp: true } }, nativeAdmRes);
      assert.strictEqual(nativeAdmRes.statusCode, 200);
      const nativeAdmCookieStr = String((nativeAdmRes.headers && (nativeAdmRes.headers['set-cookie'] || nativeAdmRes.headers['Set-Cookie'])) || '');
      assert.ok(/Max-Age=604800/i.test(nativeAdmCookieStr), 'Native Android app admin cookie MUST have persistent 7-day Max-Age');
      assert.strictEqual(verifyActionToken(nativeAdmRes.body.staffToken).data.app, 1, 'Native Android app staff token must carry app: 1');

      const browserCustCookieStr = String((custAppOk.headers && (custAppOk.headers['set-cookie'] || custAppOk.headers['Set-Cookie'])) || '');
      assert.strictEqual(/Max-Age=/i.test(browserCustCookieStr), false, 'Browser/A2HS customer cookie MUST be a session cookie (no Max-Age)');
      assert.strictEqual(verifyActionToken(custAppOk.body.custToken).data.app, 0, 'Browser/A2HS customer token must carry app: 0');

      global.__gfMockFirebaseIdLookup = async () => ({ ok: true, uid: 'u3b', email: 'app.borrower@example.com', emailVerified: true, providers: ['google.com'] });
      const nativeCustRes = createMockRes();
      await dbHandler({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1', 'user-agent': 'GangayaFinanceApp/1.0', 'x-gf-app': 'native' }, body: { action: 'customer_firebase_login', firebaseIdToken: 'mock_tok_cust_app_1234567890', dev: 'dev_test_fb', isNativeApp: true } }, nativeCustRes);
      assert.strictEqual(nativeCustRes.statusCode, 200);
      assert.ok(/Max-Age=2592000/i.test(String((nativeCustRes.headers && nativeCustRes.headers['set-cookie']) || '')), 'Native Android app customer cookie MUST have persistent 30-day Max-Age');
      assert.strictEqual(verifyActionToken(nativeCustRes.body.custToken).data.app, 1, 'Native Android app customer token must carry app: 1');

      const clrSessRes = createMockRes();
      await dbHandler({ method: 'POST', headers: { 'x-forwarded-for': '127.0.0.1' }, body: { action: 'clear_browser_session' } }, clrSessRes);
      assert.strictEqual(clrSessRes.statusCode, 200);
      const clrCookies = String((clrSessRes.headers && clrSessRes.headers['set-cookie']) || '');
      assert.ok(clrCookies.includes('gf_cust_sess=;') && clrCookies.includes('gf_staff_sess=;'), 'clear_browser_session must expire both customer & staff browser cookies');
    } finally {
      if (prevKey === undefined) delete process.env.FIREBASE_WEB_API_KEY;
      else process.env.FIREBASE_WEB_API_KEY = prevKey;
      if (prevProj === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = prevProj;
      global.__gfMockFirebaseIdLookup = prevMock;
    }
  }

  // Z) Live Document Verification Scanners (?verifyDoc= across Passbook, Agreement+KYC, NOC, Trust, Promissory Note, Report)
  {
    console.log('Z. Testing Universal Live Document Verification Scanners (?verifyDoc=)...');
    const storeMod = require('../lib/store');
    const dbi = await storeMod.loadDb();
    const targetM = (dbi.members || []).find((x) => x && !x.arch) || (dbi.members || [])[0];
    assert.ok(targetM, 'Test DB must have at least one member for verifyDoc checks');
    dbi.kyc = dbi.kyc || {};
    dbi.kyc[targetM.id] = Object.assign(dbi.kyc[targetM.id] || {}, {
      status: 'verified',
      addr: 'Main Street Secret Address 99',
      aadhaar: '4321',
      hasPhoto: true,
      hasAadhar: true,
      hasXerox: true,
      hasSign: true,
      version: 2,
      verifiedAt: Date.now()
    });
    dbi.pnotes = dbi.pnotes || [];
    dbi.pnotes.push({
      id: 'pn_sec_verify_1',
      mid: targetM.id,
      docType: 'agreement',
      noteNo: 'PN-SEC-101',
      bName: targetM.name,
      amt: 10000,
      repay: 12000,
      inst: 600,
      weeks: 20,
      date: '2026-12-14',
      place: 'Guntur',
      status: 'approved'
    });
    await storeMod.saveDb(dbi);

    const checkDoc = async (spec) => {
      const r = createMockRes();
      await dbHandler({ method: 'GET', headers: {}, query: { verifyDoc: spec } }, r);
      return r;
    };

    const pbRes = await checkDoc(`passbook:${targetM.id}`);
    assert.strictEqual(pbRes.statusCode, 200);
    assert.strictEqual(pbRes.body.docType, 'passbook');
    assert.strictEqual(pbRes.body.khataId, targetM.id.toUpperCase());
    assert.strictEqual(pbRes.body.kycVerified, true);
    assert.strictEqual(pbRes.body.aadhaarLast4, 'XXXX-XXXX-4321');
    assert.strictEqual(JSON.stringify(pbRes.body).includes('Main Street Secret Address 99'), false, 'Public ?verifyDoc= must NEVER leak raw full residential address');
    assert.strictEqual(JSON.stringify(pbRes.body).includes(String(targetM.phone)), false, 'Public ?verifyDoc= must NEVER leak unmasked full mobile number');

    const agrRes = await checkDoc(`agr:${targetM.id}`);
    assert.strictEqual(agrRes.statusCode, 200);
    assert.strictEqual(agrRes.body.docType, 'agr');
    assert.strictEqual(agrRes.body.hasPhoto, true);
    assert.strictEqual(agrRes.body.hasXerox, true);
    assert.strictEqual(agrRes.body.hasSign, true);
    assert.ok(agrRes.body.syncedAt > 0, 'verifyDoc response must include live syncedAt timestamp');

    const nocRes = await checkDoc(`noc:NOC-${targetM.id.toUpperCase()}-20261215`);
    assert.strictEqual(nocRes.statusCode, 200);
    assert.strictEqual(nocRes.body.docType, 'noc');

    const trustRes = await checkDoc(`trust:${targetM.id}`);
    assert.strictEqual(trustRes.statusCode, 200);
    assert.ok(trustRes.body.trustScore >= 580 && trustRes.body.trustTier);

    const pnRes = await checkDoc('pnote:PN-SEC-101');
    assert.strictEqual(pnRes.statusCode, 200);
    assert.strictEqual(pnRes.body.docType, 'pnote');
    assert.strictEqual(pnRes.body.amt, 10000);
    assert.strictEqual(pnRes.body.kycVerified, true);

    const repRes = await checkDoc('report:2026-12');
    assert.strictEqual(repRes.statusCode, 200);
    assert.strictEqual(repRes.body.docType, 'report');
    assert.ok(repRes.body.activeBorrowers >= 1);

    const missRes = await checkDoc('passbook:nonexistent_member_xyz');
    assert.strictEqual(missRes.statusCode, 404);

    // v60: Verify Admin /api/db receives gatewayOrders & unread GangayaPay proof item when customer notifies Admin
    dbi.gatewayOrders = Array.isArray(dbi.gatewayOrders) ? dbi.gatewayOrders : [];
    dbi.gatewayOrders.push({
      orderId: 'GPAY-SEC-V60',
      mid: targetM.id,
      amt: 1000,
      status: 'AWAITING_ADMIN_BANK_CONFIRM',
      gatewayApp: 'PhonePe',
      adminConfirmRequestedAt: Date.now()
    });
    await storeMod.saveDb(dbi);
    const admTokenV60 = signActionToken({ act: 'staff_session', role: 'a', app: 1 }, 3600 * 1000);
    const admDbResV60 = createMockRes();
    await dbHandler({ method: 'GET', headers: { 'x-staff-token': admTokenV60 }, query: { lite: '1' } }, admDbResV60);
    assert.strictEqual(admDbResV60.statusCode, 200);
    assert.ok(Array.isArray(admDbResV60.body.gatewayOrders) && admDbResV60.body.gatewayOrders.some((o) => o && o.orderId === 'GPAY-SEC-V60'), 'Admin /api/db must receive pending AWAITING_ADMIN_BANK_CONFIRM gatewayOrders');
    const pubDbResV60 = createMockRes();
    await dbHandler({ method: 'GET', headers: {}, query: { lite: '1', pub: '1' } }, pubDbResV60);
    assert.strictEqual(Boolean(pubDbResV60.body.gatewayOrders && pubDbResV60.body.gatewayOrders.length), false, 'Public /api/db must NEVER expose gatewayOrders');

    // v61: Mail-action receipt history persistence, FD/RD proof via mail, receipt immutability, and Mandatory Feedback enforcement
    const dbi61 = await storeMod.loadDb({ fresh: true });
    dbi61.proofs = Array.isArray(dbi61.proofs) ? dbi61.proofs : [];
    const pfMailV61 = {
      id: 'pf_mail_v61',
      mid: targetM.id,
      amt: 500,
      utr: '998877665544',
      d: '2026-12-15',
      status: 'pending',
      ts: Date.now() - 5000,
      gatewayApp: 'PhonePe',
      gatewayOrderId: 'GPAY-MAIL-V61'
    };
    dbi61.proofs.push(pfMailV61);
    dbi61.gatewayOrders = Array.isArray(dbi61.gatewayOrders) ? dbi61.gatewayOrders : [];
    dbi61.gatewayOrders.push({
      orderId: 'GPAY-MAIL-V61',
      mid: targetM.id,
      amt: 500,
      status: 'AWAITING_ADMIN_BANK_CONFIRM',
      gatewayApp: 'PhonePe',
      vpa: 'test@upi'
    });
    const tinyPngV61 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    dbi61.deposits = Array.isArray(dbi61.deposits) ? dbi61.deposits : [];
    dbi61.depositProofs = Array.isArray(dbi61.depositProofs) ? dbi61.depositProofs : [];
    dbi61.deposits.push({
      id: 'dep_v61_1',
      certNo: 'GFFD-V61-101',
      mid: targetM.id,
      type: 'fd',
      planCode: 'FD-12M',
      ratePa: 8.25,
      principal: 5000,
      totalDeposited: 0,
      status: 'pending_verify',
      certIssued: false
    });
    dbi61.depositProofs.push({
      id: 'dpf_v61_1',
      depositId: 'dep_v61_1',
      certNo: 'GFFD-V61-101',
      mid: targetM.id,
      type: 'fd',
      amt: 5000,
      utr: '112233445566',
      img: tinyPngV61,
      status: 'pending',
      d: '2026-12-15',
      ts: Date.now()
    });
    await storeMod.saveDb(dbi61);

    const mailApproveTok = signActionToken({ act: 'proof_approve', id: 'pf_mail_v61', mid: targetM.id }, 3600 * 1000);
    const mailApproveRes = createMockRes();
    await mailAction({ method: 'POST', headers: {}, body: { token: mailApproveTok } }, mailApproveRes);
    assert.strictEqual(mailApproveRes.statusCode, 200);
    assert.ok(mailApproveRes.body.includes('Completed on Live Cloud Ledger'), 'Mail proof_approve must execute cleanly and save receipt');

    const mailFdTok = signActionToken({ act: 'proof_approve', id: 'GFFD-V61-101', mid: targetM.id }, 3600 * 1000);
    const mailFdRes = createMockRes();
    await mailAction({ method: 'POST', headers: {}, body: { token: mailFdTok } }, mailFdRes);
    assert.strictEqual(mailFdRes.statusCode, 200);
    assert.ok(mailFdRes.body.includes('GFFD-V61-101'), 'Mail proof_approve must also verify FD/RD deposit proofs by certNo');

    const afterMailDb = await storeMod.loadDb({ fresh: true });
    const issuedRcptV61 = (afterMailDb.rcpts || []).find((r) => r && r.gatewayOrderId === 'GPAY-MAIL-V61');
    const issuedTxnV61 = (afterMailDb.txns || []).find((t) => t && t.gatewayOrderId === 'GPAY-MAIL-V61');
    const subV61 = (afterMailDb.gatewaySubmissions || []).find((s) => s && s.orderId === 'GPAY-MAIL-V61');
    const depV61 = (afterMailDb.deposits || []).find((d) => d && d.id === 'dep_v61_1');
    assert.ok(issuedRcptV61 && issuedRcptV61.via === 'email_action' && issuedRcptV61.amt === 500, 'Receipt approved from mail must be saved with via=email_action in rcpts');
    assert.ok(issuedTxnV61 && issuedTxnV61.rcpt === issuedRcptV61.id, 'Transaction approved from mail must link rcpt ID in txns history');
    assert.ok(subV61 && subV61.status === 'PAID_AND_CREDITED' && subV61.submissionReceiptNo === issuedRcptV61.id, 'Gateway submission history must update on mail approval');
    assert.ok(depV61 && depV61.status === 'active' && depV61.certIssued === true && depV61.totalDeposited === 5000, 'FD deposit proof approved from mail must activate deposit and issue certificate');

    // Verify receipt immutability on full Admin DB sync (cannot overwrite amt/utr of issued server receipt)
    const tamperRes = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-staff-token': admTokenV60 },
      body: Object.assign({}, afterMailDb, {
        rcpts: (afterMailDb.rcpts || []).map((r) => (r.id === issuedRcptV61.id ? Object.assign({}, r, { amt: 1, updatedAt: Date.now() + 999999 }) : r))
      })
    }, tamperRes);
    assert.strictEqual(tamperRes.statusCode, 200);
    const dbAfterTamper = await storeMod.loadDb({ fresh: true });
    const preservedRcpt = (dbAfterTamper.rcpts || []).find((r) => r && r.id === issuedRcptV61.id);
    assert.strictEqual(preservedRcpt.amt, 500, 'Server must prevent editing/overwriting issued receipts');

    // Verify Admin-created Custom Mandatory Form Notice creation, blocking, and per-field server-validated submission
    const createFbRes = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-staff-token': admTokenV60 },
      body: {
        action: 'send_admin_notice',
        title: 'Custom Notice Form V62',
        message: 'Answer all Admin questions to continue',
        targetMode: 'member',
        targetMid: targetM.id,
        requireFeedback: true,
        feedbackFormFields: [
          { id: 'ff_visit', label: 'Did collector visit this week?', type: 'yesno', options: ['Yes', 'No'], required: true },
          { id: 'ff_plan', label: 'Payment status choice', type: 'choices', options: ['Paid Full', 'Need 2 Days'], required: true },
          { id: 'ff_note', label: 'Your remark', type: 'text', required: true }
        ],
        sendEmail: false
      }
    }, createFbRes);
    assert.strictEqual(createFbRes.statusCode, 200);
    const fbNoticeId = createFbRes.body.adminNotice.id;

    const custTokV61 = signActionToken({ act: 'cust_session', mid: targetM.id, phone: targetM.phone, secVer: Number(targetM.secVer || 1), app: 1 }, 3600 * 1000);
    const custPendingRes = createMockRes();
    await dbHandler({ method: 'GET', headers: { 'x-cust-token': custTokV61 }, query: { lite: '1' } }, custPendingRes);
    assert.strictEqual(custPendingRes.statusCode, 200);
    const pendFormN = custPendingRes.body.pendingAdminNotices.find((n) => n && n.id === fbNoticeId);
    assert.ok(pendFormN && pendFormN.requireFeedback === true && Array.isArray(pendFormN.feedbackFormFields) && pendFormN.feedbackFormFields.length === 3, 'Customer must receive Admin-created 3-field mandatory custom form');

    const failFbSubmit = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custTokV61 },
      body: {
        action: 'acknowledge_admin_notice',
        noticeId: fbNoticeId,
        acknowledged: true,
        feedbackSubmitted: true,
        feedbackAnswers: { ff_visit: 'Yes' },
        custToken: custTokV61
      }
    }, failFbSubmit);
    assert.strictEqual(failFbSubmit.statusCode, 400, 'Server must reject incomplete Admin-created custom form answers');

    const okFbSubmit = createMockRes();
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custTokV61 },
      body: {
        action: 'acknowledge_admin_notice',
        noticeId: fbNoticeId,
        acknowledged: true,
        feedbackSubmitted: true,
        feedbackAnswers: {
          ff_visit: 'Yes',
          ff_plan: 'Paid Full',
          ff_note: 'Receipt received smoothly'
        },
        custToken: custTokV61
      }
    }, okFbSubmit);
    assert.strictEqual(okFbSubmit.statusCode, 200);
    assert.strictEqual(okFbSubmit.body.feedbackSubmitted, true);
    assert.strictEqual(okFbSubmit.body.pendingAdminNotices.some((n) => n && n.id === fbNoticeId), false, 'Submitted custom form must clear from pendingAdminNotices');

    const dbWithResp = await storeMod.loadDb({ fresh: true });
    const savedNoticeV62 = (dbWithResp.adminNotices || []).find((n) => n && n.id === fbNoticeId);
    const savedRespV62 = savedNoticeV62 && savedNoticeV62.feedbackBy && savedNoticeV62.feedbackBy[targetM.id];
    assert.ok(savedRespV62 && Array.isArray(savedRespV62.answers) && savedRespV62.answers.length === 3 && savedRespV62.answers[1].value === 'Paid Full', 'Admin notice must store structured per-question answers for unified viewing');

    // v66: Live ?verifyDoc=kyc:<mid> scanner + Server Anti-Fake KYC Enforcement (identical Aadhaar/Xerox & duplicate AadhaarHash rejection)
    const kycScanRes = await checkDoc(`kyc:${targetM.id}`);
    assert.strictEqual(kycScanRes.statusCode, 200);
    assert.strictEqual(kycScanRes.body.docType, 'kyc');
    assert.strictEqual(kycScanRes.body.kycVerified, true);

    const kycMissRes = await checkDoc('kyc:missing_fake_id_999');
    assert.strictEqual(kycMissRes.statusCode, 404);

    // Ensure duplicate Aadhaar / Xerox image and duplicate aadhaarHash across different members are blocked 400
    const fakeImgSame = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
    const fakeSign = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAJ8QAv4QAAAAASUVORK5CYII=';
    const dupSameImgRes = createMockRes();
    const dbKycTest = await storeMod.loadDb({ fresh: true });
    if (dbKycTest.kyc && dbKycTest.kyc[targetM.id]) {
      dbKycTest.kyc[targetM.id].redo = true;
      dbKycTest.kyc[targetM.id].locked = false;
      await storeMod.saveDb(dbKycTest);
    }
    await dbHandler({
      method: 'POST',
      headers: { 'x-cust-token': custTokV61 },
      body: {
        members: [],
        villages: [],
        kyc: {
          [targetM.id]: {
            addr: 'Test Street 1',
            aadhaar: '4321',
            aadhaarHash: 'a'.repeat(64),
            aadharPhoto: fakeImgSame,
            xeroxPhoto: fakeImgSame,
            digSign: fakeSign,
            consent: Date.now()
          }
        },
        custToken: custTokV61
      }
    }, dupSameImgRes);
    assert.strictEqual(dupSameImgRes.statusCode, 400, 'Server must reject KYC when Aadhaar Photo and Signed Xerox are the exact same image');
  }

  console.log('[PASS] Admin receipt isolation, FD/RD workflow, ?verifyCert=, restructure, app status, Redis KV fallback & late-fee config verified.');
  console.log('ALL SECURITY & API CONTRACT TESTS PASSED! ✓');
}

run().catch((err) => {
  console.error('[SECURITY TEST FAILURE]:', err);
  process.exit(1);
});
