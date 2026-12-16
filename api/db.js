// Serverless Persistent Cloud Database Endpoint (Supabase + Local Fallback)
const crypto = require('crypto');
const {
  reqMeta, clientIpOf, loadDb, saveDb, normalizeIp, dedupeApplications, appendAuditLog, loadMediaBlob,
  shouldUseStandaloneOtpStore, getOtpChallenge, putOtpChallenge, deleteOtpChallenge,
  checkOtpCooldownDistributed, touchOtpCooldownDistributed
} = require('../lib/store');
const {
  BASE_URL, safeEqual, isValidAdminHash, isAdminRequest, inr,
  isValidEmail, isValidPhone, parseJsonBody, setApiHeaders, checkRateLimit,
  checkRateLimitAsync, verifyTurnstileToken, setHttpOnlySessionCookie, clearHttpOnlySessionCookie,
  hashPasswordSha256, hashPasswordScrypt, verifyStoredPassword, sanitizeImageUpload,
  OTP_COOLDOWN_MS, checkDbCooldown, touchDbCooldown,
  isValidPositiveRupees, parseValidDob, validateStrongPassword,
  istDate, getIstQuarterInfo, sanitizeUrgencyLoanFields, sanitizeFeedbackFormFields
} = require('../lib/security');
const { startRequestTrace } = require('../lib/otel');
const { runInBackground } = require('../lib/bgQueue');
const {
  signActionToken, verifyActionToken, sendCustomerEmail,
  sendAccountActivationEmail, sendPasswordResetEmail, notifyAdminEvent,
  sendCustomerLoginOtpEmail
} = require('../lib/mailer');
const {
  getStaffSession, extractCustomerTokenFromReq, verifyCustomerTokenWithDb, verifyLoginCaptcha, touchSessionActivity, isNativeAppRequest
} = require('../lib/session');
const {
  DEMO_PHONE, DEMO_MID, isDemoPhone, isDemoMember, isDemoPortalOpen,
  verifyDemoPassword, verifyDemoOtp, getDemoMember, loadDemoSandbox,
  applyDemoSandboxUpdate, applyDemoApplicationUpdate, applyDemoBankingAction, buildDemoClientDbPayload
} = require('../lib/demoAccount');
const {
  calculateLoanMetricsPaise, computeBorrowerBalancesPaise, isReasonableLedgerDate,
  calcDynamicLoanOffer, computeLateFeeInfo, computeDepositMetrics, getDepositPlan, addDaysToIsoDate,
  parseDepositPayoutDetails
} = require('../lib/ledgerMath');
const { captureException } = require('../lib/monitor');
const portalLinkHandler = require('../lib/portalLinkHandler');
const { getFirebaseWebConfig, verifyFirebaseIdToken } = require('../lib/firebaseAuth');

function sanitizeImageData(src) {
  return sanitizeImageUpload(src, 2 * 1024 * 1024);
}

function isStaffRequest(req, body, db) {
  return getStaffSession(req, body, db).ok;
}

function maskPublicName(name) {
  const s = String(name || 'Borrower').trim();
  if (s.length <= 2) return s.charAt(0) + '*';
  return s.charAt(0) + '***' + s.charAt(s.length - 1);
}

function issueCustomerToken(m, db, isNative) {
  const nativeApp = isNative === true;
  const tok = signActionToken({
    act: 'cust_session',
    mid: m.id,
    phone: m.phone,
    secVer: Number(m.secVer || 1),
    app: nativeApp ? 1 : 0
  }, nativeApp ? 30 * 86400 * 1000 : 12 * 3600 * 1000);
  if (db) touchSessionActivity(db, tok);
  return tok;
}

function verifyCustomerToken(token, db) {
  const res = verifyCustomerTokenWithDb(token, db);
  return res ? res.member : null;
}

function doesTargetMatchMember(item, member) {
  if (!item || !member) return false;
  if (item.targetMode === 'all') return true;
  if (item.targetMode === 'village') return Boolean(item.targetVid && member.vid === item.targetVid);
  if (item.targetMode === 'member') {
    if (item.targetMid && item.targetMid === member.id) return true;
    if (Array.isArray(item.targetMids) && item.targetMids.includes(member.id)) return true;
  }
  return false;
}

const STANDARD_FIELD_CATALOG = {
  email: { key: 'email', stdKey: 'email', label: 'Email Address', te: 'ఈమెయిల్ చిరునామా', type: 'email', placeholder: 'name@gmail.com', required: true },
  dob: { key: 'dob', stdKey: 'dob', label: 'Date of Birth (18+)', te: 'పుట్టిన తేదీ (DOB)', type: 'date', required: true },
  address: { key: 'address', stdKey: 'address', label: 'Complete Residential Address', te: 'పూర్తి నివాస చిరునామా', type: 'textarea', placeholder: 'House No, Street, Village, Mandal', required: true },
  occupation: { key: 'occupation', stdKey: 'occupation', label: 'Occupation / Business', te: 'వృత్తి / వ్యాపారం', type: 'text', placeholder: 'e.g. Kirana Shop, Agriculture', required: true },
  income: { key: 'income', stdKey: 'income', label: 'Monthly Income (Rs.)', te: 'నెలవారీ ఆదాయం (₹)', type: 'number', placeholder: '15000', required: true },
  aadhaarLast4: { key: 'aadhaarLast4', stdKey: 'aadhaarLast4', label: 'Last 4 Aadhaar Digits', te: 'చివరి 4 ఆధార్ అంకెలు', type: 'number', placeholder: '1234', required: true }
};

function resolveFieldDefinitionsServer(rawFields, dbCustomFields) {
  const list = Array.isArray(rawFields) ? rawFields : [];
  const cfMap = new Map((Array.isArray(dbCustomFields) ? dbCustomFields : []).filter(Boolean).map((f) => [f.id, f]));
  const out = [];
  const seen = new Set();
  for (const rf of list.slice(0, 12)) {
    const rawKey = typeof rf === 'string' ? rf : String((rf && (rf.key || rf.id)) || '').trim();
    if (!rawKey) continue;
    const normStd = rawKey.startsWith('std:') ? rawKey.slice(4) : rawKey;
    if (STANDARD_FIELD_CATALOG[normStd] && !seen.has('std:' + normStd)) {
      const def = Object.assign({}, STANDARD_FIELD_CATALOG[normStd], { key: 'std:' + normStd });
      out.push(def);
      seen.add(def.key);
      continue;
    }
    const cfId = rawKey.startsWith('custom:') ? rawKey.slice(7) : rawKey;
    const cf = cfMap.get(cfId);
    if (cf && !seen.has('custom:' + cf.id)) {
      const def = {
        key: 'custom:' + cf.id,
        customId: cf.id,
        label: String(cf.label || cf.id).slice(0, 60),
        te: String(cf.te || cf.label || cf.id).slice(0, 60),
        type: ['text', 'number', 'select', 'date', 'textarea', 'email'].includes(cf.type) ? cf.type : 'text',
        placeholder: String(cf.placeholder || '').slice(0, 80),
        options: Array.isArray(cf.options) ? cf.options.map((x) => String(x || '').trim()).filter(Boolean) : [],
        required: true
      };
      out.push(def);
      seen.add(def.key);
    }
  }
  return out;
}

function computePendingFieldRequests(db, member) {
  if (!db || !member) return [];
  const explicitReqs = Array.isArray(db.fieldRequests)
    ? db.fieldRequests
        .filter((r) => r && r.active !== false && doesTargetMatchMember(r, member))
        .filter((r) => !(r.fulfilledBy && r.fulfilledBy[member.id]))
        .map((r) => ({
          id: r.id,
          title: String(r.title || 'Additional Details Requested').slice(0, 120),
          titleTe: String(r.titleTe || r.title || 'అదనపు వివరాలు అవసరం').slice(0, 120),
          reason: String(r.reason || '').slice(0, 300),
          createdAt: Number(r.createdAt || Date.now()),
          fields: resolveFieldDefinitionsServer(r.fields, db.customFields)
        }))
        .filter((r) => r.fields.length > 0)
    : [];

  const coveredCustomIds = new Set();
  for (const r of explicitReqs) {
    for (const f of (r.fields || [])) {
      if (f && f.customId) coveredCustomIds.add(f.customId);
    }
  }
  const cData = (member.customData && typeof member.customData === 'object') ? member.customData : {};
  const missingReqCfs = (Array.isArray(db.customFields) ? db.customFields : [])
    .filter((f) => f && f.active !== false && f.required === true && f.id && !coveredCustomIds.has(f.id))
    .filter((f) => String(cData[f.id] ?? '').trim() === '');

  if (missingReqCfs.length > 0) {
    explicitReqs.push({
      id: 'req_required_custom_fields',
      title: 'Required Account Fields Missing',
      titleTe: 'తప్పనిసరి ఖాతా వివరాలు అవసరం',
      reason: 'Admin marked these field(s) as Required. Please submit and verify them below before accessing your Digital Khata.',
      createdAt: Math.max(0, ...missingReqCfs.map((f) => Number(f.ts || 0))) || Date.now(),
      isRequiredCustomFields: true,
      fields: resolveFieldDefinitionsServer(missingReqCfs.map((f) => 'custom:' + f.id), db.customFields)
    });
  }
  return explicitReqs;
}

function computePendingAdminNotices(db, member) {
  if (!db || !member || !Array.isArray(db.adminNotices)) return [];
  return db.adminNotices
    .filter((n) => n && n.active !== false && (n.requireAck !== false || n.requireFeedback === true) && doesTargetMatchMember(n, member))
    .filter((n) => {
      const acked = Boolean(n.acknowledgedBy && n.acknowledgedBy[member.id] && n.acknowledgedBy[member.id].confirmed);
      if (!acked) return true;
      if (n.requireFeedback === true) {
        return !(n.feedbackBy && n.feedbackBy[member.id] && n.feedbackBy[member.id].submitted);
      }
      return false;
    })
    .map((n) => ({
      id: n.id,
      title: String(n.title || 'Official Notice from Admin').slice(0, 140),
      titleTe: String(n.titleTe || n.title || 'అడ్మిన్ నుండి ముఖ్య నోటీసు').slice(0, 140),
      message: String(n.message || '').slice(0, 1000),
      messageTe: String(n.messageTe || n.message || '').slice(0, 1000),
      tone: ['urgent', 'warn', 'ok', 'info'].includes(n.tone) ? n.tone : 'urgent',
      requireFeedback: Boolean(n.requireFeedback),
      feedbackQuestion: String(n.feedbackQuestion || '').slice(0, 240),
      feedbackOptions: Array.isArray(n.feedbackOptions) ? n.feedbackOptions.slice(0, 6) : [],
      feedbackFormFields: Array.isArray(n.feedbackFormFields) ? n.feedbackFormFields.slice(0, 15) : [],
      createdAt: Number(n.createdAt || Date.now())
    }));
}

function validateAndNormalizeFieldValue(field, rawVal) {
  const valStr = String(rawVal ?? '').trim();
  const label = field.label || 'Field';
  if (!valStr) {
    return { ok: false, error: `${label} is required` };
  }
  if (field.stdKey === 'email' || field.type === 'email') {
    const clean = valStr.toLowerCase().slice(0, 120);
    if (!isValidEmail(clean)) return { ok: false, error: `Enter a valid ${label}` };
    return { ok: true, value: clean };
  }
  if (field.stdKey === 'dob') {
    const d = parseValidDob(valStr);
    if (!d) return { ok: false, error: 'Enter a valid Date of Birth (18+ years required)' };
    return { ok: true, value: d.dob };
  }
  if (field.stdKey === 'address') {
    if (valStr.length < 4) return { ok: false, error: 'Enter complete residential address (min 4 characters)' };
    return { ok: true, value: valStr.slice(0, 240) };
  }
  if (field.stdKey === 'occupation') {
    if (valStr.length < 2) return { ok: false, error: 'Enter occupation or business (min 2 characters)' };
    return { ok: true, value: valStr.slice(0, 80) };
  }
  if (field.stdKey === 'income') {
    const n = Math.round(Number(valStr));
    if (!Number.isFinite(n) || n < 0 || n > 10000000) return { ok: false, error: 'Enter a valid Monthly Income' };
    return { ok: true, value: n };
  }
  if (field.stdKey === 'aadhaarLast4') {
    const digits = valStr.replace(/\D+/g, '');
    if (!/^\d{4}$/.test(digits)) return { ok: false, error: 'Enter exact 4 last Aadhaar digits' };
    return { ok: true, value: digits };
  }
  if (field.type === 'select') {
    if (!Array.isArray(field.options) || !field.options.includes(valStr)) {
      return { ok: false, error: `Select a valid option for ${label}` };
    }
    return { ok: true, value: valStr };
  }
  if (field.type === 'number') {
    const n = Number(valStr);
    if (!Number.isFinite(n)) return { ok: false, error: `Enter a valid numeric value for ${label}` };
    return { ok: true, value: valStr.slice(0, 60) };
  }
  if (field.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(valStr)) return { ok: false, error: `Enter a valid date (YYYY-MM-DD) for ${label}` };
    return { ok: true, value: valStr };
  }
  return { ok: true, value: valStr.slice(0, 300) };
}

function sanitizeDbForResponse(db, opts) {
  const isAdmin = Boolean(opts && opts.isAdmin);
  const staffRole = (opts && opts.staffRole) || (isAdmin ? 'a' : '');
  const isAdminOnly = isAdmin && staffRole === 'a';
  const custMember = !isAdmin ? (opts && opts.custMember) || null : null;
  const devId = String((opts && opts.devId) || '').trim();
  const lite = Boolean(opts && opts.lite);
  const stripHeavyImg = lite || !isAdmin;

  const redactSettings = () => {
    const s = Object.assign({}, db.settings || {});
    delete s.collectorPassHash;
    if (!isAdminOnly) {
      delete s.allowedAdminIps;
      delete s.adminIpLock;
      delete s.adminEmail;
      if (!custMember) {
        delete s.adminPhone;
        delete s.upiId2;
        delete s.bankName;
        delete s.bankHolder;
        delete s.bankAcc;
        delete s.bankIfsc;
      }
    }
    s.hasDedicatedCollectorKey = Boolean(db && db.settings && db.settings.collectorPassHash);
    return s;
  };

  const scrubSecMap = (obj) => {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
      if (!v || typeof v !== 'object') continue;
      if (isAdmin) {
        out[k] = v;
      } else if (devId && k === devId) {
        out[k] = {
          ts: v.ts,
          appeal: v.appeal || '',
          appealWho: v.appealWho || '',
          appealTs: v.appealTs,
          reason: v.reason || ''
        };
      }
    }
    return out;
  };

  // Strict unauthenticated public scope: ZERO borrower PII, loans, proofs, KYC, chats, or receipts
  if (!isAdmin && !custMember) {
    return {
      appVer: 'v66',
      _rev: Number(db._rev || 1),
      scope: 'public',
      villages: Array.isArray(db.villages) ? db.villages : [],
      members: [],
      txns: [],
      proofs: [],
      notifs: [],
      locks: scrubSecMap(db.locks),
      blocked: scrubSecMap(db.blocked),
      blockedPhones: {},
      reqs: [],
      chats: {},
      bugs: [],
      rcpts: [],
      kyc: {},
      kycHistory: {},
      guarantorHistory: {},
      pnotes: [],
      deposits: [],
      depositProofs: [],
      restructureReqs: [],
      announcements: Array.isArray(db.announcements)
        ? db.announcements.filter((a) => a && a.active !== false && a.showPublic)
        : [],
      customFields: Array.isArray(db.customFields)
        ? db.customFields.filter((f) => f && f.active !== false)
        : [],
      pendingFieldRequests: [],
      pendingAdminNotices: [],
      fieldRequests: [],
      adminNotices: [],
      ipRequests: [],
      applications: [],
      agentRuns: [],
      auditLogs: [],
      mailLogs: [],
      settings: redactSettings()
    };
  }

  // Scoped authenticated borrower view: ONLY that borrower's own records (zero IDOR)
  if (!isAdmin && custMember) {
    if (isDemoMember(custMember)) {
      return buildDemoClientDbPayload('v66', db, opts && opts.demoSandbox, Boolean(opts && opts.lite));
    }
    const mid = custMember.id;
    const selfCopy = Object.assign({}, custMember);
    selfCopy.hasPass = Boolean(selfCopy.pass || selfCopy.hasPass);
    selfCopy.hasDob = Boolean(selfCopy.dob);
    delete selfCopy.dob;
    delete selfCopy.pass;

    const proofs = (Array.isArray(db.proofs) ? db.proofs : [])
      .filter((p) => p && p.mid === mid)
      .map((p) => {
        const copy = Object.assign({}, p);
        const hasImg = Boolean(copy.img || copy.hasImg);
        if (stripHeavyImg) {
          delete copy.img;
          if (hasImg) copy.hasImg = true;
        }
        return copy;
      });

    const kycOut = {};
    if (db.kyc && db.kyc[mid] && typeof db.kyc[mid] === 'object') {
      const kc = Object.assign({}, db.kyc[mid]);
      const hasAadhar = Boolean(kc.aadharPhoto || kc.photo || kc.hasAadhar);
      const hasXerox = Boolean(kc.xeroxPhoto || kc.hasXerox);
      const hasSign = Boolean(kc.digSign || kc.hasSign);
      if (stripHeavyImg) {
        delete kc.photo;
        delete kc.aadharPhoto;
        delete kc.xeroxPhoto;
        delete kc.digSign;
        if (hasAadhar) kc.hasAadhar = true;
        if (hasXerox) kc.hasXerox = true;
        if (hasSign) kc.hasSign = true;
      }
      if (kc.aadhaar) kc.aadhaar = String(kc.aadhaar).slice(-4);
      kycOut[mid] = kc;
    }

    return {
      appVer: 'v66',
      _rev: Number(db._rev || 1),
      scope: 'customer',
      villages: Array.isArray(db.villages) ? db.villages : [],
      members: [selfCopy],
      txns: (Array.isArray(db.txns) ? db.txns : []).filter((t) => t && t.mid === mid),
      proofs,
      notifs: (Array.isArray(db.notifs) ? db.notifs : []).filter((n) => n && n.mid === mid),
      locks: scrubSecMap(db.locks),
      blocked: scrubSecMap(db.blocked),
      blockedPhones: {},
      reqs: (Array.isArray(db.reqs) ? db.reqs : [])
        .filter((r) => r && r.mid === mid)
        .map((r) => {
          const copy = Object.assign({}, r);
          const hasP1 = Boolean(copy.urgencyProofImg || copy.hasUrgencyProof);
          const hasP2 = Boolean(copy.urgencyProofImg2 || copy.hasUrgencyProof2);
          if (stripHeavyImg) {
            delete copy.urgencyProofImg;
            delete copy.urgencyProofImg2;
            if (hasP1) copy.hasUrgencyProof = true;
            if (hasP2) copy.hasUrgencyProof2 = true;
          }
          return copy;
        }),
      chats: (db.chats && Array.isArray(db.chats[mid])) ? { [mid]: db.chats[mid] } : {},
      bugs: (Array.isArray(db.bugs) ? db.bugs : []).filter((b) => b && b.mid === mid),
      rcpts: (Array.isArray(db.rcpts) ? db.rcpts : []).filter((r) => r && r.mid === mid),
      kyc: kycOut,
      kycHistory: (() => {
        const rawH = (db.kycHistory && Array.isArray(db.kycHistory[mid])) ? db.kycHistory[mid] : [];
        return rawH.length ? {
          [mid]: rawH.map((hv) => {
            if (!stripHeavyImg || !hv) return hv;
            const c = Object.assign({}, hv);
            delete c.photo; delete c.aadharPhoto; delete c.xeroxPhoto; delete c.digSign;
            return c;
          })
        } : {};
      })(),
      deposits: (Array.isArray(db.deposits) ? db.deposits : []).filter((d) => d && d.mid === mid).map((d) => {
        const met = computeDepositMetrics(d, istDate());
        return (met && met.effectiveStatus && met.effectiveStatus !== d.status)
          ? Object.assign({}, d, { status: met.effectiveStatus })
          : d;
      }),
      depositProofs: (Array.isArray(db.depositProofs) ? db.depositProofs : [])
        .filter((dp) => dp && dp.mid === mid)
        .map((dp) => {
          const c = Object.assign({}, dp);
          if (stripHeavyImg) { if (c.img) c.hasImg = true; delete c.img; }
          return c;
        }),
      restructureReqs: (Array.isArray(db.restructureReqs) ? db.restructureReqs : []).filter((rr) => rr && rr.mid === mid),
      guarantorHistory: (() => {
        const gH = (db.guarantorHistory && Array.isArray(db.guarantorHistory[mid])) ? db.guarantorHistory[mid] : [];
        return gH.length ? { [mid]: gH } : {};
      })(),
      pnotes: (Array.isArray(db.pnotes) ? db.pnotes : []).filter((pn) => pn && pn.mid === mid),
      announcements: Array.isArray(db.announcements)
        ? db.announcements.filter((a) => a && a.active !== false && (a.vid === 'all' || a.vid === custMember.vid))
        : [],
      customFields: Array.isArray(db.customFields)
        ? db.customFields.filter((f) => f && f.active !== false)
        : [],
      pendingFieldRequests: computePendingFieldRequests(db, custMember),
      pendingAdminNotices: computePendingAdminNotices(db, custMember),
      fieldRequests: [],
      adminNotices: [],
      ipRequests: [],
      applications: (Array.isArray(db.applications) ? db.applications : [])
        .filter((a) => a && (a.mid === mid || (custMember.phone && a.phone === custMember.phone)))
        .map((a) => ({
          id: a.id, mid: a.mid || mid, phone: custMember.phone, name: a.name, amt: a.amt, weeks: a.weeks,
          status: a.status || 'pending', d: a.d, ts: a.ts, updatedAt: a.updatedAt,
          reviewedAt: a.reviewedAt || 0, approvedAt: a.approvedAt || 0, rejectedAt: a.rejectedAt || 0,
          rejectReason: a.rejectReason || '', isLoanRequest: Boolean(a.isLoanRequest), purpose: a.purpose || ''
        })),
      agentRuns: [],
      auditLogs: [],
      mailLogs: [],
      settings: redactSettings()
    };
  }

  const members = Array.isArray(db.members) ? db.members.map((m) => {
    if (!m || typeof m !== 'object') return m;
    const copy = Object.assign({}, m);
    copy.hasPass = Boolean(copy.pass || copy.hasPass);
    copy.hasDob = Boolean(copy.dob);
    delete copy.pass;
    return copy;
  }) : [];

  const proofs = Array.isArray(db.proofs) ? db.proofs.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const copy = Object.assign({}, p);
    const hasImg = Boolean(copy.img || copy.hasImg);
    if (stripHeavyImg) {
      delete copy.img;
      if (hasImg) copy.hasImg = true;
    }
    return copy;
  }) : [];

  const kycOut = {};
  if (db.kyc && typeof db.kyc === 'object') {
    for (const [mid, k] of Object.entries(db.kyc)) {
      if (!k || typeof k !== 'object') continue;
      const kc = Object.assign({}, k);
      const hasAadhar = Boolean(kc.aadharPhoto || kc.photo || kc.hasAadhar);
      const hasXerox = Boolean(kc.xeroxPhoto || kc.hasXerox);
      const hasSign = Boolean(kc.digSign || kc.hasSign);
      if (stripHeavyImg) {
        delete kc.photo;
        delete kc.aadharPhoto;
        delete kc.xeroxPhoto;
        delete kc.digSign;
        if (hasAadhar) kc.hasAadhar = true;
        if (hasXerox) kc.hasXerox = true;
        if (hasSign) kc.hasSign = true;
      }
      kycOut[mid] = kc;
    }
  }

  const reqsOut = Array.isArray(db.reqs) ? db.reqs.map((r) => {
    if (!r || typeof r !== 'object') return r;
    const copy = Object.assign({}, r);
    const hasP1 = Boolean(copy.urgencyProofImg || copy.hasUrgencyProof);
    const hasP2 = Boolean(copy.urgencyProofImg2 || copy.hasUrgencyProof2);
    if (stripHeavyImg) {
      delete copy.urgencyProofImg;
      delete copy.urgencyProofImg2;
      if (hasP1) copy.hasUrgencyProof = true;
      if (hasP2) copy.hasUrgencyProof2 = true;
    }
    return copy;
  }) : [];

  return {
    appVer: 'v66',
    _rev: Number(db._rev || 1),
    scope: isAdminOnly ? 'staff' : 'collector',
    staffRole,
    villages: Array.isArray(db.villages) ? db.villages : [],
    members,
    txns: Array.isArray(db.txns) ? db.txns : [],
    proofs,
    notifs: Array.isArray(db.notifs) ? db.notifs : [],
    locks: scrubSecMap(db.locks),
    blocked: scrubSecMap(db.blocked),
    blockedPhones: db.blockedPhones || {},
    reqs: reqsOut,
    chats: db.chats && typeof db.chats === 'object' ? db.chats : {},
    bugs: Array.isArray(db.bugs) ? db.bugs : [],
    rcpts: Array.isArray(db.rcpts) ? db.rcpts : [],
    kyc: kycOut,
    kycHistory: (() => {
      const outH = {};
      if (db.kycHistory && typeof db.kycHistory === 'object') {
        for (const [hMid, arr] of Object.entries(db.kycHistory)) {
          if (!Array.isArray(arr)) continue;
          outH[hMid] = arr.map((hv) => {
            if (!stripHeavyImg || !hv) return hv;
            const c = Object.assign({}, hv);
            delete c.photo; delete c.aadharPhoto; delete c.xeroxPhoto; delete c.digSign;
            return c;
          });
        }
      }
      return outH;
    })(),
    deposits: (Array.isArray(db.deposits) ? db.deposits : []).filter(Boolean).map((d) => {
      const met = computeDepositMetrics(d, istDate());
      return (met && met.effectiveStatus && met.effectiveStatus !== d.status)
        ? Object.assign({}, d, { status: met.effectiveStatus })
        : d;
    }),
    depositProofs: (Array.isArray(db.depositProofs) ? db.depositProofs : []).map((dp) => {
      if (!stripHeavyImg || !dp) return dp;
      const c = Object.assign({}, dp);
      if (c.img) c.hasImg = true;
      delete c.img;
      return c;
    }),
    restructureReqs: Array.isArray(db.restructureReqs) ? db.restructureReqs : [],
    gatewayOrders: isAdminOnly && Array.isArray(db.gatewayOrders) ? db.gatewayOrders.filter((o) => o && o.status === 'AWAITING_ADMIN_BANK_CONFIRM').slice(0, 60) : [],
    gatewaySubmissions: isAdminOnly && Array.isArray(db.gatewaySubmissions) ? db.gatewaySubmissions.slice(0, 100) : [],
    guarantorHistory: (db.guarantorHistory && typeof db.guarantorHistory === 'object' && !Array.isArray(db.guarantorHistory)) ? db.guarantorHistory : {},
    pnotes: Array.isArray(db.pnotes) ? db.pnotes : [],
    announcements: Array.isArray(db.announcements) ? db.announcements : [],
    customFields: Array.isArray(db.customFields) ? db.customFields : [],
    fieldRequests: isAdminOnly && Array.isArray(db.fieldRequests) ? db.fieldRequests : [],
    adminNotices: isAdminOnly && Array.isArray(db.adminNotices) ? db.adminNotices : [],
    ipRequests: isAdminOnly && Array.isArray(db.ipRequests) ? db.ipRequests.filter((r) => r && r.status === 'pending') : [],
    applications: isAdminOnly ? dedupeApplications(Array.isArray(db.applications) ? db.applications : []) : [],
    agentRuns: isAdminOnly && Array.isArray(db.agentRuns) ? db.agentRuns : [],
    auditLogs: isAdminOnly && Array.isArray(db.auditLogs) ? db.auditLogs : [],
    mailLogs: isAdminOnly && Array.isArray(db.mailLogs) ? db.mailLogs : [],
    dpdpRequests: isAdminOnly && Array.isArray(db.dpdpRequests) ? db.dpdpRequests : [],
    lastMonthlyReportKey: db.lastMonthlyReportKey || '',
    lastEveningReportKey: db.lastEveningReportKey || '',
    firebaseWebConfig: getFirebaseWebConfig() || undefined,
    settings: redactSettings()
  };
}

