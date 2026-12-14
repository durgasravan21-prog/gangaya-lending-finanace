// Admin-Controlled Virtual Demo Client Portal Account (Isolated Volatile Sandbox · Zero Persistent DB Records)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeEqual, hashPasswordSha256, sanitizeImageUpload, istDate } = require('./security');
const { getRedisCreds, redisRequest } = require('./store');
const { computeDepositMetrics, getDepositPlan, addDaysToIsoDate, parseDepositPayoutDetails } = require('./ledgerMath');

const DEMO_PHONE = String(process.env.DEMO_PREVIEW_PHONE || '9000000001').trim();
const DEMO_MID = 'demo_' + DEMO_PHONE;
const DEMO_PASS_SHA256 = process.env.DEMO_PREVIEW_PASSWORD
  ? hashPasswordSha256(String(process.env.DEMO_PREVIEW_PASSWORD).trim())
  : '813d83f7b7308517fb8affe1d731f3650568a281744fcc0a16e653fa1e9610d1';
const DEMO_OTP_SHA256 = process.env.DEMO_PREVIEW_OTP
  ? hashPasswordSha256(String(process.env.DEMO_PREVIEW_OTP).trim())
  : '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92';

const REDIS_DEMO_KEY = 'gf:demo:sandbox:v1';
const TMP_DEMO_PATH = path.join('/tmp', 'gf_demo_sandbox_v1.json');

let _sandboxCache = null;

function isDemoPhone(phone) {
  return String(phone || '').trim() === DEMO_PHONE;
}

function isDemoMember(m) {
  return Boolean(m && (m.isDemoAccount === true || m.isReadOnlyDemo === true || m.id === DEMO_MID || isDemoPhone(m.phone)));
}

function isDemoPortalOpen(db) {
  return Boolean(db && db.settings && db.settings.demoPortalEnabled === true);
}

function verifyDemoPassword(rawPassword, passHash) {
  const raw = String(rawPassword || '').trim();
  const h = String(passHash || '').trim();
  if (raw && safeEqual(hashPasswordSha256(raw), DEMO_PASS_SHA256)) return true;
  if (h && safeEqual(h.toLowerCase(), DEMO_PASS_SHA256)) return true;
  return false;
}

function verifyDemoOtp(code) {
  const c = String(code || '').trim();
  if (!/^\d{6}$/.test(c)) return false;
  return safeEqual(hashPasswordSha256(c), DEMO_OTP_SHA256);
}

function getDemoVillage() {
  return {
    id: 'demo_vil_1',
    name: 'Sample Village (Demo)',
    te: 'నమూనా గ్రామం (డెమో)',
    day: 'Sunday'
  };
}

function getDemoMember() {
  return {
    id: DEMO_MID,
    name: 'Demo Client Account',
    te: 'డెమో క్లయింట్ ఖాతా',
    phone: DEMO_PHONE,
    vid: 'demo_vil_1',
    email: 'demo@client.local',
    occupation: 'Client Portal Demo',
    income: 18000,
    address: 'Demo Account (Temporary Session · Not Saved to DB)',
    aadhaarLast4: '0001',
    hasPass: true,
    hasDob: true,
    activated: true,
    emailVerified: true,
    appSubmitted: true,
    deviceLock: false,
    secVer: 1,
    isDemoAccount: true,
    consent: { ts: 1796000000000, by: 'demo' }
  };
}

