const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const qrCode = fs.readFileSync(path.join(__dirname, '..', 'assets/qrcode.min.js'), 'utf8');
const pnStudioCode = fs.readFileSync(path.join(__dirname, '..', 'assets/pn-studio.js'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'assets/app.js'), 'utf8');

let lastModalEl = { innerHTML: '', value: '', open: false, style: {}, showModal() { this.open = true; }, close() { this.open = false; }, setAttribute: () => {}, addEventListener: () => {} };
const _mockEls = {};
const getMockEl = (sel) => {
  if (sel === '#dlg') return lastModalEl;
  if (!_mockEls[sel]) _mockEls[sel] = { innerHTML: '<svg></svg>', textContent: '', value: '', className: '', style: {}, showModal: () => {}, close: () => {}, setAttribute: () => {}, removeAttribute: () => {} };
  return _mockEls[sel];
};
const context = {
  console,
  addEventListener: () => {},
  removeEventListener: () => {},
  document: {
    querySelector: getMockEl,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, appendChild: () => {}, remove: () => {}, setAttribute: () => {} }),
    body: { appendChild: () => {}, remove: () => {} },
    documentElement: { dataset: {} }
  },
  window: {
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  location: { hash: '', search: '?ac=adm' },
  navigator: { userAgent: 'node' },
  AudioContext: class {
    createOscillator() { return { connect: () => {}, frequency: { value: 0 }, start: () => {}, stop: () => {} }; }
    createGain() { return { connect: () => {}, gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} } }; }
  },
  crypto: { subtle: { digest: async () => new Uint8Array([1, 2, 3]) } },
  TextEncoder: global.TextEncoder,
  Uint8Array: global.Uint8Array,
  setTimeout: () => {},
  clearTimeout: () => {},
  setInterval: () => {},
  clearInterval: () => {},
  Date: global.Date
};
context.__GF_TEST_HOOK__ = (bridge) => {
  Object.defineProperty(context, 'S', { get: () => bridge.S, set: (v) => { bridge.S = v; }, enumerable: true, configurable: true });
  Object.defineProperty(context, 'U', { get: () => bridge.U, set: (v) => { bridge.U = v; }, enumerable: true, configurable: true });
  Object.defineProperty(context, 'tab', { get: () => bridge.tab, set: (v) => { bridge.tab = v; }, enumerable: true, configurable: true });
  Object.assign(context, {
    staff: bridge.staff,
    client: bridge.client,
    passkey: bridge.passkey,
    login: bridge.login,
    openApplicationForm: bridge.openApplicationForm,
    mergeUnique: bridge.mergeUnique,
    dedupeApplicationsClient: bridge.dedupeApplicationsClient,
    writeBootLoginCache: bridge.writeBootLoginCache,
    renderGatewaySuccessModal: bridge.renderGatewaySuccessModal,
    expireGatewayCheckout: bridge.expireGatewayCheckout,
    openPendingFieldRequestModal: bridge.openPendingFieldRequestModal,
    openPendingAdminNoticeModal: bridge.openPendingAdminNoticeModal,
    renderLinkExpiryView: bridge.renderLinkExpiryView,
    isInstalledNativeApp: bridge.isInstalledNativeApp,
    setU: bridge.setU,
    getCustomerToken: bridge.getCustomerToken,
    setCustomerToken: bridge.setCustomerToken
  });
};

context.Proxy = Proxy;
vm.createContext(context);
vm.runInContext(qrCode, context);
vm.runInContext(pnStudioCode, context);
vm.runInContext(code, context);

vm.runInContext(`
  S.members = [
    { id: 'p46ii57o', name: 'Adeep', vid: 'mc9oizeu', phone: '9494201305' },
    { id: '2dumvpew', name: 'dinesh', vid: 'ld2shnzh', phone: '6300000079' }
  ];
  S.villages = [
    { id: 'mc9oizeu', te: 'guntur', day: 'Sunday', name: 'guntur' },
    { id: 'ld2shnzh', te: 'vijaywada', day: 'Sunday', name: 'vijaywada' }
  ];
  S.txns = [
    { d: '2026-11-21', by: 'Admin', id: 'f8yqdgth', ts: 1795256515681, amt: 10000, mid: '2dumvpew', inst: 600, type: 'loan', repay: 12600 }
  ];
  S.reqs = [
    { id: 'f0it1ct9', status: 'waiting', amt: 20000, mid: 'p46ii57o', waitTill: '2026-11-29', waitNote: 'Adjusting money' }
  ];
  U = { role: 'a', owner: true, phone: '9000000000' };
`, context);

const tabs = ['fa', 'lg', 'nl', 'rm', 'nt', 'mb', 'ac', 'rc', 'pn', 'nf', 'su', 'bg', 'st', 'lk'];
tabs.forEach((t) => {
  vm.runInContext(`tab = '${t}'; outHtml = staff();`, context);
  assert.ok(context.outHtml && context.outHtml.length > 500, `Admin tab '${t}' rendered too short`);
  console.log(`[PASS] Admin tab '${t}' rendered cleanly (${context.outHtml.length} chars).`);
});
vm.runInContext(`tab = 'fa'; outHtml = staff();`, context);
assert.strictEqual(context.outHtml.includes('Publish Notice to All'), false, 'Home/Collect tab must NOT duplicate Publish Notice quick panel');
assert.strictEqual(context.outHtml.includes('Admin Action Center & Daily Workflow'), false, 'Home/Collect tab must NOT duplicate multi-section quick panels');
vm.runInContext(`tab = 'nt'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes('pub_title'), 'Publish & Email tab must render announcement publisher');
vm.runInContext(`window.ntSubTab = 'email'; outHtml = staff();`, context);
assert.ok(
  context.outHtml.includes('nt_vid') && context.outHtml.includes('nt_mode') && context.outHtml.includes('sendBroadcastEmails') &&
  context.outHtml.includes('nt_f_bal') && context.outHtml.includes('nt_f_paid') && context.outHtml.includes('nt_f_prin') &&
  context.outHtml.includes('nt_f_inst') && context.outHtml.includes('nt_f_vil') && context.outHtml.includes('nt_f_note'),
  'Email & Notices tab must render village, group filters, and per-field balance checkboxes'
);
vm.runInContext(`window.ntSubTab = 'fields'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes('openCustomFieldsManager'), 'Custom Fields sub-tab must render');

// Verify custom fields + announcements rendering in Client Portal & Application Form
vm.runInContext(`
  S.customFields = [{ id: 'fld_test1', label: 'Ration Card', te: 'రేషన్ కార్డు', type: 'text', required: false, active: true }];
  S.announcements = [{ id: 'ann_1', title: 'Sankranti Notice', message: 'Office closed', category: 'NOTICE', tone: 'urgent', vid: 'all', showPublic: true, pinned: true, active: true, ts: Date.now() }];
`, context);
vm.runInContext(`openApplicationForm('2dumvpew');`, context);
assert.ok(lastModalEl.innerHTML.includes('cf_fld_test1'), 'Dynamic custom field must render inside Application Form');
vm.runInContext(`U = { role: 'c', phone: '9494201305' }; window.cTab = 'loan'; outHtml = client();`, context);
assert.strictEqual(context.outHtml.includes('Sankranti Notice'), false, 'Notices/announcements must live in Messaging & Notices tab, not Loan home');
vm.runInContext(`U = { role: 'c', phone: '9494201305' }; window.cTab = 'helpdesk'; outHtml = client();`, context);
assert.ok(context.outHtml.includes('Sankranti Notice'), 'Published announcement must render inside Messaging & Notices tab');
assert.strictEqual(context.outHtml.includes('KYC Verification'), false, 'KYC upload must live in Agreement & KYC tab, not duplicated in Messaging');
vm.runInContext(`U = { role: 'c', phone: '9494201305' }; window.cTab = 'profile'; outHtml = client();`, context);
assert.ok(context.outHtml.includes('toggleA11y') && context.outHtml.includes('submitDpdpRequest'), 'Borrower profile must include Elderly Large Text & DPDP self-service');
console.log('[PASS] Organized Navigation, Publisher, Custom Fields, A11y & DPDP verified.');

const clientTabs = ['loan', 'passbook', 'agreement', 'helpdesk', 'profile'];
clientTabs.forEach((t) => {
  vm.runInContext(`U = { role: 'c', phone: '9494201305' }; window.cTab = '${t}'; outHtml = client();`, context);
  assert.ok(context.outHtml && context.outHtml.length > 500, `Client tab '${t}' rendered too short`);
  console.log(`[PASS] Client tab '${t}' rendered cleanly (${context.outHtml.length} chars).`);
});

// Verify application modal rules: no guarantor fields & hides loan request when loan exists
vm.runInContext(`openApplicationForm('2dumvpew');`, context);
let lastModalHtml = lastModalEl.innerHTML;
assert.strictEqual(lastModalHtml.includes('ap_gname'), false, 'Guarantor name must not appear');
assert.strictEqual(lastModalHtml.includes('ap_gph'), false, 'Guarantor phone must not appear');
assert.strictEqual(lastModalHtml.includes('ap_wantloan'), false, 'Existing active loan holder must NOT see new loan request section');
assert.strictEqual(lastModalHtml.includes('Active / Pending Loan Detected'), true, 'Existing active loan notice must appear');
assert.strictEqual(lastModalHtml.includes('ap_vid'), true, 'Village dropdown must appear');
vm.runInContext(`mem('2dumvpew').appSubmitted = true; openApplicationForm('2dumvpew');`, context);
assert.strictEqual(lastModalEl.innerHTML.includes('id="ap_send_mail"') && !lastModalEl.innerHTML.includes('id="ap_send_mail" checked'), true, 'Field update email opt-in must default to unchecked');

// New applicant (no active loan) SHOULD see loan request option, still no guarantor
vm.runInContext(`U = { role: null, phone: null }; openApplicationForm('');`, context);
lastModalHtml = lastModalEl.innerHTML;
assert.strictEqual(lastModalHtml.includes('ap_gname'), false, 'Guarantor name must not appear for new applicant');
assert.strictEqual(lastModalHtml.includes('ap_wantloan'), true, 'New applicant should see loan request option');
assert.strictEqual(lastModalHtml.includes('ap_vid'), true, 'New applicant should see village dropdown');
assert.strictEqual(lastModalHtml.includes('ap_dob'), true, 'Mandatory DOB input must render in Application form');
console.log('[PASS] Application form rules (no guarantor, mandatory DOB, loan hidden when loan exists) verified.');