function mergeMemberMediaBack(incoming, cloudDb) {
  const prevMemMap = new Map((cloudDb.members || []).filter(Boolean).map((m) => [m.id, m]));
  if (Array.isArray(incoming.members)) {
    incoming.members = incoming.members.map((m) => {
      if (!m || typeof m !== 'object') return m;
      const oldM = prevMemMap.get(m.id);
      const copy = Object.assign({}, m);
      if (!copy.pass && copy.hasPass !== false && oldM && oldM.pass) {
        copy.pass = oldM.pass;
      }
      if (!copy.dob && oldM && oldM.dob) copy.dob = oldM.dob;
      if (oldM && oldM.activated && !copy.activated) copy.activated = true;
      if (oldM && oldM.emailVerified && !copy.emailVerified) copy.emailVerified = true;
      if (oldM && oldM.activatedAt && !copy.activatedAt) copy.activatedAt = oldM.activatedAt;
      copy.hasPass = Boolean(copy.pass);
      copy.hasDob = Boolean(copy.dob);
      return copy;
    });
  }

  const prevProofs = new Map((cloudDb.proofs || []).filter(Boolean).map((p) => [p.id, p]));
  if (Array.isArray(incoming.proofs)) {
    incoming.proofs = incoming.proofs.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const prev = prevProofs.get(p.id);
      const copy = Object.assign({}, p);
      if (copy.img) copy.img = sanitizeImageData(copy.img);
      if (!copy.img && prev && prev.img) {
        copy.img = prev.img;
      } else if (!copy.img && prev && prev.hasImg) {
        copy.hasImg = true;
      }
      if (prev && Number(prev.updatedAt || 0) > Number(copy.updatedAt || 0)) {
        Object.assign(copy, prev, copy.img ? { img: copy.img } : (copy.hasImg ? { hasImg: true } : {}));
      }
      if (!copy.img && !copy.hasImg) delete copy.hasImg;
      return copy;
    });
  }

  const prevDepProofs = new Map((cloudDb.depositProofs || []).filter(Boolean).map((p) => [p.id, p]));
  if (Array.isArray(incoming.depositProofs)) {
    incoming.depositProofs = incoming.depositProofs.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const prev = prevDepProofs.get(p.id);
      const copy = Object.assign({}, p);
      if (copy.img) copy.img = sanitizeImageData(copy.img);
      if (!copy.img && prev && prev.img) copy.img = prev.img;
      else if (!copy.img && prev && prev.hasImg) copy.hasImg = true;
      if (!copy.img && !copy.hasImg) delete copy.hasImg;
      return copy;
    });
  }

  const prevReqs = new Map((cloudDb.reqs || []).filter(Boolean).map((r) => [r.id, r]));
  if (Array.isArray(incoming.reqs)) {
    incoming.reqs = incoming.reqs.map((r) => {
      if (!r || typeof r !== 'object') return r;
      const prev = prevReqs.get(r.id);
      const copy = Object.assign({}, r);
      if (copy.urgencyProofImg) copy.urgencyProofImg = sanitizeImageData(copy.urgencyProofImg);
      if (copy.urgencyProofImg2) copy.urgencyProofImg2 = sanitizeImageData(copy.urgencyProofImg2);
      if (!copy.urgencyProofImg && prev && prev.urgencyProofImg) copy.urgencyProofImg = prev.urgencyProofImg;
      else if (!copy.urgencyProofImg && prev && prev.hasUrgencyProof) copy.hasUrgencyProof = true;
      if (!copy.urgencyProofImg2 && prev && prev.urgencyProofImg2) copy.urgencyProofImg2 = prev.urgencyProofImg2;
      else if (!copy.urgencyProofImg2 && prev && prev.hasUrgencyProof2) copy.hasUrgencyProof2 = true;
      if (prev && prev.quarterKey && !copy.quarterKey) copy.quarterKey = prev.quarterKey;
      if (prev && prev.urgency && !copy.urgency) copy.urgency = prev.urgency;
      if (!copy.urgencyProofImg && !copy.hasUrgencyProof) delete copy.hasUrgencyProof;
      if (!copy.urgencyProofImg2 && !copy.hasUrgencyProof2) delete copy.hasUrgencyProof2;
      return copy;
    });
  }

  const prevKyc = (cloudDb.kyc && typeof cloudDb.kyc === 'object') ? cloudDb.kyc : {};
  if (!incoming.kyc || typeof incoming.kyc !== 'object') {
    if (Object.keys(prevKyc).length > 0) {
      incoming.kyc = Object.assign({}, prevKyc);
    }
  } else {
    const mergedKyc = Object.assign({}, prevKyc);
    for (const [mid, k] of Object.entries(incoming.kyc)) {
      if (!k || typeof k !== 'object') continue;
      const old = prevKyc[mid] || {};
      const copy = Object.assign({}, old, k);
      if (k.photo) copy.photo = sanitizeImageData(k.photo);
      if (k.aadharPhoto) copy.aadharPhoto = sanitizeImageData(k.aadharPhoto);
      if (k.xeroxPhoto) copy.xeroxPhoto = sanitizeImageData(k.xeroxPhoto);
      if (k.digSign) copy.digSign = sanitizeImageData(k.digSign);
      if (!copy.photo && old.photo) copy.photo = old.photo;
      else if (!copy.photo && old.hasPhoto) copy.hasPhoto = true;
      if (!copy.aadharPhoto && old.aadharPhoto) copy.aadharPhoto = old.aadharPhoto;
      else if (!copy.aadharPhoto && old.hasAadhar) copy.hasAadhar = true;
      if (!copy.xeroxPhoto && old.xeroxPhoto) copy.xeroxPhoto = old.xeroxPhoto;
      else if (!copy.xeroxPhoto && old.hasXerox) copy.hasXerox = true;
      if (!copy.digSign && old.digSign) copy.digSign = old.digSign;
      else if (!copy.digSign && old.hasSign) copy.hasSign = true;
      if (!copy.aadharPhoto && !copy.photo && !copy.hasAadhar) delete copy.hasAadhar;
      if (!copy.xeroxPhoto && !copy.hasXerox) delete copy.hasXerox;
      if (!copy.digSign && !copy.hasSign) delete copy.hasSign;
      mergedKyc[mid] = copy;
    }
    incoming.kyc = mergedKyc;
  }
}

function verifyCustomerWriteAuth(auth, cloudDb) {
  if (!auth || auth.role !== 'c') return null;
  if (auth.custToken) {
    const tokMember = verifyCustomerToken(auth.custToken, cloudDb);
    if (tokMember) return tokMember;
  }
  if (!auth.phone) return null;
  const phone = String(auth.phone).trim();
  if (cloudDb.blockedPhones && cloudDb.blockedPhones[phone]) return null;
  const target = (cloudDb.members || []).find((m) => m && m.phone === phone && !m.arch);
  if (!target || target.blocked) return null;
  if (!target.pass) return null;
  if (!verifyStoredPassword(auth.password || auth.oldPassword, auth.oldPassHash || auth.passHash, target.pass)) {
    return null;
  }
  if (target.secVer && auth.secVer && Number(auth.secVer) !== Number(target.secVer)) {
    return null;
  }
  return target;
}

function recordMemberGuarantor(cloudDb, member, rawG, actorLabel) {
  if (!cloudDb || !member || !rawG || typeof rawG !== 'object') return null;
  const gName = String(rawG.name || '').trim().slice(0, 80);
  if (!gName) return null;
  const rawPh = String(rawG.phone || '').trim().replace(/\D+/g, '').slice(-10);
  const gPhone = /^\d{10}$/.test(rawPh) ? rawPh : '';
  const now = Date.now();
  const nextG = {
    name: gName,
    relation: String(rawG.relation || 'Co-Borrower').trim().slice(0, 40),
    phone: gPhone,
    address: String(rawG.address || '').trim().slice(0, 200),
    idNo: String(rawG.idNo || '').trim().slice(0, 32),
    asset: String(rawG.asset || '').trim().slice(0, 120),
    updatedAt: now,
    updatedBy: String(actorLabel || 'Borrower').slice(0, 40)
  };
  member.guarantor = nextG;
  member.updatedAt = now;
  cloudDb.guarantorHistory = (cloudDb.guarantorHistory && typeof cloudDb.guarantorHistory === 'object' && !Array.isArray(cloudDb.guarantorHistory))
    ? cloudDb.guarantorHistory
    : {};
  const hist = Array.isArray(cloudDb.guarantorHistory[member.id]) ? cloudDb.guarantorHistory[member.id] : [];
  const last = hist.length ? hist[hist.length - 1] : null;
  const changed = !last
    || String(last.name || '') !== nextG.name
    || String(last.phone || '') !== nextG.phone
    || String(last.relation || '') !== nextG.relation
    || String(last.address || '') !== nextG.address
    || String(last.idNo || '') !== nextG.idNo
    || String(last.asset || '') !== nextG.asset;
  const activeLoan = (cloudDb.txns || []).filter((t) => t && t.mid === member.id && t.type === 'loan').slice(-1)[0] || null;
  if (changed) {
    hist.push(Object.assign({
      version: hist.length + 1,
      loanId: activeLoan ? String(activeLoan.id || '') : '',
      loanAmt: activeLoan ? Number(activeLoan.amt || 0) : 0,
      d: istDate(),
      ts: now
    }, nextG));
    cloudDb.guarantorHistory[member.id] = hist.slice(-25);
  }
  return { guarantor: nextG, history: cloudDb.guarantorHistory[member.id] || [] };
}

function applyScopedCustomerUpdate(cloudDb, member, incoming, callerIp) {
  const mid = member.id;
  const incMem = Array.isArray(incoming.members) ? incoming.members.find((m) => m && m.id === mid) : null;
  if (incMem) {
    if (incMem.consent && !member.consent) member.consent = incMem.consent;
    if (typeof incMem.deviceLock === 'boolean') member.deviceLock = incMem.deviceLock;
    if (Array.isArray(incMem.trustedDevices)) {
      member.trustedDevices = incMem.trustedDevices
        .filter((d) => typeof d === 'string' && d.trim().length > 0 && d.trim().length <= 40)
        .map((d) => d.trim())
        .slice(-5);
    }
    if (incMem.lastLogin && typeof incMem.lastLogin === 'object') {
      member.lastLogin = {
        ts: Number(incMem.lastLogin.ts) || Date.now(),
        ip: String(incMem.lastLogin.ip || callerIp || '').slice(0, 64),
        device: String(incMem.lastLogin.device || '').slice(0, 40)
      };
    }
    if (incMem.guarantor && typeof incMem.guarantor === 'object') {
      recordMemberGuarantor(cloudDb, member, incMem.guarantor, member.name || 'Borrower');
    }
  }
  if (incoming && incoming.guarantor && typeof incoming.guarantor === 'object') {
    recordMemberGuarantor(cloudDb, member, incoming.guarantor, member.name || 'Borrower');
  }

  if (Array.isArray(incoming.proofs)) {
    cloudDb.proofs = Array.isArray(cloudDb.proofs) ? cloudDb.proofs : [];
    const existingIds = new Set(cloudDb.proofs.map((p) => p && p.id));
    const usedUtrs = new Set([
      ...(cloudDb.txns || []).filter((t) => t && t.utr).map((t) => String(t.utr)),
      ...cloudDb.proofs.filter((p) => p && p.status !== 'rejected' && p.utr).map((p) => String(p.utr))
    ]);
    for (const p of incoming.proofs) {
      if (p && p.mid === mid && p.id && !existingIds.has(p.id)) {
        const amtNum = Number(p.amt);
        const utrStr = String(p.utr || '').trim();
        const imgClean = sanitizeImageData(p.img);
        if (!isValidPositiveRupees(amtNum, 5000000)) continue;
        if (!/^\d{12}$/.test(utrStr) || usedUtrs.has(utrStr)) continue;
        if (!imgClean) continue;
        const cleanProof = Object.assign({}, p, {
          amt: amtNum,
          utr: utrStr,
          status: 'pending',
          img: imgClean,
          ts: Number(p.ts || Date.now()),
          updatedAt: Date.now()
        });
        delete cleanProof.hasImg;
        cloudDb.proofs.push(cleanProof);
        existingIds.add(p.id);
        usedUtrs.add(utrStr);
        appendAuditLog(cloudDb, { actor: member.name || mid, ip: callerIp, action: 'proof_submit', targetId: p.id, details: `UPI Rs.${amtNum} UTR ${utrStr}` });
      }
    }
  }

  if (incoming.kyc && incoming.kyc[mid] && typeof incoming.kyc[mid] === 'object') {
    cloudDb.kyc = cloudDb.kyc && typeof cloudDb.kyc === 'object' ? cloudDb.kyc : {};
    const curK = cloudDb.kyc[mid] || {};
    if (!(curK.locked && !curK.redo)) {
      const incK = incoming.kyc[mid];
      const nextK = Object.assign({}, curK);
      const hashDigest = (val) => val ? crypto.createHash('sha256').update(String(val)).digest('hex') : '';
      if (typeof incK.addr === 'string' && incK.addr.trim()) nextK.addr = incK.addr.trim().slice(0, 240);
      if (typeof incK.aadhaar === 'string') {
        const aad = incK.aadhaar.replace(/\D+/g, '').slice(-4);
        if (/^\d{4}$/.test(aad)) nextK.aadhaar = aad;
      }
      if (typeof incK.aadhaarHash === 'string' && /^[a-f0-9]{64}$/i.test(incK.aadhaarHash.trim())) {
        nextK.aadhaarHash = incK.aadhaarHash.trim().toLowerCase();
      }
      if (typeof incK.aadhaarVerhoeffOk === 'boolean') nextK.aadhaarVerhoeffOk = incK.aadhaarVerhoeffOk;
      if (incK.photo) { const s = sanitizeImageData(incK.photo); if (s) nextK.photo = s; }
      if (incK.aadharPhoto) { const s = sanitizeImageData(incK.aadharPhoto); if (s) nextK.aadharPhoto = s; }
      if (incK.xeroxPhoto) { const s = sanitizeImageData(incK.xeroxPhoto); if (s) nextK.xeroxPhoto = s; }
      if (incK.digSign) { const s = sanitizeImageData(incK.digSign); if (s) nextK.digSign = s; }

      const aadImgHash = nextK.aadharPhoto ? hashDigest(nextK.aadharPhoto) : (curK.aadharImgHash || '');
      const xrxImgHash = nextK.xeroxPhoto ? hashDigest(nextK.xeroxPhoto) : (curK.xeroxImgHash || '');
      const sigImgHash = nextK.digSign ? hashDigest(nextK.digSign) : (curK.signImgHash || '');

      if (aadImgHash && xrxImgHash && aadImgHash === xrxImgHash) {
        cloudDb.__kycValidationError = 'Aadhaar photo and Signed Xerox copy cannot be the same image. Upload two distinct documents.';
        return cloudDb;
      }
      for (const [otherMid, otherK] of Object.entries(cloudDb.kyc)) {
        if (!otherK || otherMid === mid) continue;
        const otherActive = (cloudDb.members || []).some((m) => m && m.id === otherMid && !m.arch);
        if (!otherActive) continue;
        if (nextK.aadhaarHash && otherK.aadhaarHash && otherK.aadhaarHash === nextK.aadhaarHash) {
          cloudDb.__kycValidationError = 'Duplicate Aadhaar detected: this Aadhaar is already registered on another borrower account.';
          return cloudDb;
        }
        if (aadImgHash && otherK.aadharImgHash && otherK.aadharImgHash === aadImgHash) {
          cloudDb.__kycValidationError = 'Duplicate Aadhaar photo: already uploaded on another borrower account.';
          return cloudDb;
        }
        if (xrxImgHash && otherK.xeroxImgHash && otherK.xeroxImgHash === xrxImgHash) {
          cloudDb.__kycValidationError = 'Duplicate Signed Xerox photo: already uploaded on another borrower account.';
          return cloudDb;
        }
      }

      if (incK.consent && !curK.consent) nextK.consent = Number(incK.consent) || Date.now();
      nextK.status = (curK.status === 'verified' && !curK.redo) ? 'verified' : 'submitted';
      nextK.locked = true;
      nextK.redo = false;
      nextK.signRequested = false;
      nextK.redoReason = '';
      if (aadImgHash) nextK.aadharImgHash = aadImgHash;
      if (xrxImgHash) nextK.xeroxImgHash = xrxImgHash;
      if (sigImgHash) nextK.signImgHash = sigImgHash;
      cloudDb.kycHistory = cloudDb.kycHistory && typeof cloudDb.kycHistory === 'object' ? cloudDb.kycHistory : {};
      const histArr = Array.isArray(cloudDb.kycHistory[mid]) ? cloudDb.kycHistory[mid] : [];
      const nextVer = histArr.length + 1;
      nextK.version = nextVer;
      nextK.submittedAt = Date.now();
      nextK.docIntegrityDigest = hashDigest([mid, nextK.aadhaar || '', nextK.aadhaarHash || '', aadImgHash, xrxImgHash, sigImgHash, nextVer].join('|')).slice(0, 20).toUpperCase();
      cloudDb.kyc[mid] = nextK;
      histArr.unshift({
        version: nextVer,
        ts: Date.now(),
        by: member.name || mid,
        action: 'uploaded',
        status: nextK.status,
        addr: nextK.addr || '',
        aadhaar: nextK.aadhaar || '',
        aadhaarHash: nextK.aadhaarHash || '',
        aadhaarVerhoeffOk: Boolean(nextK.aadhaarVerhoeffOk),
        docIntegrityDigest: nextK.docIntegrityDigest,
        hasPhoto: Boolean(nextK.photo),
        hasAadhar: Boolean(nextK.aadharPhoto),
        hasXerox: Boolean(nextK.xeroxPhoto),
        hasSign: Boolean(nextK.digSign),
        photo: nextK.photo || '',
        aadharPhoto: nextK.aadharPhoto || '',
        xeroxPhoto: nextK.xeroxPhoto || '',
        digSign: nextK.digSign || ''
      });
      cloudDb.kycHistory[mid] = histArr.slice(0, 6);
    }
  }

  const appendOwnNew = (key, defaultStatus) => {
    if (!Array.isArray(incoming[key])) return;
    cloudDb[key] = Array.isArray(cloudDb[key]) ? cloudDb[key] : [];
    const seen = new Set(cloudDb[key].map((x) => x && x.id));
    for (const item of incoming[key]) {
      if (item && item.mid === mid && item.id && !seen.has(item.id)) {
        if (key === 'reqs') {
          if (!isValidPositiveRupees(item.amt, 500000)) {
            continue;
          }
          if (item.isUrgent || item.kind === 'urgency') {
            const curQ = getIstQuarterInfo(istDate());
            const usedThisQuarter = cloudDb.reqs.some((r) => (
              r && r.mid === mid && (r.isUrgent || r.kind === 'urgency') &&
              r.quarterKey === curQ.key && r.status !== 'rejected'
            ));
            if (usedThisQuarter) {
              continue;
            }
            const uCheck = sanitizeUrgencyLoanFields(item, sanitizeImageData, curQ.ymd);
            if (!uCheck.ok) {
              continue;
            }
            const uTenure = Math.max(4, Math.min(52, Math.round(Number(item.tenure || 10) || 10)));
            const uMetrics = calculateLoanMetricsPaise(Number(item.amt), uTenure);
            const cleanReq = {
              id: String(item.id).slice(0, 40),
              mid,
              amt: Number(item.amt),
              repay: uMetrics.repayRs,
              inst: uMetrics.instRs,
              tenure: uTenure,
              by: 'Borrower (Urgent)',
              status: defaultStatus || 'pending',
              d: curQ.ymd,
              ts: Number(item.ts) || Date.now(),
              isUrgent: true,
              kind: 'urgency',
              priority: 'urgent',
              quarterKey: uCheck.qInfo.key,
              quarterLabel: uCheck.qInfo.label,
              urgency: Object.assign({}, uCheck.urgency, { callerIp: String(callerIp || '').slice(0, 64) }),
              urgencyProofImg: uCheck.urgencyProofImg,
              urgencyProofImg2: uCheck.urgencyProofImg2
            };
            cloudDb.reqs.push(cleanReq);
            seen.add(item.id);
            appendAuditLog(cloudDb, {
              actor: member.name || mid,
              ip: callerIp,
              action: 'urgency_loan_submit',
              targetId: cleanReq.id,
              details: `${uCheck.qInfo.key} cat=${uCheck.urgency.category} amt=${cleanReq.amt} ref=${uCheck.urgency.docRef}`
            });
            continue;
          }
          const bal = computeBorrowerBalancesPaise(cloudDb, mid);
          const hasPending = cloudDb.reqs.some((r) => r && r.mid === mid && (r.status === 'pending' || r.status === 'waiting'));
          if (bal.dueRs > 0 || hasPending) {
            continue;
          }
          const weeks = Math.max(4, Math.min(104, Math.round(Number(item.tenure || item.weeks || 20) || 20)));
          const metrics = calculateLoanMetricsPaise(Number(item.amt), weeks);
          const cleanGuarantor = (item.guarantor && typeof item.guarantor === 'object' && String(item.guarantor.name || '').trim())
            ? {
                name: String(item.guarantor.name || '').trim().slice(0, 80),
                relation: String(item.guarantor.relation || 'Guarantor').trim().slice(0, 40),
                phone: /^\d{10}$/.test(String(item.guarantor.phone || '').trim()) ? String(item.guarantor.phone).trim() : '',
                address: String(item.guarantor.address || '').trim().slice(0, 200),
                asset: String(item.guarantor.asset || '').trim().slice(0, 120)
              }
            : (member.guarantor && member.guarantor.name ? member.guarantor : null);
          cloudDb.reqs.push({
            id: String(item.id).slice(0, 40),
            mid,
            amt: Number(item.amt),
            repay: Number(item.repay) > 0 && Number(item.repay) >= Number(item.amt) ? Number(item.repay) : metrics.repayRs,
            inst: Number(item.inst) > 0 ? Number(item.inst) : metrics.instRs,
            tenure: weeks,
            tierName: item.tierName ? String(item.tierName).slice(0, 30) : undefined,
            guarantor: cleanGuarantor || undefined,
            by: 'Borrower',
            status: 'pending',
            d: istDate(),
            ts: Date.now()
          });
          seen.add(item.id);
          continue;
        }
        if (key === 'bugs') {
          const cleanText = String(item.text || '').trim().slice(0, 500);
          if (!cleanText) continue;
          cloudDb.bugs.push({
            id: String(item.id).slice(0, 40),
            mid,
            text: cleanText,
            status: 'open',
            reply: '',
            ts: Date.now()
          });
          seen.add(item.id);
        }
      }
    }
  };
  appendOwnNew('reqs', 'pending');
  appendOwnNew('bugs', 'open');

  if (incoming.chats && Array.isArray(incoming.chats[mid])) {
    cloudDb.chats = cloudDb.chats && typeof cloudDb.chats === 'object' ? cloudDb.chats : {};
    const curChat = Array.isArray(cloudDb.chats[mid]) ? cloudDb.chats[mid] : [];
    const curKeys = new Set(curChat.filter(Boolean).map((c) => `${Number(c.ts) || 0}|${String(c.t || '')}`));
    const appended = [];
    for (const c of incoming.chats[mid].slice(-30)) {
      if (!c || typeof c !== 'object') continue;
      const txt = String(c.t || '').trim().slice(0, 500);
      if (!txt) continue;
      const ts = Number(c.ts) || Date.now();
      const key = `${ts}|${txt}`;
      if (!curKeys.has(key)) {
        curKeys.add(key);
        appended.push({ f: 'm', t: txt, ts, seenByAdmin: false });
      }
    }
    if (appended.length) {
      cloudDb.chats[mid] = curChat.concat(appended).slice(-120);
    }
  }

  if (Array.isArray(incoming.notifs) && Array.isArray(cloudDb.notifs)) {
    const readIds = new Set(incoming.notifs.filter((n) => n && n.mid === mid && n.read).map((n) => n.id));
    cloudDb.notifs.forEach((n) => {
      if (n && n.mid === mid && readIds.has(n.id)) n.read = true;
    });
  }

  return cloudDb;
}