function buildDemoDbSnapshot(openedAt) {
  const village = getDemoVillage();
  const member = getDemoMember();
  const loanId = 'demo_loan_1';
  const txns = [
    { id: loanId, mid: DEMO_MID, type: 'loan', amt: 10000, repay: 12000, inst: 600, tenure: 20, d: '2026-11-08', ts: 1794096000000, by: 'Demo Preview' },
    { id: 'demo_pay_1', mid: DEMO_MID, type: 'pay', amt: 600, mode: 'cash', d: '2026-11-15', ts: 1794700800000, by: 'Demo Preview', rcpt: 'DEMO-RCPT-001' },
    { id: 'demo_pay_2', mid: DEMO_MID, type: 'pay', amt: 600, mode: 'upi', utr: '632400000002', d: '2026-11-22', ts: 1795305600000, by: 'Demo Preview', rcpt: 'DEMO-RCPT-002' },
    { id: 'demo_pay_3', mid: DEMO_MID, type: 'pay', amt: 600, mode: 'upi', utr: '632400000003', d: '2026-11-29', ts: 1795910400000, by: 'Demo Preview', rcpt: 'DEMO-RCPT-003' },
    { id: 'demo_pay_4', mid: DEMO_MID, type: 'pay', amt: 600, mode: 'cash', d: '2026-12-06', ts: 1796515200000, by: 'Demo Preview', rcpt: 'DEMO-RCPT-004' }
  ];
  const rcpts = [
    { id: 'DEMO-RCPT-001', tid: 'demo_pay_1', mid: DEMO_MID, amt: 600, mode: 'cash', d: '2026-11-15', ts: 1794700800000 },
    { id: 'DEMO-RCPT-002', tid: 'demo_pay_2', mid: DEMO_MID, amt: 600, mode: 'upi', utr: '632400000002', d: '2026-11-22', ts: 1795305600000 },
    { id: 'DEMO-RCPT-003', tid: 'demo_pay_3', mid: DEMO_MID, amt: 600, mode: 'upi', utr: '632400000003', d: '2026-11-29', ts: 1795910400000 },
    { id: 'DEMO-RCPT-004', tid: 'demo_pay_4', mid: DEMO_MID, amt: 600, mode: 'cash', d: '2026-12-06', ts: 1796515200000 }
  ];
  const notifs = [
    { id: 'demo_nf_1', mid: DEMO_MID, ts: 1796515200000, read: false, en: 'Demo Account Open: Try payments, KYC, loan requests & chat freely — nothing is saved to real Admin records.', te: 'డెమో ఖాతా తెరవబడింది: అన్ని ఆప్షన్లు పనిచేస్తాయి, కానీ అసలు రికార్డులలో చేర్చబడవు.' },
    { id: 'demo_nf_2', mid: DEMO_MID, ts: 1795910400000, read: true, en: 'Sample receipt DEMO-RCPT-004 ready for download.', te: 'నమూనా రసీదు DEMO-RCPT-004 డౌన్‌లోడ్ సిద్ధంగా ఉంది.' }
  ];
  const kyc = {
    [DEMO_MID]: {
      status: 'verified',
      addr: 'Demo Sample Address (Temporary Sandbox)',
      aadhaar: '0001',
      consent: 1794096000000,
      locked: false,
      version: 1
    }
  };
  const kycHistory = {
    [DEMO_MID]: [
      {
        version: 1,
        ts: 1794096000000,
        by: 'Demo Client Account',
        action: 'verified',
        status: 'verified',
        addr: 'Demo Sample Address (Temporary Sandbox)',
        aadhaar: '0001',
        hasPhoto: false,
        hasAadhar: false,
        hasXerox: false,
        hasSign: false
      }
    ]
  };
  const applications = [
    {
      id: 'DEMO-APP-01',
      mid: DEMO_MID,
      phone: DEMO_PHONE,
      name: 'Demo Client Account',
      amt: 10000,
      weeks: 20,
      status: 'approved',
      submittedAt: 1794000000000,
      reviewedAt: 1794040000000,
      approvedAt: 1794096000000,
      d: '2026-11-08',
      ts: 1794000000000,
      isDemo: true
    }
  ];
  const sampleFd = computeDepositMetrics({ planCode: 'FD-12M', type: 'fd', principal: 25000, startDate: '2026-11-01' }, '2026-12-13');
  const deposits = [
    {
      id: 'demo_fd_1',
      certNo: 'GFFD-DEMO-001',
      mid: DEMO_MID,
      type: 'fd',
      planCode: 'FD-12M',
      principal: 25000,
      installmentAmt: 0,
      ratePa: sampleFd.ratePa,
      bankCompareRatePa: sampleFd.bankCompareRatePa,
      tenureDays: 365,
      tenureWeeks: 52,
      startDate: sampleFd.startDate,
      maturityDate: sampleFd.maturityDate,
      expectedMaturityAmt: sampleFd.expectedMaturityAmt,
      totalDeposited: 25000,
      paidInstallments: 1,
      earlyClosePenaltyPct: sampleFd.earlyClosePenaltyPct,
      certIssued: true,
      termsAccepted: true,
      status: 'active',
      nominee: 'Sample Nominee (Spouse)',
      ts: 1793491200000,
      isDemo: true
    }
  ];
  const chats = {
    [DEMO_MID]: [
      { f: 'a', t: 'Demo Portal Open: You can test every Client Portal feature (proofs, loan requests, FD/RD certificates & proofs, loan restructure, KYC versioning, chat & Khata AI). Nothing is written to real records.', ts: 1796515200000 }
    ]
  };
  return {
    openedAt: Number(openedAt || 0),
    _rev: 1,
    villages: [village],
    members: [member],
    txns,
    rcpts,
    proofs: [],
    notifs,
    reqs: [],
    kyc,
    kycHistory,
    guarantorHistory: {},
    applications,
    deposits,
    depositProofs: [],
    restructureReqs: [],
    chats,
    bugs: [],
    pnotes: [],
    gatewayOrders: []
  };
}

