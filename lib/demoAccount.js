// Admin-Controlled Virtual Demo Client Portal Account (Isolated Volatile Sandbox · Zero Persistent DB Records)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeEqual, hashPasswordSha256, sanitizeImageUpload } = require('./security');
const { getRedisCreds, redisRequest } = require('./store');

const DEMO_PHONE = String(process.env.DEMO_PREVIEW_PHONE || '9000000001').trim();
const DEMO_MID = 'demo_' + DEMO_PHONE;
const DEMO_PASS_SHA256 = hashPasswordSha256(String(process.env.DEMO_PREVIEW_PASSWORD || 'Sravan@21'));
const DEMO_OTP_SHA256 = hashPasswordSha256(String(process.env.DEMO_PREVIEW_OTP || '123456'));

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
      locked: false
    }
  };
  const chats = {
    [DEMO_MID]: [
      { f: 'a', t: 'Demo Portal Open: You can test every Client Portal feature (proofs, loan requests, KYC, chat, bugs & Khata AI). Nothing is written to real records, and Closing Demo in Admin clears everything.', ts: 1796515200000 }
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
    m.isDemoAccount = true;
    sb.members = [m];
  }

  if (body.kyc && typeof body.kyc === 'object' && body.kyc[DEMO_MID]) {
    sb.kyc = sb.kyc || {};
    const cleaned = cleanDemoKycEntry(body.kyc[DEMO_MID], sb.kyc[DEMO_MID]);
    if (cleaned) sb.kyc[DEMO_MID] = cleaned;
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
    appVer: appVer || 'v39',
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
    pnotes: [],
    announcements: activeAnn,
    customFields: publicCf,
    pendingFieldRequests: [],
    pendingAdminNotices: [],
    fieldRequests: [],
    adminNotices: [],
    ipRequests: [],
    applications: [],
    agentRuns: [],
    auditLogs: [],
    mailLogs: [],
    dpdpRequests: [],
    settings: {
      upiId: dbSettings.upiId || '9494201305@ybl',
      firm: (dbSettings.firm || 'Gangaya Finance') + ' (Demo)',
      adminPhone: dbSettings.adminPhone || '9000000000',
      paymentGatewayEnabled: dbSettings.paymentGatewayEnabled !== false,
      customFields: publicCf,
      requiredStandardFields: []
    }
  };
}

module.exports = {
  DEMO_PHONE,
  DEMO_MID,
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
  buildDemoClientDbPayload
};