// Verify login boot cache, Payment Agent UI, Evening Report button & Accept/Reject non-revert merge
vm.runInContext(`
  writeBootLoginCache({ phone: '9494201305', name: 'Adeep', village: 'Guntur' });
  U = { role: null, phone: null };
  outHtml = login();
`, context);
assert.ok(context.outHtml.includes('openForgotPassModal'), 'Login screen must expose Reset Password link');
assert.ok(context.outHtml.includes('loginCacheBar'), 'Login screen must show cached account bar when cached');
assert.ok(context.outHtml.includes('cap_box_login') && context.outHtml.includes('cap_ans_login'), 'Login screen must render CAPTCHA box');
vm.runInContext(`pkOut = passkey();`, context);
assert.ok(context.pkOut.includes('cap_box_pk') && context.pkOut.includes('cap_ans_pk'), 'Staff passkey screen must render CAPTCHA box');
assert.ok(context.pkOut.includes('goHomeClean(false)'), 'Passkey Borrower Portal button must leave /admin path cleanly');
assert.strictEqual(code.includes('Staff Login Portal'), false, 'Public 404 screen must not advertise Staff Login Portal');
assert.strictEqual(code.includes('lData.mailError'), false, 'Borrower OTP modal must not render raw SMTP/Resend mailError');

// Verify Collector route-forcing guard ('f' cannot navigate to Admin-only 'st' tab)
vm.runInContext(`
  U = { role: 'f', owner: false };
  tab = 'fa';
  go('st');
  forcedTab = tab;
`, context);
assert.strictEqual(context.forcedTab, 'fa', 'Collector must be blocked from route-forcing Admin Settings tab');

vm.runInContext(`
  U = { role: 'a', owner: true };
  tab = 'ac'; outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('runPaymentAgentNow'), 'Admin Verify tab must render Payment Verification & Credit Agent panel');
vm.runInContext(`tab = 'st'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes('sendEveningReportNow'), 'Admin Settings must render Send Evening Report Today button');

vm.runInContext(`tab = 'rm'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes('bulkSendReminders') && context.outHtml.includes('runAutoRemindersNow'), 'Admin Reminders tab must render bulk & automated reminder buttons');
vm.runInContext(`
  window.remV = 'all';
  window.remFilter = 'today';
  bulkSendReminders();
`, context);
console.log('[PASS] Admin Reminders view and bulkSendReminders execution verified without isDueDay ReferenceError.');

// Verify Quarterly Urgency Loan card, full proof modal, Admin Priority queue & creative portfolio widgets
vm.runInContext(`
  U = { role: 'c', phone: '9494201305' };
  window.cTab = 'loan';
  outHtml = client();
`, context);
assert.ok(context.outHtml.includes('openUrgencyLoanM') && context.outHtml.includes('printTrustCertificate'), 'Client loan tab must render Quarterly Urgency Loan card & Trust Certificate button');
vm.runInContext(`openUrgencyLoanM('2dumvpew');`, context);
assert.ok(
  lastModalEl.innerHTML.includes('ur_cat') &&
  lastModalEl.innerHTML.includes('ur_issuer') &&
  lastModalEl.innerHTML.includes('ur_docref') &&
  lastModalEl.innerHTML.includes('ur_incdate') &&
  lastModalEl.innerHTML.includes('ur_needdate') &&
  lastModalEl.innerHTML.includes('ur_cname') &&
  lastModalEl.innerHTML.includes('ur_cphone') &&
  lastModalEl.innerHTML.includes('ur_reason') &&
  lastModalEl.innerHTML.includes('ur_img1') &&
  lastModalEl.innerHTML.includes('ur_declare'),
  'Urgency Loan modal must include every proof field & declaration'
);
vm.runInContext(`
  S.reqs.push({
    id: 'urg_view_test',
    mid: '2dumvpew',
    amt: 5000,
    repay: 6000,
    inst: 600,
    tenure: 10,
    by: 'Borrower (Urgent)',
    status: 'pending',
    d: '2026-12-06',
    ts: Date.now(),
    isUrgent: true,
    kind: 'urgency',
    quarterKey: '2026-Q4',
    quarterLabel: 'Q4 2026 (Oct-Dec)',
    urgency: { category: 'medical', issuer: 'GGH Guntur', docRef: 'OP-99', incidentDate: '2026-12-06', neededBy: '2026-12-07', payoutMode: 'cash_today', contactName: 'Raju', contactPhone: '9876543210', reason: 'Emergency medical hospitalization' }
  });
  U = { role: 'a', owner: true };
  tab = 'nl';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('URGENT') && context.outHtml.includes('viewUrgencyProof'), 'Admin New Loans queue must highlight URGENT submission & Inspect Proofs button');
assert.ok(!context.outHtml.includes('openUrgencyLoanM') && !context.outHtml.includes('Quarterly Urgency Loan (With Proofs)'), 'Admin Disburse card must NOT ask Admin to submit borrower urgency proofs');
vm.runInContext(`U = { role: 'f' }; tab = 'nl'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes('openUrgencyLoanM'), 'Collector Loan Request card should still allow Urgency Loan submission');
vm.runInContext(`U = { role: 'a', owner: true }; tab = 'fa'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes("Route Target") || context.outHtml.includes('openQuickJumpM'), 'Collect tab & staff header must render creative route target & Quick Jump');
vm.runInContext(`tab = 'lg'; outHtml = staff();`, context);
assert.ok(context.outHtml.includes('Portfolio Health') && context.outHtml.includes('Urgency Used'), 'Ledger tab must render Portfolio Health & Risk Pulse strip');
vm.runInContext(`openQuickJumpM();`, context);
assert.ok(lastModalEl.innerHTML.includes('qj_inp'), 'Quick Command Jump modal must render cleanly');
vm.runInContext(`
  const targetM = mem('2dumvpew');
  targetM.dob = '2006-09-09';
  targetM.occupation = 'Student';
  targetM.aadhaarLast4 = '4236';
  targetM.address = 'jonnalagadda,guntur,ap';
  targetM.customData = Object.assign({}, targetM.customData || {}, { fld_lybtrb06: '9398011913' });
  tab = 'mb';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('2006-09-09') && context.outHtml.includes('viewCustomerDetailsM'), 'Admin Members tab must show customer DOB and Details & KYC button');
assert.ok(!context.outHtml.includes('fld_lybtrb06') && !context.outHtml.includes('9398011913'), 'Deleted custom field raw IDs (fld_*) must NOT render on Members cards');
vm.runInContext(`editMM('2dumvpew');`, context);
assert.ok(lastModalEl.innerHTML.includes('m_dob') && lastModalEl.innerHTML.includes('2006-09-09'), 'Edit Member modal must expose DOB field');
vm.runInContext(`
  S.kyc = S.kyc || {};
  S.kyc['2dumvpew'] = { status: 'submitted', addr: 'jonnalagadda,guntur,ap', aadhaar: '4236', consent: Date.now() };
  tab = 'ac';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('viewCustomerDetailsM') && context.outHtml.includes('kycM') && context.outHtml.includes('2006-09-09'), 'Admin Verify tab must expose Customer Details, DOB & KYC Doc actions');