module.exports = async (req, res) => {
  if (req && req.query && req.query.subroute === 'portal-link') {
    return portalLinkHandler(req, res);
  }
  setApiHeaders(res, 'GET, POST, OPTIONS', req);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    const trace = startRequestTrace('/api/db:GET', req, res);
    const q = req.query || {};
    if (q.blockedPath === '1') {
      return res.status(404).json({ ok: false, error: 'Not found' });
    }
    const db = await trace.traceSpan('db_load', () => loadDb(q.fresh === '1' ? { fresh: true } : undefined));
    const h = req.headers || {};
    const explicitCustHdr = Boolean(h['x-cust-token'] || q.role === 'c');
    const explicitStaffHdr = Boolean(h['x-staff-token'] || h.authorization || h.Authorization);
    const staffSess = (explicitCustHdr && !explicitStaffHdr) ? { ok: false } : getStaffSession(req, null, db);
    const isAdmin = Boolean(staffSess.ok);
    const tokStr = extractCustomerTokenFromReq(req);
    const custMember = !isAdmin && tokStr ? verifyCustomerToken(tokStr, db) : null;
    const lite = q.lite === '1';

    if (q.verifyCert) {
      const cid = String(q.verifyCert || '').trim();
      const dep = (db.deposits || []).find((d) => d && (d.certNo === cid || d.id === cid || String(d.certNo || '').toUpperCase() === cid.toUpperCase()));
      if (!dep) return res.status(404).json({ ok: false, error: 'Deposit certificate not found' });
      const dm = (db.members || []).find((x) => x && x.id === dep.mid);
      const dv = dm && Array.isArray(db.villages) ? db.villages.find((vx) => vx && vx.id === dm.vid) : null;
      const dKyc = dm && db.kyc ? db.kyc[dm.id] : null;
      const depProofs = (Array.isArray(db.depositProofs) ? db.depositProofs : []).filter((p) => p && (p.depositId === dep.id || p.certNo === dep.certNo));
      const verifiedProofs = depProofs.filter((p) => p.status === 'verified');
      const met = computeDepositMetrics(dep, istDate());
      const effectiveStatus = (met && met.effectiveStatus) || dep.status || 'pending_proof';
      const isVerifiedCert = ['active', 'matured', 'closed_matured', 'closed_early'].includes(effectiveStatus);
      res.setHeader('Cache-Control', 'no-store');
      trace.finish({ status: 200 });
      return res.status(200).json({
        ok: true,
        docType: 'deposit',
        verified: isVerifiedCert,
        certIssued: isVerifiedCert && dep.certIssued !== false,
        certNo: dep.certNo,
        type: dep.type,
        planCode: dep.planCode,
        maskedName: maskPublicName(dm && dm.name),
        village: dv ? dv.name : '',
        principal: Number(dep.principal || 0),
        installmentAmt: Number(dep.installmentAmt || 0),
        totalDeposited: Number(dep.totalDeposited || 0),
        ratePa: Number(dep.ratePa || 0),
        bankCompareRatePa: Number(dep.bankCompareRatePa || 0),
        startDate: dep.startDate || '',
        maturityDate: dep.maturityDate || '',
        expectedMaturityAmt: Number(dep.expectedMaturityAmt || 0),
        accruedInterestNow: met ? met.accruedInterestNow : 0,
        currentValueRs: met ? met.currentValueRs : Number(dep.totalDeposited || 0),
        status: effectiveStatus,
        closedDate: dep.closedDate || '',
        penaltyCharged: Number(dep.penaltyCharged || 0),
        finalPayout: Number(dep.finalPayout || 0),
        payoutStatus: dep.payoutStatus || '',
        verifiedReceiptsCount: verifiedProofs.length,
        lastReceiptDate: verifiedProofs.length ? (verifiedProofs[verifiedProofs.length - 1].d || '') : '',
        kycVerified: Boolean(dKyc && dKyc.status === 'verified'),
        syncedAt: Date.now()
      });
    }

    if (q.verifyReceipt) {
      const rid = String(q.verifyReceipt || '').trim();
      const rcpt = (db.rcpts || []).find((r) => r && (r.id === rid || String(r.id || '').toUpperCase() === rid.toUpperCase()));
      if (!rcpt) return res.status(404).json({ ok: false, error: 'Receipt not found' });
      const m = (db.members || []).find((x) => x && x.id === rcpt.mid);
      const v = m && Array.isArray(db.villages) ? db.villages.find((vx) => vx && vx.id === m.vid) : null;
      const liveBal = m ? computeBorrowerBalancesPaise(db, m.id) : null;
      res.setHeader('Cache-Control', 'no-store');
      trace.finish({ status: 200 });
      return res.status(200).json({
        ok: true,
        docType: 'receipt',
        id: rcpt.id,
        maskedName: maskPublicName(m && m.name),
        village: v ? v.name : '',
        amt: Number(rcpt.amt || 0),
        mode: rcpt.mode || 'cash',
        utr: rcpt.utr ? String(rcpt.utr) : '',
        by: rcpt.by || 'Field Collector',
        d: rcpt.d || '',
        ts: Number(rcpt.ts || 0),
        balAtReceipt: Number(rcpt.bal || 0),
        liveCurrentDue: liveBal ? Number(liveBal.dueRs || 0) : 0,
        loanStatus: liveBal ? (liveBal.dueRs <= 0 ? 'CLEARED ✓' : 'ACTIVE') : 'RECORDED',
        verified: true,
        syncedAt: Date.now()
      });
    }

    if (q.verifyDoc) {
      const rawSpec = String(q.verifyDoc || '').trim();
      const sepIdx = rawSpec.indexOf(':');
      const docType = sepIdx >= 0 ? rawSpec.slice(0, sepIdx).trim().toLowerCase() : 'passbook';
      const refRaw = (sepIdx >= 0 ? rawSpec.slice(sepIdx + 1) : rawSpec).trim();
      if (!refRaw) return res.status(400).json({ ok: false, error: 'Document reference required' });
      res.setHeader('Cache-Control', 'no-store');

      const findMemberByRef = (idOrNoc) => {
        const cleaned = String(idOrNoc || '').trim();
        let targetMid = cleaned;
        const nocM = /^NOC-([A-Za-z0-9_-]+)-\d{8}$/i.exec(cleaned);
        if (nocM) targetMid = nocM[1];
        else if (/^MID-/i.test(cleaned)) targetMid = cleaned.slice(4);
        const low = targetMid.toLowerCase();
        return (db.members || []).find((x) => x && !x.arch && String(x.id || '').toLowerCase() === low) || null;
      };

      const buildKycSummaryPublic = (m) => {
        const k = (db.kyc && db.kyc[m.id]) || {};
        const kHist = (db.kycHistory && Array.isArray(db.kycHistory[m.id])) ? db.kycHistory[m.id] : [];
        const aad = String(k.aadhaar || k.aadhar || '').replace(/\D+/g, '').slice(-4);
        const guarantor = (m.guarantor && typeof m.guarantor === 'object' && m.guarantor.name) ? m.guarantor : null;
        return {
          kycStatus: k.status === 'verified' ? 'VERIFIED & LOCKED ✓' : (k.status ? String(k.status).toUpperCase() : 'PENDING'),
          kycVerified: k.status === 'verified',
          kycVersion: Number(k.version || kHist.length || 0),
          aadhaarLast4: aad ? ('XXXX-XXXX-' + aad) : '',
          aadhaarChecksumVerified: Boolean(k.aadhaarVerhoeffOk || k.status === 'verified'),
          docIntegrityDigest: String(k.docIntegrityDigest || '').slice(0, 20),
          hasAddr: Boolean(k.addr),
          hasPhoto: Boolean(k.photo || k.hasPhoto),
          hasAadhar: Boolean(k.aadharPhoto || k.hasAadhar),
          hasXerox: Boolean(k.xeroxPhoto || k.hasXerox),
          hasSign: Boolean(k.digSign || k.hasSign),
          kycDate: k.verifiedAt ? istDate(new Date(k.verifiedAt)) : (k.submittedAt ? istDate(new Date(k.submittedAt)) : ''),
          guarantorLinked: Boolean(guarantor),
          guarantorNameMasked: guarantor ? maskPublicName(guarantor.name) : ''
        };
      };

      const maskPhoneSafe = (ph) => {
        const s = String(ph || '').replace(/\D+/g, '');
        return s.length === 10 ? `${s.slice(0, 2)}******${s.slice(-2)}` : '';
      };

      if (docType === 'passbook' || docType === 'agr' || docType === 'noc' || docType === 'trust' || docType === 'kyc') {
        const m = findMemberByRef(refRaw);
        if (!m) return res.status(404).json({ ok: false, error: 'Document holder not found in Gangaya Finance ledger' });
        const v = Array.isArray(db.villages) ? db.villages.find((vx) => vx && vx.id === m.vid) : null;
        const bal = computeBorrowerBalancesPaise(db, m.id);
        const txList = (db.txns || []).filter((t) => t && t.mid === m.id).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
        const loanCount = txList.filter((t) => t.type === 'loan').length;
        const payList = txList.filter((t) => t.type === 'pay');
        let runBal = 0;
        const recentTxns = txList.map((t) => {
          if (t.type === 'loan') runBal += Number(t.repay || t.amt || 0);
          else runBal = Math.max(0, runBal - Number(t.amt || 0));
          return {
            d: t.d || '',
            type: t.type === 'loan' ? 'loan' : 'pay',
            mode: t.type === 'loan' ? (t.by || 'Disbursement') : (t.mode === 'upi' ? 'UPI' : 'Cash'),
            amt: Number(t.amt || 0),
            runningBal: runBal
          };
        }).slice(-8).reverse();
        const kycSummary = buildKycSummaryPublic(m);
        const rrList = (db.restructureReqs || []).filter((r) => r && r.mid === m.id);
        const latestRr = rrList.length ? rrList[0] : null;
        const score = Math.min(900, 580 + Math.min(200, payList.length * 10) + (kycSummary.kycVerified ? 60 : 0) + (bal.dueRs <= 0 && loanCount > 0 ? 60 : 0));
        const tier = score >= 820 ? 'Platinum' : score >= 740 ? 'Gold' : score >= 650 ? 'Silver' : 'Starter';
        const limit = tier === 'Platinum' ? 50000 : tier === 'Gold' ? 30000 : tier === 'Silver' ? 18000 : 10000;

        trace.finish({ status: 200 });
        return res.status(200).json(Object.assign({
          ok: true,
          docType,
          refId: refRaw.toUpperCase(),
          khataId: m.id.toUpperCase(),
          maskedName: maskPublicName(m.name),
          maskedPhone: maskPhoneSafe(m.phone),
          village: v ? v.name : '',
          collectionDay: v ? (v.day || '') : '',
          principal: bal.activePrincipalRs,
          repayable: bal.activeRepayableRs,
          allPrincipal: bal.allPrincipalRs,
          allRepayable: bal.allRepayableRs,
          totalPaid: bal.totalPaidRs,
          currentDue: bal.dueRs,
          weeklyInst: bal.activeInstRs,
          remWeeks: bal.remWeeks,
          dueEndDate: bal.dueEndDate || '',
          holidayUntilDate: bal.holidayUntilDate || '',
          restructured: Boolean(bal.restructuredAt || (latestRr && latestRr.status === 'approved')),
          loanStatus: bal.dueRs <= 0 ? (loanCount > 0 ? 'CLEARED / NO DUES ✓' : 'NO ACTIVE LOAN') : 'ACTIVE',
          isZeroDue: bal.dueRs <= 0,
          txnsCount: txList.length,
          paysCount: payList.length,
          loansCount: loanCount,
          trustScore: score,
          trustTier: tier,
          trustLimit: limit,
          recentTxns: docType === 'passbook' ? recentTxns : recentTxns.slice(0, 3),
          syncedAt: Date.now()
        }, kycSummary));
      }

      if (docType === 'pay') {
        const cleanRef = refRaw.trim();
        const rcpt = (db.rcpts || []).find((r) => r && (String(r.id || '').toUpperCase() === cleanRef.toUpperCase() || String(r.orderId || '').toUpperCase() === cleanRef.toUpperCase()));
        const gwList = [...(Array.isArray(db.gatewayOrders) ? db.gatewayOrders : []), ...(Array.isArray(db.pgwOrders) ? db.pgwOrders : [])];
        const ord = gwList.find((o) => o && (String(o.orderId || '').toUpperCase() === cleanRef.toUpperCase() || String(o.submissionReceiptNo || '').toUpperCase() === cleanRef.toUpperCase() || String(o.receiptId || '').toUpperCase() === cleanRef.toUpperCase()));
        if (!rcpt && !ord) return res.status(404).json({ ok: false, error: 'Gateway payment receipt not found' });
        const mid = (rcpt && rcpt.mid) || (ord && ord.mid);
        const m = mid ? (db.members || []).find((x) => x && x.id === mid) : null;
        const v = m && Array.isArray(db.villages) ? db.villages.find((vx) => vx && vx.id === m.vid) : null;
        const liveBal = m ? computeBorrowerBalancesPaise(db, m.id) : null;
        trace.finish({ status: 200 });
        return res.status(200).json({
          ok: true,
          docType: 'pay',
          refId: (ord && (ord.submissionReceiptNo || ord.orderId)) || (rcpt && rcpt.id) || cleanRef,
          orderId: (ord && ord.orderId) || (rcpt && rcpt.orderId) || '',
          receiptId: (rcpt && rcpt.id) || (ord && ord.receiptId) || '',
          maskedName: maskPublicName(m && m.name),
          village: v ? v.name : '',
          amt: Number((rcpt && rcpt.amt) || (ord && ord.amt) || 0),
          mode: 'UPI',
          gatewayApp: (ord && ord.gatewayApp) || 'GangayaPay UPI',
          utr: (rcpt && rcpt.utr) || (ord && ord.utr) || '',
          d: (rcpt && rcpt.d) || (ord && ord.d) || '',
          status: rcpt ? 'CREDITED TO LIVE LEDGER ✓' : String((ord && ord.status) || 'PENDING').toUpperCase(),
          liveCurrentDue: liveBal ? Number(liveBal.dueRs || 0) : 0,
          syncedAt: Date.now()
        });
      }

      if (docType === 'pnote') {
        const cleanRef = refRaw.trim();
        const pn = (db.pnotes || []).find((x) => x && (x.id === cleanRef || String(x.noteNo || '').toUpperCase() === cleanRef.toUpperCase()));
        const m = pn && pn.mid ? (db.members || []).find((x) => x && x.id === pn.mid) : (/^MID-/i.test(cleanRef) ? findMemberByRef(cleanRef) : null);
        if (!pn && !m) return res.status(404).json({ ok: false, error: 'Promissory note / agreement record not found in cloud registry' });
        const bal = m ? computeBorrowerBalancesPaise(db, m.id) : null;
        const kycSummary = m ? buildKycSummaryPublic(m) : {};
        trace.finish({ status: 200 });
        return res.status(200).json(Object.assign({
          ok: true,
          docType: 'pnote',
          subType: (pn && pn.docType) || 'pnote',
          refId: (pn && (pn.noteNo || pn.id)) || cleanRef,
          noteStatus: pn ? String(pn.status || 'approved').toUpperCase() : 'DRAFT / MEMBER LINKED',
          date: (pn && pn.date) || istDate(),
          place: (pn && pn.place) || '',
          amt: Number((pn && pn.amt) || (bal && bal.activePrincipalRs) || 0),
          repay: Number((pn && pn.repay) || (bal && bal.activeRepayableRs) || 0),
          inst: Number((pn && pn.inst) || (bal && bal.activeInstRs) || 0),
          weeks: Number((pn && pn.weeks) || 0),
          termType: (pn && pn.termType) || 'weekly',
          maskedName: m ? maskPublicName(m.name) : maskPublicName(pn && pn.bName),
          liveCurrentDue: bal ? Number(bal.dueRs || 0) : null,
          liveTotalPaid: bal ? Number(bal.totalPaidRs || 0) : null,
          liveLoanStatus: bal ? (bal.dueRs <= 0 ? 'CLEARED ✓' : 'ACTIVE') : '',
          syncedAt: Date.now()
        }, kycSummary));
      }

      if (docType === 'report') {
        const monthPrefix = /^\d{4}-\d{2}/.test(refRaw) ? refRaw.slice(0, 7) : istDate().slice(0, 7);
        const activeMems = (db.members || []).filter((x) => x && !x.arch);
        let monthPayRs = 0;
        let monthLoanRs = 0;
        let portfolioDueRs = 0;
        for (const x of activeMems) {
          const b = computeBorrowerBalancesPaise(db, x.id);
          portfolioDueRs += Number(b.dueRs || 0);
        }
        for (const t of (db.txns || [])) {
          if (!t || !String(t.d || '').startsWith(monthPrefix)) continue;
          if (t.type === 'pay') monthPayRs += Number(t.amt || 0);
          else if (t.type === 'loan') monthLoanRs += Number(t.amt || 0);
        }
        const activeFdTotal = (db.deposits || []).filter((d) => d && ['active', 'matured'].includes(d.status)).reduce((s, d) => s + Number(d.totalDeposited || 0), 0);
        trace.finish({ status: 200 });
        return res.status(200).json({
          ok: true,
          docType: 'report',
          monthKey: monthPrefix,
          villagesCount: Array.isArray(db.villages) ? db.villages.length : 0,
          activeBorrowers: activeMems.length,
          monthCollectionsTotal: monthPayRs,
          monthDisbursedTotal: monthLoanRs,
          activePortfolioDue: portfolioDueRs,
          activeFdTotal,
          syncedAt: Date.now()
        });
      }

      return res.status(400).json({ ok: false, error: 'Unsupported document type' });
    }

    if (q.media === 'proof' && q.id) {
      const pf = (db.proofs || []).find((x) => x && x.id === String(q.id));
      if (!pf) return res.status(404).json({ ok: false, error: 'Proof not found' });
      const isOwnerCustomer = Boolean(custMember && custMember.id === pf.mid);
      if (!isAdmin && !isOwnerCustomer) {
        return res.status(403).json({ ok: false, error: 'Authentication required to view proof media' });
      }
      let imgRaw = pf.img;
      if (!imgRaw && pf.hasImg) {
        const blob = await loadMediaBlob('m_pf_' + pf.id);
        if (blob && blob.img) imgRaw = blob.img;
      }
      trace.finish({ status: 200 });
      return res.status(200).json({ ok: true, id: pf.id, img: sanitizeImageData(imgRaw) });
    }

    if (q.media === 'urgency' && q.id) {
      const rq = (db.reqs || []).find((x) => x && x.id === String(q.id));
      if (!rq) return res.status(404).json({ ok: false, error: 'Urgency loan request not found' });
      const isOwnerCustomer = Boolean(custMember && custMember.id === rq.mid);
      if (!isAdmin && !isOwnerCustomer) {
        return res.status(403).json({ ok: false, error: 'Authentication required to view urgency proof media' });
      }
      let p1 = rq.urgencyProofImg, p2 = rq.urgencyProofImg2;
      if ((!p1 && rq.hasUrgencyProof) || (!p2 && rq.hasUrgencyProof2)) {
        const blob = await loadMediaBlob('m_urg_' + rq.id);
        if (blob) { if (!p1) p1 = blob.proofImg; if (!p2) p2 = blob.proofImg2; }
      }
      trace.finish({ status: 200 });
      return res.status(200).json({
        ok: true,
        id: rq.id,
        proofImg: sanitizeImageData(p1),
        proofImg2: sanitizeImageData(p2),
        urgency: rq.urgency || null,
        quarterKey: rq.quarterKey || ''
      });
    }

    const demoSandbox = (!isAdmin && custMember && isDemoMember(custMember)) ? await loadDemoSandbox(db) : null;

    if (q.media === 'dep_proof' && q.id) {
      if (demoSandbox) {
        const ddp = (demoSandbox.depositProofs || []).find((x) => x && x.id === String(q.id));
        if (!ddp) return res.status(404).json({ ok: false, error: 'Deposit proof not found' });
        trace.finish({ status: 200 });
        return res.status(200).json({ ok: true, id: ddp.id, img: sanitizeImageData(ddp.img) });
      }
      const dpf = (db.depositProofs || []).find((x) => x && x.id === String(q.id));
      if (!dpf) return res.status(404).json({ ok: false, error: 'Deposit proof not found' });
      const isOwnerCustomer = Boolean(custMember && custMember.id === dpf.mid);
      if (!isAdmin && !isOwnerCustomer) {
        return res.status(403).json({ ok: false, error: 'Authentication required to view deposit proof media' });
      }
      let dImg = dpf.img;
      if (!dImg && dpf.hasImg) {
        const blob = await loadMediaBlob('m_dpf_' + dpf.id);
        if (blob && blob.img) dImg = blob.img;
      }
      trace.finish({ status: 200 });
      return res.status(200).json({ ok: true, id: dpf.id, img: sanitizeImageData(dImg) });
    }

    if (q.media === 'kyc' && q.mid) {
      if (String(q.mid) === DEMO_MID && demoSandbox) {
        const dk = demoSandbox.kyc && demoSandbox.kyc[DEMO_MID];
        if (!dk) return res.status(404).json({ ok: false, error: 'Demo KYC not found' });
        trace.finish({ status: 200 });
        return res.status(200).json({ ok: true, mid: DEMO_MID, kyc: dk, history: (demoSandbox.kycHistory && demoSandbox.kycHistory[DEMO_MID]) || [] });
      }
      const targetMid = String(q.mid);
      const isOwnerCustomer = Boolean(custMember && custMember.id === targetMid);
      if (!isAdmin && !isOwnerCustomer) {
        return res.status(403).json({ ok: false, error: 'Authentication required to view KYC media' });
      }
      const k = db.kyc && db.kyc[targetMid];
      const memberRec = (db.members || []).find((m) => m && m.id === targetMid);
      let fullKyc = k ? Object.assign({}, k) : null;
      if (!fullKyc || (!fullKyc.photo && fullKyc.hasPhoto) || (!fullKyc.aadharPhoto && fullKyc.hasAadhar) || (!fullKyc.xeroxPhoto && fullKyc.hasXerox) || (!fullKyc.digSign && fullKyc.hasSign)) {
        const blob = await loadMediaBlob('m_kyc_' + targetMid);
        if (blob) {
          if (!fullKyc) {
            fullKyc = {
              addr: (memberRec && memberRec.address) || '',
              aadhaar: (memberRec && memberRec.aadhaarLast4) || '',
              status: 'verified',
              locked: true,
              redo: false,
              hasPhoto: Boolean(blob.photo),
              hasAadhar: Boolean(blob.aadharPhoto || blob.photo),
              hasXerox: Boolean(blob.xeroxPhoto),
              hasSign: Boolean(blob.digSign)
            };
          }
          if (!fullKyc.photo && blob.photo) fullKyc.photo = blob.photo;
          if (!fullKyc.aadharPhoto && blob.aadharPhoto) fullKyc.aadharPhoto = blob.aadharPhoto;
          if (!fullKyc.xeroxPhoto && blob.xeroxPhoto) fullKyc.xeroxPhoto = blob.xeroxPhoto;
          if (!fullKyc.digSign && blob.digSign) fullKyc.digSign = blob.digSign;
        }
      }
      if (!fullKyc) return res.status(404).json({ ok: false, error: 'KYC not found' });
      trace.finish({ status: 200 });
      return res.status(200).json({ ok: true, mid: targetMid, kyc: fullKyc, history: (db.kycHistory && db.kycHistory[targetMid]) || [] });
    }

    const scopeTag = isAdmin ? (staffSess.role === 'a' ? 'a' : 'f') : (custMember ? ('c_' + custMember.id) : 'pub');
    const revForEtag = demoSandbox ? `${Number(db._rev || 1)}.d${Number(demoSandbox._rev || 1)}` : Number(db._rev || 1);
    const etag = `W/"gf-rev-${revForEtag}-${scopeTag}-${lite ? 'l' : 'f'}"`;
    if (res && typeof res.setHeader === 'function') {
      try { res.setHeader('ETag', etag); } catch (e) {}
    }
    const ifNoneMatch = String(h['if-none-match'] || '').trim();
    if (!q.section && !q.paginate && ifNoneMatch && ifNoneMatch === etag) {
      trace.finish({ status: 304 });
      return res.status(304).end();
    }

    const payload = sanitizeDbForResponse(db, { isAdmin, staffRole: staffSess.role || '', custMember, demoSandbox, devId: q.dev || '', lite });
    const ALLOWED_SECTIONS = ['members', 'txns', 'rcpts', 'proofs', 'reqs', 'notifs', 'applications', 'auditLogs', 'mailLogs'];
    if (q.section && ALLOWED_SECTIONS.includes(String(q.section))) {
      const secKey = String(q.section);
      const rawArr = Array.isArray(payload[secKey]) ? payload[secKey].slice() : [];
      if (secKey !== 'members') rawArr.reverse();
      const searchQ = String(q.q || '').trim().toLowerCase();
      const filtered = searchQ
        ? rawArr.filter((it) => JSON.stringify(it || '').toLowerCase().includes(searchQ))
        : rawArr;
      const limit = Math.max(1, Math.min(100, Number(q.limit) || 10));
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const page = Math.max(1, Math.min(totalPages, Number(q.page) || 1));
      const start = (page - 1) * limit;
      trace.finish({ status: 200 });
      return res.status(200).json({
        ok: true,
        _rev: payload._rev,
        scope: payload.scope,
        section: secKey,
        items: filtered.slice(start, start + limit),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasMore: page < totalPages,
          nextPage: page < totalPages ? page + 1 : null,
          prevPage: page > 1 ? page - 1 : null
        }
      });
    }

    if (!isAdmin && !custMember && !q.section && !q.paginate && typeof res.setHeader === 'function') {
      try { res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=900, stale-while-revalidate=3600'); } catch (e) {}
    }
    trace.finish({ status: 200 });
    return res.status(200).json(payload);
  }

  if (req.method === 'POST') {
    startRequestTrace('/api/db:POST', req, res);
    try {
      const parsed = parseJsonBody(req);
      if (!parsed.ok) return res.status(parsed.status).json({ ok: false, error: parsed.error });
      const body = parsed.body;
      const callerIp = clientIpOf(req) || 'local';
      const DEMO_PERMITTED_ACTS = new Set([
        'customer_phone_status',
        'customer_login',
        'resend_customer_otp',
        'verify_customer_otp',
        'customer_logout',
        'clear_browser_session',
        'ping_activity',
        'submit_application',
        'customer_change_password',
        'request_activation_email',
        'dpdp_request',
        'create_deposit',
        'submit_deposit_proof',
        'close_deposit',
        'request_restructure',
        'save_guarantor',
        ''
      ]);
      const postAct = String((body && body.action) || '').trim();
      if (body && typeof body === 'object' && !DEMO_PERMITTED_ACTS.has(postAct)) {
        const rawDemoTok = extractCustomerTokenFromReq(req, body);
        const parsedDemoTok = rawDemoTok ? verifyActionToken(rawDemoTok) : null;
        if (parsedDemoTok && parsedDemoTok.ok && parsedDemoTok.data && parsedDemoTok.data.demo === true) {
          return res.status(403).json({
            ok: false,
            isDemoAccount: true,
            error: 'Demo account has zero staff/admin privileges.'
          });
        }
        const targetPhone = String(body.phone || (body.application && body.application.phone) || (body._auth && body._auth.phone) || '').trim();
        if (isDemoPhone(targetPhone)) {
          return res.status(403).json({
            ok: false,
            isDemoAccount: true,
            error: 'Demo phone cannot be used for this action.'
          });
        }
      }
      if (body && typeof body === 'object') {
        if (body.action === 'submit_application') {
          const rl = checkRateLimit(`submit_app:${callerIp}`, 10, 10 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many applications from this connection. Please wait ${rl.retryAfterSec}s.` });
          }
          const appIn = (body.application && typeof body.application === 'object') ? body.application : body;
          const phone = String(appIn.phone || '').trim();
          const demoTokRaw = extractCustomerTokenFromReq(req, body);
          const demoTokParsed = demoTokRaw ? verifyActionToken(demoTokRaw) : null;
          if (isDemoPhone(phone) || (demoTokParsed && demoTokParsed.ok && demoTokParsed.data && demoTokParsed.data.demo === true)) {
            const demoDb = await loadDb();
            if (!isDemoPortalOpen(demoDb)) {
              return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed by Admin.' });
            }
            const demoSession = verifyCustomerTokenWithDb(demoTokRaw, demoDb);
            if (!demoSession || !demoSession.isDemo) {
              return res.status(403).json({ ok: false, error: 'Sign in with Demo account first before updating Demo profile.' });
            }
            await applyDemoApplicationUpdate(demoDb, appIn);
            return res.status(200).json({
              ok: true,
              id: 'DEMO-APP',
              existingMember: true,
              isDemoAccount: true,
              isLoanRequest: Boolean(appIn.isLoanRequest && Number(appIn.amt || 0) > 0),
              updatedOnly: !appIn.isLoanRequest,
              mailSent: false
            });
          }
          const name = String(appIn.name || '').trim().slice(0, 80);
          const te = String(appIn.te || name).trim().slice(0, 80);
          const email = String(appIn.email || '').trim().toLowerCase().slice(0, 120);
          const dobParsed = parseValidDob(appIn.dob);
          const dob = dobParsed ? dobParsed.dob : '';
          const vid = String(appIn.vid || '').trim();
          const address = String(appIn.address || '').trim().slice(0, 240);
          const occupation = String(appIn.occupation || '').trim().slice(0, 80);
          const purpose = String(appIn.purpose || occupation).trim().slice(0, 120);
          const income = Math.max(0, Number(appIn.income || 0) || 0);
          let amt = Math.max(0, Math.round(Number(appIn.amt || 0) || 0));
          const weeks = Math.max(1, Math.min(104, Math.round(Number(appIn.weeks || 20) || 20)));
          const aadhaarDigits = String(appIn.aadhaar || '').replace(/\D+/g, '');
          const aadhaar = aadhaarDigits.length >= 4 ? aadhaarDigits.slice(-4) : '';
          let isLoanRequest = Boolean(appIn.isLoanRequest && amt > 0);
          const customData = {};
          if (appIn.customData && typeof appIn.customData === 'object' && !Array.isArray(appIn.customData)) {
            for (const [ck, cv] of Object.entries(appIn.customData)) {
              const key = String(ck || '').trim().slice(0, 60);
              if (key) customData[key] = String(cv ?? '').trim().slice(0, 300);
            }
          }

          if (!name || name.length < 2) return res.status(400).json({ ok: false, error: 'Enter applicant full name' });
          if (!isValidPhone(phone)) return res.status(400).json({ ok: false, error: 'Enter a valid 10-digit mobile number' });
          if (!isValidEmail(email)) return res.status(400).json({ ok: false, error: 'Enter a valid email address for notifications' });
          if (!dob) return res.status(400).json({ ok: false, error: 'Valid Date of Birth (18+ years) is mandatory' });
          if (!address || address.length < 4) return res.status(400).json({ ok: false, error: 'Enter complete residential address' });
          if (amt > 500000) return res.status(400).json({ ok: false, error: 'Requested principal cannot exceed Rs. 5,00,000' });

          const db = await loadDb();
          if (db.blockedPhones && db.blockedPhones[phone]) {
            return res.status(403).json({ ok: false, error: 'This mobile number is restricted by Administrator' });
          }
          const village = (db.villages || []).find((v) => v && v.id === vid);
          if (!village) {
            return res.status(400).json({ ok: false, error: 'Please select an active village from the list' });
          }

          db.applications = dedupeApplications(Array.isArray(db.applications) ? db.applications : []);
          const existingM = (db.members || []).find((m) => m && m.phone === phone && !m.arch);
          if (existingM) {
            const balInfo = computeBorrowerBalancesPaise(db, existingM.id);
            const hasOpenLoan = balInfo.dueRs > 0;
            const hasPendingReq = (db.reqs || []).some((r) => r && r.mid === existingM.id && (r.status === 'pending' || r.status === 'waiting'));
            if (hasOpenLoan || hasPendingReq) {
              isLoanRequest = false;
              amt = 0;
            }
          }
          const loanMetrics = (isLoanRequest && amt > 0) ? calculateLoanMetricsPaise(amt, weeks) : { repayRs: 0, instRs: 0 };
          const repay = loanMetrics.repayRs;
          const inst = loanMetrics.instRs;
          const prevApp = db.applications.find((a) => a && a.phone === phone);
          const isFieldUpdateOnly = Boolean((prevApp || (existingM && existingM.appSubmitted)) && !isLoanRequest);
          const shouldSendEmail = !isFieldUpdateOnly || Boolean(appIn.sendUpdateEmail);
          const appId = prevApp ? prevApp.id : ('GFAPP' + Date.now().toString(36).slice(-4).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase());
          const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

          const appEntry = {
            id: appId,
            mid: existingM ? existingM.id : (prevApp ? prevApp.mid : ''),
            existingMember: Boolean(existingM),
            name,
            te,
            phone,
            email,
            dob,
            vid,
            address,
            occupation,
            purpose,
            income,
            amt: amt || (prevApp ? Number(prevApp.amt || 0) : 0),
            weeks,
            repay,
            inst,
            aadhaar,
            customData: Object.assign({}, prevApp && prevApp.customData ? prevApp.customData : {}, customData),
            isLoanRequest,
            d: todayIst,
            ts: prevApp ? prevApp.ts : Date.now(),
            updatedAt: Date.now(),
            status: (existingM && !isLoanRequest) ? 'completed' : 'pending'
          };
          if (prevApp) {
            Object.assign(prevApp, appEntry);
          } else {
            db.applications.push(appEntry);
          }

          if (existingM) {
            const rawCustTok = extractCustomerTokenFromReq(req, body) || (body._auth && body._auth.custToken) || '';
            const custTokM = rawCustTok ? verifyCustomerToken(rawCustTok, db) : null;
            const hasPassMatch = Boolean(body._auth && existingM.pass && body._auth.passHash && safeEqual(body._auth.passHash, existingM.pass));
            const staffAppSess = getStaffSession(req, body, db);
            const safeToUpdate = (!existingM.email || !existingM.appSubmitted) || Boolean(custTokM && custTokM.id === existingM.id) || hasPassMatch || Boolean(staffAppSess.ok && staffAppSess.role === 'a');
            if (safeToUpdate) {
              const emailChanged = Boolean(existingM.email && existingM.email !== email);
              existingM.name = name;
              existingM.te = te;
              existingM.vid = vid;
              existingM.email = email;
              existingM.dob = dob;
              existingM.address = address;
              existingM.occupation = occupation;
              existingM.income = income;
              if (aadhaar) existingM.aadhaarLast4 = aadhaar;
              if (Object.keys(customData).length) {
                existingM.customData = Object.assign({}, existingM.customData || {}, customData);
              }
              if (emailChanged) {
                existingM.emailVerified = false;
                existingM.activated = false;
              }
              existingM.appSubmitted = true;
              existingM.appUpdatedAt = Date.now();
              if (!existingM.consent) existingM.consent = { ts: Date.now(), by: 'application' };
              if (db.kyc && db.kyc[existingM.id] && !(db.kyc[existingM.id].locked && !db.kyc[existingM.id].redo)) {
                db.kyc[existingM.id].addr = address;
                if (aadhaar) db.kyc[existingM.id].aadhaar = aadhaar;
              }
            }
            if (isLoanRequest) {
              db.reqs = Array.isArray(db.reqs) ? db.reqs : [];
              db.reqs.push({
                id: crypto.randomBytes(4).toString('hex'),
                mid: existingM.id,
                amt,
                repay,
                inst,
                d: todayIst,
                ts: Date.now(),
                by: 'Online Application',
                status: 'pending'
              });
            }
            if (!isFieldUpdateOnly) {
              db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
              db.notifs.push({
                id: crypto.randomBytes(4).toString('hex'),
                mid: existingM.id,
                ts: Date.now(),
                read: false,
                en: `Application #${appId} received & email (${email}) enabled for notifications.`,
                te: `దరఖాస్తు #${appId} స్వీకరించబడింది & ఈమెయిల్ (${email}) నోటిఫికేషన్లు ఆన్ అయ్యాయి.`
              });
            }
          }

          let custEmailRes = { ok: false, code: 'SKIPPED_FIELD_UPDATE' };
          let adminEmailRes = { ok: false };
          if (shouldSendEmail) {
            const custEmailPromise = sendCustomerEmail(email, {
              badge: 'APPLICATION RECEIVED ✓',
              title: `Thank You, ${name}! Application #${appId} Received`,
              subtitle: 'Gangaya Finance · Official Applicant Confirmation',
              subject: `[Gangaya Finance] Application #${appId} Received (${village.name})`,
              pairs: [
                ['Application ID', appId],
                ['Applicant Name', name],
                ['Date of Birth', dob],
                ['Village', village.name],
                ['Mobile Number', phone],
                ['Notification Email', email],
                ['Requested Amount', amt > 0 ? `Rs. ${amt.toLocaleString('en-IN')} (${weeks} wks · Est. Rs. ${inst.toLocaleString('en-IN')}/wk)` : 'Profile & Email Registration'],
                ['Current Status', appEntry.status === 'completed' ? 'Profile Updated & Active ✓' : 'Submitted · Pending Admin Review']
              ],
              ctaLabel: existingM && !existingM.activated
                ? 'Activate My Account & Enable Email ✓'
                : 'Open Gangaya Finance Portal →',
              ctaUrl: existingM && !existingM.activated
                ? `${BASE_URL}/api/mail-action?token=${encodeURIComponent(signActionToken({ act: 'cust_activate', mid: existingM.id, phone, email }, 7 * 86400 * 1000))}`
                : `${BASE_URL}/`
            }, db).catch(() => ({ ok: false }));
            const adminEmailPromise = notifyAdminEvent('new_application', appEntry, db).catch(() => ({ ok: false }));
            const [cRes, aRes] = await Promise.all([custEmailPromise, adminEmailPromise, saveDb(db)]);
            custEmailRes = cRes;
            adminEmailRes = aRes;
          } else {
            await saveDb(db);
          }
          let sanitizedMem = null;
          let freshCustToken = '';
          if (existingM) {
            sanitizedMem = Object.assign({}, existingM);
            sanitizedMem.hasPass = Boolean(sanitizedMem.pass || sanitizedMem.hasPass);
            delete sanitizedMem.pass;
            const isNative = isNativeAppRequest(req, body);
            freshCustToken = issueCustomerToken(existingM, db, isNative);
            setHttpOnlySessionCookie(res, 'gf_cust_sess', freshCustToken, isNative ? 30 * 86400 : null, req);
          }
          return res.status(200).json({
            ok: true,
            applicationId: appId,
            existingMember: Boolean(existingM),
            member: sanitizedMem,
            custToken: freshCustToken || undefined,
            status: appEntry.status,
            customerEmailSent: Boolean(custEmailRes && custEmailRes.ok),
            customerEmailCode: (custEmailRes && custEmailRes.code) || '',
            adminEmailSent: Boolean(adminEmailRes && adminEmailRes.ok)
          });
        }

        if (body.action === 'ask_existing_applicants') {
          const db = await loadDb();
          const sess = getStaffSession(req, body, db);
          if (!sess.ok || sess.role !== 'a') {
            return res.status(403).json({ ok: false, error: 'Unauthorized: Admin authentication required' });
          }
          db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
          db.fieldRequests = Array.isArray(db.fieldRequests) ? db.fieldRequests : [];
          let askedCount = 0;
          const targetMids = [];
          for (const m of (db.members || [])) {
            if (!m || m.arch) continue;
            if (!m.email || !m.appSubmitted) {
              askedCount++;
              targetMids.push(m.id);
              db.notifs.push({
                id: crypto.randomBytes(4).toString('hex'),
                mid: m.id,
                ts: Date.now(),
                read: false,
                en: 'Action Needed: Please submit your full Application Details & Email ID from your portal so all loan & receipt notifications reach your email.',
                te: 'గమనిక: అన్ని రుణ & రసీదు వివరాలు మీ ఈమెయిల్‌కు రావడానికి దయచేసి మీ పూర్తి దరఖాస్తు & ఈమెయిల్‌ను నమోదు చేయండి.'
              });
            }
          }
          if (targetMids.length) {
            db.fieldRequests = db.fieldRequests.filter((r) => !(r && r.autoMissingApp));
            db.fieldRequests.unshift({
              id: 'freq_' + crypto.randomBytes(4).toString('hex'),
              autoMissingApp: true,
              title: 'Complete Your Profile & Email Details',
              titleTe: 'మీ పూర్తి వివరాలు & ఈమెయిల్ నమోదు చేయండి',
              reason: 'Requested by Gangaya Finance Admin to enable digital receipts and notifications.',
              targetMode: 'member',
              targetVid: '',
              targetMid: '',
              targetMids,
              fields: resolveFieldDefinitionsServer(['std:email', 'std:dob', 'std:occupation', 'std:address'], db.customFields),
              active: true,
              createdAt: Date.now(),
              createdBy: 'Admin',
              fulfilledBy: {}
            });
          }
          await saveDb(db);
          return res.status(200).json({ ok: true, askedCount });
        }

        if (body.action === 'create_field_request') {
          const db = await loadDb();
          const sess = getStaffSession(req, body, db);
          if (!sess.ok || sess.role !== 'a') {
            return res.status(403).json({ ok: false, error: 'Unauthorized: Admin authentication required' });
          }
          const title = String(body.title || '').trim().slice(0, 120) || 'Required Customer Information';
          const titleTe = String(body.titleTe || title).trim().slice(0, 120);
          const reason = String(body.reason || '').trim().slice(0, 300);
          const targetMode = ['all', 'village', 'member'].includes(body.targetMode) ? body.targetMode : 'all';
          const targetVid = targetMode === 'village' ? String(body.targetVid || '').trim() : '';
          const targetMids = targetMode === 'member'
            ? (Array.isArray(body.targetMids) ? body.targetMids : (body.targetMid ? [body.targetMid] : [])).map((x) => String(x || '').trim()).filter(Boolean)
            : [];
          if (targetMode === 'village' && !(db.villages || []).some((v) => v && v.id === targetVid)) {
            return res.status(400).json({ ok: false, error: 'Select a valid target village' });
          }
          if (targetMode === 'member') {
            const validMids = targetMids.filter((id) => (db.members || []).some((m) => m && m.id === id && !m.arch));
            if (!validMids.length) return res.status(400).json({ ok: false, error: 'Select at least one valid active borrower' });
          }
          const fields = resolveFieldDefinitionsServer(body.fields, db.customFields);
          if (!fields.length) {
            return res.status(400).json({ ok: false, error: 'Select at least one valid field to request' });
          }
          db.fieldRequests = Array.isArray(db.fieldRequests) ? db.fieldRequests : [];
          const reqRec = {
            id: 'freq_' + crypto.randomBytes(4).toString('hex'),
            title,
            titleTe,
            reason,
            targetMode,
            targetVid,
            targetMid: targetMids.length === 1 ? targetMids[0] : '',
            targetMids,
            fields,
            active: true,
            createdAt: Date.now(),
            createdBy: 'Admin',
            fulfilledBy: {}
          };
          db.fieldRequests.unshift(reqRec);
          db.fieldRequests = db.fieldRequests.slice(0, 60);
          db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
          const matchedMembers = (db.members || []).filter((m) => m && !m.arch && doesTargetMatchMember(reqRec, m));
          for (const m of matchedMembers) {
            db.notifs.push({
              id: crypto.randomBytes(4).toString('hex'),
              mid: m.id,
              ts: Date.now(),
              read: false,
              en: `Admin Requested Field: ${title} (${fields.map((f) => f.label).join(', ')})`,
              te: `అడ్మిన్ అభ్యర్థించిన వివరాలు: ${titleTe} (${fields.map((f) => f.te || f.label).join(', ')})`
            });
          }
          appendAuditLog(db, { actor: 'Admin', ip: callerIp, action: 'field_request_created', targetId: reqRec.id, details: `targets=${matchedMembers.length} fields=${fields.map((f) => f.key).join(',')}` });
          const saveRes = await saveDb(db);
          if (process.env.VERCEL && !saveRes.cloud) {
            return res.status(503).json({ ok: false, error: 'Cloud database sync failed' });
          }
          if (body.sendEmail) {
            const emailTargets = matchedMembers.filter((m) => m && m.email && isValidEmail(m.email));
            if (emailTargets.length) {
              runInBackground(() => Promise.allSettled(emailTargets.map((m) => sendCustomerEmail(m.email, {
                member: m,
                targetTab: 'loan',
                openPay: false,
                badge: 'ACTION REQUIRED · DETAILS NEEDED',
                title: `Please Submit: ${title}`,
                subtitle: 'Gangaya Finance · Mandatory Member Field Request',
                subject: `[Gangaya Finance] Action Needed: ${title}`,
                pairs: [
                  ['Borrower', m.name],
                  ['Requested Field(s)', fields.map((f) => f.label).join(', ')],
                  ['Note from Admin', reason || 'Please open your portal and complete the requested information.']
                ],
                ctaLabel: 'Open Portal & Submit Field →'
              }, db).catch(() => {}))), 'field_request_emails');
            }
          }
          return res.status(200).json({ ok: true, fieldRequest: reqRec, fieldRequests: db.fieldRequests, matchedCount: matchedMembers.length });
        }

        if (body.action === 'close_field_request') {
          const db = await loadDb();
          const sess = getStaffSession(req, body, db);
          if (!sess.ok || sess.role !== 'a') {
            return res.status(403).json({ ok: false, error: 'Unauthorized: Admin authentication required' });
          }
          db.fieldRequests = Array.isArray(db.fieldRequests) ? db.fieldRequests : [];
          const fr = db.fieldRequests.find((r) => r && r.id === String(body.requestId || ''));
          if (!fr) return res.status(404).json({ ok: false, error: 'Field request not found' });
          fr.active = false;
          fr.closedAt = Date.now();
          await saveDb(db);
          return res.status(200).json({ ok: true, fieldRequests: db.fieldRequests });
        }

        if (body.action === 'submit_field_request') {
          const db = await loadDb();
          const tokStr = extractCustomerTokenFromReq(req, body) || (body._auth && body._auth.custToken) || '';
          const tokRes = tokStr ? verifyCustomerTokenWithDb(tokStr, db) : null;
          const m = (tokRes && tokRes.member) || verifyCustomerWriteAuth(body._auth, db);
          if (!m) {
            return res.status(403).json({ ok: false, error: 'Authentication required to submit requested fields' });
          }
          const reqId = String(body.requestId || '').trim();
          const isSyntheticCustom = reqId === 'req_required_custom_fields';
          let reqItem = null;
          let serverFields = [];
          if (isSyntheticCustom) {
            const cData = (m.customData && typeof m.customData === 'object') ? m.customData : {};
            const missingCfs = (Array.isArray(db.customFields) ? db.customFields : [])
              .filter((f) => f && f.active !== false && f.required === true && f.id && String(cData[f.id] ?? '').trim() === '');
            serverFields = resolveFieldDefinitionsServer(missingCfs.map((f) => 'custom:' + f.id), db.customFields);
            if (!serverFields.length) {
              return res.status(200).json({
                ok: true,
                fulfilled: true,
                requestId: reqId,
                member: Object.assign({}, m, { pass: undefined, hasPass: Boolean(m.pass || m.hasPass), hasDob: Boolean(m.dob) }),
                pendingFieldRequests: computePendingFieldRequests(db, m),
                pendingAdminNotices: computePendingAdminNotices(db, m)
              });
            }
          } else {
            reqItem = (Array.isArray(db.fieldRequests) ? db.fieldRequests : []).find((r) => r && r.id === reqId && r.active !== false);
            if (!reqItem) {
              return res.status(404).json({ ok: false, error: 'Field request was not found or already closed' });
            }
            if (!doesTargetMatchMember(reqItem, m)) {
              return res.status(403).json({ ok: false, error: 'This field request does not belong to your account' });
            }
            serverFields = resolveFieldDefinitionsServer(reqItem.fields, db.customFields);
            if (!serverFields.length) {
              return res.status(400).json({ ok: false, error: 'Invalid server field definition' });
            }
          }
          const rawValues = (body.values && typeof body.values === 'object' && !Array.isArray(body.values)) ? body.values : {};
          const validatedValues = {};
          for (const f of serverFields) {
            const vRes = validateAndNormalizeFieldValue(f, rawValues[f.key] !== undefined ? rawValues[f.key] : (f.stdKey && rawValues[f.stdKey] !== undefined ? rawValues[f.stdKey] : (f.customId ? rawValues[f.customId] : '')));
            if (!vRes.ok) {
              return res.status(400).json({ ok: false, fieldKey: f.key, error: vRes.error });
            }
            validatedValues[f.key] = vRes.value;
          }

          m.customData = (m.customData && typeof m.customData === 'object') ? m.customData : {};
          for (const f of serverFields) {
            const cleanVal = validatedValues[f.key];
            if (f.stdKey === 'email') {
              if (m.email && m.email !== cleanVal) { m.emailVerified = false; m.activated = false; }
              m.email = cleanVal;
            } else if (f.stdKey === 'dob') {
              m.dob = cleanVal;
              m.hasDob = true;
            } else if (f.stdKey === 'address') {
              m.address = cleanVal;
              if (db.kyc && db.kyc[m.id] && !(db.kyc[m.id].locked && !db.kyc[m.id].redo)) db.kyc[m.id].addr = cleanVal;
            } else if (f.stdKey === 'occupation') {
              m.occupation = cleanVal;
            } else if (f.stdKey === 'income') {
              m.income = cleanVal;
            } else if (f.stdKey === 'aadhaarLast4') {
              m.aadhaarLast4 = cleanVal;
              if (db.kyc && db.kyc[m.id] && !(db.kyc[m.id].locked && !db.kyc[m.id].redo)) db.kyc[m.id].aadhaar = cleanVal;
            } else if (f.customId) {
              m.customData[f.customId] = cleanVal;
            }
          }
          if (m.email && m.dob && m.address && m.occupation) {
            m.appSubmitted = true;
          }
          m.updatedAt = Date.now();
          if (reqItem) {
            reqItem.fulfilledBy = (reqItem.fulfilledBy && typeof reqItem.fulfilledBy === 'object') ? reqItem.fulfilledBy : {};
            reqItem.fulfilledBy[m.id] = { ts: Date.now(), ip: callerIp, values: validatedValues };
          }

          const prevApp = Array.isArray(db.applications) ? db.applications.find((a) => a && a.phone === m.phone) : null;
          if (prevApp) {
            if (m.email) prevApp.email = m.email;
            if (m.dob) prevApp.dob = m.dob;
            if (m.address) prevApp.address = m.address;
            if (m.occupation) prevApp.occupation = m.occupation;
            if (m.income !== undefined) prevApp.income = m.income;
            if (m.aadhaarLast4) prevApp.aadhaar = m.aadhaarLast4;
            prevApp.customData = Object.assign({}, prevApp.customData || {}, m.customData || {});
            prevApp.updatedAt = Date.now();
          }

          appendAuditLog(db, {
            actor: m.name || m.id,
            ip: callerIp,
            action: 'field_request_submitted',
            targetId: reqItem ? reqItem.id : reqId,
            details: `fields=${serverFields.map((f) => f.key).join(',')}`
          });
          const saveRes = await saveDb(db);
          if (process.env.VERCEL && !saveRes.cloud) {
            return res.status(503).json({ ok: false, error: 'Cloud database sync failed — details NOT saved. Please retry.' });
          }
          const sanM = Object.assign({}, m);
          delete sanM.pass;
          sanM.hasPass = Boolean(m.pass || m.hasPass);
          sanM.hasDob = Boolean(m.dob);
          return res.status(200).json({
            ok: true,
            fulfilled: true,
            requestId: reqItem ? reqItem.id : reqId,
            member: sanM,
            pendingFieldRequests: computePendingFieldRequests(db, m),
            pendingAdminNotices: computePendingAdminNotices(db, m)
          });
        }

        if (body.action === 'send_admin_notice') {
          const db = await loadDb();
          const sess = getStaffSession(req, body, db);
          if (!sess.ok || sess.role !== 'a') {
            return res.status(403).json({ ok: false, error: 'Unauthorized: Admin authentication required' });
          }
          const title = String(body.title || '').trim().slice(0, 140);
          const message = String(body.message || '').trim().slice(0, 1000);
          if (!title || !message) {
            return res.status(400).json({ ok: false, error: 'Enter both Notice Title and Message' });
          }
          const titleTe = String(body.titleTe || title).trim().slice(0, 140);
          const messageTe = String(body.messageTe || message).trim().slice(0, 1000);
          const tone = ['urgent', 'warn', 'ok', 'info'].includes(body.tone) ? body.tone : 'urgent';
          const targetMode = ['all', 'village', 'member'].includes(body.targetMode) ? body.targetMode : 'all';
          const targetVid = targetMode === 'village' ? String(body.targetVid || '').trim() : '';
          const targetMids = targetMode === 'member'
            ? (Array.isArray(body.targetMids) ? body.targetMids : (body.targetMid ? [body.targetMid] : [])).map((x) => String(x || '').trim()).filter(Boolean)
            : [];
          if (targetMode === 'village' && !(db.villages || []).some((v) => v && v.id === targetVid)) {
            return res.status(400).json({ ok: false, error: 'Select a valid target village' });
          }
          if (targetMode === 'member') {
            const validMids = targetMids.filter((id) => (db.members || []).some((m) => m && m.id === id && !m.arch));
            if (!validMids.length) return res.status(400).json({ ok: false, error: 'Select at least one active borrower' });
          }
          const requireFeedback = Boolean(body.requireFeedback);
          const feedbackQuestion = String(body.feedbackQuestion || '').trim().slice(0, 240);
          const feedbackOptions = Array.isArray(body.feedbackOptions)
            ? body.feedbackOptions.map((x) => String(x || '').trim().slice(0, 60)).filter(Boolean).slice(0, 6)
            : [];
          const feedbackFormFields = sanitizeFeedbackFormFields(body.feedbackFormFields);
          if (requireFeedback && feedbackFormFields.length === 0 && !feedbackQuestion && feedbackOptions.length === 0) {
            return res.status(400).json({ ok: false, error: 'Add at least one custom question / field to create a mandatory form.' });
          }
          db.adminNotices = Array.isArray(db.adminNotices) ? db.adminNotices : [];
          const nRec = {
            id: 'antc_' + crypto.randomBytes(4).toString('hex'),
            title,
            titleTe,
            message,
            messageTe,
            tone,
            targetMode,
            targetVid,
            targetMid: targetMids.length === 1 ? targetMids[0] : '',
            targetMids,
            requireAck: true,
            requireFeedback,
            feedbackQuestion,
            feedbackOptions,
            feedbackFormFields,
            active: true,
            sentBy: 'Admin',
            createdAt: Date.now(),
            acknowledgedBy: {},
            feedbackBy: {}
          };
          db.adminNotices.unshift(nRec);
          db.adminNotices = db.adminNotices.slice(0, 80);
          db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
          const matchedMembers = (db.members || []).filter((m) => m && !m.arch && doesTargetMatchMember(nRec, m));
          for (const m of matchedMembers) {
            db.notifs.push({
              id: crypto.randomBytes(4).toString('hex'),
              mid: m.id,
              ts: Date.now(),
              read: false,
              en: `${title}: ${message}`,
              te: `${titleTe}: ${messageTe}`
            });
          }
          appendAuditLog(db, { actor: 'Admin', ip: callerIp, action: requireFeedback ? 'admin_feedback_notice_sent' : 'admin_notice_sent', targetId: nRec.id, details: `targets=${matchedMembers.length}` });
          const saveRes = await saveDb(db);
          if (process.env.VERCEL && !saveRes.cloud) {
            return res.status(503).json({ ok: false, error: 'Cloud database sync failed' });
          }
          let emailsAttempted = 0;
          let emailsSent = 0;
          let emailsFailed = 0;
          if (body.sendEmail) {
            const emailTargets = matchedMembers.filter((m) => m && m.email && isValidEmail(m.email));
            emailsAttempted = emailTargets.length;
            if (emailTargets.length) {
              const qSummary = feedbackFormFields.length
                ? feedbackFormFields.map((f, idx) => `${idx + 1}. ${f.label}`).join(' | ')
                : '';
              const mailResults = await Promise.allSettled(emailTargets.map((m) => sendCustomerEmail(m.email, {
                member: m,
                targetTab: 'helpdesk',
                openPay: false,
                badge: requireFeedback ? 'MANDATORY FORM · ACTION REQUIRED' : 'OFFICIAL NOTICE · ACK REQUIRED',
                title,
                subtitle: 'Gangaya Finance · Direct Notice from Admin',
                subject: `[Gangaya Finance] ${requireFeedback ? 'Mandatory Feedback Required: ' : 'Notice: '}${title}`,
                pairs: [
                  ['Borrower', m.name],
                  ['Notice', message],
                  ...(qSummary ? [['Form Questions (' + feedbackFormFields.length + ')', qSummary]] : [])
                ],
                ctaLabel: requireFeedback ? 'Open Portal & Submit Mandatory Form →' : 'Open Portal & Acknowledge Notice →'
              }, db).catch((e) => ({ ok: false, error: (e && e.message) || 'Mail error' }))));
              for (const r of mailResults) {
                if (r.status === 'fulfilled' && r.value && r.value.ok) emailsSent++;
                else emailsFailed++;
              }
              await saveDb(db).catch(() => {});
            }
          }
          return res.status(200).json({
            ok: true,
            adminNotice: nRec,
            adminNotices: db.adminNotices,
            matchedCount: matchedMembers.length,
            emailsAttempted,
            emailsSent,
            emailsFailed
          });
        }

        if (body.action === 'close_admin_notice') {
          const db = await loadDb();
          const sess = getStaffSession(req, body, db);
          if (!sess.ok || sess.role !== 'a') {
            return res.status(403).json({ ok: false, error: 'Unauthorized: Admin authentication required' });
          }
          db.adminNotices = Array.isArray(db.adminNotices) ? db.adminNotices : [];
          const n = db.adminNotices.find((x) => x && x.id === String(body.noticeId || ''));
          if (!n) return res.status(404).json({ ok: false, error: 'Admin notice not found' });
          n.active = false;
          n.closedAt = Date.now();
          await saveDb(db);
          return res.status(200).json({ ok: true, adminNotices: db.adminNotices });
        }

        if (body.action === 'acknowledge_admin_notice') {
          const db = await loadDb();
          const tokStr = extractCustomerTokenFromReq(req, body) || (body._auth && body._auth.custToken) || '';
          const tokRes = tokStr ? verifyCustomerTokenWithDb(tokStr, db) : null;
          const m = (tokRes && tokRes.member) || verifyCustomerWriteAuth(body._auth, db);
          if (!m) {
            return res.status(403).json({ ok: false, error: 'Authentication required to acknowledge notice' });
          }
          if (body.acknowledged !== true) {
            return res.status(400).json({ ok: false, error: 'Please tick the Acknowledge checkbox before continuing' });
          }
          const noticeId = String(body.noticeId || '').trim();
          const n = (Array.isArray(db.adminNotices) ? db.adminNotices : []).find((x) => x && x.id === noticeId && x.active !== false);
          if (!n) {
            return res.status(404).json({ ok: false, error: 'Notice was not found or already closed' });
          }
          if (!doesTargetMatchMember(n, m)) {
            return res.status(403).json({ ok: false, error: 'This notice does not belong to your account' });
          }
          const fbRating = Number(body.feedbackRating || 0);
          const validRating = Number.isInteger(fbRating) && fbRating >= 1 && fbRating <= 5 ? fbRating : 0;
          const fbChoice = String(body.feedbackChoice || '').trim().slice(0, 80);
          const fbComment = String(body.feedbackComment || '').trim().slice(0, 500);
          const rawAns = (body.feedbackAnswers && typeof body.feedbackAnswers === 'object' && !Array.isArray(body.feedbackAnswers))
            ? body.feedbackAnswers
            : {};
          const formFields = Array.isArray(n.feedbackFormFields) ? n.feedbackFormFields : [];
          let normalizedAnswers = [];
          if (n.requireFeedback === true) {
            if (body.feedbackSubmitted !== true) {
              return res.status(400).json({ ok: false, error: 'Please complete and submit the mandatory form before continuing.' });
            }
            if (formFields.length > 0) {
              for (const ff of formFields) {
                const rawVal = String(rawAns[ff.id] ?? '').trim().slice(0, 500);
                if (ff.required !== false && !rawVal) {
                  return res.status(400).json({ ok: false, error: `Required form field "${ff.label}" must be completed.` });
                }
                if (rawVal && (ff.type === 'choices' || ff.type === 'select') && Array.isArray(ff.options) && ff.options.length && !ff.options.includes(rawVal)) {
                  return res.status(400).json({ ok: false, error: `Select a valid option for "${ff.label}".` });
                }
                if (rawVal && ff.type === 'yesno' && !['Yes', 'No'].includes(rawVal)) {
                  return res.status(400).json({ ok: false, error: `Please select Yes or No for "${ff.label}".` });
                }
                if (rawVal && ff.type === 'rating' && !['1', '2', '3', '4', '5'].includes(rawVal)) {
                  return res.status(400).json({ ok: false, error: `Please select a 1–5 rating for "${ff.label}".` });
                }
                normalizedAnswers.push({ id: ff.id, label: ff.label, type: ff.type, value: rawVal });
              }
            } else if (!validRating && !fbChoice) {
              return res.status(400).json({ ok: false, error: 'Please select a mandatory feedback option and confirm before continuing.' });
            }
            const vObj = (db.villages || []).find((v) => v && v.id === m.vid);
            n.feedbackBy = (n.feedbackBy && typeof n.feedbackBy === 'object') ? n.feedbackBy : {};
            n.feedbackBy[m.id] = {
              submitted: true,
              rating: validRating,
              choice: fbChoice || (normalizedAnswers[0] ? normalizedAnswers[0].value : ''),
              comment: fbComment,
              answers: normalizedAnswers,
              memberName: m.name || '',
              phone: m.phone || '',
              villageName: vObj ? vObj.name : '',
              ts: Date.now(),
              ip: callerIp,
              ua: String(reqMeta(req).uaRaw || '').slice(0, 120)
            };
          }
          n.acknowledgedBy = (n.acknowledgedBy && typeof n.acknowledgedBy === 'object') ? n.acknowledgedBy : {};
          n.acknowledgedBy[m.id] = {
            ts: Date.now(),
            ip: callerIp,
            ua: String(reqMeta(req).uaRaw || '').slice(0, 120),
            confirmed: true,
            feedbackSubmitted: Boolean(n.requireFeedback)
          };
          appendAuditLog(db, {
            actor: m.name || m.id,
            ip: callerIp,
            action: n.requireFeedback ? 'admin_feedback_submitted' : 'admin_notice_acknowledged',
            targetId: n.id,
            details: n.requireFeedback ? `title=${n.title} choice=${fbChoice || '-'} rating=${validRating}` : `title=${n.title}`
          });
          const saveRes = await saveDb(db);
          if (process.env.VERCEL && !saveRes.cloud) {
            return res.status(503).json({ ok: false, error: 'Cloud database sync failed — acknowledgement NOT saved. Please retry.' });
          }
          return res.status(200).json({
            ok: true,
            acknowledged: true,
            feedbackSubmitted: Boolean(n.requireFeedback),
            noticeId: n.id,
            pendingAdminNotices: computePendingAdminNotices(db, m),
            pendingFieldRequests: computePendingFieldRequests(db, m)
          });
        }

        if (body.action === 'customer_phone_status') {
          const rl = checkRateLimit(`phone_stat:${callerIp}`, 30, 5 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
          }
          const phone = String(body.phone || '').trim();
          const devId = String(body.dev || '').trim();
          if (!isValidPhone(phone)) return res.status(400).json({ ok: false, error: 'Invalid 10-digit phone' });
          const db = await loadDb();
          if (isDemoPhone(phone)) {
            if (!isDemoPortalOpen(db)) {
              return res.status(200).json({ ok: true, exists: false, demoClosed: true });
            }
            return res.status(200).json({
              ok: true,
              exists: true,
              hasPass: true,
              hasDob: true,
              activated: true,
              deviceLock: false,
              deviceLocked: false,
              villageId: 'demo_vil_1',
              isDemoAccount: true
            });
          }
          if (db.blockedPhones && db.blockedPhones[phone]) {
            return res.status(200).json({
              ok: true,
              exists: true,
              blocked: true,
              reason: db.blockedPhones[phone].reason || 'Access restricted'
            });
          }
          const m = (db.members || []).find((x) => x && x.phone === phone && !x.arch);
          if (!m) return res.status(200).json({ ok: true, exists: false });
          const deviceLocked = Boolean(m.deviceLock && Array.isArray(m.trustedDevices) && m.trustedDevices.length > 0 && devId && !m.trustedDevices.includes(devId));
          return res.status(200).json({
            ok: true,
            exists: true,
            hasPass: Boolean(m.pass || m.hasPass),
            hasDob: Boolean(m.dob),
            activated: Boolean(m.activated),
            deviceLock: Boolean(m.deviceLock),
            deviceLocked,
            villageId: m.vid || ''
          });
        }

        if (body.action === 'customer_login') {
          const rl = await checkRateLimitAsync(`cust_login:${callerIp}`, 25, 5 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many login attempts. Please wait ${rl.retryAfterSec}s.` });
          }
          const db = await loadDb();
          const tsSecret = String(process.env.TURNSTILE_SECRET_KEY || '').trim();
          const capChk = tsSecret
            ? await verifyTurnstileToken(body.turnstileToken, callerIp)
            : verifyLoginCaptcha(body.captchaToken, body.captchaAnswer, db);
          if (!capChk.ok) {
            return res.status(403).json({ ok: false, captchaError: true, error: capChk.error || 'Bot protection check failed' });
          }
          db.loginFails = (db.loginFails && typeof db.loginFails === 'object') ? db.loginFails : {};
          const phone = String(body.phone || '').trim();
          const rawPwd = String(body.password || '');
          const passHash = String(body.passHash || '').trim();
          const devId = String(body.dev || '').trim();
          if (db.blockedPhones && db.blockedPhones[phone]) {
            return res.status(403).json({ ok: false, blocked: true, error: 'Account blocked by Administrator' });
          }
          if (devId && db.blocked && db.blocked[devId]) {
            return res.status(403).json({ ok: false, blocked: true, error: 'Device permanently blocked by Administrator' });
          }
          if (isDemoPhone(phone)) {
            if (!isDemoPortalOpen(db)) {
              return res.status(403).json({
                ok: false,
                demoClosed: true,
                error: 'Demo inspection account is currently closed by Admin. Ask Admin to click Open Demo first.'
              });
            }
            if (!verifyDemoPassword(rawPwd, passHash)) {
              return res.status(403).json({ ok: false, attemptsLeft: 4, error: 'Incorrect Password / PIN' });
            }
            const demoChallengeId = signActionToken({
              act: 'demo_cust_otp',
              mid: DEMO_MID,
              phone: DEMO_PHONE,
              demoOpenedAt: Number((db.settings && db.settings.demoOpenedAt) || 0)
            }, 10 * 60 * 1000);
            return res.status(200).json({
              ok: true,
              requiresOtp: true,
              challengeId: demoChallengeId,
              maskedEmail: 'de**@client.local',
              emailSent: true,
              resendCooldownSec: 60,
              cooldownSec: 60,
              mailStatus: 'FIXED_DEMO_OTP',
              mailCode: 'DEMO_OTP',
              isDemoAccount: true
            });
          }
          const failRec = db.loginFails[phone];
          if (failRec && failRec.lockedUntil && Date.now() < Number(failRec.lockedUntil)) {
            const waitSec = Math.max(1, Math.ceil((Number(failRec.lockedUntil) - Date.now()) / 1000));
            return res.status(429).json({ ok: false, error: `Account temporarily locked due to wrong passwords. Try again in ${waitSec}s.` });
          }
          const m = (db.members || []).find((x) => x && x.phone === phone && !x.arch);
          if (!m) {
            return res.status(403).json({ ok: false, error: 'Number not registered' });
          }
          if (m.deviceLock && Array.isArray(m.trustedDevices) && m.trustedDevices.length > 0 && devId && !m.trustedDevices.includes(devId)) {
            return res.status(403).json({ ok: false, deviceLocked: true, error: 'Account locked to your trusted phone. Ask Admin / Collector to unlock new device.' });
          }
          if (m.pass && !verifyStoredPassword(rawPwd, passHash, m.pass)) {
            const nextCount = ((failRec && failRec.count) || 0) + 1;
            const lockedUntil = nextCount >= 5 ? (Date.now() + 15 * 60 * 1000) : 0;
            db.loginFails[phone] = { count: nextCount, lastAt: Date.now(), lockedUntil };
            await saveDb(db);
            return res.status(403).json({ ok: false, attemptsLeft: Math.max(0, 5 - nextCount), error: 'Incorrect Password / PIN' });
          }
          if (db.loginFails[phone]) {
            delete db.loginFails[phone];
          }
          // Transparently upgrade legacy SHA-256 hash to salted scrypt$ on valid password login
          if (rawPwd && m.pass && !String(m.pass).startsWith('scrypt$')) {
            m.pass = hashPasswordScrypt(rawPwd);
          }
          m.secVer = m.secVer || 1;

          // Client Portal Login Email OTP verification (strict 60s anti-spam cooldown + active challenge reuse)
          const otpRequired = !(db.settings && db.settings.customerOtpEnabled === false) && Boolean(m.email && isValidEmail(m.email));
          if (otpRequired) {
            const now = Date.now();
            const useStandaloneOtp = shouldUseStandaloneOtpStore();
            const maskedEmail = m.email.replace(/^([^@]{1,2})([^@]*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, Math.max(2, b.length))) + c);
            db.pendingCustomerOtp = Array.isArray(db.pendingCustomerOtp) ? db.pendingCustomerOtp.filter((c) => c && c.exp > now).slice(-30) : [];

            const latestCustPtr = await getOtpChallenge('cust_otp_latest', 'latest_' + m.id, null);
            const activeStandalone = (latestCustPtr && latestCustPtr.challengeId && Number(latestCustPtr.exp || 0) > now)
              ? await getOtpChallenge('cust_otp', latestCustPtr.challengeId, db.pendingCustomerOtp)
              : null;
            const activeCustCh = (activeStandalone && activeStandalone.mid === m.id && Number(activeStandalone.tries || 0) < 5 && (now - Number(activeStandalone.lastSentAt || 0)) < OTP_COOLDOWN_MS)
              ? activeStandalone
              : db.pendingCustomerOtp.slice().reverse().find((c) => c && c.mid === m.id && Number(c.tries || 0) < 5 && (now - Number(c.lastSentAt || 0)) < OTP_COOLDOWN_MS);
            if (activeCustCh) {
              const waitSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - (now - Number(activeCustCh.lastSentAt || 0))) / 1000));
              return res.status(200).json({
                ok: true,
                requiresOtp: true,
                challengeId: activeCustCh.id,
                maskedEmail,
                emailSent: true,
                alreadySent: true,
                resendCooldownSec: waitSec,
                cooldownSec: waitSec,
                mailStatus: 'SENT',
                mailCode: 'SENT'
              });
            }

            const cd = await checkOtpCooldownDistributed(`cust_otp:${m.id}`, OTP_COOLDOWN_MS, db.otpCooldowns);
            if (!cd.allowed) {
              res.setHeader('Retry-After', String(cd.retryAfterSec));
              return res.status(429).json({
                ok: false,
                retryAfterSec: cd.retryAfterSec,
                error: `One login OTP was already emailed. Wait ${cd.retryAfterSec}s before requesting another code.`
              });
            }

            const otpCode = String(crypto.randomInt(100000, 1000000));
            const challengeId = 'cotp_' + crypto.randomBytes(8).toString('hex');
            const cObj = {
              id: challengeId,
              mid: m.id,
              phone: m.phone,
              codeHash: hashPasswordSha256(otpCode),
              ip: callerIp,
              tries: 0,
              lastSentAt: now,
              exp: now + 10 * 60 * 1000
            };
            await putOtpChallenge('cust_otp', cObj, db.pendingCustomerOtp);
            await putOtpChallenge('cust_otp_latest', { id: 'latest_' + m.id, challengeId, exp: cObj.exp }, null);
            await touchOtpCooldownDistributed(`cust_otp:${m.id}`, now, db.otpCooldowns);
            touchDbCooldown(db, `cust_otp:${m.id}`, now);
            const mailRes = await sendCustomerLoginOtpEmail(m, otpCode, reqMeta(req), db).catch((err) => {
              captureException(err, { endpoint: '/api/db', action: 'customer_login_otp' });
              return { ok: false, code: 'MAIL_EXCEPTION', error: (err && err.message) || 'Mail send error' };
            });
            if (!useStandaloneOtp) await saveDb(db);
            const cdSec = Math.ceil(OTP_COOLDOWN_MS / 1000);
            return res.status(200).json({
              ok: true,
              requiresOtp: true,
              challengeId,
              maskedEmail,
              emailSent: Boolean(mailRes && mailRes.ok),
              resendCooldownSec: cdSec,
              cooldownSec: cdSec,
              mailStatus: (mailRes && mailRes.ok) ? 'SENT' : 'DELIVERY_ISSUE',
              mailCode: (mailRes && mailRes.ok) ? 'SENT' : 'MAIL_DELIVERY_ISSUE'
            });
          }

          const isNative = isNativeAppRequest(req, body);
          const custToken = issueCustomerToken(m, db, isNative);
          await saveDb(db);
          setHttpOnlySessionCookie(res, 'gf_cust_sess', custToken, isNative ? 30 * 86400 : null, req);
          return res.status(200).json({
            ok: true,
            custToken,
            secVer: m.secVer,
            mid: m.id,
            name: m.name,
            te: m.te,
            hasDob: Boolean(m.dob),
            activated: Boolean(m.activated)
          });
        }

        if (body.action === 'customer_firebase_login' || body.action === 'customer_google_login') {
          const rl = await checkRateLimitAsync(`cust_login:${callerIp}`, 25, 5 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many login attempts. Please wait ${rl.retryAfterSec}s.` });
          }
          const devId = String(body.dev || '').trim();
          const reqPhone = String(body.phone || '').trim();
          const db = await loadDb();
          if (devId && db.blocked && db.blocked[devId]) {
            return res.status(403).json({ ok: false, blocked: true, error: 'Device permanently blocked by Administrator' });
          }
          const fbRes = await verifyFirebaseIdToken(body.firebaseIdToken);
          if (!fbRes.ok || !fbRes.email) {
            return res.status(403).json({ ok: false, error: fbRes.error || 'Firebase sign-in verification failed' });
          }
          if (!fbRes.emailVerified) {
            return res.status(403).json({
              ok: false,
              needsEmailVerification: true,
              error: `Please verify your email (${fbRes.email}) before signing in.`
            });
          }
          const targetEmail = String(fbRes.email || '').trim().toLowerCase();
          let activeMatches = (db.members || []).filter((x) => (
            x && !x.arch && String(x.email || '').trim().toLowerCase() === targetEmail
          ));
          if (!activeMatches.length && Array.isArray(db.applications)) {
            const matchedApps = db.applications.filter((a) => a && String(a.email || '').trim().toLowerCase() === targetEmail && a.phone);
            for (const app of matchedApps) {
              const cand = (db.members || []).find((x) => x && !x.arch && x.phone === app.phone);
              if (cand && !activeMatches.some((u) => u.id === cand.id)) {
                if (!cand.email) cand.email = targetEmail;
                activeMatches.push(cand);
              }
            }
          }
          let m = null;
          if (activeMatches.length === 1) {
            m = activeMatches[0];
          } else if (activeMatches.length > 1) {
            m = reqPhone ? (activeMatches.find((x) => x.phone === reqPhone) || null) : null;
            if (!m) {
              return res.status(400).json({
                ok: false,
                multipleAccounts: true,
                error: 'Multiple borrower profiles share this Gmail. Enter your 10-digit mobile number first, then tap Google Sign-In.'
              });
            }
          }
          if (!m) {
            const adminEmailCfg = String((db.settings && db.settings.adminEmail) || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
            if (adminEmailCfg && targetEmail === adminEmailCfg) {
              return res.status(403).json({
                ok: false,
                error: 'This Google account belongs to Admin. Open Admin Portal (/admin) to sign in to Admin Studio.'
              });
            }
            return res.status(403).json({
              ok: false,
              error: `No active Gangaya Finance borrower profile matches ${targetEmail}. Submit an Application or ask Admin to link this email.`
            });
          }
          if (m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
            return res.status(403).json({ ok: false, blocked: true, error: 'Account blocked by Administrator' });
          }
          if (m.deviceLock && Array.isArray(m.trustedDevices) && m.trustedDevices.length > 0 && devId && !m.trustedDevices.includes(devId)) {
            return res.status(403).json({ ok: false, deviceLocked: true, error: 'Account locked to your trusted phone. Ask Admin / Collector to unlock new device.' });
          }
          m.secVer = m.secVer || 1;
          if (!m.emailVerified) m.emailVerified = true;
          if (!m.activated) m.activated = true;
          const provLabel = (fbRes.providers && fbRes.providers.includes('google.com')) ? 'Google Sign-In' : 'Firebase Email Auth';
          appendAuditLog(db, {
            actor: m.name || m.id,
            ip: callerIp,
            action: 'customer_login_firebase',
            targetId: m.id,
            details: `Borrower authenticated via ${provLabel} (${fbRes.email})`
          });
          const isNative = isNativeAppRequest(req, body);
          const custToken = issueCustomerToken(m, db, isNative);
          await saveDb(db);
          setHttpOnlySessionCookie(res, 'gf_cust_sess', custToken, isNative ? 30 * 86400 : null, req);
          return res.status(200).json({
            ok: true,
            custToken,
            secVer: m.secVer,
            mid: m.id,
            phone: m.phone,
            name: m.name,
            te: m.te,
            vid: m.vid || '',
            hasDob: Boolean(m.dob),
            activated: Boolean(m.activated),
            email: fbRes.email
          });
        }

        if (body.action === 'resend_customer_otp') {
          const rl = await checkRateLimitAsync(`cust_otp_resend:${callerIp}`, 8, 5 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many resend requests. Wait ${rl.retryAfterSec}s.` });
          }
          const challengeId = String(body.challengeId || '').trim();
          const demoResendTok = verifyActionToken(challengeId);
          if (demoResendTok.ok && demoResendTok.data && demoResendTok.data.act === 'demo_cust_otp') {
            const dbDemo = await loadDb();
            if (!isDemoPortalOpen(dbDemo) || Number(demoResendTok.data.demoOpenedAt || 0) !== Number((dbDemo.settings && dbDemo.settings.demoOpenedAt) || 0)) {
              return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account was closed by Admin.' });
            }
            return res.status(200).json({
              ok: true,
              challengeId,
              maskedEmail: 'de**@client.local',
              emailSent: true,
              resendCooldownSec: 60,
              cooldownSec: 60,
              mailStatus: 'FIXED_DEMO_OTP',
              mailCode: 'DEMO_OTP',
              isDemoAccount: true
            });
          }
          const db = await loadDb();
          const useStandaloneOtp = shouldUseStandaloneOtpStore();
          db.pendingCustomerOtp = Array.isArray(db.pendingCustomerOtp) ? db.pendingCustomerOtp : [];
          const ch = await getOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
          if (!ch) {
            return res.status(400).json({ ok: false, error: 'Login OTP session expired. Please sign in again.' });
          }
          if (Date.now() > Number(ch.exp || 0)) {
            await deleteOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
            if (!useStandaloneOtp) await saveDb(db);
            return res.status(400).json({ ok: false, error: 'Login OTP session expired. Please sign in again.' });
          }
          if (Number(ch.tries || 0) >= 5) {
            await deleteOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
            if (!useStandaloneOtp) await saveDb(db);
            return res.status(429).json({ ok: false, error: 'Too many invalid OTP tries. Sign in again.' });
          }
          const now = Date.now();
          const elapsed = now - Number(ch.lastSentAt || 0);
          if (elapsed < OTP_COOLDOWN_MS) {
            const waitSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000));
            res.setHeader('Retry-After', String(waitSec));
            return res.status(429).json({
              ok: false,
              retryAfterSec: waitSec,
              error: `Please wait ${waitSec}s before resending OTP.`
            });
          }
          const cd = await checkOtpCooldownDistributed(`cust_otp:${ch.mid}`, OTP_COOLDOWN_MS, db.otpCooldowns);
          if (!cd.allowed) {
            res.setHeader('Retry-After', String(cd.retryAfterSec));
            return res.status(429).json({
              ok: false,
              retryAfterSec: cd.retryAfterSec,
              error: `Please wait ${cd.retryAfterSec}s before resending OTP.`
            });
          }
          const m = (db.members || []).find((x) => x && x.id === ch.mid && !x.arch);
          if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone]) || !m.email || !isValidEmail(m.email)) {
            return res.status(403).json({ ok: false, error: 'Borrower email unavailable for OTP delivery' });
          }
          const otpCode = String(crypto.randomInt(100000, 1000000));
          ch.codeHash = hashPasswordSha256(otpCode);
          ch.lastSentAt = now;
          ch.exp = now + 10 * 60 * 1000;
          await putOtpChallenge('cust_otp', ch, db.pendingCustomerOtp);
          await touchOtpCooldownDistributed(`cust_otp:${m.id}`, now, db.otpCooldowns);
          touchDbCooldown(db, `cust_otp:${m.id}`, now);
          const mailRes = await sendCustomerLoginOtpEmail(m, otpCode, reqMeta(req), db).catch((err) => {
            captureException(err, { endpoint: '/api/db', action: 'resend_customer_otp' });
            return { ok: false, code: 'MAIL_EXCEPTION', error: (err && err.message) || 'Mail send error' };
          });
          if (!useStandaloneOtp) await saveDb(db);
          const maskedEmail = m.email.replace(/^([^@]{1,2})([^@]*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, Math.max(2, b.length))) + c);
          const cdSec = Math.ceil(OTP_COOLDOWN_MS / 1000);
          return res.status(200).json({
            ok: true,
            challengeId,
            maskedEmail,
            emailSent: Boolean(mailRes && mailRes.ok),
            resendCooldownSec: cdSec,
            cooldownSec: cdSec,
            mailStatus: (mailRes && mailRes.ok) ? 'SENT' : 'DELIVERY_ISSUE',
            mailCode: (mailRes && mailRes.ok) ? 'SENT' : 'MAIL_DELIVERY_ISSUE'
          });
        }

        if (body.action === 'verify_customer_otp') {
          const rl = await checkRateLimitAsync(`cust_otp:${callerIp}`, 25, 5 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many OTP attempts. Wait ${rl.retryAfterSec}s.` });
          }
          const challengeId = String(body.challengeId || '').trim();
          const code = String(body.code || '').trim();
          const demoVerifyTok = verifyActionToken(challengeId);
          if (demoVerifyTok.ok && demoVerifyTok.data && demoVerifyTok.data.act === 'demo_cust_otp') {
            const dbDemo = await loadDb();
            if (!isDemoPortalOpen(dbDemo) || Number(demoVerifyTok.data.demoOpenedAt || 0) !== Number((dbDemo.settings && dbDemo.settings.demoOpenedAt) || 0)) {
              return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed by Admin.' });
            }
            if (!verifyDemoOtp(code)) {
              return res.status(403).json({ ok: false, attemptsLeft: 4, error: 'Incorrect 6-digit login OTP' });
            }
            await loadDemoSandbox(dbDemo);
            const dm = getDemoMember();
            const openedAt = Number((dbDemo.settings && dbDemo.settings.demoOpenedAt) || 0);
            const isNative = isNativeAppRequest(req, body);
            const demoCustTok = signActionToken({
              act: 'cust_session',
              mid: DEMO_MID,
              phone: DEMO_PHONE,
              secVer: 1,
              demo: true,
              demoOpenedAt: openedAt,
              app: isNative ? 1 : 0
            }, 12 * 3600 * 1000);
            setHttpOnlySessionCookie(res, 'gf_cust_sess', demoCustTok, isNative ? 12 * 3600 : null, req);
            return res.status(200).json({
              ok: true,
              custToken: demoCustTok,
              secVer: 1,
              mid: DEMO_MID,
              name: dm.name,
              te: dm.te,
              hasDob: true,
              activated: true,
              isDemoAccount: true,
              demoOpenedAt: openedAt
            });
          }
          const db = await loadDb();
          const useStandaloneOtp = shouldUseStandaloneOtpStore();
          db.pendingCustomerOtp = Array.isArray(db.pendingCustomerOtp) ? db.pendingCustomerOtp : [];
          const ch = await getOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
          if (!ch) {
            return res.status(400).json({ ok: false, error: 'Login OTP session expired. Please sign in again.' });
          }
          if (Date.now() > Number(ch.exp || 0)) {
            await deleteOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
            if (!useStandaloneOtp) await saveDb(db);
            return res.status(400).json({ ok: false, error: 'Login OTP expired. Please sign in again.' });
          }
          if (Number(ch.tries || 0) >= 5) {
            await deleteOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
            if (!useStandaloneOtp) await saveDb(db);
            return res.status(429).json({ ok: false, error: 'Too many invalid OTP tries. Sign in again.' });
          }
          if (!/^\d{6}$/.test(code) || !safeEqual(hashPasswordSha256(code), ch.codeHash)) {
            ch.tries = Number(ch.tries || 0) + 1;
            await putOtpChallenge('cust_otp', ch, db.pendingCustomerOtp);
            if (!useStandaloneOtp) await saveDb(db);
            return res.status(403).json({ ok: false, attemptsLeft: Math.max(0, 5 - ch.tries), error: 'Incorrect 6-digit login OTP' });
          }
          await deleteOtpChallenge('cust_otp', challengeId, db.pendingCustomerOtp);
          await deleteOtpChallenge('cust_otp_latest', 'latest_' + ch.mid, null);
          const m = (db.members || []).find((x) => x && x.id === ch.mid && !x.arch);
          if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
            return res.status(403).json({ ok: false, error: 'Account unavailable' });
          }
          m.secVer = m.secVer || 1;
          appendAuditLog(db, { actor: m.name || m.id, ip: callerIp, action: 'customer_login_otp', targetId: m.id, details: 'Borrower authenticated via Password + CAPTCHA + Email OTP' });
          const isNative = isNativeAppRequest(req, body);
          const custToken = issueCustomerToken(m, db, isNative);
          await saveDb(db);
          setHttpOnlySessionCookie(res, 'gf_cust_sess', custToken, isNative ? 30 * 86400 : null, req);
          return res.status(200).json({
            ok: true,
            custToken,
            secVer: m.secVer,
            mid: m.id,
            name: m.name,
            te: m.te,
            hasDob: Boolean(m.dob),
            activated: Boolean(m.activated)
          });
        }

        if (body.action === 'ping_activity') {
          const db = await loadDb();
          const s = getStaffSession(req, body, db);
          if (s.ok && s.nonce) {
            touchSessionActivity(db, { nonce: s.nonce });
            await saveDb(db);
            return res.status(200).json({ ok: true, active: true, role: s.role });
          }
          const cTok = extractCustomerTokenFromReq(req, body);
          const cRes = verifyCustomerTokenWithDb(cTok, db);
          if (cRes && cRes.isDemo) {
            return res.status(200).json({ ok: true, active: true, role: 'c', isReadOnlyDemo: true });
          }
          if (cRes && cRes.nonce) {
            touchSessionActivity(db, { nonce: cRes.nonce });
            await saveDb(db);
            return res.status(200).json({ ok: true, active: true, role: 'c' });
          }
          return res.status(401).json({ ok: false, expired: true, error: 'Session expired due to inactivity' });
        }

        if (body.action === 'customer_logout') {
          const db = await loadDb();
          const tok = extractCustomerTokenFromReq(req, body);
          if (tok) {
            const parsedTok = verifyActionToken(tok);
            if (parsedTok.ok && parsedTok.data && parsedTok.data.nonce) {
              db.revokedNonces = Array.isArray(db.revokedNonces) ? db.revokedNonces : [];
              if (!db.revokedNonces.includes(parsedTok.data.nonce)) {
                db.revokedNonces.push(parsedTok.data.nonce);
                if (db.revokedNonces.length > 500) db.revokedNonces = db.revokedNonces.slice(-500);
                await saveDb(db);
              }
            }
          }
          clearHttpOnlySessionCookie(res, 'gf_cust_sess', req);
          return res.status(200).json({ ok: true, signedOut: true });
        }

        if (body.action === 'clear_browser_session') {
          clearHttpOnlySessionCookie(res, 'gf_cust_sess', req);
          clearHttpOnlySessionCookie(res, 'gf_staff_sess', req);
          return res.status(200).json({ ok: true, signedOut: true, cleared: true });
        }

        if (body.action === 'customer_setup_security') {
          const rl = checkRateLimit(`cust_setup:${callerIp}`, 15, 10 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
          }
          const db = await loadDb();
          const phone = String(body.phone || '').trim();
          const dob = String(body.dob || '').trim();
          const password = String(body.password || '');
          const m = (db.members || []).find((x) => x && x.phone === phone && !x.arch);
          if (!m) return res.status(404).json({ ok: false, error: 'Mobile number not registered' });
          if (m.blocked || (db.blockedPhones && db.blockedPhones[phone])) {
            return res.status(403).json({ ok: false, error: 'Account restricted by Administrator' });
          }
          if (m.pass) {
            return res.status(409).json({ ok: false, error: 'Password already set. Use Sign In or Forgot Password reset link.' });
          }
          if (m.dob && dob && m.dob !== dob) {
            return res.status(403).json({ ok: false, error: 'Date of Birth does not match registered record.' });
          }
          const check = validateStrongPassword(password, { name: m.name, te: m.te, phone: m.phone, dob: m.dob || dob });
          if (!check.ok) {
            return res.status(400).json({ ok: false, error: check.error });
          }
          m.dob = check.dob;
          m.pass = hashPasswordScrypt(password);
          m.hasPass = true;
          m.secVer = (m.secVer || 1);
          if (!m.consent) m.consent = { ts: Date.now(), by: 'self' };
          let activationSent = false;
          if (m.email && isValidEmail(m.email) && !m.activated) {
            const actTok = signActionToken({ act: 'cust_activate', mid: m.id, phone: m.phone, email: m.email }, 7 * 86400 * 1000);
            const actRes = await sendAccountActivationEmail(m, actTok, db).catch(() => ({ ok: false }));
            activationSent = Boolean(actRes && actRes.ok);
          }
          appendAuditLog(db, { actor: m.name || m.id, ip: callerIp, action: 'customer_setup_security', targetId: m.id, details: 'Initial strong password & DOB set' });
          const isNative = isNativeAppRequest(req, body);
          const setupTok = issueCustomerToken(m, db, isNative);
          await saveDb(db);
          const sanM = Object.assign({}, m);
          delete sanM.pass;
          sanM.hasPass = true;
          sanM.hasDob = true;
          setHttpOnlySessionCookie(res, 'gf_cust_sess', setupTok, isNative ? 30 * 86400 : null, req);
          return res.status(200).json({
            ok: true,
            custToken: setupTok,
            secVer: m.secVer,
            activationSent,
            member: sanM
          });
        }

        if (body.action === 'customer_change_password') {
          const rl = checkRateLimit(`cust_chpw:${callerIp}`, 12, 10 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
          }
          const db = await loadDb();
          const auth = (body._auth && typeof body._auth === 'object') ? body._auth : {};
          const tokStr = extractCustomerTokenFromReq(req, body) || auth.custToken || '';
          const tokM = tokStr ? verifyCustomerToken(tokStr, db) : null;
          if (tokM && isDemoMember(tokM)) {
            if (!isDemoPortalOpen(db)) return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed.' });
            return res.status(200).json({
              ok: true,
              custToken: tokStr,
              secVer: 1,
              dob: String(body.dob || '1995-01-01').trim(),
              isDemoAccount: true,
              message: 'PIN updated for active Demo preview session only (not stored in real DB).'
            });
          }
          const m = tokM || (db.members || []).find((x) => x && x.phone === String(body.phone || auth.phone || '').trim() && !x.arch);
          if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
            return res.status(403).json({ ok: false, error: 'Authentication required' });
          }
          const oldPass = String(body.oldPassword || '');
          const oldHash = String(auth.oldPassHash || auth.passHash || '');
          const sessionOk = Boolean(tokM && tokM.id === m.id);
          const passMatchOk = Boolean(m.pass && verifyStoredPassword(oldPass, oldHash, m.pass));
          if (!sessionOk && !passMatchOk) {
            return res.status(403).json({ ok: false, error: 'Current password or verified session is required' });
          }
          if (m.pass && !passMatchOk) {
            return res.status(403).json({ ok: false, error: 'Current password does not match' });
          }
          const dobIn = String(body.dob || '').trim() || m.dob || '';
          if (m.dob && dobIn && m.dob !== dobIn) {
            return res.status(403).json({ ok: false, error: 'Date of Birth does not match registered DOB' });
          }
          const check = validateStrongPassword(body.newPassword, { name: m.name, te: m.te, phone: m.phone, dob: dobIn });
          if (!check.ok) {
            return res.status(400).json({ ok: false, error: check.error });
          }
          m.dob = check.dob;
          m.pass = hashPasswordScrypt(body.newPassword);
          m.hasPass = true;
          m.secVer = (m.secVer || 1) + 1;
          appendAuditLog(db, { actor: m.name || m.id, ip: callerIp, action: 'customer_change_password', targetId: m.id, details: 'Strong password rotated' });
          const isNativePwd = isNativeAppRequest(req, body);
          const rotatedCustTok = issueCustomerToken(m, db, isNativePwd);
          await saveDb(db);
          setHttpOnlySessionCookie(res, 'gf_cust_sess', rotatedCustTok, isNativePwd ? 30 * 86400 : null, req);
          if (m.email && isValidEmail(m.email)) {
            await sendCustomerEmail(m.email, {
              badge: 'PASSWORD UPDATED ✓',
              title: 'Your Gangaya Finance Password Was Updated',
              subject: `[Gangaya Finance] Password Changed Successfully`,
              pairs: [['Account Holder', m.name], ['Mobile', m.phone], ['Security Action', 'Password changed & all other sessions signed out']]
            }, db).catch(() => {});
          }
          return res.status(200).json({
            ok: true,
            custToken: rotatedCustTok,
            secVer: m.secVer,
            dob: m.dob
          });
        }

        if (body.action === 'request_password_reset') {
          const rl = checkRateLimit(`pwd_reset:${callerIp}`, 5, 10 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Too many reset requests. Try again in ${rl.retryAfterSec}s.` });
          }
          const db = await loadDb();
          const phone = String(body.phone || '').trim();
          const dobParsed = parseValidDob(body.dob);
          if (!isValidPhone(phone)) return res.status(400).json({ ok: false, error: 'Enter a valid 10-digit mobile number' });
          if (!dobParsed) return res.status(400).json({ ok: false, error: 'Enter a valid Date of Birth (YYYY-MM-DD)' });
          const m = (db.members || []).find((x) => x && x.phone === phone && !x.arch);
          if (!m) return res.status(404).json({ ok: false, error: 'Mobile number is not registered' });
          if (m.blocked || (db.blockedPhones && db.blockedPhones[phone])) {
            return res.status(403).json({ ok: false, error: 'Account restricted by Administrator' });
          }
          if (m.dob && m.dob !== dobParsed.dob) {
            return res.status(403).json({ ok: false, error: 'Date of Birth does not match registered record' });
          }
          if (!m.email || !isValidEmail(m.email)) {
            return res.status(400).json({ ok: false, error: 'No email registered on this account. Submit the Application form to register your email first.' });
          }
          if (!m.dob) m.dob = dobParsed.dob;
          const cd = checkDbCooldown(db, `pwd_reset:${m.id}`, OTP_COOLDOWN_MS);
          if (!cd.allowed) {
            res.setHeader('Retry-After', String(cd.retryAfterSec));
            return res.status(429).json({ ok: false, retryAfterSec: cd.retryAfterSec, error: `Please wait ${cd.retryAfterSec}s before requesting another password reset link.` });
          }
          touchDbCooldown(db, `pwd_reset:${m.id}`);
          const resetToken = signActionToken({ act: 'cust_pwd_reset', mid: m.id, phone: m.phone }, 30 * 60 * 1000);
          const sent = await sendPasswordResetEmail(m, resetToken, db);
          await saveDb(db);
          if (!sent || !sent.ok) {
            return res.status(500).json({ ok: false, error: (sent && sent.error) || 'Failed to send reset link' });
          }
          const maskedEmail = m.email.replace(/^([^@]{1,2})([^@]*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, Math.max(2, b.length))) + c);
          return res.status(200).json({ ok: true, maskedEmail });
        }

        if (body.action === 'verify_reset_token') {
          const db = await loadDb();
          const tok = verifyActionToken(body.token);
          if (!tok.ok || !tok.data || tok.data.act !== 'cust_pwd_reset') {
            return res.status(tok.expired ? 410 : 400).json({
              ok: false,
              expired: Boolean(tok.expired),
              reasonCode: tok.expired ? 'EXPIRED' : 'INVALID',
              error: tok.expired
                ? 'Password reset link has expired (30-min validity). Request a new link below.'
                : 'Password reset link is invalid or corrupted. Request a new link below.'
            });
          }
          const used = Array.isArray(db.usedActionNonces) ? db.usedActionNonces : [];
          if (tok.data.nonce && used.some((n) => n && n.nonce === tok.data.nonce)) {
            return res.status(409).json({
              ok: false,
              used: true,
              reasonCode: 'ALREADY_USED',
              error: 'This password reset link was already used and expired. Request a new reset link below.'
            });
          }
          const m = (db.members || []).find((x) => x && x.id === tok.data.mid && !x.arch);
          if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
            return res.status(404).json({ ok: false, reasonCode: 'UNAVAILABLE', error: 'Borrower account unavailable' });
          }
          return res.status(200).json({ ok: true, name: m.name, phone: m.phone, hasDob: Boolean(m.dob) });
        }

        if (body.action === 'complete_password_reset') {
          const db = await loadDb();
          const tok = verifyActionToken(body.token);
          if (!tok.ok || !tok.data || tok.data.act !== 'cust_pwd_reset') {
            return res.status(400).json({ ok: false, error: 'Password reset link is invalid or expired.' });
          }
          db.usedActionNonces = Array.isArray(db.usedActionNonces) ? db.usedActionNonces : [];
          if (tok.data.nonce && db.usedActionNonces.some((n) => n && n.nonce === tok.data.nonce)) {
            return res.status(409).json({ ok: false, error: 'This reset link was already used.' });
          }
          const m = (db.members || []).find((x) => x && x.id === tok.data.mid && !x.arch);
          if (!m) return res.status(404).json({ ok: false, error: 'Account not found' });
          const dobIn = String(body.dob || '').trim() || m.dob || '';
          if (m.dob && dobIn && m.dob !== dobIn) {
            return res.status(403).json({ ok: false, error: 'Date of Birth does not match account record' });
          }
          const check = validateStrongPassword(body.password, { name: m.name, te: m.te, phone: m.phone, dob: dobIn });
          if (!check.ok) {
            return res.status(400).json({ ok: false, error: check.error });
          }
          m.dob = check.dob;
          m.pass = hashPasswordScrypt(body.password);
          m.hasPass = true;
          m.activated = true;
          m.emailVerified = true;
          m.secVer = (m.secVer || 1) + 1;
          if (tok.data.nonce) db.usedActionNonces = db.usedActionNonces.concat([{ nonce: tok.data.nonce, ts: Date.now() }]).slice(-250);
          appendAuditLog(db, { actor: m.name || m.id, ip: callerIp, action: 'complete_password_reset', targetId: m.id, details: 'Password reset via email link' });
          await saveDb(db);
          if (m.email && isValidEmail(m.email)) {
            await sendCustomerEmail(m.email, {
              badge: 'PASSWORD RESET COMPLETE ✓',
              title: 'Password Successfully Reset',
              subject: '[Gangaya Finance] Password Reset Confirmation',
              pairs: [['Account Holder', m.name], ['Mobile', m.phone], ['Status', 'Strong Password Active ✓']]
            }, db).catch(() => {});
          }
          return res.status(200).json({ ok: true, phone: m.phone, name: m.name });
        }

        if (body.action === 'request_activation_email') {
          const rl = checkRateLimit(`act_email:${callerIp}`, 6, 10 * 60 * 1000);
          if (!rl.allowed) {
            res.setHeader('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({ ok: false, error: `Please wait ${rl.retryAfterSec}s before requesting another link.` });
          }
          const db = await loadDb();
          const auth = (body._auth && typeof body._auth === 'object') ? body._auth : {};
          const tokStr = extractCustomerTokenFromReq(req, body) || auth.custToken || '';
          const tokM = tokStr ? verifyCustomerToken(tokStr, db) : null;
          if (tokM && isDemoMember(tokM)) {
            if (!isDemoPortalOpen(db)) return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed.' });
            const sbAct = await applyDemoSandboxUpdate(db, { members: [{ id: DEMO_MID, phone: DEMO_PHONE, activated: true }] });
            const dmAct = (sbAct && sbAct.members && sbAct.members[0]) || tokM;
            return res.status(200).json({ ok: true, simulated: true, isDemoAccount: true, to: dmAct.email || 'demo@client.local' });
          }
          const m = tokM || (db.members || []).find((x) => x && !x.arch && ((body.mid && x.id === body.mid) || (body.phone && x.phone === body.phone)));
          if (!m) return res.status(404).json({ ok: false, error: 'Member not found' });
          const staffSess = getStaffSession(req, body, db);
          const authorized = Boolean(staffSess.ok && staffSess.role === 'a') || Boolean(tokM && tokM.id === m.id) || (auth.phone === m.phone && (!m.pass || safeEqual(auth.passHash, m.pass)));
          if (!authorized) return res.status(403).json({ ok: false, error: 'Authentication required' });
          if (!m.email || !isValidEmail(m.email)) {
            return res.status(400).json({ ok: false, error: 'Add an email address via Application form first.' });
          }
          const cdAct = checkDbCooldown(db, `act_email:${m.id}`, OTP_COOLDOWN_MS);
          if (!cdAct.allowed) {
            res.setHeader('Retry-After', String(cdAct.retryAfterSec));
            return res.status(429).json({ ok: false, retryAfterSec: cdAct.retryAfterSec, error: `Please wait ${cdAct.retryAfterSec}s before requesting another activation email.` });
          }
          touchDbCooldown(db, `act_email:${m.id}`);
          const actTok = signActionToken({ act: 'cust_activate', mid: m.id, phone: m.phone, email: m.email }, 7 * 86400 * 1000);
          const sent = await sendAccountActivationEmail(m, actTok, db);
          await saveDb(db);
          return res.status(200).json(Object.assign({ ok: Boolean(sent && sent.ok), to: m.email }, sent));
        }

        if (body.action === 'dpdp_request') {
          const db = await loadDb();
          const tokStr = extractCustomerTokenFromReq(req, body);
          const m = (tokStr ? verifyCustomerToken(tokStr, db) : null) || verifyCustomerWriteAuth(body._auth, db);
          if (!m) {
            return res.status(403).json({ ok: false, error: 'Sign in required to submit a DPDP data request' });
          }
          const reqType = body.reqType === 'export' ? 'export' : 'erasure';
          if (isDemoMember(m)) {
            if (!isDemoPortalOpen(db)) return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed.' });
            const sbDpdp = await loadDemoSandbox(db);
            const dm = (sbDpdp && sbDpdp.members && sbDpdp.members[0]) || m;
            if (reqType === 'export') {
              return res.status(200).json({
                ok: true,
                reqType: 'export',
                isDemoAccount: true,
                exportData: {
                  exportedAt: new Date().toISOString(),
                  demoPreviewOnly: true,
                  member: dm,
                  txns: (sbDpdp && sbDpdp.txns) || [],
                  rcpts: (sbDpdp && sbDpdp.rcpts) || [],
                  proofs: (sbDpdp && sbDpdp.proofs) || []
                }
              });
            }
            return res.status(200).json({ ok: true, simulated: true, isDemoAccount: true, message: 'Demo erasure request preview acknowledged (not stored in real DB).' });
          }
          const reason = String(body.reason || '').trim().slice(0, 240);
          const bal = computeBorrowerBalancesPaise(db, m.id);
          db.dpdpRequests = Array.isArray(db.dpdpRequests) ? db.dpdpRequests : [];

          if (reqType === 'export') {
            const safeMember = Object.assign({}, m);
            delete safeMember.pass;
            const exportBundle = {
              exportedAt: new Date().toISOString(),
              member: safeMember,
              txns: (db.txns || []).filter((t) => t && t.mid === m.id),
              rcpts: (db.rcpts || []).filter((r) => r && r.mid === m.id),
              balances: bal
            };
            appendAuditLog(db, { actor: m.name || m.id, ip: callerIp, action: 'dpdp_data_export', targetId: m.id, details: 'Borrower downloaded DPDP JSON export' });
            await saveDb(db);
            return res.status(200).json({ ok: true, reqType: 'export', exportData: exportBundle });
          }

          if (bal.dueRs > 0) {
            return res.status(409).json({
              ok: false,
              error: `Cannot erase account while active loan balance (Rs. ${bal.dueRs}) remains unsettled.`,
              due: bal.dueRs
            });
          }
          const dup = db.dpdpRequests.find((r) => r && r.mid === m.id && r.status === 'pending_admin');
          if (!dup) {
            db.dpdpRequests.unshift({
              id: 'DPDP' + Date.now().toString(36).toUpperCase(),
              mid: m.id,
              name: m.name,
              phone: m.phone,
              reqType: 'erasure',
              reason: reason || 'Borrower requested account erasure under DPDP Act',
              dueAtRequest: bal.dueRs,
              status: 'pending_admin',
              ts: Date.now()
            });
            appendAuditLog(db, { actor: m.name || m.id, ip: callerIp, action: 'dpdp_erasure_requested', targetId: m.id, details: 'Pending Admin approval' });
            await saveDb(db);
            runInBackground(() => notifyAdminEvent('support_message', { mid: m.id, name: m.name, phone: m.phone, text: `[DPDP Erasure Request] ${m.name} (${m.phone}) requested account erasure: ${reason || 'DPDP Act right to erasure'}` }, db).catch(() => {}), 'dpdp_erasure_mail');
          }
          return res.status(200).json({ ok: true, reqType: 'erasure', status: 'pending_admin' });
        }

        if (body.action === 'process_dpdp_request') {
          const db = await loadDb();
          const sess = getStaffSession(req, body, db);
          if (!sess.ok || sess.role !== 'a') {
            return res.status(403).json({ ok: false, error: 'Admin authorization required to process DPDP erasure' });
          }
          db.dpdpRequests = Array.isArray(db.dpdpRequests) ? db.dpdpRequests : [];
          const reqItem = db.dpdpRequests.find((r) => r && r.id === String(body.requestId || ''));
          if (!reqItem) return res.status(404).json({ ok: false, error: 'DPDP request not found' });
          const decision = body.decision === 'reject' ? 'rejected' : 'erased';
          if (decision === 'rejected') {
            reqItem.status = 'rejected';
            reqItem.resolvedAt = Date.now();
            reqItem.resolvedBy = 'Admin';
            appendAuditLog(db, { actor: 'Admin', ip: callerIp, action: 'dpdp_erasure_rejected', targetId: reqItem.mid, details: reqItem.id });
            await saveDb(db);
            return res.status(200).json({ ok: true, status: 'rejected' });
          }
          const m = (db.members || []).find((x) => x && x.id === reqItem.mid);
          if (m) {
            const bal = computeBorrowerBalancesPaise(db, m.id);
            if (bal.dueRs > 0) {
              return res.status(409).json({ ok: false, error: `Active loan due Rs. ${bal.dueRs} must be settled before erasure` });
            }
            const anonTag = 'Erased User #' + String(m.id).slice(-4).toUpperCase();
            m.name = anonTag;
            m.te = anonTag;
            m.phone = '0000000000';
            m.email = '';
            m.address = '';
            m.dob = '';
            m.aadhaar = '';
            m.pass = '';
            m.hasPass = false;
            m.arch = true;
            m.erasedAt = Date.now();
            if (db.kyc && db.kyc[m.id]) delete db.kyc[m.id];
            if (db.chats && db.chats[m.id]) delete db.chats[m.id];
          }
          reqItem.status = 'erased';
          reqItem.resolvedAt = Date.now();
          reqItem.resolvedBy = 'Admin';
          appendAuditLog(db, { actor: 'Admin', ip: callerIp, action: 'dpdp_erasure_executed', targetId: reqItem.mid, details: `Anonymized PII for ${reqItem.id}` });
          await saveDb(db);
          return res.status(200).json({ ok: true, status: 'erased', dpdpRequests: db.dpdpRequests });
        }

        const publicSecActions = ['lock', 'appeal'];
        const adminSecActions = ['unlock', 'unlockAll', 'block', 'unblock', 'blockPhone', 'unblockPhone'];
        const secActions = publicSecActions.concat(adminSecActions);

        if (secActions.includes(body.action)) {
          const db = await loadDb();
          if (adminSecActions.includes(body.action)) {
            const sess = getStaffSession(req, body, db);
            if (!sess.ok || sess.role !== 'a') {
              return res.status(403).json({ ok: false, error: 'Unauthorized: Admin authentication required for security changes' });
            }
          }
          db.locks = (db.locks && typeof db.locks === 'object') ? db.locks : {};
          db.blocked = (db.blocked && typeof db.blocked === 'object') ? db.blocked : {};
          db.blockedPhones = (db.blockedPhones && typeof db.blockedPhones === 'object') ? db.blockedPhones : {};
          const meta = reqMeta(req);
          const secResp = extra => Object.assign({ ok: true, timestamp: Date.now(), cloud: true, locks: db.locks, blocked: db.blocked, blockedPhones: db.blockedPhones }, extra || {});

          if (body.action === 'lock' && body.dev && typeof body.dev === 'string') {
            if (db.blocked[body.dev]) {
              return res.status(200).json(secResp({ blockedDev: true }));
            }
            const prev = db.locks[body.dev] || {};
            const entry = (body.entry && typeof body.entry === 'object') ? body.entry : {};
            db.locks[body.dev] = Object.assign({}, prev, {
              ts: entry.ts || prev.ts || Date.now(),
              appeal: typeof entry.appeal === 'string' ? entry.appeal.slice(0, 300) : (prev.appeal || ''),
              appealWho: typeof entry.appealWho === 'string' ? entry.appealWho.slice(0, 120) : (prev.appealWho || ''),
              appealTs: entry.appealTs || prev.appealTs || undefined,
              ua: entry.ua || prev.ua || '',
              uaRaw: meta.uaRaw || entry.uaRaw || prev.uaRaw || '',
              ip: meta.ip || prev.ip || '',
              city: meta.city || prev.city || '',
              region: meta.region || prev.region || '',
              country: meta.country || prev.country || '',
              screen: entry.screen || prev.screen || '',
              tz: entry.tz || prev.tz || '',
              attemptedRole: entry.attemptedRole || prev.attemptedRole || '',
              attemptsLog: Array.isArray(entry.attemptsLog) ? entry.attemptsLog.slice(-6) : (prev.attemptsLog || []),
              knownUser: (entry.knownUser && typeof entry.knownUser === 'object') ? entry.knownUser : (prev.knownUser || null)
            });
            await saveDb(db);
            runInBackground(() => notifyAdminEvent('device_lock', { dev: body.dev, entry: db.locks[body.dev] }, db).catch(() => {}), 'device_lock_mail');
            return res.status(200).json(secResp());
          }
          if (body.action === 'appeal' && body.dev && typeof body.dev === 'string') {
            if (db.blocked[body.dev]) {
              return res.status(200).json(secResp({ blockedDev: true }));
            }
            if (!db.locks[body.dev]) {
              return res.status(200).json(secResp({ unlocked: true }));
            }
            db.locks[body.dev].appeal = String(body.appeal || '').slice(0, 300);
            if (typeof body.appealWho === 'string') db.locks[body.dev].appealWho = body.appealWho.trim().slice(0, 120);
            db.locks[body.dev].appealTs = body.appealTs || Date.now();
            if (meta.ip && !db.locks[body.dev].ip) db.locks[body.dev].ip = meta.ip;
            if (meta.city && !db.locks[body.dev].city) db.locks[body.dev].city = meta.city;
            if (meta.region && !db.locks[body.dev].region) db.locks[body.dev].region = meta.region;
            await saveDb(db);
            runInBackground(() => notifyAdminEvent('device_appeal', { dev: body.dev, appeal: db.locks[body.dev].appeal, entry: db.locks[body.dev] }, db).catch(() => {}), 'device_appeal_mail');
            return res.status(200).json(secResp());
          }
          if (body.action === 'unlock' && body.dev && typeof body.dev === 'string') {
            delete db.locks[body.dev];
            await saveDb(db);
            return res.status(200).json(secResp());
          }
          if (body.action === 'unlockAll') {
            db.locks = {};
            await saveDb(db);
            return res.status(200).json(secResp());
          }
          if (body.action === 'block' && body.dev && typeof body.dev === 'string') {
            const fromLock = db.locks[body.dev] || {};
            const extra = (body.entry && typeof body.entry === 'object') ? body.entry : {};
            db.blocked[body.dev] = Object.assign({}, fromLock, extra, {
              ts: Date.now(),
              lockTs: fromLock.ts || extra.lockTs || undefined,
              reason: String(body.reason || extra.reason || 'Blocked by Admin').slice(0, 200),
              blockedBy: 'Admin'
            });
            delete db.locks[body.dev];
            await saveDb(db);
            return res.status(200).json(secResp());
          }
          if (body.action === 'unblock' && body.dev && typeof body.dev === 'string') {
            delete db.blocked[body.dev];
            await saveDb(db);
            return res.status(200).json(secResp());
          }
          if (body.action === 'blockPhone' && body.phone && typeof body.phone === 'string') {
            const ph = body.phone.trim();
            db.blockedPhones[ph] = {
              ts: Date.now(),
              name: String(body.name || '').slice(0, 80),
              reason: String(body.reason || 'Blocked by Admin').slice(0, 200)
            };
            if (Array.isArray(db.members)) {
              db.members.forEach(m => { if (m && m.phone === ph) m.blocked = true; });
            }
            await saveDb(db);
            return res.status(200).json(secResp());
          }
          if (body.action === 'unblockPhone' && body.phone && typeof body.phone === 'string') {
            const ph = body.phone.trim();
            delete db.blockedPhones[ph];
            if (Array.isArray(db.members)) {
              db.members.forEach(m => { if (m && m.phone === ph) m.blocked = false; });
            }
            await saveDb(db);
            return res.status(200).json(secResp());
          }
          return res.status(400).json({ error: 'Invalid security action' });
        }

        if (req.query && req.query.blockedPath === '1') {
          return res.status(404).json({ ok: false, error: 'Not found' });
        }
        const cloudDb = await loadDb({ fresh: true });
        const idemKey = String((req.headers && req.headers['x-idempotency-key']) || (body && body.idempotencyKey) || '').trim().slice(0, 80);
        if (idemKey) {
          cloudDb.recentIdempotencyKeys = Array.isArray(cloudDb.recentIdempotencyKeys) ? cloudDb.recentIdempotencyKeys : [];
          const hit = cloudDb.recentIdempotencyKeys.find((x) => x && x.k === idemKey && (Date.now() - Number(x.ts || 0)) < 120000);
          if (hit) {
            return res.status(200).json(Object.assign({ ok: true, deduplicated: true, _rev: Number(cloudDb._rev || 1) }, hit.res || {}));
          }
        }
        const reqHdrs = req.headers || {};
        const hasExplicitCustIntent = Boolean(reqHdrs['x-cust-token'] || (body && body._auth && body._auth.role === 'c'));
        const hasExplicitStaffProof = Boolean(reqHdrs['x-staff-token'] || reqHdrs.authorization || reqHdrs.Authorization || (body && body.staffToken));
        const staffSess = (hasExplicitCustIntent && !hasExplicitStaffProof) ? { ok: false } : getStaffSession(req, body, cloudDb);
        const isStaffWrite = Boolean(staffSess.ok);
        const isAdminRole = Boolean(staffSess.ok && staffSess.role === 'a');
        const cookieCustTok = extractCustomerTokenFromReq(req, body);
        const cookieCustM = !isStaffWrite && cookieCustTok ? verifyCustomerToken(cookieCustTok, cloudDb) : null;
        const custMember = !isStaffWrite ? (cookieCustM || verifyCustomerWriteAuth(body._auth, cloudDb)) : null;
        if (!isStaffWrite && !custMember) {
          return res.status(403).json({ ok: false, error: 'Unauthorized database write rejected' });
        }

        if (!isStaffWrite && custMember) {
          if (isDemoMember(custMember)) {
            if (!isDemoPortalOpen(cloudDb)) {
              return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed by Admin.' });
            }
            if (['create_deposit', 'submit_deposit_proof', 'close_deposit', 'request_restructure', 'save_guarantor'].includes(String(body.action || ''))) {
              const demoRes = await applyDemoBankingAction(cloudDb, String(body.action), body);
              return res.status(demoRes.status).json(demoRes.body);
            }
            const updatedSb = await applyDemoSandboxUpdate(cloudDb, body);
            return res.status(200).json({
              ok: true,
              timestamp: Date.now(),
              cloud: true,
              scoped: 'customer',
              isDemoAccount: true,
              _rev: Number((updatedSb && updatedSb._rev) || Date.now()),
              custToken: cookieCustTok || ''
            });
          }
          const pendingReqs = computePendingFieldRequests(cloudDb, custMember);
          if (pendingReqs.length > 0) {
            return res.status(403).json({
              ok: false,
              fieldRequestRequired: true,
              pendingFieldRequests: pendingReqs,
              error: 'Complete and submit all Admin-required field(s) before accessing or updating your portal.'
            });
          }

          if (body.action === 'create_deposit') {
            if (body.termsAccepted !== true) {
              return res.status(400).json({ ok: false, error: 'Please read and confirm Deposit Terms & Premature Foreclosure Policy before opening FD/RD.' });
            }
            const type = body.type === 'rd' ? 'rd' : 'fd';
            const plan = getDepositPlan(body.planCode, type);
            const amt = Math.round(Number(body.amount || 0));
            if (!Number.isInteger(amt) || amt < plan.minAmt || amt > plan.maxAmt) {
              return res.status(400).json({ ok: false, error: `Deposit amount must be Rs. ${plan.minAmt} to Rs. ${plan.maxAmt}` });
            }
            const today = istDate();
            const nominee = String(body.nominee || '').trim().slice(0, 80);
            const utr = String(body.utr || '').trim();
            const imgClean = body.img ? sanitizeImageData(body.img) : '';
            if (utr && !/^\d{12}$/.test(utr)) return res.status(400).json({ ok: false, error: 'UTR must be exactly 12 digits' });
            if (utr && !imgClean) return res.status(400).json({ ok: false, error: 'Payment screenshot is required whenever submitting a 12-digit UTR' });
            if (!utr && imgClean) return res.status(400).json({ ok: false, error: '12-digit UTR number is required with payment screenshot' });
            if (utr) {
              const dupUtr = (cloudDb.txns || []).some((t) => t && String(t.utr || '') === utr)
                || (cloudDb.proofs || []).some((p) => p && p.status !== 'rejected' && String(p.utr || '') === utr)
                || (cloudDb.depositProofs || []).some((dp) => dp && dp.status !== 'rejected' && String(dp.utr || '') === utr);
              if (dupUtr) return res.status(409).json({ ok: false, error: 'Duplicate UTR reference number already submitted' });
            }
            const metrics = computeDepositMetrics({
              planCode: plan.code,
              type: plan.type,
              principal: type === 'fd' ? amt : 0,
              installmentAmt: type === 'rd' ? amt : 0,
              startDate: today,
              paidInstallments: 1,
              totalDeposited: amt
            }, today);
            const depId = 'dep_' + crypto.randomBytes(4).toString('hex');
            const certNo = (type === 'rd' ? 'GFRD' : 'GFFD') + String(Date.now()).slice(-6);
            const hasProof = Boolean(utr && imgClean);
            const dep = {
              id: depId,
              certNo,
              mid: custMember.id,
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
              certIssuedAt: 0,
              status: hasProof ? 'pending_verify' : 'pending_proof',
              nominee: nominee || 'Family Nominee',
              ts: Date.now(),
              updatedAt: Date.now()
            };
            cloudDb.deposits = Array.isArray(cloudDb.deposits) ? cloudDb.deposits : [];
            cloudDb.depositProofs = Array.isArray(cloudDb.depositProofs) ? cloudDb.depositProofs : [];
            cloudDb.deposits.unshift(dep);
            let createdDepProof = null;
            if (hasProof) {
              createdDepProof = {
                id: 'dpf_' + crypto.randomBytes(4).toString('hex'),
                depositId: depId,
                certNo,
                mid: custMember.id,
                type: plan.type,
                amt,
                utr,
                img: imgClean,
                status: 'pending',
                d: today,
                ts: Date.now(),
                updatedAt: Date.now()
              };
              cloudDb.depositProofs.unshift(createdDepProof);
            }
            appendAuditLog(cloudDb, { actor: custMember.name || custMember.id, ip: callerIp, action: 'deposit_created', targetId: certNo, details: `${plan.code} amt=${amt} proof=${hasProof}` });
            const dSave = await saveDb(cloudDb);
            if (hasProof) {
              runInBackground(() => notifyAdminEvent('payment_proof', {
                mid: custMember.id,
                amt,
                utr,
                id: certNo,
                gatewayApp: `${plan.code} Deposit Proof`,
                submissionReceiptNo: certNo
              }, cloudDb), 'fd_proof_mail');
            }
            return res.status(200).json({ ok: true, cloud: Boolean(dSave.cloud), _rev: dSave._rev, deposit: dep, depositProof: createdDepProof ? Object.assign({}, createdDepProof, { img: undefined, hasImg: true }) : null, metrics });
          }

          if (body.action === 'submit_deposit_proof') {
            cloudDb.deposits = Array.isArray(cloudDb.deposits) ? cloudDb.deposits : [];
            cloudDb.depositProofs = Array.isArray(cloudDb.depositProofs) ? cloudDb.depositProofs : [];
            const dep = cloudDb.deposits.find((d) => d && d.id === String(body.depositId || '') && d.mid === custMember.id);
            if (!dep) return res.status(404).json({ ok: false, error: 'Deposit account not found' });
            if (['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(dep.status)) {
              return res.status(400).json({ ok: false, error: 'Deposit is already closed' });
            }
            if (dep.type === 'fd' && ['active', 'matured'].includes(dep.status) && Number(dep.totalDeposited || 0) > 0) {
              return res.status(400).json({ ok: false, error: 'Fixed Deposit principal is already verified & active.' });
            }
            const amt = Math.round(Number(body.amt || (dep.type === 'rd' ? dep.installmentAmt : dep.principal)) || 0);
            const utr = String(body.utr || '').trim();
            const imgClean = sanitizeImageData(body.img);
            if (!isValidPositiveRupees(amt, 1000000) || !/^\d{12}$/.test(utr) || !imgClean) {
              return res.status(400).json({ ok: false, error: 'Valid amount, 12-digit UTR & payment screenshot are required' });
            }
            const dupUtr = (cloudDb.txns || []).some((t) => t && String(t.utr || '') === utr)
              || (cloudDb.proofs || []).some((p) => p && p.status !== 'rejected' && String(p.utr || '') === utr)
              || cloudDb.depositProofs.some((dp) => dp && dp.status !== 'rejected' && String(dp.utr || '') === utr);
            if (dupUtr) return res.status(409).json({ ok: false, error: 'UTR number already used' });
            const dpf = {
              id: 'dpf_' + crypto.randomBytes(4).toString('hex'),
              depositId: dep.id,
              certNo: dep.certNo,
              mid: custMember.id,
              type: dep.type,
              amt,
              utr,
              img: imgClean,
              status: 'pending',
              d: istDate(),
              ts: Date.now(),
              updatedAt: Date.now()
            };
            cloudDb.depositProofs.unshift(dpf);
            if (dep.status === 'pending_proof') dep.status = 'pending_verify';
            dep.updatedAt = Date.now();
            appendAuditLog(cloudDb, { actor: custMember.name || custMember.id, ip: callerIp, action: 'deposit_proof_submitted', targetId: dep.certNo, details: `amt=${amt} utr=${utr}` });
            const dpSave = await saveDb(cloudDb);
            runInBackground(() => notifyAdminEvent('payment_proof', {
              mid: custMember.id,
              amt,
              utr,
              id: dep.certNo,
              gatewayApp: `${String(dep.type || 'fd').toUpperCase()} Receipt`,
              submissionReceiptNo: dep.certNo
            }, cloudDb), 'fd_proof_mail');
            return res.status(200).json({ ok: true, cloud: Boolean(dpSave.cloud), _rev: dpSave._rev, depositProof: Object.assign({}, dpf, { img: undefined, hasImg: true }), deposit: dep, metrics: computeDepositMetrics(dep, istDate()) });
          }

          if (body.action === 'close_deposit') {
            if (body.foreclosureAccepted !== true) {
              return res.status(400).json({ ok: false, error: 'Please review and confirm Deposit Closure & 2% Foreclosure Terms before closing.' });
            }
            cloudDb.deposits = Array.isArray(cloudDb.deposits) ? cloudDb.deposits : [];
            const dep = cloudDb.deposits.find((d) => d && d.id === String(body.depositId || '') && d.mid === custMember.id);
            if (!dep) return res.status(404).json({ ok: false, error: 'Deposit not found' });
            if (dep.status !== 'active' && dep.status !== 'matured') {
              return res.status(400).json({ ok: false, error: 'Only Admin-verified active or matured deposits can be closed' });
            }
            const today = istDate();
            const metrics = computeDepositMetrics(dep, today);
            if (metrics.isLocked15d) {
              return res.status(400).json({ ok: false, error: `Fixed Deposits are locked for 15 days (${metrics.daysUntilUnlock} day(s) remaining; unlocks on ${metrics.unlockDate}).` });
            }
            const payoutChk = parseDepositPayoutDetails(body);
            if (!payoutChk.ok) {
              return res.status(400).json({ ok: false, error: payoutChk.error });
            }
            dep.status = metrics.isPremature ? 'closed_early' : 'closed_matured';
            dep.closedAt = Date.now();
            dep.closedDate = today;
            dep.closedBy = custMember.name || 'Depositor';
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
            dep.payoutDetails = payoutChk.payout;
            dep.payoutStatus = 'scheduled_24_48h';
            dep.payoutSla = '24-48 hours';
            dep.payoutRequestedAt = Date.now();
            dep.updatedAt = Date.now();
            cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
            cloudDb.notifs.push({
              id: crypto.randomBytes(4).toString('hex'),
              mid: custMember.id,
              ts: Date.now(),
              read: false,
              en: `${dep.type.toUpperCase()} #${dep.certNo} closed (${metrics.isPremature ? `Premature charge deducted: ${inr(metrics.penaltyRs)}` : 'Matured · 0% penalty'}). Net Payout: ${inr(metrics.netPayoutRs)} will be deposited to ${payoutChk.payout.label} within 24-48 hours.`,
              te: `${dep.type.toUpperCase()} #${dep.certNo} మూసివేయబడింది. నికర మొత్తం ${inr(metrics.netPayoutRs)} 24-48 గంటల్లో ${payoutChk.payout.label} కు జమ చేయబడుతుంది.`
            });
            appendAuditLog(cloudDb, { actor: custMember.name || custMember.id, ip: callerIp, action: 'deposit_closed', targetId: dep.certNo, details: `premature=${metrics.isPremature} penalty=${metrics.penaltyRs} payout=${metrics.netPayoutRs} dest=${payoutChk.payout.label}` });
            const cSaveRes = await saveDb(cloudDb);
            runInBackground(() => notifyAdminEvent('payment_proof', {
              mid: custMember.id,
              amt: metrics.netPayoutRs,
              utr: payoutChk.payout.upiId || payoutChk.payout.accNo || 'CLOSURE',
              id: dep.certNo,
              gatewayApp: `${String(dep.type || 'fd').toUpperCase()} Closure Payout (24-48h)`,
              submissionReceiptNo: dep.certNo
            }, cloudDb), 'fd_close_mail');
            return res.status(200).json({ ok: true, cloud: Boolean(cSaveRes.cloud), _rev: cSaveRes._rev, deposit: dep, metrics });
          }

          if (body.action === 'save_guarantor') {
            const rawG = (body.guarantor && typeof body.guarantor === 'object') ? body.guarantor : body;
            const gName = String(rawG.name || '').trim().slice(0, 80);
            const gPhone = String(rawG.phone || '').trim().replace(/\D+/g, '').slice(-10);
            if (gName.length < 2) return res.status(400).json({ ok: false, error: 'Enter co-borrower / guarantor full name' });
            if (!/^[6-9]\d{9}$/.test(gPhone)) return res.status(400).json({ ok: false, error: 'Enter valid 10-digit co-borrower / guarantor mobile number' });
            const savedG = recordMemberGuarantor(cloudDb, custMember, Object.assign({}, rawG, { name: gName, phone: gPhone }), custMember.name || 'Borrower');
            appendAuditLog(cloudDb, { actor: custMember.name || custMember.id, ip: callerIp, action: 'guarantor_saved', targetId: custMember.id, details: `${gName} (${gPhone})` });
            const gSave = await saveDb(cloudDb);
            return res.status(200).json({ ok: true, cloud: Boolean(gSave.cloud), _rev: gSave._rev, guarantor: savedG.guarantor, guarantorHistory: savedG.history });
          }

          if (body.action === 'request_restructure') {
            const bal = computeBorrowerBalancesPaise(cloudDb, custMember.id);
            if (bal.dueRs <= 0) return res.status(400).json({ ok: false, error: 'No active loan balance to restructure' });
            const activeLoans = (cloudDb.txns || []).filter((t) => t && t.mid === custMember.id && t.type === 'loan').sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
            const latestLoan = activeLoans.length ? activeLoans[activeLoans.length - 1] : null;
            if (!latestLoan) return res.status(400).json({ ok: false, error: 'No active loan record found' });
            cloudDb.restructureReqs = Array.isArray(cloudDb.restructureReqs) ? cloudDb.restructureReqs : [];
            const matchingReqs = cloudDb.restructureReqs.filter((r) => r && r.mid === custMember.id && (
              (latestLoan.id && r.loanId === latestLoan.id) || (!r.loanId && (!latestLoan.d || !r.d || r.d >= latestLoan.d))
            ));
            if (matchingReqs.some((r) => r.status === 'pending')) {
              return res.status(409).json({ ok: false, error: 'A loan restructure request is already pending Admin review' });
            }
            if (Boolean(latestLoan.restructuredAt || latestLoan.restructureLocked) || matchingReqs.some((r) => r.status === 'approved')) {
              return res.status(409).json({ ok: false, error: 'Only one restructure is allowed per active loan amount. Next restructure unlocks only on a fresh loan after closure.' });
            }
            const today = istDate();
            const extraWeeks = Math.max(2, Math.min(24, Math.round(Number(body.extraWeeks || 6))));
            const holidayWeeks = Math.max(0, Math.min(4, Math.round(Number(body.holidayWeeks || 0))));
            const oldTenure = Math.max(4, Number(latestLoan.tenure || 20));
            const oldInst = Math.max(50, Number(latestLoan.inst || bal.activeInstRs || 500));
            const oldEndDate = String(latestLoan.dueEndDate || addDaysToIsoDate(latestLoan.d || today, oldTenure * 7)).slice(0, 10);
            const newEndDate = addDaysToIsoDate(latestLoan.d || today, (oldTenure + extraWeeks) * 7);
            const holidayUntilDate = holidayWeeks > 0 ? addDaysToIsoDate(today, holidayWeeks * 7) : '';
            const nextDueDate = holidayUntilDate || addDaysToIsoDate(today, 7);
            const newRemWeeks = Math.max(2, (bal.remWeeks || 4) + extraWeeks);
            const requestedInst = Math.max(50, Math.ceil(bal.dueRs / newRemWeeks));
            const rr = {
              id: 'rst_' + crypto.randomBytes(4).toString('hex'),
              mid: custMember.id,
              loanId: String(latestLoan.id || ''),
              loanAmt: Number(latestLoan.amt || 0),
              loanRepay: Number(latestLoan.repay || latestLoan.amt || 0),
              loanDate: String(latestLoan.d || today),
              restructureType: holidayWeeks > 0 ? 'payment_holiday' : String(body.restructureType || 'tenure_extension').trim().slice(0, 40),
              extraWeeks,
              holidayWeeks,
              previousEndDate: oldEndDate,
              newEndDate,
              holidayUntilDate,
              nextDueDate,
              reason: String(body.reason || 'Financial hardship / seasonal request').trim().slice(0, 240),
              currentDue: bal.dueRs,
              currentInst: oldInst,
              requestedInst,
              status: 'pending',
              d: today,
              ts: Date.now(),
              updatedAt: Date.now()
            };
            cloudDb.restructureReqs.unshift(rr);
            appendAuditLog(cloudDb, { actor: custMember.name || custMember.id, ip: callerIp, action: 'restructure_requested', targetId: rr.id, details: `${rr.restructureType} +${rr.extraWeeks}w dueEnd=${newEndDate}` });
            const rSave = await saveDb(cloudDb);
            return res.status(200).json({ ok: true, cloud: Boolean(rSave.cloud), _rev: rSave._rev, restructureReq: rr });
          }
          const updated = applyScopedCustomerUpdate(cloudDb, custMember, body, callerIp);
          if (updated && updated.__kycValidationError) {
            const errMsg = updated.__kycValidationError;
            delete updated.__kycValidationError;
            return res.status(400).json({ ok: false, error: errMsg });
          }
          const cSave = await saveDb(updated);
          const isNativeUpd = isNativeAppRequest(req, body);
          const freshCustTok = issueCustomerToken(custMember, cloudDb, isNativeUpd);
          setHttpOnlySessionCookie(res, 'gf_cust_sess', freshCustTok, isNativeUpd ? 30 * 86400 : null, req);
          return res.status(200).json({ ok: true, timestamp: Date.now(), cloud: true, scoped: 'customer', _rev: cSave._rev, custToken: freshCustTok });
        }

        if (isStaffWrite && body.action === 'record_payment') {
          const targetMid = String(body.mid || '').trim();
          const m = (cloudDb.members || []).find((x) => x && x.id === targetMid && !x.arch);
          if (!m) return res.status(404).json({ ok: false, error: 'Member not found' });
          const reqAmt = Number(body.amt || 0);
          const mode = ['cash', 'upi'].includes(String(body.mode || '').toLowerCase()) ? String(body.mode).toLowerCase() : '';
          const utr = String(body.utr || '').trim();
          if (!mode) return res.status(400).json({ ok: false, error: 'Invalid payment mode' });
          if (utr && !/^\d{12}$/.test(utr)) return res.status(400).json({ ok: false, error: 'UTR must be 12 digits' });
          if (!isValidPositiveRupees(reqAmt, 5000000)) {
            return res.status(400).json({ ok: false, error: 'Enter a whole amount above Rs. 0' });
          }
          const balBefore = computeBorrowerBalancesPaise(cloudDb, m.id);
          if (balBefore.dueRs <= 0) {
            return res.status(400).json({ ok: false, error: 'Loan already fully cleared' });
          }
          if (reqAmt > balBefore.dueRs) {
            return res.status(400).json({ ok: false, error: `Maximum payable is ${inr(balBefore.dueRs)}` });
          }
          if (utr && ((cloudDb.txns || []).some((t) => t && t.utr === utr))) {
            return res.status(409).json({ ok: false, error: 'This UTR was already recorded in the ledger' });
          }

          const now = Date.now();
          const todayIst = istDate(now);
          const txnId = crypto.randomBytes(4).toString('hex');
          const receiptId = String(body.receiptId || '').trim().slice(0, 32) || `RCPT${String(now).slice(-6)}`;
          const actorLabel = isAdminRole ? 'Admin' : 'Collector';

          cloudDb.txns = Array.isArray(cloudDb.txns) ? cloudDb.txns : [];
          cloudDb.rcpts = Array.isArray(cloudDb.rcpts) ? cloudDb.rcpts : [];
          cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
          cloudDb.proofs = Array.isArray(cloudDb.proofs) ? cloudDb.proofs : [];

          const txnObj = {
            id: txnId,
            mid: m.id,
            type: 'pay',
            amt: reqAmt,
            mode,
            utr,
            rcpt: receiptId,
            d: todayIst,
            ts: now,
            updatedAt: now,
            by: body.by === 'Client' ? 'Client' : actorLabel,
            sent: false
          };
          cloudDb.txns.push(txnObj);
          const balAfter = computeBorrowerBalancesPaise(cloudDb, m.id);
          const rcptObj = {
            id: receiptId,
            tid: txnId,
            mid: m.id,
            amt: reqAmt,
            mode,
            utr,
            d: todayIst,
            ts: now,
            updatedAt: now,
            by: txnObj.by,
            bal: balAfter.dueRs
          };
          cloudDb.rcpts.push(rcptObj);

          if (body.proofId) {
            const pf = cloudDb.proofs.find((p) => p && p.id === String(body.proofId));
            if (pf && pf.status === 'pending') {
              pf.status = 'verified';
              pf.receiptId = receiptId;
              pf.updatedAt = now;
              pf.ts = Math.max(Number(pf.ts || 0), now);
            }
          }

          appendAuditLog(cloudDb, {
            actor: actorLabel,
            ip: callerIp,
            action: 'payment_recorded',
            targetId: txnId,
            details: `mid=${m.id} amt=${reqAmt} mode=${mode} rcpt=${receiptId}`
          });

          const paySaveRes = await saveDb(cloudDb);
          if (process.env.VERCEL && !paySaveRes.cloud) {
            return res.status(503).json({
              ok: false,
              cloud: false,
              error: 'Cloud database sync failed — payment NOT saved and receipt email NOT sent. Please retry.'
            });
          }

          let mailQueued = false;
          if (body.sendEmail !== false && isValidEmail(m.email)) {
            mailQueued = true;
            const dispatchReceiptMail = async () => {
              const mailRes = await sendCustomerEmail(m.email, {
                member: m,
                badge: `OFFICIAL RECEIPT #${receiptId}`,
                title: `Payment Receipt #${receiptId} (${inr(reqAmt)})`,
                subject: `[Gangaya Finance] Payment Receipt #${receiptId} · ${inr(reqAmt)}`,
                ctaLabel: 'Verify Receipt Online',
                pairs: [
                  ['Receipt No', receiptId],
                  ['Borrower', m.name],
                  ['Amount Credited', inr(reqAmt)],
                  ['Payment Mode', mode.toUpperCase()],
                  ['UTR Reference', utr || '-'],
                  ['Remaining Balance', inr(balAfter.dueRs)],
                  ['Date (IST)', todayIst]
                ]
              }, cloudDb).catch(() => ({ ok: false }));
              if (mailRes) await saveDb(cloudDb).catch(() => {});
            };
            const bgDispatched = runInBackground(dispatchReceiptMail, 'receipt_email');
            if (!bgDispatched) {
              await dispatchReceiptMail();
            }
          }

          if (idemKey) {
            cloudDb.recentIdempotencyKeys = [{ k: idemKey, ts: Date.now(), res: { txn: txnObj, rcpt: rcptObj, balAfter: balAfter.dueRs } }]
              .concat(cloudDb.recentIdempotencyKeys || []).slice(0, 120);
          }

          return res.status(200).json({
            ok: true,
            cloud: paySaveRes.cloud,
            _rev: cloudDb._rev,
            txn: txnObj,
            rcpt: rcptObj,
            balAfter: balAfter.dueRs,
            mailSent: mailQueued
          });
        }

        if (isStaffWrite && isAdminRole && body.action === 'verify_deposit_proof') {
          cloudDb.deposits = Array.isArray(cloudDb.deposits) ? cloudDb.deposits : [];
          cloudDb.depositProofs = Array.isArray(cloudDb.depositProofs) ? cloudDb.depositProofs : [];
          cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
          const pf = cloudDb.depositProofs.find((p) => p && p.id === String(body.proofId || ''));
          if (!pf) return res.status(404).json({ ok: false, error: 'Deposit proof not found' });
          const dep = cloudDb.deposits.find((d) => d && d.id === pf.depositId);
          if (!dep) return res.status(404).json({ ok: false, error: 'Deposit record not found' });
          if (['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(dep.status)) {
            return res.status(400).json({ ok: false, error: 'Cannot verify/reject proof on an already-closed deposit' });
          }
          const approve = body.decision !== 'reject';
          const today = istDate();
          const now = Date.now();
          if (approve) {
            if (pf.status !== 'verified') {
              pf.status = 'verified';
              pf.verifiedAt = now;
              if (dep.type === 'fd') {
                const verifiedAmt = Number(pf.amt || dep.principal || 0);
                const plan = getDepositPlan(dep.planCode, 'fd');
                if (verifiedAmt >= (plan ? plan.minAmt : 1000) && Number(dep.totalDeposited || 0) === 0 && verifiedAmt !== Number(dep.principal || 0)) {
                  dep.principal = verifiedAmt;
                  const updatedMet = computeDepositMetrics(Object.assign({}, dep, { principal: verifiedAmt, totalDeposited: verifiedAmt, expectedMaturityAmt: 0 }), today);
                  dep.expectedMaturityAmt = updatedMet.expectedMaturityAmt;
                }
                dep.totalDeposited = Number(dep.principal || pf.amt || 0);
                dep.paidInstallments = 1;
              } else {
                dep.totalDeposited = Number(dep.totalDeposited || 0) + Number(pf.amt || 0);
                dep.paidInstallments = Number(dep.paidInstallments || 0) + 1;
              }
              dep.certIssued = true;
              dep.certIssuedAt = dep.certIssuedAt || now;
              if (!dep.activatedDate) dep.activatedDate = today;
              const postMet = computeDepositMetrics(dep, today);
              dep.status = postMet.isPremature ? 'active' : 'matured';
              dep.verifiedBy = 'Admin';
              dep.updatedAt = now;
              cloudDb.notifs.push({
                id: crypto.randomBytes(4).toString('hex'),
                mid: dep.mid,
                ts: now,
                read: false,
                en: `${dep.type.toUpperCase()} #${dep.certNo} (${inr(pf.amt)}) payment confirmed by Admin! Total deposited: ${inr(dep.totalDeposited)} (${dep.ratePa}% p.a., maturity ${inr(postMet.expectedMaturityAmt)} on ${dep.maturityDate}). Official Certificate issued.`,
                te: `${dep.type.toUpperCase()} #${dep.certNo} (${inr(pf.amt)}) అడ్మిన్ ద్వారా నిర్ధారించబడింది! మొత్తం జమ: ${inr(dep.totalDeposited)}. అధికారిక సర్టిఫికెట్ జారీ చేయబడింది.`
              });
            }
          } else {
            pf.status = 'rejected';
            pf.rejectedAt = now;
            const hasOtherPending = cloudDb.depositProofs.some((p) => p && p.id !== pf.id && p.depositId === dep.id && p.status === 'pending');
            if (dep.status === 'pending_verify' && !hasOtherPending) {
              dep.status = 'pending_proof';
              dep.certIssued = false;
            }
            dep.updatedAt = now;
            cloudDb.notifs.push({
              id: crypto.randomBytes(4).toString('hex'),
              mid: dep.mid,
              ts: now,
              read: false,
              en: `${dep.type.toUpperCase()} #${dep.certNo} payment proof (${inr(pf.amt)}, UTR ${pf.utr || '-'}) was rejected by Admin. Please re-check your UTR/screenshot and upload again.`,
              te: `${dep.type.toUpperCase()} #${dep.certNo} చెల్లింపు రుజువు (${inr(pf.amt)}) అడ్మిన్ ద్వారా తిరస్కరించబడింది. దయచేసి సరైన UTR & స్క్రీన్‌షాట్ మళ్లీ అప్‌లోడ్ చేయండి.`
            });
          }
          pf.updatedAt = now;
          appendAuditLog(cloudDb, { actor: 'Admin', ip: callerIp, action: approve ? 'deposit_proof_verified' : 'deposit_proof_rejected', targetId: dep.certNo, details: `pf=${pf.id} amt=${pf.amt}` });
          const sRes = await saveDb(cloudDb);
          const respMetrics = computeDepositMetrics(dep, today);
          return res.status(200).json({
            ok: true,
            cloud: Boolean(sRes.cloud),
            _rev: sRes._rev,
            deposit: Object.assign({}, dep, { status: respMetrics.effectiveStatus || dep.status }),
            depositProof: Object.assign({}, pf, { img: undefined, hasImg: Boolean(pf.img || pf.hasImg) }),
            metrics: respMetrics
          });
        }

        if (isStaffWrite && isAdminRole && body.action === 'close_deposit') {
          cloudDb.deposits = Array.isArray(cloudDb.deposits) ? cloudDb.deposits : [];
          const dep = cloudDb.deposits.find((d) => d && d.id === String(body.depositId || ''));
          if (!dep) return res.status(404).json({ ok: false, error: 'Deposit not found' });
          if (['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(dep.status)) {
            return res.status(400).json({ ok: false, error: 'Deposit is already closed' });
          }
          if (Number(dep.totalDeposited || 0) <= 0) {
            return res.status(400).json({ ok: false, error: 'Cannot close an unverified deposit with Rs. 0 verified balance' });
          }
          const today = istDate();
          const metrics = computeDepositMetrics(dep, today);
          if (metrics.isLocked15d && !body.overrideLock15d) {
            return res.status(400).json({ ok: false, error: `Fixed Deposits are locked for 15 days (${metrics.daysUntilUnlock} day(s) remaining; unlocks on ${metrics.unlockDate}).` });
          }
          const payoutChk = (body.payoutMode || body.upiId || body.accNo) ? parseDepositPayoutDetails(body) : { ok: true, payout: dep.payoutDetails || { mode: 'manual', label: 'Registered Bank / UPI' } };
          if (!payoutChk.ok) {
            return res.status(400).json({ ok: false, error: payoutChk.error });
          }
          const now = Date.now();
          const chargePenalty = body.waivePenalty ? 0 : metrics.penaltyRs;
          const netPayout = body.waivePenalty ? (metrics.netPayoutRs + metrics.penaltyRs) : metrics.netPayoutRs;
          dep.status = metrics.isPremature ? 'closed_early' : 'closed_matured';
          dep.closedAt = now;
          dep.closedDate = today;
          dep.closedBy = 'Admin';
          dep.foreclosureAcceptedAt = now;
          dep.penaltyCharged = chargePenalty;
          dep.finalPayout = netPayout;
          dep.closureBreakdown = {
            depositedRs: metrics.totalDeposited,
            accruedInterestRs: metrics.earlyAccruedRs,
            earlyCloseRatePa: metrics.earlyCloseRatePa,
            penaltyPct: chargePenalty > 0 ? metrics.earlyClosePenaltyPct : 0,
            penaltyRs: chargePenalty,
            netPayoutRs: netPayout
          };
          dep.payoutDetails = payoutChk.payout;
          dep.payoutStatus = 'scheduled_24_48h';
          dep.payoutSla = '24-48 hours';
          dep.payoutRequestedAt = now;
          dep.updatedAt = now;
          cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
          cloudDb.notifs.push({
            id: crypto.randomBytes(4).toString('hex'),
            mid: dep.mid,
            ts: now,
            read: false,
            en: `${dep.type.toUpperCase()} #${dep.certNo} closed by Admin. Net Payout: ${inr(netPayout)} will be deposited to ${payoutChk.payout.label} within 24-48 hours${chargePenalty > 0 ? ` (Early closure penalty deducted: ${inr(chargePenalty)})` : ''}.`,
            te: `${dep.type.toUpperCase()} #${dep.certNo} క్లోజ్ చేయబడింది. నికర మొత్తం ${inr(netPayout)} 24-48 గంటల్లో జమ చేయబడుతుంది.`
          });
          appendAuditLog(cloudDb, { actor: 'Admin', ip: callerIp, action: 'deposit_closed_admin', targetId: dep.certNo, details: `penalty=${chargePenalty} payout=${netPayout}` });
          const sRes = await saveDb(cloudDb);
          return res.status(200).json({ ok: true, cloud: Boolean(sRes.cloud), _rev: sRes._rev, deposit: dep, metrics });
        }

        if (isStaffWrite && isAdminRole && body.action === 'settle_deposit_payout') {
          cloudDb.deposits = Array.isArray(cloudDb.deposits) ? cloudDb.deposits : [];
          const dep = cloudDb.deposits.find((d) => d && d.id === String(body.depositId || ''));
          if (!dep) return res.status(404).json({ ok: false, error: 'Deposit not found' });
          if (!['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(dep.status)) {
            return res.status(400).json({ ok: false, error: 'Only closed deposits can be marked settled' });
          }
          const utrRef = String(body.payoutUtr || '').trim().slice(0, 60);
          const now = Date.now();
          dep.payoutStatus = 'settled';
          dep.payoutUtr = utrRef;
          dep.payoutSettledAt = now;
          dep.payoutSettledBy = 'Admin';
          dep.updatedAt = now;
          const destLabel = (dep.payoutDetails && dep.payoutDetails.label) || 'registered Bank/UPI';
          cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
          cloudDb.notifs.push({
            id: crypto.randomBytes(4).toString('hex'),
            mid: dep.mid,
            ts: now,
            read: false,
            en: `${dep.type.toUpperCase()} #${dep.certNo} settlement payout (${inr(dep.finalPayout || 0)}) has been deposited to ${destLabel}${utrRef ? ` (Ref: ${utrRef})` : ''}!`,
            te: `${dep.type.toUpperCase()} #${dep.certNo} సెటిల్‌మెంట్ మొత్తం (${inr(dep.finalPayout || 0)}) మీ ${destLabel} కు జమ చేయబడింది${utrRef ? ` (Ref: ${utrRef})` : ''}!`
          });
          appendAuditLog(cloudDb, { actor: 'Admin', ip: callerIp, action: 'deposit_payout_settled', targetId: dep.certNo, details: `payout=${dep.finalPayout || 0} utr=${utrRef || '-'}` });
          const sRes = await saveDb(cloudDb);
          return res.status(200).json({ ok: true, cloud: Boolean(sRes.cloud), _rev: sRes._rev, deposit: dep, metrics: computeDepositMetrics(dep, istDate()) });
        }

        if (isStaffWrite && body.action === 'save_guarantor') {
          const targetMid = String(body.mid || '').trim();
          const m = (cloudDb.members || []).find((x) => x && x.id === targetMid && !x.arch);
          if (!m) return res.status(404).json({ ok: false, error: 'Member not found' });
          const rawG = (body.guarantor && typeof body.guarantor === 'object') ? body.guarantor : body;
          const gName = String(rawG.name || '').trim().slice(0, 80);
          const gPhone = String(rawG.phone || '').trim().replace(/\D+/g, '').slice(-10);
          if (gName.length < 2) return res.status(400).json({ ok: false, error: 'Enter co-borrower / guarantor full name' });
          if (!/^[6-9]\d{9}$/.test(gPhone)) return res.status(400).json({ ok: false, error: 'Enter valid 10-digit co-borrower / guarantor mobile number' });
          const actorRole = isAdminRole ? 'Admin' : 'Collector';
          const savedG = recordMemberGuarantor(cloudDb, m, Object.assign({}, rawG, { name: gName, phone: gPhone }), actorRole);
          appendAuditLog(cloudDb, { actor: actorRole, ip: callerIp, action: 'guarantor_saved', targetId: m.id, details: `${gName} (${gPhone})` });
          const gSave = await saveDb(cloudDb);
          return res.status(200).json({ ok: true, cloud: Boolean(gSave.cloud), _rev: gSave._rev, guarantor: savedG.guarantor, guarantorHistory: savedG.history });
        }

        if (isStaffWrite && isAdminRole && body.action === 'resolve_restructure') {
          cloudDb.restructureReqs = Array.isArray(cloudDb.restructureReqs) ? cloudDb.restructureReqs : [];
          const rr = cloudDb.restructureReqs.find((x) => x && x.id === String(body.requestId || ''));
          if (!rr) return res.status(404).json({ ok: false, error: 'Restructure request not found' });
          if (rr.status && rr.status !== 'pending') {
            return res.status(400).json({ ok: false, error: `Restructure request is already ${rr.status}` });
          }
          const approve = body.decision !== 'reject';
          const today = istDate();
          const now = Date.now();
          let updatedLoanTxn = null;
          if (approve) {
            const bal = computeBorrowerBalancesPaise(cloudDb, rr.mid);
            const activeLoans = (cloudDb.txns || []).filter((t) => t && t.mid === rr.mid && t.type === 'loan').sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
            const latestLoan = (rr.loanId && activeLoans.find((t) => t.id === rr.loanId)) || activeLoans[activeLoans.length - 1];
            if (!latestLoan || bal.dueRs <= 0) {
              return res.status(400).json({ ok: false, error: 'No active unpaid loan found for restructure approval' });
            }
            if (Boolean(latestLoan.restructuredAt || latestLoan.restructureLocked)) {
              return res.status(409).json({ ok: false, error: 'This loan already used its 1 allowed restructure and is locked until cleared.' });
            }
            const oldTenure = Math.max(4, Number(latestLoan.tenure || 20));
            const oldInst = Math.max(50, Number(latestLoan.inst || bal.activeInstRs || 500));
            const extra = Math.max(2, Math.min(24, Number(rr.extraWeeks || 6)));
            const holidayWks = Math.max(0, Math.min(4, Number(rr.holidayWeeks || 0)));
            const oldEndDate = String(latestLoan.dueEndDate || rr.previousEndDate || addDaysToIsoDate(latestLoan.d || today, oldTenure * 7)).slice(0, 10);
            const newTenure = oldTenure + extra;
            const newEndDate = addDaysToIsoDate(latestLoan.d || today, newTenure * 7);
            const holidayUntilDate = holidayWks > 0 ? addDaysToIsoDate(today, holidayWks * 7) : '';
            const nextDueDate = holidayUntilDate || addDaysToIsoDate(today, 7);
            const newRemWeeks = Math.max(2, (bal.remWeeks || 4) + extra);
            const newInst = Math.max(100, Math.ceil(bal.dueRs / newRemWeeks));
            latestLoan.originalTenure = latestLoan.originalTenure || oldTenure;
            latestLoan.originalInst = latestLoan.originalInst || oldInst;
            latestLoan.originalEndDate = latestLoan.originalEndDate || oldEndDate;
            latestLoan.tenure = newTenure;
            latestLoan.inst = newInst;
            latestLoan.dueEndDate = newEndDate;
            latestLoan.restructureDate = today;
            latestLoan.restructuredAt = now;
            latestLoan.restructureType = rr.restructureType || 'tenure_extension';
            latestLoan.restructureReqId = rr.id;
            latestLoan.restructureLocked = true;
            latestLoan.holidayWeeks = holidayWks;
            if (holidayUntilDate) latestLoan.holidayUntilDate = holidayUntilDate;
            latestLoan.nextDueDate = nextDueDate;
            latestLoan.updatedAt = now;
            updatedLoanTxn = latestLoan;

            rr.loanId = String(latestLoan.id || rr.loanId || '');
            rr.loanAmt = Number(latestLoan.amt || rr.loanAmt || 0);
            rr.previousEndDate = oldEndDate;
            rr.newEndDate = newEndDate;
            rr.holidayUntilDate = holidayUntilDate;
            rr.nextDueDate = nextDueDate;
            rr.appliedInst = newInst;
            rr.appliedTenure = newTenure;
            rr.lockedUntilEnd = true;
            rr.status = 'approved';
            rr.resolvedAt = now;
            rr.updatedAt = now;
            rr.adminNote = String(body.note || '').trim().slice(0, 180);

            cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
            cloudDb.notifs.push({
              id: crypto.randomBytes(4).toString('hex'),
              mid: rr.mid,
              ts: now,
              read: false,
              en: `Loan Restructure Approved ✓ Extended by +${extra} wks (${inr(newInst)}/wk). New Loan End Date: ${newEndDate}${holidayUntilDate ? ` · Payment holiday active until ${holidayUntilDate}` : ''}. Locked (1/1 used for this loan).`,
              te: `రుణ పునర్వ్యవస్థీకరణ ఆమోదించబడింది ✓ కొత్త వాయిదా: ${inr(newInst)}/వా · కొత్త ముగింపు తేదీ: ${newEndDate}.`
            });
          } else {
            rr.status = 'rejected';
            rr.resolvedAt = now;
            rr.updatedAt = now;
            rr.adminNote = String(body.note || '').trim().slice(0, 180);
            cloudDb.notifs = Array.isArray(cloudDb.notifs) ? cloudDb.notifs : [];
            cloudDb.notifs.push({
              id: crypto.randomBytes(4).toString('hex'),
              mid: rr.mid,
              ts: now,
              read: false,
              en: `Loan restructure request was declined by Admin${rr.adminNote ? ': ' + rr.adminNote : '.'}`,
              te: `రుణ పునర్వ్యవస్థీకరణ అభ్యర్థన తిరస్కరించబడింది.`
            });
          }
          appendAuditLog(cloudDb, { actor: 'Admin', ip: callerIp, action: approve ? 'restructure_approved' : 'restructure_rejected', targetId: rr.id, details: `mid=${rr.mid} +${rr.extraWeeks}w newEnd=${rr.newEndDate || '-'}` });
          const sRes = await saveDb(cloudDb);
          return res.status(200).json({ ok: true, cloud: Boolean(sRes.cloud), _rev: sRes._rev, restructureReq: rr, loanTxn: updatedLoanTxn, txns: updatedLoanTxn ? [updatedLoanTxn] : undefined });
        }

        if (isStaffWrite && isAdminRole && body.action === 'update_application_status') {
          cloudDb.applications = Array.isArray(cloudDb.applications) ? cloudDb.applications : [];
          const appRec = cloudDb.applications.find((a) => a && a.id === String(body.applicationId || ''));
          if (!appRec) return res.status(404).json({ ok: false, error: 'Application not found' });
          const st = ['pending', 'under_review', 'approved', 'rejected'].includes(String(body.status || '')) ? String(body.status) : 'under_review';
          const now = Date.now();
          appRec.status = st;
          appRec.updatedAt = now;
          if (st === 'under_review') appRec.reviewedAt = now;
          if (st === 'approved') appRec.approvedAt = now;
          if (st === 'rejected') {
            appRec.rejectedAt = now;
            if (body.reason) appRec.rejectReason = String(body.reason).trim().slice(0, 180);
          }
          appendAuditLog(cloudDb, { actor: 'Admin', ip: callerIp, action: 'application_status_' + st, targetId: appRec.id, details: `phone=${appRec.phone}` });
          const sRes = await saveDb(cloudDb);
          return res.status(200).json({ ok: true, cloud: Boolean(sRes.cloud), _rev: sRes._rev, application: appRec });
        }

        if (isStaffWrite && isAdminRole && body.action === 'save_late_fee_config') {
          const cfg = (body.lateFeeConfig && typeof body.lateFeeConfig === 'object') ? body.lateFeeConfig : {};
          cloudDb.settings = cloudDb.settings || {};
          cloudDb.settings.lateFeeConfig = {
            enabled: Boolean(cfg.enabled),
            graceDays: Math.max(0, Math.min(30, Math.round(Number(cfg.graceDays ?? 3)))),
            feePerWeekRs: Math.max(0, Math.min(2000, Math.round(Number(cfg.feePerWeekRs ?? 25)))),
            maxCapPct: Math.max(1, Math.min(50, Math.round(Number(cfg.maxCapPct ?? 10))))
          };
          appendAuditLog(cloudDb, { actor: 'Admin', ip: callerIp, action: 'late_fee_config_updated', details: JSON.stringify(cloudDb.settings.lateFeeConfig) });
          const sRes = await saveDb(cloudDb);
          return res.status(200).json({ ok: true, cloud: Boolean(sRes.cloud), _rev: sRes._rev, lateFeeConfig: cloudDb.settings.lateFeeConfig });
        }

        if (body.action) {
          return res.status(400).json({ ok: false, error: 'Unsupported database action: ' + String(body.action).slice(0, 40) });
        }

        const deletedIds = new Set(Array.isArray(body._deletedIds) ? body._deletedIds.map(String) : []);
        if (!isAdminRole && deletedIds.size > 0) {
          return res.status(403).json({ ok: false, error: 'Forbidden: Only Admin can delete ledger records' });
        }

        if (body.strictRev && body._rev !== undefined && Number(cloudDb._rev || 1) !== Number(body._rev)) {
          return res.status(409).json({
            ok: false,
            conflict: true,
            error: 'Concurrent update detected from another device. Reload latest ledger before saving.',
            serverRev: Number(cloudDb._rev || 1)
          });
        }

        const deletedMemberIds = new Set(Array.isArray(body._deletedMemberIds) ? body._deletedMemberIds.map(String) : []);
        const payloadToSave = Object.assign({}, body);
        delete payloadToSave.adminHash;
        delete payloadToSave.staffToken;
        delete payloadToSave.strictRev;
        delete payloadToSave._auth;
        delete payloadToSave._deletedIds;
        delete payloadToSave._deletedMemberIds;
        delete payloadToSave.idempotencyKey;

        const isDemoItemGuard = (it) => Boolean(it && (it.isDemo === true || it.isDemoAccount === true || String(it.mid || '').startsWith('demo_') || String(it.id || '').startsWith('DEMO-') || String(it.id || '').startsWith('demo_')));
        const mergeFinancialList = (remoteArr, incArr, keyName) => {
          const map = new Map();
          for (const item of (Array.isArray(remoteArr) ? remoteArr : [])) {
            if (item && item.id && !isDemoItemGuard(item) && !(isAdminRole && deletedIds.has(item.id))) map.set(item.id, item);
          }
          for (const item of (Array.isArray(incArr) ? incArr : [])) {
            if (!item || !item.id || isDemoItemGuard(item) || (isAdminRole && deletedIds.has(item.id))) continue;
            if (keyName === 'txns') {
              const a = Number(item.amt);
              if (!isValidPositiveRupees(a, 5000000)) continue;
            }
            const prev = map.get(item.id);
            if (!prev) {
              if (keyName === 'txns' && item.d && !isReasonableLedgerDate(item.d)) continue;
              map.set(item.id, item);
            } else if (keyName === 'rcpts' || (keyName === 'txns' && prev.type === 'pay')) {
              // Official receipts & credited payment entries are immutable once saved on server
              map.set(item.id, prev);
            } else if (isAdminRole || keyName !== 'txns') {
              const pTs = Math.max(Number(prev.updatedAt || 0), Number(prev.ts || 0));
              const cTs = Math.max(Number(item.updatedAt || 0), Number(item.ts || 0));
              map.set(item.id, cTs >= pTs ? Object.assign({}, prev, item) : prev);
            }
          }
          return [...map.values()];
        };

        if (cloudDb && typeof cloudDb === 'object') {
          mergeMemberMediaBack(payloadToSave, cloudDb);
          if (!isAdminRole) {
            // Collectors cannot alter settings, wipe/archive existing members, alter custom fields, or mutate admin application decisions
            payloadToSave.settings = cloudDb.settings;
            payloadToSave.applications = cloudDb.applications;
            if (Array.isArray(cloudDb.customFields)) payloadToSave.customFields = cloudDb.customFields;
            if (Array.isArray(cloudDb.members)) {
              const existingIds = new Set(cloudDb.members.filter(Boolean).map((x) => x.id));
              const newCollectorsAdded = (Array.isArray(payloadToSave.members) ? payloadToSave.members : []).filter((x) => x && x.id && !existingIds.has(x.id));
              payloadToSave.members = cloudDb.members.concat(newCollectorsAdded);
            }
          } else if (!body._allowEmpty && Array.isArray(cloudDb.members) && cloudDb.members.length > 0) {
            // Protect against stale/customer-scoped caches accidentally dropping existing members during Admin sync
            const mergedMemMap = new Map();
            for (const cm of cloudDb.members) {
              if (cm && cm.id && !deletedMemberIds.has(cm.id)) mergedMemMap.set(cm.id, cm);
            }
            for (const im of (Array.isArray(payloadToSave.members) ? payloadToSave.members : [])) {
              if (!im || !im.id || deletedMemberIds.has(im.id)) continue;
              const prev = mergedMemMap.get(im.id);
              if (!prev) {
                mergedMemMap.set(im.id, im);
              } else {
                const pTs = Number(prev.updatedAt || 0);
                const iTs = Number(im.updatedAt || 0);
                mergedMemMap.set(im.id, iTs >= pTs ? Object.assign({}, prev, im) : Object.assign({}, im, prev));
              }
            }
            payloadToSave.members = [...mergedMemMap.values()];
          }
          if (!body._allowEmpty && Array.isArray(cloudDb.villages) && cloudDb.villages.length > 0 && (!Array.isArray(payloadToSave.villages) || payloadToSave.villages.length === 0)) {
            payloadToSave.villages = cloudDb.villages;
          }
          const prevPnoteIds = new Set((cloudDb.pnotes || []).filter(Boolean).map((n) => n.id));
          const prevReqIds = new Set((cloudDb.reqs || []).filter(Boolean).map((r) => r.id));
          const prevMemIds = new Set((cloudDb.members || []).filter(Boolean).map((m) => m.id));
          payloadToSave.auditLogs = Array.isArray(cloudDb.auditLogs) ? cloudDb.auditLogs.slice() : [];

          const prevTxnMap = new Map((cloudDb.txns || []).filter(Boolean).map((t) => [t.id, t]));
          payloadToSave.txns = mergeFinancialList(cloudDb.txns, payloadToSave.txns, 'txns');
          payloadToSave.rcpts = mergeFinancialList(cloudDb.rcpts, payloadToSave.rcpts, 'rcpts');
          payloadToSave.proofs = mergeFinancialList(cloudDb.proofs, payloadToSave.proofs, 'proofs');
          payloadToSave.reqs = mergeFinancialList(cloudDb.reqs, payloadToSave.reqs, 'reqs');
          payloadToSave.notifs = mergeFinancialList(cloudDb.notifs, payloadToSave.notifs, 'notifs');
          payloadToSave.pnotes = mergeFinancialList(cloudDb.pnotes, payloadToSave.pnotes, 'pnotes');
          if (!isAdminRole) {
            for (const pn of payloadToSave.pnotes) {
              if (pn && pn.id && !prevPnoteIds.has(pn.id)) {
                appendAuditLog(payloadToSave, { actor: 'Collector', ip: callerIp, action: 'collector_pnote_submitted', targetId: pn.id, details: `mid=${pn.mid || '-'} amt=${pn.amt || 0}` });
              }
            }
            for (const rq of payloadToSave.reqs) {
              if (rq && rq.id && !prevReqIds.has(rq.id)) {
                appendAuditLog(payloadToSave, { actor: 'Collector', ip: callerIp, action: 'collector_loan_req_submitted', targetId: rq.id, details: `mid=${rq.mid || '-'} amt=${rq.amt || 0}` });
              }
            }
            for (const nm of (Array.isArray(payloadToSave.members) ? payloadToSave.members : [])) {
              if (nm && nm.id && !prevMemIds.has(nm.id)) {
                appendAuditLog(payloadToSave, { actor: 'Collector', ip: callerIp, action: 'collector_member_added', targetId: nm.id, details: `${nm.name || '-'} (${nm.phone || '-'})` });
              }
            }
          }
          payloadToSave.bugs = mergeFinancialList(cloudDb.bugs, payloadToSave.bugs, 'bugs');
          payloadToSave.deposits = mergeFinancialList(cloudDb.deposits, payloadToSave.deposits, 'deposits');
          payloadToSave.depositProofs = mergeFinancialList(cloudDb.depositProofs, payloadToSave.depositProofs, 'depositProofs');
          payloadToSave.restructureReqs = mergeFinancialList(cloudDb.restructureReqs, payloadToSave.restructureReqs, 'restructureReqs');
          payloadToSave.kycHistory = (cloudDb.kycHistory && typeof cloudDb.kycHistory === 'object') ? Object.assign({}, cloudDb.kycHistory, (payloadToSave.kycHistory && typeof payloadToSave.kycHistory === 'object') ? payloadToSave.kycHistory : {}) : (payloadToSave.kycHistory || {});
          payloadToSave.guarantorHistory = (cloudDb.guarantorHistory && typeof cloudDb.guarantorHistory === 'object') ? Object.assign({}, cloudDb.guarantorHistory, (payloadToSave.guarantorHistory && typeof payloadToSave.guarantorHistory === 'object') ? payloadToSave.guarantorHistory : {}) : (payloadToSave.guarantorHistory || {});
          if (!isAdminRole) {
            payloadToSave.kyc = (cloudDb.kyc && typeof cloudDb.kyc === 'object') ? Object.assign({}, cloudDb.kyc) : {};
          } else if (!body._allowEmpty && cloudDb.kyc && typeof cloudDb.kyc === 'object') {
            payloadToSave.kyc = (payloadToSave.kyc && typeof payloadToSave.kyc === 'object') ? payloadToSave.kyc : {};
            for (const [kMid, kVal] of Object.entries(cloudDb.kyc)) {
              if (kVal && typeof kVal === 'object' && !deletedMemberIds.has(kMid) && !payloadToSave.kyc[kMid]) {
                payloadToSave.kyc[kMid] = kVal;
              }
            }
          }
          if (Array.isArray(payloadToSave.members)) {
            payloadToSave.members = payloadToSave.members.filter((m) => m && m.id !== DEMO_MID && !isDemoItemGuard(m));
          }

          // Audit financial changes (created, edited, or deleted transactions)
          const nextTxnMap = new Map(payloadToSave.txns.filter(Boolean).map((t) => [t.id, t]));
          for (const t of payloadToSave.txns) {
            if (!t || !t.id) continue;
            const prevT = prevTxnMap.get(t.id);
            if (!prevT) {
              appendAuditLog(payloadToSave, { actor: t.by || (isAdminRole ? 'Admin' : 'Collector'), ip: callerIp, action: t.type === 'loan' ? 'loan_created' : 'payment_recorded', targetId: t.id, details: `mid=${t.mid} amt=${t.amt}` });
            } else if (Number(prevT.amt) !== Number(t.amt) || Number(prevT.repay || 0) !== Number(t.repay || 0)) {
              appendAuditLog(payloadToSave, { actor: 'Admin', ip: callerIp, action: 'txn_edited', targetId: t.id, details: `oldAmt=${prevT.amt} newAmt=${t.amt}` });
            }
          }
          for (const [id, prevT] of prevTxnMap.entries()) {
            if (!nextTxnMap.has(id)) {
              appendAuditLog(payloadToSave, { actor: 'Admin', ip: callerIp, action: 'txn_deleted', targetId: id, details: `mid=${prevT.mid} amt=${prevT.amt}` });
            }
          }

          if (cloudDb.locks && typeof cloudDb.locks === 'object') payloadToSave.locks = cloudDb.locks;
          else if (!payloadToSave.locks || typeof payloadToSave.locks !== 'object') payloadToSave.locks = {};
          if (cloudDb.blocked && typeof cloudDb.blocked === 'object') payloadToSave.blocked = cloudDb.blocked;
          else if (!payloadToSave.blocked || typeof payloadToSave.blocked !== 'object') payloadToSave.blocked = {};
          if (cloudDb.blockedPhones && typeof cloudDb.blockedPhones === 'object') payloadToSave.blockedPhones = cloudDb.blockedPhones;
          if (cloudDb.sessionLastActive && typeof cloudDb.sessionLastActive === 'object' && (!payloadToSave.sessionLastActive || !Object.keys(payloadToSave.sessionLastActive).length)) {
            payloadToSave.sessionLastActive = cloudDb.sessionLastActive;
          }
          else if (!payloadToSave.blockedPhones || typeof payloadToSave.blockedPhones !== 'object') payloadToSave.blockedPhones = {};
          if (Array.isArray(cloudDb.mailLogs)) payloadToSave.mailLogs = cloudDb.mailLogs;
          if (Array.isArray(cloudDb.agentRuns)) payloadToSave.agentRuns = cloudDb.agentRuns;
          if (Array.isArray(cloudDb.usedActionNonces)) payloadToSave.usedActionNonces = cloudDb.usedActionNonces;
          if (Array.isArray(cloudDb.revokedNonces)) payloadToSave.revokedNonces = cloudDb.revokedNonces;
          if (Array.isArray(cloudDb.backups)) payloadToSave.backups = cloudDb.backups;
          if (Array.isArray(cloudDb.dpdpRequests)) payloadToSave.dpdpRequests = cloudDb.dpdpRequests;
          if (Array.isArray(cloudDb.gatewayOrders)) payloadToSave.gatewayOrders = cloudDb.gatewayOrders;
          if (Array.isArray(cloudDb.gatewaySubmissions)) payloadToSave.gatewaySubmissions = cloudDb.gatewaySubmissions;
          if (Array.isArray(cloudDb.fieldRequests)) payloadToSave.fieldRequests = cloudDb.fieldRequests;
          if (Array.isArray(cloudDb.adminNotices)) payloadToSave.adminNotices = cloudDb.adminNotices;
          if (Array.isArray(cloudDb.ipRequests)) payloadToSave.ipRequests = cloudDb.ipRequests;
          if (cloudDb.lastPortalReplacementAt && typeof cloudDb.lastPortalReplacementAt === 'object') payloadToSave.lastPortalReplacementAt = cloudDb.lastPortalReplacementAt;
          if (cloudDb.sessionLastActive && typeof cloudDb.sessionLastActive === 'object') payloadToSave.sessionLastActive = cloudDb.sessionLastActive;
          if (cloudDb.pending2fa && typeof cloudDb.pending2fa === 'object') payloadToSave.pending2fa = cloudDb.pending2fa;
          if (Array.isArray(cloudDb.pendingCustomerOtp)) payloadToSave.pendingCustomerOtp = cloudDb.pendingCustomerOtp;
          if (cloudDb.loginFails && typeof cloudDb.loginFails === 'object') payloadToSave.loginFails = cloudDb.loginFails;
          if (isAdminRole && (Array.isArray(cloudDb.applications) || Array.isArray(payloadToSave.applications))) {
            payloadToSave.applications = dedupeApplications(
              (Array.isArray(cloudDb.applications) ? cloudDb.applications : []).concat(
                Array.isArray(payloadToSave.applications) ? payloadToSave.applications : []
              )
            );
          }
          if (cloudDb.lastMonthlyReportKey) payloadToSave.lastMonthlyReportKey = cloudDb.lastMonthlyReportKey;
          if (cloudDb.lastEveningReportKey) payloadToSave.lastEveningReportKey = cloudDb.lastEveningReportKey;
          if (cloudDb.lastAutoReminderDayKey) payloadToSave.lastAutoReminderDayKey = cloudDb.lastAutoReminderDayKey;
          if (cloudDb.lastReminderEmailSent && typeof cloudDb.lastReminderEmailSent === 'object') {
            payloadToSave.lastReminderEmailSent = cloudDb.lastReminderEmailSent;
          }
          if (cloudDb.settings && typeof cloudDb.settings === 'object') {
            payloadToSave.settings = payloadToSave.settings || {};
            if (Array.isArray(cloudDb.settings.allowedAdminIps)) payloadToSave.settings.allowedAdminIps = cloudDb.settings.allowedAdminIps.map(normalizeIp);
            if (typeof cloudDb.settings.adminIpLock === 'boolean') payloadToSave.settings.adminIpLock = cloudDb.settings.adminIpLock;
            if (cloudDb.settings.collectorPassHash) payloadToSave.settings.collectorPassHash = cloudDb.settings.collectorPassHash;
            if (typeof cloudDb.settings.admin2faEnabled === 'boolean') payloadToSave.settings.admin2faEnabled = cloudDb.settings.admin2faEnabled;
          }
          if (Array.isArray(payloadToSave.members)) {
            payloadToSave.members.forEach(m => { if (m && m.phone) m.blocked = Boolean(payloadToSave.blockedPhones[m.phone]); });
          }
          if (isAdminRole && Array.isArray(payloadToSave.customFields)) {
            const validCfIds = new Set(payloadToSave.customFields.filter(Boolean).map((f) => f.id));
            const pruneDeletedCustomKeys = (arr) => {
              if (!Array.isArray(arr)) return;
              arr.forEach((rec) => {
                if (rec && rec.customData && typeof rec.customData === 'object') {
                  for (const k of Object.keys(rec.customData)) {
                    if (k.startsWith('fld_') && !validCfIds.has(k)) delete rec.customData[k];
                  }
                }
              });
            };
            pruneDeletedCustomKeys(payloadToSave.members);
            pruneDeletedCustomKeys(payloadToSave.applications);
          }
        }
        const saveRes = await saveDb(payloadToSave);
        if (process.env.VERCEL && !saveRes.cloud) {
          return res.status(503).json({
            ok: false,
            cloud: false,
            error: 'Cloud database sync failed. Changes were NOT saved to server.'
          });
        }
        return res.status(200).json({ ok: true, timestamp: Date.now(), cloud: Boolean(saveRes.cloud), _rev: saveRes._rev, locks: payloadToSave.locks, blocked: payloadToSave.blocked, blockedPhones: payloadToSave.blockedPhones });
      }
      return res.status(400).json({ error: 'Invalid payload' });
    } catch (err) {
      captureException(err, { endpoint: '/api/db' });
      return res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
module.exports._applyScopedCustomerUpdate = applyScopedCustomerUpdate;
module.exports._computePendingFieldRequests = computePendingFieldRequests;