function readTmpDemo() {
  try {
    if (fs.existsSync(TMP_DEMO_PATH)) {
      const raw = fs.readFileSync(TMP_DEMO_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return null;
}

function writeTmpDemo(sb) {
  try {
    fs.writeFileSync(TMP_DEMO_PATH, JSON.stringify(sb), 'utf8');
  } catch (e) {}
}

function removeTmpDemo() {
  try {
    if (fs.existsSync(TMP_DEMO_PATH)) fs.unlinkSync(TMP_DEMO_PATH);
  } catch (e) {}
}

async function clearDemoSandbox() {
  _sandboxCache = null;
  removeTmpDemo();
  if (getRedisCreds()) {
    await redisRequest(`/del/${encodeURIComponent(REDIS_DEMO_KEY)}`, null, 1200).catch(() => {});
  }
}

async function loadDemoSandbox(db) {
  if (!isDemoPortalOpen(db)) {
    _sandboxCache = null;
    return null;
  }
  const openedAt = Number((db && db.settings && db.settings.demoOpenedAt) || 0);
  if (_sandboxCache && Number(_sandboxCache.openedAt || 0) === openedAt) {
    return _sandboxCache;
  }
  if (getRedisCreds()) {
    const res = await redisRequest(`/get/${encodeURIComponent(REDIS_DEMO_KEY)}`, null, 1200);
    if (res && typeof res.result === 'string' && res.result.length > 2) {
      try {
        const parsed = JSON.parse(res.result);
        if (parsed && typeof parsed === 'object' && Number(parsed.openedAt || 0) === openedAt) {
          _sandboxCache = parsed;
          return _sandboxCache;
        }
      } catch (e) {}
    }
  }
  const tmp = readTmpDemo();
  if (tmp && Number(tmp.openedAt || 0) === openedAt) {
    _sandboxCache = tmp;
    return _sandboxCache;
  }
  _sandboxCache = buildDemoDbSnapshot(openedAt);
  await saveDemoSandbox(db, _sandboxCache);
  return _sandboxCache;
}

async function saveDemoSandbox(db, sandbox) {
  if (!isDemoPortalOpen(db) || !sandbox) return null;
  const openedAt = Number((db && db.settings && db.settings.demoOpenedAt) || 0);
  sandbox.openedAt = openedAt;
  sandbox._rev = Number(sandbox._rev || 1) + 1;
  sandbox.updatedAt = Date.now();
  _sandboxCache = sandbox;
  writeTmpDemo(sandbox);
  if (getRedisCreds()) {
    await redisRequest('/pipeline', [['SET', REDIS_DEMO_KEY, JSON.stringify(sandbox), 'EX', '21600']], 1200).catch(() => {});
  }
  return sandbox;
}

function cleanDemoKycEntry(k, prevK) {
  if (!k || typeof k !== 'object') return prevK || null;
  const cleanImg = (v, fallback) => {
    const s = sanitizeImageUpload(v);
    if (s) return s;
    return (!v && fallback) ? fallback : undefined;
  };
  const next = Object.assign({}, prevK || {}, {
    status: k.status || (prevK && prevK.status) || 'submitted',
    addr: String(k.addr || (prevK && prevK.addr) || '').trim().slice(0, 240),
    aadhaar: String(k.aadhaar || (prevK && prevK.aadhaar) || '').replace(/\D+/g, '').slice(-4),
    submittedAt: Number(k.submittedAt || (prevK && prevK.submittedAt) || Date.now()),
    consent: k.consent || (prevK && prevK.consent) || Date.now(),
    redo: Boolean(k.redo),
    locked: Boolean(k.locked)
  });
  const photo = cleanImg(k.photo, prevK && prevK.photo);
  const aadharPhoto = cleanImg(k.aadharPhoto, prevK && prevK.aadharPhoto);
  const xeroxPhoto = cleanImg(k.xeroxPhoto, prevK && prevK.xeroxPhoto);
  const digSign = cleanImg(k.digSign, prevK && prevK.digSign);
  if (photo) next.photo = photo;
  if (aadharPhoto) next.aadharPhoto = aadharPhoto;
  if (xeroxPhoto) next.xeroxPhoto = xeroxPhoto;
  if (digSign) next.digSign = digSign;
  return next;
}

async function applyDemoSandboxUpdate(db, body) {
  const sb = await loadDemoSandbox(db);
  if (!sb) return null;
  const m = sb.members[0] || getDemoMember();
  const inM = Array.isArray(body.members) ? body.members.find((x) => x && (x.id === DEMO_MID || isDemoPhone(x.phone))) : null;
  if (inM) {
    if (typeof inM.name === 'string' && inM.name.trim()) m.name = inM.name.trim().slice(0, 80);
    if (typeof inM.te === 'string' && inM.te.trim()) m.te = inM.te.trim().slice(0, 80);
    if (typeof inM.email === 'string' && inM.email.trim()) m.email = inM.email.trim().toLowerCase().slice(0, 120);
    if (typeof inM.occupation === 'string') m.occupation = inM.occupation.trim().slice(0, 80);
    if (inM.income !== undefined) m.income = Math.max(0, Number(inM.income || 0) || 0);
    if (typeof inM.address === 'string') m.address = inM.address.trim().slice(0, 240);
    if (typeof inM.dob === 'string') m.dob = inM.dob.trim().slice(0, 20);
    if (typeof inM.aadhaarLast4 === 'string') m.aadhaarLast4 = inM.aadhaarLast4.replace(/\D+/g, '').slice(-4);
    if (inM.customData && typeof inM.customData === 'object' && !Array.isArray(inM.customData)) {
      m.customData = Object.assign({}, m.customData || {}, inM.customData);
    }
    if (typeof inM.appSubmitted === 'boolean') m.appSubmitted = inM.appSubmitted;
    if (typeof inM.activated === 'boolean') m.activated = inM.activated;
    if (typeof inM.deviceLock === 'boolean') m.deviceLock = inM.deviceLock;
    if (Array.isArray(inM.trustedDevices)) m.trustedDevices = inM.trustedDevices.slice(-5);
    if (inM.consent && typeof inM.consent === 'object') m.consent = inM.consent;
    if (inM.guarantor && typeof inM.guarantor === 'object') m.guarantor = inM.guarantor;
    m.isDemoAccount = true;
    sb.members = [m];
  }

  if (body.kyc && typeof body.kyc === 'object' && body.kyc[DEMO_MID]) {
    sb.kyc = sb.kyc || {};
    sb.kycHistory = sb.kycHistory || {};
    const prevK = sb.kyc[DEMO_MID] || null;
    const cleaned = cleanDemoKycEntry(body.kyc[DEMO_MID], prevK);
    if (cleaned) {
      const hist = Array.isArray(sb.kycHistory[DEMO_MID]) ? sb.kycHistory[DEMO_MID] : [];
      const ver = hist.length + 1;
      cleaned.version = ver;
      sb.kyc[DEMO_MID] = cleaned;
      hist.unshift({
        version: ver,
        ts: Date.now(),
        by: m.name || 'Demo Client',
        action: 'uploaded',
        status: cleaned.status || 'submitted',
        addr: cleaned.addr || '',
        aadhaar: cleaned.aadhaar || '',
        hasPhoto: Boolean(cleaned.photo),
        hasAadhar: Boolean(cleaned.aadharPhoto),
        hasXerox: Boolean(cleaned.xeroxPhoto),
        hasSign: Boolean(cleaned.digSign)
      });
      sb.kycHistory[DEMO_MID] = hist.slice(0, 8);
    }
  }

  if (Array.isArray(body.proofs)) {
    const incoming = body.proofs.filter((p) => p && p.mid === DEMO_MID).map((p) => {
      const copy = Object.assign({}, p, { isDemo: true });
      if (p.img) {
        const cleanProofImg = sanitizeImageUpload(p.img);
        if (cleanProofImg) copy.img = cleanProofImg;
        else delete copy.img;
      }
      return copy;
    });
    const byId = new Map((sb.proofs || []).map((p) => [p.id, p]));
    incoming.forEach((p) => { if (p && p.id) byId.set(p.id, Object.assign({}, byId.get(p.id) || {}, p)); });
    sb.proofs = Array.from(byId.values()).slice(-25);
  }

  if (Array.isArray(body.reqs)) {
    const incoming = body.reqs.filter((r) => r && r.mid === DEMO_MID).map((r) => {
      const copy = Object.assign({}, r, { isDemo: true });
      if (r.urgencyProofImg) {
        const s1 = sanitizeImageUpload(r.urgencyProofImg);
        if (s1) copy.urgencyProofImg = s1; else delete copy.urgencyProofImg;
      }
      if (r.urgencyProofImg2) {
        const s2 = sanitizeImageUpload(r.urgencyProofImg2);
        if (s2) copy.urgencyProofImg2 = s2; else delete copy.urgencyProofImg2;
      }
      return copy;
    });
    const byId = new Map((sb.reqs || []).map((r) => [r.id, r]));
    incoming.forEach((r) => { if (r && r.id) byId.set(r.id, Object.assign({}, byId.get(r.id) || {}, r)); });
    sb.reqs = Array.from(byId.values()).slice(-20);
  }

  if (Array.isArray(body.bugs)) {
    const incoming = body.bugs.filter((b) => b && b.mid === DEMO_MID);
    const byId = new Map((sb.bugs || []).map((b) => [b.id, b]));
    incoming.forEach((b) => { if (b && b.id) byId.set(b.id, Object.assign({}, byId.get(b.id) || {}, b)); });
    sb.bugs = Array.from(byId.values()).slice(-20);
  }

  if (body.chats && typeof body.chats === 'object' && Array.isArray(body.chats[DEMO_MID])) {
    sb.chats = sb.chats || {};
    sb.chats[DEMO_MID] = body.chats[DEMO_MID]
      .filter((c) => c && typeof c.t === 'string')
      .map((c) => ({ f: c.f === 'a' ? 'a' : 'c', t: c.t.slice(0, 600), ts: Number(c.ts || Date.now()), seenByAdmin: Boolean(c.seenByAdmin) }))
      .slice(-40);
  }

  if (Array.isArray(body.notifs)) {
    const readIds = new Set(body.notifs.filter((n) => n && n.mid === DEMO_MID && n.read).map((n) => n.id));
    sb.notifs = (sb.notifs || []).map((n) => (n && readIds.has(n.id)) ? Object.assign({}, n, { read: true }) : n);
  }

  await saveDemoSandbox(db, sb);
  return sb;
}

async function applyDemoApplicationUpdate(db, appIn) {
  const sb = await loadDemoSandbox(db);
  if (!sb) return null;
  const m = sb.members[0] || getDemoMember();
  if (appIn.name) m.name = String(appIn.name).trim().slice(0, 80);
  if (appIn.te) m.te = String(appIn.te).trim().slice(0, 80);
  if (appIn.email) m.email = String(appIn.email).trim().toLowerCase().slice(0, 120);
  if (appIn.dob) m.dob = String(appIn.dob).trim().slice(0, 20);
  if (appIn.address) m.address = String(appIn.address).trim().slice(0, 240);
  if (appIn.occupation) m.occupation = String(appIn.occupation).trim().slice(0, 80);
  if (appIn.income !== undefined) m.income = Math.max(0, Number(appIn.income || 0) || 0);
  if (appIn.aadhaar) m.aadhaarLast4 = String(appIn.aadhaar).replace(/\D+/g, '').slice(-4);
  if (appIn.customData && typeof appIn.customData === 'object' && !Array.isArray(appIn.customData)) {
    m.customData = Object.assign({}, m.customData || {}, appIn.customData);
  }
  m.appSubmitted = true;
  m.activated = true;
  sb.members = [m];
  if (appIn.isLoanRequest && Number(appIn.amt) > 0) {
    sb.reqs = Array.isArray(sb.reqs) ? sb.reqs : [];
    sb.reqs.push({
      id: 'demo_req_' + crypto.randomBytes(4).toString('hex'),
      mid: DEMO_MID,
      amt: Math.round(Number(appIn.amt)),
      weeks: Number(appIn.weeks || 20),
      purpose: String(appIn.purpose || m.occupation || 'Personal').slice(0, 120),
      status: 'pending',
      ts: Date.now(),
      d: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      isDemo: true
    });
  }
  await saveDemoSandbox(db, sb);
  return sb;
}

async function applyDemoGatewayAction(db, action, body, allowedApps, buildLinksFn, signTokenFn) {
  const sb = await loadDemoSandbox(db);
  if (!sb) return null;
  sb.gatewayOrders = Array.isArray(sb.gatewayOrders) ? sb.gatewayOrders : [];
  const m = sb.members[0] || getDemoMember();
  const vpa = String((db.settings && db.settings.upiId) || '9494201305@ybl').trim();
  const firm = String((db.settings && db.settings.firm) || 'Gangaya Finance (Demo)').trim();

  if (action === 'check_status') {
    const orderId = String(body.orderId || '').trim();
    const order = sb.gatewayOrders.find((o) => o && o.orderId === orderId);
    if (!order) return { status: 404, body: { ok: false, error: 'Demo payment order not found' } };
    return {
      status: 200,
      body: {
        ok: true,
        orderId: order.orderId,
        status: order.status,
        settled: order.status === 'PAID',
        amt: order.amt,
        utr: order.utr || '',
        gatewayApp: order.gatewayApp || 'UPI App',
        receiptId: order.receiptId || '',
        isDemoAccount: true
      }
    };
  }

  if (action === 'create_order') {
    const amt = Math.max(10, Math.round(Number(body.amount || 600) || 600));
    const appName = allowedApps.includes(String(body.gatewayApp || '').trim()) ? String(body.gatewayApp).trim() : 'UPI App';
    const orderId = 'DEMO-PG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const order = {
      orderId,
      mid: DEMO_MID,
      amt,
      gatewayApp: appName,
      vpa,
      status: 'PENDING',
      ts: Date.now(),
      exp: Date.now() + 15 * 60 * 1000
    };
    sb.gatewayOrders.push(order);
    await saveDemoSandbox(db, sb);
    const links = buildLinksFn({ vpa, firm, amt, orderId, mid: DEMO_MID, custName: m.name });
    return {
      status: 200,
      body: {
        ok: true,
        orderId,
        orderToken: signTokenFn({ act: 'demo_pg_order', orderId, mid: DEMO_MID, amt }, 15 * 60 * 1000),
        amount: amt,
        vpa,
        firm,
        gatewayApp: appName,
        upiLinks: links,
        exp: order.exp,
        ttlSec: 900,
        isDemoAccount: true
      }
    };
  }

  if (action === 'submit_utr') {
    const orderId = String(body.orderId || '').trim();
    const utr = String(body.utr || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (utr.length < 6) {
      return { status: 400, body: { ok: false, error: 'Enter a valid 12-digit UPI Ref / UTR number (min 6 chars)' } };
    }
    const order = sb.gatewayOrders.find((o) => o && o.orderId === orderId);
    if (!order) return { status: 404, body: { ok: false, error: 'Demo order not found' } };
    order.utr = utr;
    order.status = 'SUBMITTED_UTR';
    const proofImg = body.img ? sanitizeImageUpload(body.img) : '';
    sb.proofs = Array.isArray(sb.proofs) ? sb.proofs : [];
    const pfId = 'demo_pf_' + crypto.randomBytes(4).toString('hex');
    sb.proofs.push({
      id: pfId,
      mid: DEMO_MID,
      amt: order.amt,
      utr,
      mode: 'upi',
      gatewayApp: order.gatewayApp || 'UPI App',
      orderId,
      img: proofImg || undefined,
      d: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      ts: Date.now(),
      status: 'pending',
      isDemo: true
    });
    await saveDemoSandbox(db, sb);
    return {
      status: 200,
      body: {
        ok: true,
        settled: false,
        submitted: true,
        status: 'SUBMITTED_UTR',
        orderId,
        amt: order.amt,
        utr,
        proofId: pfId,
        gatewayApp: order.gatewayApp || 'UPI App',
        message: 'Demo UPI payment proof submitted inside Demo Session only (not added to real records).',
        isDemoAccount: true
      }
    };
  }

  return { status: 400, body: { ok: false, error: 'Unknown payment gateway action' } };
}

async function applyDemoBankingAction(db, action, body) {
  const sb = await loadDemoSandbox(db);
  if (!sb) return { status: 403, body: { ok: false, demoClosed: true, error: 'Demo inspection account is closed.' } };
  const today = istDate();
  sb.deposits = Array.isArray(sb.deposits) ? sb.deposits : [];
  sb.depositProofs = Array.isArray(sb.depositProofs) ? sb.depositProofs : [];
  sb.restructureReqs = Array.isArray(sb.restructureReqs) ? sb.restructureReqs : [];

  if (action === 'create_deposit') {
    if (body.termsAccepted !== true) {
      return { status: 400, body: { ok: false, error: 'Please review and confirm Deposit Terms & 2% Foreclosure Policy before opening FD/RD.' } };
    }
    const type = body.type === 'rd' ? 'rd' : 'fd';
    const plan = getDepositPlan(body.planCode, type);
    const amt = Math.round(Number(body.amount || (type === 'rd' ? 500 : 10000)) || 0);
    if (amt < plan.minAmt || amt > plan.maxAmt) {
      return { status: 400, body: { ok: false, error: `Amount must be between Rs. ${plan.minAmt} and Rs. ${plan.maxAmt}` } };
    }
    const nominee = String(body.nominee || 'Family Nominee').trim().slice(0, 80);
    const utr = String(body.utr || '').trim().replace(/\D+/g, '');
    const proofImg = body.img ? sanitizeImageUpload(body.img) : '';
    if (utr && !/^\d{12}$/.test(utr)) return { status: 400, body: { ok: false, error: 'UTR must be exact 12 digits' } };
    if (utr && !proofImg) return { status: 400, body: { ok: false, error: 'Payment screenshot is required whenever submitting UTR' } };
    if (!utr && proofImg) return { status: 400, body: { ok: false, error: '12-digit UTR number is required with payment screenshot' } };
    const metrics = computeDepositMetrics({
      planCode: plan.code,
      type: plan.type,
      principal: type === 'fd' ? amt : 0,
      installmentAmt: type === 'rd' ? amt : 0,
      startDate: today,
      paidInstallments: 1,
      totalDeposited: amt
    }, today);
    const depId = 'demo_dep_' + crypto.randomBytes(4).toString('hex');
    const certNo = (type === 'rd' ? 'GFRD-D' : 'GFFD-D') + String(Date.now()).slice(-5);
    const hasProof = Boolean(utr && proofImg);
    const dep = {
      id: depId,
      certNo,
      mid: DEMO_MID,
      type: plan.type,
      planCode: plan.code,
      principal: type === 'fd' ? amt : 0,
      installmentAmt: type === 'rd' ? amt : 0,
      ratePa: metrics.ratePa,
      bankCompareRatePa: metrics.bankCompareRatePa,
      tenureDays: plan.tenureDays,
      tenureWeeks: plan.weeks || Math.round(plan.tenureDays / 7),
      startDate: metrics.startDate,
      maturityDate: metrics.maturityDate,
      expectedMaturityAmt: metrics.expectedMaturityAmt,
      totalDeposited: 0,
      paidInstallments: 0,
      earlyClosePenaltyPct: plan.earlyClosePenaltyPct,
      termsAccepted: true,
      termsAcceptedAt: Date.now(),
      certIssued: false,
      status: hasProof ? 'pending_verify' : 'pending_proof',
      nominee,
      ts: Date.now(),
      isDemo: true
    };
    sb.deposits.unshift(dep);
    if (hasProof) {
      sb.depositProofs.unshift({
        id: 'demo_dpf_' + crypto.randomBytes(4).toString('hex'),
        depositId: depId,
        certNo,
        mid: DEMO_MID,
        type: plan.type,
        amt,
        utr,
        img: proofImg,
        status: 'pending',
        d: today,
        ts: Date.now(),
        isDemo: true
      });
    }
    await saveDemoSandbox(db, sb);
    return { status: 200, body: { ok: true, deposit: dep, metrics, isDemoAccount: true } };
  }

  if (action === 'submit_deposit_proof') {
    const depId = String(body.depositId || '').trim();
    const dep = sb.deposits.find((d) => d && d.id === depId);
    if (!dep) return { status: 404, body: { ok: false, error: 'Deposit not found in Demo' } };
    const amt = Math.round(Number(body.amt || (dep.type === 'rd' ? dep.installmentAmt : dep.principal)) || 0);
    const utr = String(body.utr || '').trim();
    const proofImg = body.img ? sanitizeImageUpload(body.img) : '';
    if (!/^\d{12}$/.test(utr) || !proofImg) {
      return { status: 400, body: { ok: false, error: '12-digit UTR & payment screenshot are required' } };
    }
    const dpf = {
      id: 'demo_dpf_' + crypto.randomBytes(4).toString('hex'),
      depositId: dep.id,
      certNo: dep.certNo,
      mid: DEMO_MID,
      type: dep.type,
      amt,
      utr,
      img: proofImg,
      status: 'pending',
      d: today,
      ts: Date.now(),
      isDemo: true
    };
    sb.depositProofs.unshift(dpf);
    if (dep.status === 'pending_proof') dep.status = 'pending_verify';
    await saveDemoSandbox(db, sb);
    return { status: 200, body: { ok: true, depositProof: dpf, deposit: dep, isDemoAccount: true } };
  }

  if (action === 'close_deposit') {
    if (body.foreclosureAccepted !== true) {
      return { status: 400, body: { ok: false, error: 'Please confirm Closure / Premature Foreclosure Terms before closing.' } };
    }
    const depId = String(body.depositId || '').trim();
    const dep = sb.deposits.find((d) => d && d.id === depId);
    if (!dep) return { status: 404, body: { ok: false, error: 'Deposit not found' } };
    if (dep.status !== 'active' && dep.status !== 'matured') {
      return { status: 400, body: { ok: false, error: 'Only verified active or matured deposits can be closed' } };
    }
    const metrics = computeDepositMetrics(dep, today);
    if (metrics.isLocked15d) {
      return { status: 400, body: { ok: false, error: `Fixed Deposits are locked for 15 days (${metrics.daysUntilUnlock} day(s) left; unlocks on ${metrics.unlockDate}).` } };
    }
    const pChk = parseDepositPayoutDetails(body);
    if (!pChk.ok) {
      return { status: 400, body: { ok: false, error: pChk.error } };
    }
    dep.status = metrics.isPremature ? 'closed_early' : 'closed_matured';
    dep.closedAt = Date.now();
    dep.closedDate = today;
    dep.foreclosureAcceptedAt = Date.now();
    dep.penaltyCharged = metrics.penaltyRs;
    dep.finalPayout = metrics.netPayoutRs;
    dep.closureBreakdown = {
      depositedRs: metrics.totalDeposited,
      accruedInterestRs: metrics.earlyAccruedRs,
      earlyCloseRatePa: metrics.earlyCloseRatePa,
      penaltyPct: metrics.isPremature ? metrics.earlyClosePenaltyPct : 0,
      penaltyRs: metrics.penaltyRs,
      netPayoutRs: metrics.netPayoutRs
    };
    dep.payoutDetails = pChk.payout;
    dep.payoutStatus = 'scheduled_24_48h';
    dep.payoutSla = '24-48 hours';
    dep.payoutRequestedAt = Date.now();
    await saveDemoSandbox(db, sb);
    return { status: 200, body: { ok: true, deposit: dep, metrics, isDemoAccount: true } };
  }

  if (action === 'save_guarantor') {
    const g = (body && body.guarantor && typeof body.guarantor === 'object') ? body.guarantor : body;
    const gName = String(g.name || '').trim().slice(0, 80);
    const gPhone = String(g.phone || '').trim().replace(/\D+/g, '').slice(-10);
    if (gName.length < 2) return { status: 400, body: { ok: false, error: 'Guarantor name is required' } };
    if (!/^[6-9]\d{9}$/.test(gPhone)) return { status: 400, body: { ok: false, error: 'Valid 10-digit guarantor mobile is required' } };
    const m = sb.members && sb.members[0];
    if (!m) return { status: 404, body: { ok: false, error: 'Demo member not found' } };
    const now = Date.now();
    const rec = {
      name: gName,
      phone: gPhone,
      relation: String(g.relation || 'Co-Borrower').trim().slice(0, 40),
      address: String(g.address || '').trim().slice(0, 200),
      idNo: String(g.idNo || '').trim().slice(0, 32),
      asset: String(g.asset || '').trim().slice(0, 120),
      updatedAt: now,
      updatedBy: 'Demo Borrower'
    };
    m.guarantor = rec;
    m.updatedAt = now;
    sb.guarantorHistory = sb.guarantorHistory || {};
    const hist = Array.isArray(sb.guarantorHistory[DEMO_MID]) ? sb.guarantorHistory[DEMO_MID] : [];
    const activeLoan = (sb.txns || []).filter((t) => t && t.type === 'loan').slice(-1)[0] || null;
    const entry = Object.assign({ version: hist.length + 1, loanId: activeLoan ? activeLoan.id : '', loanAmt: activeLoan ? Number(activeLoan.amt || 0) : 0, d: today, ts: now }, rec);
    hist.push(entry);
    sb.guarantorHistory[DEMO_MID] = hist.slice(-25);
    await saveDemoSandbox(db, sb);
    return { status: 200, body: { ok: true, guarantor: rec, historyEntry: entry, guarantorHistory: sb.guarantorHistory[DEMO_MID], isDemoAccount: true } };
  }

  if (action === 'request_restructure') {
    const loans = (sb.txns || []).filter((t) => t && t.type === 'loan');
    const latestLoan = loans.length ? loans[loans.length - 1] : null;
    const totalRepay = loans.reduce((s, t) => s + Number(t.repay || t.amt || 0), 0);
    const totalPaid = (sb.txns || []).filter((t) => t && t.type === 'pay').reduce((s, t) => s + Number(t.amt || 0), 0);
    const curDue = Math.max(0, totalRepay - totalPaid);
    if (!latestLoan || curDue <= 0) return { status: 400, body: { ok: false, error: 'No active loan balance to restructure' } };
    const usedOnLoan = Boolean(latestLoan.restructuredAt || latestLoan.restructureLocked)
      || sb.restructureReqs.some((r) => r && ((latestLoan.id && r.loanId === latestLoan.id) || !r.loanId) && (r.status === 'pending' || r.status === 'approved'));
    if (usedOnLoan) {
      return { status: 409, body: { ok: false, error: 'Only one restructure is allowed per active loan amount.' } };
    }
    const reqType = String(body.restructureType || 'tenure_extension').trim().slice(0, 40);
    const reason = String(body.reason || 'Temporary income / seasonal hardship').trim().slice(0, 240);
    const extraWeeks = Math.max(2, Math.min(24, Math.round(Number(body.extraWeeks || 6))));
    const holidayWeeks = Math.max(0, Math.min(4, Math.round(Number(body.holidayWeeks || 0))));
    const oldTenure = Number(latestLoan.tenure || 20);
    const oldEndDate = String(latestLoan.dueEndDate || addDaysToIsoDate(latestLoan.d || today, oldTenure * 7));
    const newEndDate = addDaysToIsoDate(latestLoan.d || today, (oldTenure + extraWeeks) * 7);
    const holidayUntilDate = holidayWeeks > 0 ? addDaysToIsoDate(today, holidayWeeks * 7) : '';
    const rr = {
      id: 'demo_rst_' + crypto.randomBytes(4).toString('hex'),
      mid: DEMO_MID,
      loanId: latestLoan.id,
      loanAmt: Number(latestLoan.amt || 0),
      loanDate: latestLoan.d || today,
      restructureType: reqType,
      extraWeeks,
      holidayWeeks,
      previousEndDate: oldEndDate,
      newEndDate,
      holidayUntilDate,
      nextDueDate: holidayUntilDate || addDaysToIsoDate(today, 7),
      currentDue: curDue,
      currentInst: Number(latestLoan.inst || 0),
      requestedInst: Math.max(50, Math.ceil(curDue / Math.max(2, Math.ceil(curDue / Math.max(1, latestLoan.inst || 500)) + extraWeeks))),
      reason,
      status: 'pending',
      d: today,
      ts: Date.now(),
      isDemo: true
    };
    sb.restructureReqs.unshift(rr);
    await saveDemoSandbox(db, sb);
    return { status: 200, body: { ok: true, restructureReq: rr, isDemoAccount: true } };
  }

  return { status: 400, body: { ok: false, error: 'Unknown demo banking action' } };
}

function buildDemoClientDbPayload(appVer, db, preloadedSandbox, lite) {
  const snap = preloadedSandbox || buildDemoDbSnapshot((db && db.settings && db.settings.demoOpenedAt) || 0);
  const kRec = (snap.kyc && snap.kyc[DEMO_MID]) || null;
  let kycOut = {};
  if (kRec) {
    if (lite) {
      const liteKyc = Object.assign({}, kRec);
      liteKyc.hasPhoto = Boolean(kRec.photo);
      liteKyc.hasAadhar = Boolean(kRec.aadharPhoto);
      liteKyc.hasXerox = Boolean(kRec.xeroxPhoto);
      liteKyc.hasSign = Boolean(kRec.digSign);
      delete liteKyc.photo;
      delete liteKyc.aadharPhoto;
      delete liteKyc.xeroxPhoto;
      delete liteKyc.digSign;
      kycOut = { [DEMO_MID]: liteKyc };
    } else {
      kycOut = { [DEMO_MID]: kRec };
    }
  }
  const dbSettings = (db && db.settings) || {};
  const publicCf = Array.isArray(db && db.customFields)
    ? db.customFields.filter((f) => f && f.active !== false && f.visible !== false)
    : [];
  const activeAnn = Array.isArray(db && db.announcements)
    ? db.announcements.filter((a) => a && a.active !== false && (a.vid === 'all' || a.vid === 'demo_vil_1'))
    : [];

  return {
    appVer: appVer || 'v41',
    _rev: Number(snap._rev || 1),
    scope: 'customer',
    isReadOnlyDemo: false,
    isDemoAccount: true,
    isDemoSandbox: true,
    demoOpenedAt: Number(snap.openedAt || dbSettings.demoOpenedAt || 0),
    villages: snap.villages || [getDemoVillage()],
    members: snap.members || [getDemoMember()],
    txns: snap.txns || [],
    proofs: (snap.proofs || []).map((p) => {
      if (!lite || !p) return p;
      const copy = Object.assign({}, p);
      if (copy.img) { copy.hasImg = true; delete copy.img; }
      return copy;
    }),
    notifs: snap.notifs || [],
    locks: {},
    blocked: {},
    blockedPhones: {},
    reqs: (snap.reqs || []).map((r) => {
      if (!lite || !r) return r;
      const copy = Object.assign({}, r);
      if (copy.urgencyProofImg) { copy.hasUrgencyImg1 = true; delete copy.urgencyProofImg; }
      if (copy.urgencyProofImg2) { copy.hasUrgencyImg2 = true; delete copy.urgencyProofImg2; }
      return copy;
    }),
    chats: snap.chats || {},
    bugs: snap.bugs || [],
    rcpts: snap.rcpts || [],
    kyc: kycOut,
    kycHistory: snap.kycHistory || {},
    guarantorHistory: snap.guarantorHistory || {},
    deposits: snap.deposits || [],
    depositProofs: (snap.depositProofs || []).map((dp) => {
      if (!lite || !dp) return dp;
      const copy = Object.assign({}, dp);
      if (copy.img) { copy.hasImg = true; delete copy.img; }
      return copy;
    }),
    restructureReqs: snap.restructureReqs || [],
    pnotes: [],
    announcements: activeAnn,
    customFields: publicCf,
    pendingFieldRequests: [],
    pendingAdminNotices: [],
    fieldRequests: [],
    adminNotices: [],
    ipRequests: [],
    applications: snap.applications || [],
    agentRuns: [],
    auditLogs: [],
    mailLogs: [],
    dpdpRequests: [],
    settings: {
      upiId: dbSettings.upiId || '9494201305@ybl',
      firm: (dbSettings.firm || 'Gangaya Finance') + ' (Demo)',
      adminPhone: dbSettings.adminPhone || '9000000000',
      paymentGatewayEnabled: dbSettings.paymentGatewayEnabled !== false,
      lateFeeConfig: dbSettings.lateFeeConfig || { enabled: false, graceDays: 3, feePerWeekRs: 25, maxCapPct: 10 },
      customFields: publicCf,
      requiredStandardFields: []
    }
  };
}

module.exports = {
  DEMO_PHONE,
  DEMO_MID,
  DEMO_PASS_SHA256,
  isDemoPhone,
  isDemoMember,
  isDemoPortalOpen,
  verifyDemoPassword,
  verifyDemoOtp,
  getDemoVillage,
  getDemoMember,
  buildDemoDbSnapshot,
  loadDemoSandbox,
  saveDemoSandbox,
  clearDemoSandbox,
  applyDemoSandboxUpdate,
  applyDemoApplicationUpdate,
  applyDemoGatewayAction,
  applyDemoBankingAction,
  buildDemoClientDbPayload
};