(async () => {
  await vm.runInContext(`viewCustomerDetailsM('2dumvpew');`, context);
  assert.ok(lastModalEl.innerHTML.includes('FULL CUSTOMER DOSSIER') && lastModalEl.innerHTML.includes('2006-09-09') && lastModalEl.innerHTML.includes('4236'), 'Customer Details & KYC modal must show DOB, Aadhaar & KYC records');
  console.log('[PASS] Customer Dossier, DOB display & Admin KYC Records verified.');

  // Verify Custom GangayaPay Direct UPI Gateway UI, UPI Apps, Success Receipt Screen & Admin Verify visibility
  vm.runInContext(`
    U = { role: 'c', phone: '6300000079' };
    window.cTab = 'loan';
    outHtml = client();
  `, context);
  assert.ok(context.outHtml.includes('openGatewayM') && context.outHtml.includes('Locked Payable Amount') && !context.outHtml.includes('id="pa"'), 'Borrower loan portal must render non-editable locked amount & GangayaPay CTA');
  await vm.runInContext(`openGatewayM('2dumvpew', 600);`, context);
  assert.ok(
    lastModalEl.innerHTML.includes('gw_locked_amt') &&
    lastModalEl.innerHTML.includes('data-locked-amt="600"') &&
    lastModalEl.innerHTML.includes('checkGatewayStatus') &&
    lastModalEl.innerHTML.includes('gw_notify_paid_btn') &&
    lastModalEl.innerHTML.includes('gw_mode_bar') &&
    lastModalEl.innerHTML.includes('switchGatewayQrMode') &&
    lastModalEl.innerHTML.includes('gw_verify_btn') &&
    lastModalEl.innerHTML.includes('gw_qr_box') &&
    lastModalEl.innerHTML.includes('gw_timeout_box') &&
    lastModalEl.innerHTML.includes('gw_refresh_btn') &&
    lastModalEl.innerHTML.includes('gw_copy_amt_btn') &&
    lastModalEl.innerHTML.includes('gw_copy_vpa_btn') &&
    !lastModalEl.innerHTML.includes('%40') &&
    !lastModalEl.innerHTML.includes('tez://upi/pay') &&
    !lastModalEl.innerHTML.includes('&amp;tr=GPAY-') &&
    !lastModalEl.innerHTML.includes('gw_utr') &&
    !lastModalEl.innerHTML.includes('gw_img') &&
    !lastModalEl.innerHTML.includes('gw_manual_fallback') &&
    lastModalEl.innerHTML.includes('PhonePe') &&
    lastModalEl.innerHTML.includes('Google Pay') &&
    lastModalEl.innerHTML.includes('Paytm') &&
    lastModalEl.innerHTML.includes('BHIM UPI'),
    'GangayaPay checkout modal must include Option 2 Notify Admin button, No-Limit QR mode toggle, Copy VPA/Amt buttons, raw @ VPA, zero UTR/screenshot fields, and timeout box'
  );
  assert.strictEqual(context.window._gwQrMode, 'manual', 'Unverified VPA Checkout must default to No-Limit Scan QR mode');
  // Test switching to No-Limit Manual QR mode (strips pre-filled am= to prevent bank limit errors)
  vm.runInContext(`switchGatewayQrMode('manual');`, context);
  assert.strictEqual(String(getMockEl('#gw_launch_lnk').href || '').includes('&am=') || false, false, 'Manual QR mode must avoid forced pre-filled am=');
  // 30-Yr QA Test: Verify closure-private state (window.__gwOrder / window.__lastGwSuccess not exposed) & Expiry QR vanish
  assert.strictEqual(vm.runInContext(`typeof window.__gwOrder === 'undefined' && typeof window.__lastGwSuccess === 'undefined'`, context), true, 'Gateway state must be hidden inside closure, not mutable on window');
  vm.runInContext(`expireGatewayCheckout();`, context);
  assert.strictEqual(getMockEl('#gw_qr_box').innerHTML, '', 'Expired QR code must vanish completely');
  assert.strictEqual(getMockEl('#gw_qr_box').style.display, 'none', 'Expired QR box must be hidden');
  assert.strictEqual(getMockEl('#gw_timeout_box').style.display, 'block', 'Timeout prompt must become visible after expiry');
  assert.strictEqual(getMockEl('#gw_timer').textContent, 'Timed Out', 'Timer badge must read Timed Out after expiry');
  console.log('[PASS] Zero-UTR Gateway Checkout, Closure Privacy & Timeout Vanish UI verified.');
  vm.runInContext(`
    renderGatewaySuccessModal({
      submissionReceiptNo: 'GPRC-20261206-TEST',
      orderId: 'GPAY-TEST99',
      gatewayApp: 'PhonePe',
      utr: '432109876543',
      vpa: 'gangaya@upi',
      memberName: 'Adeep',
      phone: '9494201305',
      amt: 500,
      estimatedDueAfter: 1500
    });
    S.proofs.push({ id: 'pf_gw_v1', mid: '2dumvpew', amt: 500, utr: '', noUtrMode: true, d: '2026-12-06', status: 'pending', gatewayApp: 'PhonePe', gatewayOrderId: 'GPAY-TEST99' });
    U = { role: 'a', owner: true };
    tab = 'ac';
    outHtml = staff();
  `, context);
  assert.ok(lastModalEl.innerHTML.includes('GPRC-20261206-TEST') && lastModalEl.innerHTML.includes('printGatewayReceipt'), 'Success confirmation screen must display submission receipt & PDF print button');
  assert.ok(context.outHtml.includes('PhonePe · GangayaPay') && context.outHtml.includes('confirmGatewayOrderAdmin') && context.outHtml.includes('ZERO-UTR DIRECT UPI'), 'Admin Verify tab must show 1-tap Bank Confirm CTA and zero-UTR GangayaPay badge');
  vm.runInContext(`tab = 'st'; outHtml = staff();`, context);
  assert.ok(context.outHtml.includes('toggleCustomerOtpSetting') && typeof context.resendCustomerLoginOtp === 'function' && typeof context.resendAdmin2faCode === 'function', 'Admin settings must expose Borrower Login OTP toggle and client must export OTP resend helpers');
  console.log('[PASS] Custom GangayaPay UPI Gateway, Success Screen & Admin Gateway Receipt verified.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
console.log('[PASS] Quarterly Urgency UI, Proof Packet Modal, Priority Queue & Creative Features verified.');

vm.runInContext(`
  const localSettled = [{ id: 'pf_t1', status: 'verified', ts: 1000, updatedAt: 5000 }];
  const staleRemote = [{ id: 'pf_t1', status: 'pending', ts: 1000 }];
  window.__mergedProofTest = mergeUnique(localSettled, staleRemote);
  window.__dedupedAppsTest = dedupeApplicationsClient([
    { id: 'GFAPP1', phone: '9494201305', name: 'Adeep', ts: 100 },
    { id: 'GFAPP2', phone: '9494201305', name: 'Adeep', email: 'm@example.com', ts: 200 }
  ]);
`, context);
assert.strictEqual(context.window.__mergedProofTest[0].status, 'verified', 'Settled verified proof must NOT revert to stale remote pending');
assert.strictEqual(context.window.__dedupedAppsTest.length, 1, 'Client application dedupe must collapse duplicate phone rows');
console.log('[PASS] Login cache, Password reset, Agent/Evening Report UI & Non-reverting merge verified.');

// Verify Mandatory Locked Field Request Modal, Mandatory Admin Notice Acknowledge Modal & Situational Expiry Screen
vm.runInContext(`
  U = { role: 'c', phone: '9494201305' };
  openPendingFieldRequestModal({
    id: 'freq_t1',
    title: 'Update Ration Card',
    reason: 'Verification needed',
    fields: [{ key: 'custom:fld_test1', customId: 'fld_test1', label: 'Ration Card', te: 'రేషన్ కార్డు', type: 'text', required: true }]
  });
`, context);
assert.strictEqual(lastModalEl.open, true, 'Pending field request must open blocking modal');
assert.strictEqual(lastModalEl.innerHTML.includes('Cancel'), false, 'Mandatory field request modal must NOT have Cancel button');
assert.ok(lastModalEl.innerHTML.includes('submitPendingFieldRequest'), 'Mandatory field request modal must bind submitPendingFieldRequest');
vm.runInContext(`closeM();`, context);
assert.strictEqual(lastModalEl.open, true, 'Unforced closeM() must NOT dismiss locked field request modal');
vm.runInContext(`closeM(true);`, context);
assert.strictEqual(lastModalEl.open, false, 'Forced closeM(true) after server confirmation closes modal');

// Verify Custom Required Field (e.g. Father Number) blocks borrower portal access until submitted
vm.runInContext(`
  const prevCfs = S.customFields ? S.customFields.slice() : [];
  S.customFields = [{ id: 'fld_father_req', label: 'Father Number', te: 'తండ్రి నంబర్', type: 'number', required: true, active: true, ts: Date.now() }];
  U = { role: 'c', phone: '9494201305' };
  window.cTab = 'loan';
  outHtml = client();
  const lockedHtml = outHtml;
  S.members[0].customData = Object.assign({}, S.members[0].customData || {}, { fld_father_req: '9876543210' });
  outHtml = client();
  window.__reqGateCheck = {
    lockedHasBlock: lockedHtml.includes('ACCESS LOCKED') && lockedHtml.includes('Father Number') && !lockedHtml.includes('My Khata'),
    unlockedHasKhata: outHtml.includes('My Khata') && outHtml.includes('Passbook') && !outHtml.includes('REQUIRED FIELD VERIFICATION PENDING')
  };
  S.customFields = prevCfs;
`, context);
assert.strictEqual(context.window.__reqGateCheck.lockedHasBlock, true, 'Missing required custom field must lock borrower portal until submitted');
assert.strictEqual(context.window.__reqGateCheck.unlockedHasKhata, true, 'Submitting required custom field must unlock borrower portal');

vm.runInContext(`
  openPendingAdminNoticeModal({
    id: 'antc_t1',
    title: 'Schedule Update',
    message: 'Sunday collection moved to 9 AM',
    tone: 'warn',
    createdAt: Date.now()
  });
`, context);
assert.strictEqual(lastModalEl.open, true, 'Admin direct notice must open blocking acknowledge modal');
assert.ok(lastModalEl.innerHTML.includes('adm_ntc_ack_chk') && lastModalEl.innerHTML.includes('submitAdminNoticeAck'), 'Admin notice modal must require Acknowledge tick');
vm.runInContext(`closeM();`, context);
assert.strictEqual(lastModalEl.open, true, 'Unforced closeM() must NOT dismiss locked Admin notice modal before server ack');
vm.runInContext(`closeM(true);`, context);

vm.runInContext(`
  renderLinkExpiryView({ mode: 'portal', reasonCode: 'ALREADY_USED', situation: { kind: 'pay', payAmt: 600, maskedEmail: 'a***@gmail.com', needsDobCheck: false }, ptTok: 'tok123' });
`, context);
assert.ok(getMockEl('#app').innerHTML.includes('re_link_ph') && getMockEl('#app').innerHTML.includes('submitReplacementLinkRequest') && getMockEl('#app').innerHTML.includes('600'), 'Situational expiry view must show payment amount context & replacement request form');

vm.runInContext(`
  U = { role: 'a', owner: true };
  tab = 'su';
  window.suM = null;
  window.suQ = '';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('Adeep') && context.outHtml.includes('dinesh') && context.outHtml.includes('su_q'), 'Support tab must list ALL active customers with search so Admin can start a message with anyone');

console.log('[PASS] Blocking Field Request popup, Admin Acknowledge popup, Support Customer Directory & Situational Expiry view verified.');

// Verify Disburse Loan dropdown includes ALL active borrowers, Helpdesk caps notices at 10 + Open in Notifications Tab + AI Assistant + Notices tab
vm.runInContext(`
  U = { role: 'a', owner: true };
  tab = 'nl';
  outHtml = staff();
`, context);
const lmMatch = context.outHtml.match(/<select[^>]+id="lm"[\s\S]*?<\/select>/);
assert.ok(lmMatch && lmMatch[0].includes('Adeep') && lmMatch[0].includes('dinesh'), 'Disburse Loan member dropdown (#lm) must list ALL active borrowers (Adeep and dinesh)');

vm.runInContext(`
  const mAd = S.members[0];
  S.notifs = [];
  for (let idx = 1; idx <= 15; idx++) {
    S.notifs.push({ id: 'nf_test_' + idx, mid: mAd.id, en: 'Test Notice #' + idx, te: 'నోటీసు #' + idx, ts: Date.now() - idx * 1000, read: true });
  }
  U = { role: 'c', phone: mAd.phone };
  window.cTab = 'helpdesk';
  window._listShowAll = {};
  window._listPages = {};
  outHtml = client();
`, context);
assert.ok(context.outHtml.includes('Test Notice #15') && !context.outHtml.includes('Test Notice #5'), 'Helpdesk must cap Reminders & Notices at 10 initially (showing newest #15..#6, hiding #5..#1)');
assert.ok(context.outHtml.includes('Show All') && context.outHtml.includes('toggleShowAllList'), 'Helpdesk notices must show Show All button when > 10');
assert.ok(context.outHtml.includes('openClientNotices') && context.outHtml.includes('Open in Notifications Tab'), 'Helpdesk must include Open in Notifications Tab button');
assert.ok(context.outHtml.includes('askKhataAiStream'), 'Helpdesk chat must include Khata AI streaming assistant button');

vm.runInContext(`
  window.cTab = 'notices';
  outHtml = client();
`, context);
assert.ok(context.outHtml.includes('Notifications Center') && context.outHtml.includes('Test Notice #15'), 'Dedicated Notifications tab must render cleanly');
vm.runInContext(`
  toggleShowAllList('cl_notices', true);
  outHtml = client();
`, context);
assert.ok(context.outHtml.includes('Test Notice #15') && context.outHtml.includes('Test Notice #5'), 'Clicking Show All on Notifications tab must reveal all 15 notifications');

// Verify Scroll Virtualization for >25 items in Show All mode + draw() DOM diff skip
vm.runInContext(`
  const mV = S.members[0];
  S.notifs = [];
  for (let i = 1; i <= 50; i++) {
    S.notifs.push({ id: 'vn_' + i, mid: mV.id, en: 'Virtual Row #' + i, te: 'వి ' + i, ts: Date.now() - i * 1000, read: true });
  }
  U = { role: 'c', phone: mV.phone };
  window.cTab = 'notices';
  toggleShowAllList('cl_notices', true);
  outHtml = client();
`, context);
assert.ok(context.outHtml.includes('gf-vlist') && context.outHtml.includes('onVListScroll'), 'Long list >25 items in Show All mode must mount virtualized viewport');
assert.ok(context.outHtml.includes('Virtual Row #50') && !context.outHtml.includes('Virtual Row #1<'), 'Virtualized viewport must render top window (Row #50) without mounting offscreen tail (#1)');

const appMock = getMockEl('#app');
let innerSets = 0;
let _rawHtml = '';
Object.defineProperty(appMock, 'innerHTML', {
  get() { return _rawHtml; },
  set(v) { innerSets += 1; _rawHtml = v; },
  configurable: true
});
vm.runInContext(`draw(); draw(); draw();`, context);
assert.strictEqual(innerSets, 1, 'Consecutive identical draw() calls must skip unnecessary full DOM re-renders (only 1 write)');

console.log('[PASS] Disburse Loan dropdown, 10-item notice pagination, Show All, Notifications tab, list virtualization, draw diff skip & AI streaming button verified.');

// Verify Support unread badge resets cleanly on view & Admin Notifications tab renders/resets unread count
vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  S.chats = { p46ii57o: [{ f: 'c', t: 'Need help', ts: Date.now() }, { f: 'c', t: 'Please check', ts: Date.now() + 1 }] };
  tab = 'su';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('>2<') || context.outHtml.includes('>1<'), 'Before viewing/marking seen, unread count must be shown');
vm.runInContext(`
  markSupportSeen('p46ii57o');
  outHtml = staff();
`, context);
assert.strictEqual(context.outHtml.includes('rgba(229,9,20,0.2)'), false, 'After viewing/marking Support thread seen, red unread badge must reset to 0');

vm.runInContext(`
  S.notifs.push({ id: 'nf_new_1', mid: 'p46ii57o', en: 'Fresh Admin Alert', te: 'కొత్త అలర్ట్', ts: Date.now() + 50000, read: false });
  tab = 'fa';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('#nf') && context.outHtml.includes('Notifications'), 'Admin sidebar must include dedicated Notifications (#nf) tab');
const nfLinkBefore = (context.outHtml.match(/<a[^>]+href="#nf"[^>]*>[\s\S]*?<\/a>/) || [''])[0];
assert.ok(nfLinkBefore.includes('Notifications') && nfLinkBefore.includes('tab-badge'), 'Unseen Admin notification must show badge count on Notifications tab');
vm.runInContext(`
  markAdminNotifsSeen(false);
  tab = 'nf';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('Admin Notifications Center') && context.outHtml.includes('Fresh Admin Alert'), 'Admin Notifications Center must render feed items cleanly');
const nfLinkAfter = (context.outHtml.match(/<a[^>]+href="#nf"[^>]*>[\s\S]*?<\/a>/) || [''])[0];
assert.strictEqual(nfLinkAfter.includes('tab-badge'), false, 'After viewing Admin Notifications, sidebar badge count must reset to 0');

console.log('[PASS] Support view unread count reset & Admin Notifications tab + count reset verified.');

// Verify KYC-before-loan gate, Select-All IP removal UI, client AI mid scoping & contextual save strings
vm.runInContext(`
  const _savedTxns = S.txns.slice();
  const _savedReqs = S.reqs.slice();
  const _savedKyc = S.kyc;
  S.txns = S.txns.filter(t => t.mid !== '2dumvpew');
  S.reqs = S.reqs.filter(r => r.mid !== '2dumvpew');
  S.kyc = {};
  U = { role: 'c', phone: S.members.find(x => x.id === '2dumvpew').phone };
  window.cTab = 'loan';
  outHtml = client();
  S.txns = _savedTxns;
  S.reqs = _savedReqs;
  S.kyc = _savedKyc;
`, context);
assert.ok(context.outHtml.includes('Complete Your KYC Before Applying for a Loan') && !context.outHtml.includes('Submit Loan Request'), 'Customer without KYC must be asked to complete KYC first before applying for a loan');

vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  tab = 'st';
  window.adminIpGate = { ip: '117.251.86.156', lockEnabled: true, allowedIps: ['117.251.86.156', '152.58.107.85'] };
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('ip_sel_all') && context.outHtml.includes('selectAllAdminIps') && context.outHtml.includes('removeSelectedAdminIps'), 'Admin Security tab must expose Select All IPs and Remove Selected IPs controls');
assert.strictEqual(code.includes('Saving to Server DB...'), false, 'UI must show contextual action status rather than generic Saving to Server DB...');

console.log('[PASS] KYC-before-loan gate, Select-All IP removal & contextual saving labels verified.');

// Verify v36 PDF print helpers (printMonthlyTable arg order, Trust Certificate, Gateway Receipt, no CSP Google Fonts), KYC hasAadhar indicator & light theme CSS contrast
const appCss = fs.readFileSync(path.join(__dirname, '..', 'assets/app.css'), 'utf8');
assert.ok(appCss.includes(':root[data-theme=light] .nf-stage') && appCss.includes(':root[data-theme=light] .nf-sidebar') && appCss.includes(':root[data-theme=light] .nf-trust-box'), 'Light theme CSS must override dark hero, sidebar, and trust box containers cleanly');
assert.ok(code.includes('queueKycMediaLoad'), 'KYC view must include automatic queueKycMediaLoad recovery when lightweight db strips raw photos');

const openedDocs = [];
context.__capturePrints = openedDocs;
vm.runInContext(`
  window.open = function() {
    const entry = { written: '', open() {}, write(h) { this.written += h; }, close() {} };
    __capturePrints.push(entry);
    return { document: entry };
  };
  document.getElementById = function(id) {
    if (id === 'nfMonthlyTableWrap') return { innerHTML: '<table><tr><td>guntur</td><td>Rs. 20,000</td></tr></table>' };
    return null;
  };
  U = { role: 'a', owner: true };
  printMonthlyTable('December 2026');
  U = { role: 'c', phone: '9494201305' };
  printTrustCertificate('p46ii57o');
`, context);
assert.strictEqual(openedDocs.length, 2, 'Monthly Report and Trust Certificate must both invoke window.open + write full HTML documents');
assert.ok(openedDocs[0].written.includes('<title>Monthly-Report-December-2026</title>') && openedDocs[0].written.includes('guntur'), 'printMonthlyTable must pass clean filename as title and actual table body into document');
assert.ok(openedDocs[1].written.includes('<title>Trust-Certificate-p46ii57o</title>') && openedDocs[1].written.includes('Trust & Credit Certificate'), 'printTrustCertificate must render verified Trust Certificate HTML');
assert.strictEqual(openedDocs[0].written.includes('fonts.googleapis.com'), false, 'Printed PDF HTML must use self-hosted fonts instead of blocked fonts.googleapis.com');

vm.runInContext(`
  S.kyc = { p46ii57o: { status: 'verified', addr: 'guntur', aadhaar: '4327', consent: Date.now(), hasAadhar: true, hasXerox: true, hasSign: true } };
  U = { role: 'c', phone: '9494201305' };
  window.cTab = 'agreement';
  outHtml = client();
`, context);
assert.strictEqual(context.outHtml.includes('Not Uploaded'), false, 'Verified KYC with hasAadhar/hasXerox must NEVER render Not Uploaded');
assert.strictEqual(context.outHtml.includes('Not Signed'), false, 'Verified KYC with hasSign must NEVER render Not Signed');
assert.ok(context.outHtml.includes('Uploaded ✓') && context.outHtml.includes('Signed ✓'), 'KYC cards must show Uploaded ✓ and Signed ✓ while media loads');

console.log('[PASS] v36 PDF prints, light theme CSS overrides & KYC media display verified.');

// Verify v37 Manual Noticery Note (custom matter + remaining fields + strictly single page print), Dashboard IP Request Banner & Disabled Frontend Debugging
assert.strictEqual(pnStudioCode.includes("U.role = 'a'"), false, 'pn-studio.js must NEVER escalate U.role on frontend');
assert.ok(code.includes('const _debugAllowed = _isTestMode;') && code.includes("'__GF_DEBUG'"), 'app.js must strictly disable frontend debug mode in real browser sessions');
assert.ok(code.includes('syncGateFromServerResponse') && code.includes('getServerStaffRole'), 'app.js must strictly check server response gate state');

vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  S.ipRequests = [{ id: 'ipr_dash_1', ip: '203.0.113.88', status: 'pending', city: 'Vijayawada', ts: Date.now() }];
  window.adminIpGate = { ip: '117.251.86.156', lockEnabled: true, allowedIps: ['117.251.86.156'], pendingIpRequests: S.ipRequests.slice() };
  tab = 'fa';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('203.0.113.88') && context.outHtml.includes('approve_ip_request') && context.outHtml.includes('reject_ip_request'), 'Admin Dashboard must visibly display pending IP request with Accept & Reject buttons');

vm.runInContext(`
  openCustomNoticeryForm();
  tab = 'pn';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('pn_custom_title') && context.outHtml.includes('pn_custom_matter') && context.outHtml.includes('pn_bname') && context.outHtml.includes('pn_lname') && context.outHtml.includes('pn_w1_name') && context.outHtml.includes('pn_stamp'), 'Manual Noticery Note area must provide custom heading/matter while keeping all remaining Borrower/Lender/Witness/Stamp fields intact');

const prevPrintsCount = openedDocs.length;
vm.runInContext(`
  printPromissoryNoteDoc({
    docType: 'notice',
    customTitle: 'CUSTOM NOTICERY DEMAND NOTICE',
    customMatter: 'Line one custom notice matter.\\nLine two settlement deadline within 7 days.',
    bName: 'Ravi Kumar',
    lName: 'Srinivas Rao',
    amt: 15000,
    place: 'Guntur',
    date: '2026-12-09'
  });
`, context);
assert.strictEqual(openedDocs.length, prevPrintsCount + 1, 'Manual Noticery Note print must invoke printIsolatedDoc');
const noticePrintHtml = openedDocs[openedDocs.length - 1].written;
assert.ok(noticePrintHtml.includes('data-single-page="1"') && noticePrintHtml.includes('max-height: 278mm') && noticePrintHtml.includes('CUSTOM NOTICERY DEMAND NOTICE') && noticePrintHtml.includes('Line one custom notice matter'), 'Manual Noticery Note PDF must render custom title & matter inside strictly single-page A4 print shell');

console.log('[PASS] v37 Single-page Manual Noticery Note, Dashboard IP Request Approval & Strict No-Debug verified.');

// Verify Green Bond Promissory Note (default Green + Both Sides Green Printing + Green/White option) & Demo Open/Close UI
vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  window.adminIpGate = { ip: '117.251.86.156', lockEnabled: true, allowedIps: ['117.251.86.156'], demoPortalEnabled: false };
  tab = 'fa';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('toggleAdminDemoPortal(true)') && context.outHtml.includes('NO DEMO'), 'Admin Dashboard must show closed Demo control with Open Demo Account button');
vm.runInContext(`
  window.adminIpGate.demoPortalEnabled = true;
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('toggleAdminDemoPortal(false)') && context.outHtml.includes('DEMO ACCOUNT OPEN'), 'Admin Dashboard must show Close Demo & Clear All button when Demo is Open');

vm.runInContext(`
  resetPNoteForm();
  tab = 'pn';
  outHtml = staff();
`, context);
assert.ok(context.outHtml.includes('pn_paper_color') && context.outHtml.includes('pn_duplex') && context.outHtml.includes('data-paper-color="green"') && context.outHtml.includes('REVERSE SIDE'), 'Promissory Note form must default to Green Bond Paper with both sides (Front + Reverse Endorsement) and expose Green/White option');

const prevPnCount = openedDocs.length;
vm.runInContext(`
  printPromissoryNoteDoc({ docType: 'pnote', bName: 'Green Note Signer', lName: 'Lender', amt: 10000, place: 'Guntur', date: '2026-12-09' });
  printPromissoryNoteDoc({ docType: 'pnote', paperColor: 'white', bName: 'White Note Signer', lName: 'Lender', amt: 10000, place: 'Guntur', date: '2026-12-09' });
`, context);
assert.strictEqual(openedDocs.length, prevPnCount + 2);
const greenNoteHtml = openedDocs[openedDocs.length - 2].written;
const whiteNoteHtml = openedDocs[openedDocs.length - 1].written;
assert.ok(greenNoteHtml.includes('data-paper-color="green"') && greenNoteHtml.includes('#d7eedb') && greenNoteHtml.includes('REVERSE SIDE'), 'Green Promissory Note print must render green background on both sides');
assert.ok(whiteNoteHtml.includes('data-paper-color="white"') && whiteNoteHtml.includes('#ffffff'), 'White Paper option must print crisp white paper cleanly');

// Verify Demo Client Portal (no hardcoded secrets in client JS, Demo Sandbox banner across tabs, zero g_cust_db persistence)
const { DEMO_PASS_SHA256, buildDemoClientDbPayload } = require('../lib/demoAccount');
assert.strictEqual(code.includes(DEMO_PASS_SHA256), false, 'Client bundle assets/app.js must NEVER include demo password hash');
const demoPayload = buildDemoClientDbPayload('testver');
context.__demoPayload = demoPayload;
vm.runInContext(`
  var __savedS_beforeDemo = S;
  S = Object.assign({}, S, __demoPayload);
  U = { role: 'c', phone: '9000000001', secVer: 1 };
  window.cTab = 'loan';
  outHtml = client();
`, context);
assert.ok(context.outHtml.includes('DEMO ACCOUNT OPEN · SANDBOX MODE') && context.outHtml.includes('All Client Portal Actions Permitted Visually'), 'Demo account must render DEMO ACCOUNT OPEN SANDBOX banner in client UI');
for (const ctab of ['passbook', 'agreement', 'notices', 'helpdesk', 'profile']) {
  vm.runInContext(`window.cTab = '${ctab}'; outHtml = client();`, context);
  assert.ok(context.outHtml.includes('DEMO ACCOUNT OPEN · SANDBOX MODE'), `Demo client banner must appear cleanly on tab=${ctab}`);
}
const savedDemoLocal = vm.runInContext(`openClientNotices('demo_9000000001'); const hadCustDb = Boolean(localStorage.getItem('g_cust_db')); S = __savedS_beforeDemo; U = { role: 'a', owner: true }; hadCustDb;`, context);
assert.strictEqual(savedDemoLocal, false, 'Demo inspection account must NOT persist data to localStorage g_cust_db');
assert.ok(code.includes('!S.isDemoAccount && !S.isReadOnlyDemo'), 'loadServerDB must guard g_cust_db writes against demo accounts');

// Verify all 11 banking features render across Client & Admin views + Demo Receipt isolation in Admin Receipts tab
vm.runInContext(`
  var __cm = S.members.find(x => x && x.phone === '9494201305') || S.members[0];
  U = { role: 'a', owner: true, phone: '9000000000' };
  S.rcpts.push({ id: 'DEMO-RCPT-LEAK', mid: 'demo_9000000001', amt: 777, mode: 'cash', d: '2026-12-10', isDemo: true });
  S.pnotes = [
    { id: 'pn_nonempty_1', status: 'pending_review', bName: 'Test Signer', amt: 10000, ts: Date.now() },
    { id: 'pn_agr_1', mid: __cm.id, docType: 'agreement', syncToMember: true, status: 'approved', ts: Date.now() }
  ];
  S.deposits = [
    { id: 'dep_v1', certNo: 'GFFD112233', mid: __cm.id, type: 'fd', planCode: 'FD-12M', principal: 10000, totalDeposited: 10000, ratePa: 8.25, bankCompareRatePa: 7.0, tenureDays: 365, startDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), maturityDate: '2027-12-17', expectedMaturityAmt: 10825, earlyClosePenaltyPct: 2.0, certIssued: true, termsAccepted: true, status: 'active' },
    { id: 'dep_v2_unlocked', certNo: 'GFFD556677', mid: __cm.id, type: 'fd', planCode: 'FD-12M', principal: 10000, totalDeposited: 10000, ratePa: 8.25, bankCompareRatePa: 7.0, tenureDays: 365, startDate: '2026-11-15', maturityDate: '2027-11-15', expectedMaturityAmt: 10825, earlyClosePenaltyPct: 2.0, certIssued: true, termsAccepted: true, status: 'active' },
    { id: 'dep_pend', certNo: 'GFFD990011', mid: __cm.id, type: 'fd', planCode: 'FD-6M', principal: 5000, totalDeposited: 0, ratePa: 7.5, bankCompareRatePa: 6.5, tenureDays: 180, startDate: '2026-12-01', maturityDate: '2027-05-30', expectedMaturityAmt: 5185, earlyClosePenaltyPct: 2.0, certIssued: false, termsAccepted: true, status: 'pending_proof' }
  ];
  S.depositProofs = [{ id: 'dpf_v1', depositId: 'dep_v1', certNo: 'GFFD112233', mid: __cm.id, type: 'fd', amt: 10000, utr: '123456789012', status: 'pending', d: '2026-12-10' }];
  S.restructureReqs = [{ id: 'rst_v1', mid: __cm.id, restructureType: 'tenure_extension', extraWeeks: 6, reason: 'Medical hardship', status: 'pending', d: '2026-12-10' }];
  S.kycHistory = { [__cm.id]: [{ version: 1, status: 'verified', aadhaar: '4327', d: '2026-12-10' }] };
  tab = 'rc'; rcHtml = staff();
  tab = 'fa'; faHtml = staff();
  tab = 'nl'; nlHtml = staff();
  tab = 'ac'; acHtml = staff();
  tab = 'st'; stHtml = staff();
  printDepositCertificate('dep_v1');
`, context);
assert.strictEqual(context.rcHtml.includes('DEMO-RCPT-LEAK'), false, 'Admin Receipts view must NEVER render demo receipts');
assert.ok(context.faHtml.includes('openOnSiteQrCollectM') && context.faHtml.includes('QR Collect'), 'Collect tab must render On-Site QR Collect action (#13)');
assert.ok(context.nlHtml.includes('resolveRestructureAdmin') && context.nlHtml.includes('openGuarantorM'), 'Admin New Loans tab must render Restructure Queue (#7) & Guarantor action (#6)');
assert.ok(context.acHtml.includes('verifyDepositProofAdmin') && context.acHtml.includes('GFFD112233'), 'Admin Verify tab must render FD/RD Deposit Desk (#12)');
assert.ok(context.stHtml.includes('saveLateFeeConfigAdmin'), 'Admin Settings tab must render Late Fee Governance (#2)');
const certDocHtml = openedDocs[openedDocs.length - 1].written;
assert.ok(certDocHtml.includes('FIXED DEPOSIT (FD) CERTIFICATE') && certDocHtml.includes('GFFD112233') && certDocHtml.includes('2% premature closure charge'), 'Printable FD Certificate PDF must include official certificate no & 2% early closure term');

vm.runInContext(`
  var __cm = S.members.find(x => x && x.phone === '9494201305') || S.members[0];
  U = { role: 'c', phone: __cm.phone };
  S.pendingFieldRequests = [];
  S.txns = S.txns || [];
  S.txns.push({ id: 'ln_v11', mid: __cm.id, type: 'loan', amt: 10000, repay: 12000, inst: 600, tenure: 20, d: '2026-11-01', ts: Date.now() - 86400000 });
  S.txns.push({ id: 'py_v11', mid: __cm.id, type: 'pay', amt: 600, mode: 'cash', d: '2026-11-08', ts: Date.now() });
  S.applications = [{ id: 'app_c1', mid: __cm.id, phone: __cm.phone, status: 'under_review', ts: Date.now() }];
  window.cTab = 'loan'; clLoanHtml = client();
  window.cTab = 'passbook'; clPbHtml = client();
  window.cTab = 'deposits'; clDepHtml = client();
  window.cTab = 'agreement'; clAgrHtml = client();
  printDepositCertificate('dep_pend');
  depPendModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  openDepositM(__cm.id, 'fd');
  depOpenModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  openCloseDepositM('dep_v1');
  depLock15ModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  openCloseDepositM('dep_v2_unlocked');
  depForecloseModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  showDepositClosedPayoutModal({ id: 'dep_v2_unlocked', certNo: 'GFFD556677', finalPayout: 9820, penaltyCharged: 200, payoutDetails: { mode: 'upi', upiId: 'user@okaxis', label: 'UPI: user@okaxis' } });
  depClosedDoneModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  openDepositProofM('dep_pend');
  depProofUploadModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  dpSubmitSrc = String(submitDepositProofClient);
`, context);
assert.ok(context.clLoanHtml.includes('Application Status Tracker'), 'Client My Khata must render App Status Tracker (#1)');
assert.ok(context.clLoanHtml.includes('openClientCalculatorM'), 'Client My Khata must render Tier Calculator (#5/#19)');
assert.ok(context.clLoanHtml.includes('openGuarantorM'), 'Client My Khata must render Guarantor card (#6)');
assert.ok(context.clLoanHtml.includes('openRestructureM'), 'Client My Khata must render Restructure action (#7)');
assert.ok(context.clPbHtml.includes('<svg viewBox=') && context.clPbHtml.includes('Repayment trend chart'), 'Client Passbook must render Partial Payment History SVG Chart (#3)');
assert.ok(context.clDepHtml.includes('GFFD112233') && context.clDepHtml.includes('openDepositM') && context.clDepHtml.includes('openDepositProofM') && context.clDepHtml.includes('closeDepositClient'), 'Client FD & RD Savings tab must render deposits, direct proof upload, certificate print & closure (#12)');
assert.ok(context.clAgrHtml.includes('KYC Document Version Control History') && context.clAgrHtml.includes('Version v1'), 'Client Agreement & KYC tab must render Document Version History (#8)');
assert.ok(context.depLock15ModalHtml.includes('15-DAY FD LOCK-IN ACTIVE') && context.depLock15ModalHtml.includes('Early Closure Locked for 15 Days'), 'FD under 15 days must show mandatory 15-Day Lock-In modal');
assert.ok(context.depForecloseModalHtml.includes('fc_agree_chk') && context.depForecloseModalHtml.includes('fc_upi') && context.depForecloseModalHtml.includes('fc_bank_acc') && context.depForecloseModalHtml.includes('24–48 hours'), 'Unlocked FD Foreclosure modal must ask UPI/Bank payout details, show 24-48h deposit notice & mandatory fc_agree_chk');
assert.ok(context.depClosedDoneModalHtml.includes('24–48 hours') && context.depClosedDoneModalHtml.includes('UPI: user@okaxis'), 'Post-closure payout confirmation screen must show 24-48 hours deposit SLA & chosen Bank/UPI destination');
assert.ok(context.depPendModalHtml.includes('CERTIFICATE NOT YET ISSUED'), 'Unverified pending_proof deposit must NOT issue Certificate PDF before payment & Admin verification');
assert.ok(context.depOpenModalHtml.includes('dp_terms_chk') && context.depOpenModalHtml.includes('FORECLOSURE POLICY'), 'Open FD modal must show full Terms & Foreclosure Policy + dp_terms_chk upfront');
assert.ok(context.depProofUploadModalHtml.includes('id="dpf_img_prev"') && context.dpSubmitSrc.includes('_dpProofPromise'), 'FD/RD payment receipt upload must render preview & await async image compression');
assert.ok(context.faHtml.includes('FD/RD Desk & Restructures'), 'Admin main dashboard highlights must show FD/RD Desk & Restructures card');
vm.runInContext(`
  S.guarantorHistory = S.guarantorHistory || {};
  S.guarantorHistory[__cm.id] = [{ version: 1, name: 'Lakshmi Devi', phone: '9888877770', relation: 'Spouse', address: 'Main Road', loanAmt: 10000, d: '2026-12-10', updatedBy: 'Borrower' }];
  const al = (S.txns || []).find(t => t && t.mid === __cm.id && t.type === 'loan');
  S.restructureReqs = [{ id: 'rst_locked_1', mid: __cm.id, loanId: (al && al.id) || '', loanAmt: 10000, extraWeeks: 6, holidayWeeks: 2, newEndDate: '2027-06-15', holidayUntilDate: '2026-12-28', status: 'approved', d: '2026-12-10' }];
  if (al) { al.restructuredAt = Date.now(); al.restructureLocked = true; al.dueEndDate = '2027-06-15'; al.holidayUntilDate = '2026-12-28'; }
  window.__localMutSeq = (window.__localMutSeq || 0) + 1;
  window.cTab = 'loan';
  U = { role: 'c', phone: __cm.phone };
  clLockedLoanHtml = client();
  openRestructureM(__cm.id);
  restLockedModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
  U = { role: 'c', phone: __cm.phone };
  S.deposits.push({ id: 'dep_cls_1', certNo: 'GFFD778899', mid: __cm.id, type: 'fd', planCode: 'FD-12M', principal: 10000, totalDeposited: 10000, ratePa: 8.25, bankCompareRatePa: 7.0, tenureDays: 365, startDate: '2026-10-01', maturityDate: '2027-10-01', status: 'closed_early', payoutStatus: 'scheduled_24_48h', finalPayout: 9820, certIssued: true });
  S.deposits.push({ id: 'dep_mat_1', certNo: 'GFFD445566', mid: __cm.id, type: 'fd', planCode: 'FD-6M', principal: 5000, totalDeposited: 5000, ratePa: 7.5, bankCompareRatePa: 6.5, tenureDays: 180, startDate: '2025-10-01', maturityDate: '2026-03-30', status: 'active', certIssued: true });
  window.cTab = 'deposits';
  window.cDepFilter = 'all';
  clDepStatusHtml = client();
  window.cDepFilter = 'closed';
  clDepClosedHtml = client();
  window.cDepFilter = 'all';
  U = { role: 'a', owner: true };
  openGuarantorM(__cm.id);
  grModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');
`, context);
assert.ok(context.clLockedLoanHtml.includes('Restructure Locked (1/1)') && context.clLockedLoanHtml.includes('2027-06-15'), 'Client My Khata must display updated End Date and Restructure Locked (1/1) state');
assert.ok(context.restLockedModalHtml.includes('RESTRUCTURE APPLIED & LOCKED (1/1 PER LOAN)') && context.restLockedModalHtml.includes('2027-06-15'), 'Locked restructure modal must block re-submission and show updated dates');
assert.ok(context.clDepStatusHtml.includes('APPLIED TO FORECLOSE') && context.clDepStatusHtml.includes('MATURED · READY FOR MATURITY CLAIM') && context.clDepStatusHtml.includes('3. Applied to Foreclose') && context.clDepStatusHtml.includes('3. Matured (0% Fee)'), 'Deposit cards must render closure/maturity stepper and status chips');
assert.ok(context.clDepClosedHtml.includes('GFFD778899') && !context.clDepClosedHtml.includes('GFFD445566'), 'Deposit filter pills must isolate Applied/Closed accounts');
assert.ok(context.grModalHtml.includes('Saved Co-Borrower History') && context.grModalHtml.includes('Lakshmi Devi'), 'Guarantor modal must display saved Co-Borrower history');
vm.runInContext(`U = { role: null, phone: null }; homeHtml = login(); openFeatureSpotlight(1);`, context);
assert.ok(context.homeHtml.includes('id="savings-rail"') && context.homeHtml.includes('FD-12M') && context.homeHtml.includes('8.25%') && context.homeHtml.includes('DYNAMIC LOYALTY TIER DISCOUNTS') && context.homeHtml.includes('2% Early Close Fee'), 'Public Home Page must showcase FD/RD Plans (+1%-1.5% over banks), Dynamic Loyalty Tiers, and Early Closure terms');
assert.ok(lastModalEl.innerHTML.includes('7.5%-8.5%'), 'Home Feature Spotlight #2 must explain +1%-1.5% FD/RD savings and verified certificates');

// v47: Zero unexported inline DOM handler references + safe compressProofImage & updateClientCalcM
['buildQrSvg', 'calcDynamicLoanOfferClient', 'compressProofImage', 'safeMediaUrl', 'triggerPwaInstall', 'updateClientCalcM'].forEach((fnName) => {
  assert.strictEqual(typeof context[fnName], 'function', `Inline DOM handler helper ${fnName} must be exported in _uiExports`);
});
const htmlSrcForAudit = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const expStart = code.indexOf('const _uiExports = {');
const expEnd = code.indexOf('for (const _k of Object.keys(_uiExports))');
const expBlockAudit = code.slice(expStart, expEnd);
const fnDeclsAudit = new Set([
  ...[...code.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)].map(m => m[1]),
  ...[...code.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/gm)].map(m => m[1])
]);
const exportedAudit = new Set([...expBlockAudit.matchAll(/([A-Za-z_$][A-Za-z0-9_$]*)/g)].map(m => m[1]));
const missingInlineFns = [];
for (const m of (code + '\n' + htmlSrcForAudit).matchAll(/\b(?:onclick|oninput|onchange|onsubmit|onerror)="([^"]+)"/g)) {
  for (const c of m[1].matchAll(/(?:^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
    const fn = c[1];
    if (fnDeclsAudit.has(fn) && !exportedAudit.has(fn) && !missingInlineFns.includes(fn)) missingInlineFns.push(fn);
  }
}
assert.deepStrictEqual(missingInlineFns, [], `Inline DOM handlers must not reference unexported functions: ${missingInlineFns.join(', ')}`);
assert.strictEqual(code.includes(';r.onerror=no;i.onerror=no;'), false, 'compressProofImage must not reference out-of-scope image var');
vm.runInContext(`openClientCalculatorM(__cm.id); calcModalHtml = String((document.querySelector('#dlg') && document.querySelector('#dlg').innerHTML) || '');`, context);
assert.ok(context.calcModalHtml.includes('updateClientCalcM('), 'Client loan calculator must invoke exported updateClientCalcM on input');

// v48 & v52: Admin Panel visibility for submitted FD/RD receipts & Foreclosure Settlements queue
vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  S.deposits = (S.deposits || []).concat([
    {
      id: 'dep_fc_queue_1', certNo: 'GFFD778899', mid: __cm.id, type: 'fd', planCode: 'FD-12M',
      ratePa: 8.25, bankCompareRatePa: 7.0, principal: 20000, totalDeposited: 20000,
      startDate: '2026-10-01', activatedDate: '2026-10-01', maturityDate: '2027-10-01',
      status: 'closed_early', closedDate: '2026-12-13', penaltyCharged: 400, finalPayout: 19799,
      closureBreakdown: { depositedRs: 20000, accruedInterestRs: 199, earlyCloseRatePa: 5.0, penaltyPct: 2.0, penaltyRs: 400, netPayoutRs: 19799 },
      payoutDetails: { mode: 'bank', holderName: 'Ravi Kumar', bankName: 'SBI', accNo: '123456789012', ifsc: 'SBIN0001234', label: 'SBI A/C ****9012 (SBIN0001234)' },
      payoutStatus: 'scheduled_24_48h'
    }
  ]);
  S.depositProofs = [
    { id: 'dpf_pend_1', depositId: 'dep_pend', certNo: 'GFFD990011', mid: __cm.id, type: 'fd', amt: 15000, utr: '412345678901', hasImg: true, status: 'pending', d: '2026-12-13', ts: Date.now() },
    { id: 'dpf_ver_1', depositId: 'dep_v1', certNo: 'GFFD112233', mid: __cm.id, type: 'fd', amt: 10000, utr: '499988877766', hasImg: true, status: 'verified', d: '2026-12-13', ts: Date.now() - 10000 }
  ];
  tab = 'fd'; admFdHtml = staff();
  tab = 'rc'; admRcHtml = staff();
  tab = 'ac'; admAcHtml = staff();
  tab = 'fa'; admFaHtml = staff();
  U = { role: 'c', phone: __cm.phone };
  window.cTab = 'deposits'; clDepClosedHtml = client();
`, context);
assert.ok(context.admFdHtml.includes('GFFD990011') && context.admFdHtml.includes('412345678901') && context.admFdHtml.includes('499988877766') && context.admFdHtml.includes('Sync Latest') && context.admFdHtml.includes('viewDepositProof') && context.admFdHtml.includes('verifyDepositProofAdmin'), 'Dedicated Admin FD / RD Receipts tab (fd) must display filters, pending receipts, receipt history & verify controls');
assert.ok(context.admFdHtml.includes('GFFD778899') && context.admFdHtml.includes('123456789012') && context.admFdHtml.includes('SBIN0001234') && context.admFdHtml.includes('settleDepositPayoutAdmin'), 'Admin FD desk must show Foreclosure Settlements Pending Payout queue with full unmasked Bank A/C, IFSC & Mark Deposited / Settled control');
assert.ok(context.clDepClosedHtml.includes('viewDepositClosureDetails') && context.clDepClosedHtml.includes('GFFD778899'), 'Client deposits card must render Settlement Status details button on closed deposits');
assert.ok(context.admRcHtml.includes('GFFD990011') && context.admRcHtml.includes('412345678901') && context.admRcHtml.includes('499988877766') && context.admRcHtml.includes('viewDepositProof') && context.admRcHtml.includes('verifyDepositProofAdmin'), 'Admin Receipts tab must display both pending FD/RD receipts and verified FD/RD receipt history with proof & verify actions');
assert.ok(context.admAcHtml.includes('GFFD990011') && context.admAcHtml.includes('499988877766') && context.admAcHtml.includes('Submitted FD / RD Receipt History'), 'Admin Verify tab must display pending FD/RD proofs & receipt history');
assert.ok(context.admFaHtml.includes('1 pending deposit proof(s)') && context.admFaHtml.includes('FD / RD Receipts') && context.admFaHtml.includes("href=\"#fd\"") && context.admFaHtml.includes("href=\"#rc\"") && context.admFaHtml.includes('tab-badge warn-badge'), 'Admin Collect dashboard & sidebar badges must surface dedicated #fd tab and pending FD/RD payment receipts');

// v50: Verify all Notification handlers run cleanly with ZERO items/seenTs ReferenceError
vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  markAdminNotifsSeen(true);
  tab = 'nf'; admNfHtml = staff();
  U = { role: 'c', phone: __cm.phone };
  S.notifs = S.notifs || [];
  S.notifs.push({ id: 'nf_v50_1', mid: __cm.id, en: 'FD receipt verified', te: 'FD రసీదు ధృవీకరించబడింది', read: false, ts: Date.now() });
  openClientNotices(__cm.id);
  clNoticesHtml = client();
  openClientHelpdesk(__cm.id);
  clHelpHtml2 = client();
  markNotifsRead(__cm.id, false);
`, context);
assert.ok(context.admNfHtml.includes('FD/RD Receipt') && context.clNoticesHtml.includes('Notifications Center') && context.clHelpHtml2.includes('Reminders &amp; Notices') || context.clHelpHtml2.includes('Reminders & Notices'), 'Admin & Client notification handlers must execute cleanly without items ReferenceError');

// v58: Verify native-only persistent storage vs browser/Add-to-Home-Screen session-only storage
vm.runInContext(`
  const _prevLs = localStorage;
  const _lsMap = new Map();
  const _ssMap = new Map();
  localStorage = { getItem: (k) => _lsMap.has(k) ? _lsMap.get(k) : null, setItem: (k, v) => _lsMap.set(k, String(v)), removeItem: (k) => _lsMap.delete(k) };
  globalThis.sessionStorage = { getItem: (k) => _ssMap.has(k) ? _ssMap.get(k) : null, setItem: (k, v) => _ssMap.set(k, String(v)), removeItem: (k) => _ssMap.delete(k) };

  window.__FORCE_NATIVE_APP_FOR_TEST = false;
  window.matchMedia = () => ({ matches: true });
  navigator.standalone = true;
  localStorage.setItem('g_app_installed', '1');
  __v58WebIsNative = isInstalledNativeApp();
  setU({ role: 'c', phone: '9494201305', secVer: 1 });
  setCustomerToken('tok_web_test');
  __v58WebLsU = localStorage.getItem('g_u');
  __v58WebLsTok = localStorage.getItem('g_ctok');
  __v58WebSsU = sessionStorage.getItem('g_u');
  __v58WebSsTok = sessionStorage.getItem('g_ctok');

  window.__FORCE_NATIVE_APP_FOR_TEST = true;
  __v58NativeIsNative = isInstalledNativeApp();
  setU({ role: 'c', phone: '9494201305', secVer: 1 });
  setCustomerToken('tok_native_test');
  __v58NativeLsU = localStorage.getItem('g_u');
  __v58NativeLsTok = localStorage.getItem('g_ctok');
  delete window.__FORCE_NATIVE_APP_FOR_TEST;
  localStorage = _prevLs;
  delete globalThis.sessionStorage;
`, context);
assert.strictEqual(context.__v58WebIsNative, false, 'Add-to-Home-Screen / PWA standalone must NOT be treated as native Android app');
assert.strictEqual(context.__v58WebLsU, null, 'Browser/A2HS must NEVER store g_u in localStorage');
assert.strictEqual(context.__v58WebLsTok, null, 'Browser/A2HS must NEVER store g_ctok in localStorage');
assert.ok(context.__v58WebSsU && context.__v58WebSsTok === 'tok_web_test', 'Browser/A2HS keeps tab session in sessionStorage only');
assert.strictEqual(context.__v58NativeIsNative, true, 'Native Android app must be recognized as persistent');
assert.ok(context.__v58NativeLsU && context.__v58NativeLsTok === 'tok_native_test', 'Native Android app persists g_u & g_ctok in localStorage');

// v59: Verify QR verification scanners on EVERY downloaded PDF document + full KYC details in Loan Agreement
const v59Prints = [];
context.__captureV59Prints = v59Prints;
vm.runInContext(`
  window.open = function() {
    const entry = { written: '', open() {}, write(h) { this.written += h; }, close() {} };
    __captureV59Prints.push(entry);
    return { document: entry };
  };
  const vmM = S.members[0];
  S.kyc = S.kyc || {};
  S.kyc[vmM.id] = {
    status: 'verified',
    addr: 'Door 14-2, Main Bazaar, Guntur',
    aadhaar: '4327',
    hasPhoto: true,
    hasAadhar: true,
    hasXerox: true,
    hasSign: true,
    version: 3,
    verifiedAt: Date.now(),
    digSign: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  };
  vmM.guarantor = { name: 'Ramesh Babu', relation: 'Brother', phone: '9888877777', address: 'Tenali' };
  printPassbookDoc(vmM);
  printAgreementDoc(vmM);
  printNocDoc(vmM);
  printTrustCertificate(vmM.id);
  document.getElementById = function(id) {
    if (id === 'nfMonthlyTableWrap') return { innerHTML: '<table><tr><td>Guntur</td></tr></table>' };
    return null;
  };
  printMonthlyTable('December 2026');
  const prevRoleV59 = U.role;
  U = { role: 'a', owner: true, phone: '9000000000' };
  printPromissoryNoteDoc({
    id: 'pn_v59_1',
    mid: vmM.id,
    docType: 'agreement',
    agrBrand: 'firm',
    status: 'approved',
    noteNo: 'AGR-V59-1',
    bName: vmM.name,
    bPhone: vmM.phone,
    bAddr: 'Guntur',
    amt: '10000',
    repay: '12000',
    inst: '600',
    weeks: '20',
    date: '2026-12-15'
  });
  U.role = prevRoleV59;
  const pbVerifyHtml = verifyDocView('passbook', vmM.id);
  __pbVerifyHtmlOut = pbVerifyHtml;
`, context);
assert.strictEqual(v59Prints.length, 6, 'All 6 document printers (Passbook, Agreement, NOC, Trust, Monthly Report, PnStudio Agreement) must generate isolated printable PDF HTML');
assert.ok(v59Prints[0].written.includes('LIVE VERIFICATION SCANNER') && v59Prints[0].written.includes('#vd-passbook-'), 'Passbook PDF must embed live Passbook QR scanner (#vd-passbook-)');
assert.ok(v59Prints[1].written.includes('BORROWER KYC') && v59Prints[1].written.includes('XXXX-XXXX-4327') && v59Prints[1].written.includes('Door 14-2, Main Bazaar, Guntur') && v59Prints[1].written.includes('Ramesh Babu') && v59Prints[1].written.includes('#vd-agr-'), 'Loan Agreement PDF must include full KYC details, Guarantor & Live Agreement QR scanner (#vd-agr-)');
assert.ok(v59Prints[2].written.includes('#noc-NOC-'), 'NOC Certificate PDF must include NOC verification QR (#noc-)');
assert.ok(v59Prints[3].written.includes('#vd-trust-'), 'Trust Certificate PDF must include Live Trust QR scanner (#vd-trust-)');
assert.ok(v59Prints[4].written.includes('#vd-report-'), 'Monthly Report PDF must include Live Report QR scanner (#vd-report-)');
assert.ok(v59Prints[5].written.includes('BORROWER KYC') && v59Prints[5].written.includes('XXXX-XXXX-4327') && v59Prints[5].written.includes('#vd-agr-'), 'PnStudio Firm Loan Agreement PDF must include Borrower KYC details & Live QR scanner');
assert.ok(context.__pbVerifyHtmlOut.includes('Official Passbook &amp; Statement Verification') || context.__pbVerifyHtmlOut.includes('Official Passbook'), 'verifyDocView must render Passbook live verifier view cleanly');

// v60: Verify GangayaPay Admin in-app notification banner & Notifications tab buttons
vm.runInContext(`
  const gwM = S.members[0];
  U = { role: 'a', owner: true, phone: '9000000000' };
  S.proofs = (S.proofs || []).concat([{
    id: 'pf_gw_v60',
    mid: gwM.id,
    amt: 2949,
    utr: '',
    noUtrMode: true,
    admSeen: false,
    d: '2026-12-15',
    status: 'pending',
    ts: Date.now() + 90000,
    gateway: 'gangaya_direct_confirm',
    gatewayApp: 'PhonePe',
    gatewayOrderId: 'GPAY-V60TEST1'
  }]);
  tab = 'fa';
  __v60StaffFa = staff();
  tab = 'nf';
  __v60StaffNf = staff();
`, context);
assert.ok(context.__v60StaffFa.includes('GANGAYAPAY BANK CONFIRMATION ALERT') && context.__v60StaffFa.includes('GPAY-V60TEST1') && context.__v60StaffFa.includes('confirmGatewayOrderAdmin'), 'Admin Dashboard must render prominent GangayaPay Bank Confirmation Alert banner with 1-click confirm');
assert.ok(context.__v60StaffNf.includes('GangayaPay Alert') && context.__v60StaffNf.includes('GPAY-V60TEST1') && context.__v60StaffNf.includes('confirmGatewayOrderAdmin'), 'Admin Notifications Center (#nf) must include GangayaPay alerts with inline Confirm Received button');

// v61/v62: Verify Admin-created Custom Mandatory Form Builder in Publish & Email + Unified Forms & Responses Hub + Customer Portal blocking
vm.runInContext(`
  U = { role: 'a', owner: true, phone: '9000000000' };
  tab = 'nt';
  window.ntSubTab = 'publish';
  __v61NtPub = staff();
  window.ntSubTab = 'email';
  __v61NtEmail = staff();
  const fbM = S.members[0];
  S.adminNotices = [{
    id: 'antc_v62_form',
    title: 'Weekly Visit Verification',
    message: 'Please answer Admin questions below.',
    tone: 'urgent',
    targetMode: 'member',
    targetMid: fbM.id,
    targetMids: [fbM.id],
    requireAck: true,
    requireFeedback: true,
    feedbackFormFields: [
      { id: 'ff_q1', label: 'Did collector visit today?', type: 'yesno', options: ['Yes', 'No'], required: true },
      { id: 'ff_q2', label: 'Your remark', type: 'text', options: [], required: true }
    ],
    active: true,
    createdAt: Date.now(),
    acknowledgedBy: { [fbM.id]: { confirmed: true, ts: Date.now() } },
    feedbackBy: {
      [fbM.id]: {
        submitted: true,
        answers: [
          { id: 'ff_q1', label: 'Did collector visit today?', type: 'yesno', value: 'Yes' },
          { id: 'ff_q2', label: 'Your remark', type: 'text', value: 'Collected smoothly' }
        ],
        memberName: fbM.name,
        phone: fbM.phone,
        ts: Date.now()
      }
    }
  }];
  window.ntSubTab = 'forms';
  window.ntShowHubCreate = true;
  window.ntActiveFormId = 'antc_v62_form';
  __v62FormsHub = staff();
  window.ntShowHubCreate = false;
  U = { role: 'c', phone: fbM.phone };
  S.pendingAdminNotices = [{
    id: 'antc_v61_fb',
    title: 'Weekly Visit Check',
    message: 'Please answer all fields before continuing.',
    tone: 'urgent',
    requireFeedback: true,
    feedbackFormFields: [
      { id: 'ff_c1', label: 'Confirmed Receipt?', type: 'yesno', options: ['Yes', 'No'], required: true },
      { id: 'ff_c2', label: 'Custom Choice', type: 'choices', options: ['Paid Full', 'Need 2 Days'], required: true }
    ]
  }];
  __v61ClientLocked = client();
  openPendingAdminNoticeModal(S.pendingAdminNotices[0]);
  S.pendingAdminNotices = [];
  S.adminNotices = [];
  closeM(true);
`, context);
assert.ok(context.__v61NtPub.includes('pub_req_feedback') && context.__v61NtPub.includes('an_adm_feedback') && context.__v61NtPub.includes('addDraftFeedbackField'), 'Publish tab must expose Admin-created Custom Mandatory Form Builder');
assert.ok(context.__v61NtEmail.includes('nt_req_feedback') && context.__v61NtEmail.includes('nt_fb_wrap') && context.__v61NtEmail.includes('addDraftFeedbackField'), 'Email tab must expose Custom Mandatory Form Builder');
assert.ok(context.__v62FormsHub.includes('Weekly Visit Verification') && context.__v62FormsHub.includes('Did collector visit today?') && context.__v62FormsHub.includes('Collected smoothly') && context.__v62FormsHub.includes('hub_fb_email') && context.__v62FormsHub.includes('submitHubMandatoryFormAdmin'), 'Forms & Responses hub must display inline Mandatory Form Creator with Email option plus per-notice answers in one place');
assert.ok(context.__v61ClientLocked.includes('MANDATORY FEEDBACK FORM PENDING') && context.__v61ClientLocked.includes('Open Mandatory Feedback Form to Continue'), 'Customer Portal must lock access while mandatory custom form is pending');

// Verify v65: Logged-in Home navigation persistence, Loan Existing-Due popup gate & rapid multi-click protection
vm.runInContext(`
  U = { role: 'c', phone: '9494201305' };
  window.cTab = 'passbook';
  tab = 'passbook';
  goBrandHome();
  __v65AfterHomeRole = U.role;
  __v65AfterHomeCTab = window.cTab;
  __v65AfterHomeTab = tab;

  // Client with existing active loan clicks Loan -> popup warns & does NOT open application form
  openLoanApplyGate('2dumvpew');
`, context);
const __v65ExistingLoanModal = lastModalEl.innerHTML;
vm.runInContext(`
  closeM(true);
  // Client with cleared loan clicks Loan -> opens application form (or KYC if not done)
  const clrMem = { id: 'clr_v65', name: 'Cleared Tester', phone: '9888811111', email: '', appSubmitted: false, vid: S.villages[0].id };
  S.members.push(clrMem);
  S.kyc['clr_v65'] = { status: 'verified', aadharPhoto: 'data:image/png;base64,iVBORw0KGgo=', xeroxPhoto: 'data:image/png;base64,iVBORw0KGgo=', digSign: 'data:image/png;base64,iVBORw0KGgo=', locked: true };
  openLoanApplyGate('clr_v65');
`, context);
const __v65ClearedLoanModal = lastModalEl.innerHTML;
vm.runInContext(`
  closeM(true);
  // Rapidly firing applyL 10 times for cleared member must create at most 1 pending request (takeActionLock)
  const clrMem2 = S.members.find(x => x.id === 'clr_v65');
  clrMem2.email = 'clr@example.com';
  clrMem2.appSubmitted = true;
  document.querySelector('#ra').value = '5000';
  const reqsBefore = (S.reqs || []).filter(r => r && r.mid === 'clr_v65').length;
  for (let i = 0; i < 10; i++) applyL('clr_v65');
  __v65ReqDelta = (S.reqs || []).filter(r => r && r.mid === 'clr_v65').length - reqsBefore;
  S.reqs = (S.reqs || []).filter(r => !r || r.mid !== 'clr_v65');
  S.members = S.members.filter(x => x.id !== 'clr_v65');
  delete S.kyc['clr_v65'];
`, context);
assert.strictEqual(context.__v65AfterHomeRole, 'c', 'goBrandHome while logged in as borrower must preserve logged-in role');
assert.strictEqual(context.__v65AfterHomeCTab, 'loan', 'goBrandHome while logged in as borrower must navigate to My Khata home tab');
assert.strictEqual(context.__v65AfterHomeTab, '', 'goBrandHome must clear sub-tab hash back to home');
assert.ok(__v65ExistingLoanModal.includes('You Already Have an Existing Loan') && __v65ExistingLoanModal.includes('Clear it first'), 'Clicking Loan with active loan must show clear-first popup');
assert.ok(!__v65ExistingLoanModal.includes('id="ap_amt"') && !__v65ExistingLoanModal.includes('id="ra"'), 'Existing-loan popup must NOT render new loan request inputs');
assert.ok(__v65ClearedLoanModal.includes('ap_wantloan') || __v65ClearedLoanModal.includes('Apply for Gangaya Village Credit'), 'Member with zero dues must proceed cleanly to loan application form');
assert.strictEqual(context.__v65ReqDelta, 1, 'Pressing Submit Loan Request 10 times rapidly must create only 1 request');
console.log('[PASS] v65 Home Navigation Persistence, Existing-Loan Popup Gate & 10-Tap Action Lock verified.');

// Verify v66: Receipt View/PDF fixes (Admin + Client + popup-blocked fallback) & KYC Anti-Fake + Downloaded KYC Dossier
vm.runInContext(`
  // Receipt view & PDF print must work with string ID and even when member is archived/missing
  S.rcpts.push({ id: 'RCPT_V66_ARCH', mid: 'archived_gone_99', amt: 1200, mode: 'cash', d: '2026-12-16', ts: Date.now(), by: 'Admin', bal: 0 });
  showR('RCPT_V66_ARCH');
`, context);
const __v66ShowRArchHtml = lastModalEl.innerHTML;
vm.runInContext(`
  closeM(true);
  printReceiptDoc('RCPT_V66_ARCH');
  __v66PrintArchOk = true;
  S.rcpts = S.rcpts.filter(x => x.id !== 'RCPT_V66_ARCH');

  // Admin vRc and Client rcptUI must NOT expose private S. in inline onclick attributes
  const rcMem = S.members.find(x => x && x.phone === '9494201305') || S.members[0];
  S.rcpts.push({ id: 'RCPT_V66_LIVE', mid: rcMem.id, amt: 500, mode: 'cash', d: '2026-12-17', ts: Date.now(), by: 'Admin', bal: 0 });
  U = { role: 'a', owner: true };
  tab = 'rc';
  __v66AdminRcHtml = staff();
  U = { role: 'c', phone: '9494201305' };
  window.cTab = 'passbook';
  tab = '';
  __v66ClientPbHtml = client();
  S.rcpts = S.rcpts.filter(x => x.id !== 'RCPT_V66_LIVE');
  window.cTab = 'agreement';
  __v66ClientAgrHtml = client();

  // Verhoeff 12-digit Aadhaar checksum validator: reject dummy/fake numbers, accept exactly 1 valid check digit per prefix
  __v66BadAadhaar1 = isValidVerhoeffAadhaar('123456789012');
  __v66BadAadhaar2 = isValidVerhoeffAadhaar('222222222222');
  __v66BadAadhaar3 = isValidVerhoeffAadhaar('000000000000');
  __v66ValidCheckCount = Array.from({ length: 10 }, (_, k) => isValidVerhoeffAadhaar('49876543210' + k)).filter(Boolean).length;

  // KYC Dossier PDF + Agreement PDF + #vd-kyc verifyDocView must render cleanly
  printKycDossierDoc('2dumvpew');
  printAgreementDoc('2dumvpew');
  __v66KycVerifyPendingHtml = verifyDocView('kyc', '2dumvpew');
`, context);
assert.ok(__v66ShowRArchHtml.includes('RCPT_V66_ARCH') && !__v66ShowRArchHtml.includes('S.rcpts.find'), 'showR modal must NOT reference private S.rcpts in onclick');
assert.strictEqual(context.__v66PrintArchOk, true, 'printReceiptDoc must handle missing/archived members & string IDs without crashing');
assert.ok(context.__v66AdminRcHtml.includes('showR(') && context.__v66AdminRcHtml.includes('printReceiptDoc('), 'Admin Receipts tab must include View Receipt & 1-click PDF buttons');
assert.ok(!context.__v66ClientPbHtml.includes('S.rcpts.find'), 'Client passbook receipts must NOT reference private S.rcpts in onclick');
assert.ok(context.__v66ClientAgrHtml.includes('printKycDossierDoc(') && context.__v66ClientAgrHtml.includes('printAgreementDoc('), 'Agreement & KYC tab must expose KYC Dossier PDF & Agreement PDF downloads');
assert.strictEqual(context.__v66BadAadhaar1, false, 'Verhoeff validator must reject Aadhaar starting with 1');
assert.strictEqual(context.__v66BadAadhaar2, false, 'Verhoeff validator must reject all-identical dummy Aadhaar');
assert.strictEqual(context.__v66BadAadhaar3, false, 'Verhoeff validator must reject all-zero dummy Aadhaar');
assert.strictEqual(context.__v66ValidCheckCount, 1, 'Verhoeff validator must accept exactly 1 true check digit out of 10');
assert.ok(context.__v66KycVerifyPendingHtml.includes('Official KYC'), 'verifyDocView must support #vd-kyc verification route');
console.log('[PASS] v66 Receipt View/PDF fixes, Anti-Fake Verhoeff Aadhaar & KYC Dossier PDF verified.');

console.log('[PASS] Green Promissory Note (both sides + Green/White option) & Demo Client Portal sandbox UI verified.');
console.log('ALL VIEWS AND TABS RENDERED WITH ZERO RUNTIME ERRORS! ✓');
