// Built-In Custom GangayaPay Direct UPI Merchant Gateway (PhonePe, GPay, Paytm, BHIM & All UPI Apps)
const crypto = require('crypto');
const https = require('https');
const { loadDb, saveDb, appendAuditLog, clientIpOf } = require('./store');
const {
  BASE_URL, inr, istDate, isValidEmail, isValidPositiveRupees,
  parseJsonBody, setApiHeaders, checkRateLimitAsync, sanitizeImageUpload, safeEqual
} = require('./security');
const { getStaffSession, extractCustomerTokenFromReq, verifyCustomerTokenWithDb } = require('./session');
const { isDemoMember, isDemoPortalOpen, applyDemoGatewayAction } = require('./demoAccount');
const { computeBorrowerBalancesPaise } = require('./ledgerMath');
const { signActionToken, verifyActionToken, notifyAdminEvent, sendCustomerEmail, sendReceiptEmail } = require('./mailer');
const { captureException } = require('./monitor');

const ALLOWED_GATEWAY_APPS = [
  'PhonePe',
  'Google Pay',
  'Paytm',
  'BHIM UPI',
  'Amazon Pay',
  'Other UPI'
];

function getAllowedFixedAmounts(bal) {
  const dueRs = Math.max(0, Number(bal && bal.dueRs) || 0);
  if (dueRs <= 0) return [];
  const inst = Math.max(1, Number(bal && bal.activeInstRs) || dueRs);
  const opts = [Math.min(dueRs, inst), Math.min(dueRs, inst * 2), dueRs].filter((v) => v > 0);
  return [...new Set(opts)].sort((a, b) => a - b);
}

function buildUpiAppLinks({ vpa, firm, amt, orderId, mid, custName }) {
  // Keep '@' raw in pa= so strict NPCI BharatQR/BHIM parsers do not fail or trigger P2P risk/limit blocks.
  const cleanVpa = String(vpa || '').trim().replace(/[^A-Za-z0-9._@-]/g, '');
  const pn = encodeURIComponent(String(firm || 'Gangaya Finance').replace(/[^A-Za-z0-9 ._-]/g, ' ').trim().slice(0, 35) || 'Gangaya Finance');
  const am = encodeURIComponent(Number(amt).toFixed(2).replace(/\.00$/, ''));
  const tn = encodeURIComponent(`Gangaya Khata ${String(mid || '').toUpperCase()} ${custName || ''}`.replace(/[^A-Za-z0-9 ._-]/g, ' ').trim().slice(0, 50));
  const merchantMc = String(process.env.UPI_MERCHANT_MC || '').trim();
  // Clean static VPA URI (no am= or tn=) mirrors native app QRs and avoids pre-filled P2P daily/bank limit blocks.
  const manualQuery = `pa=${cleanVpa}&pn=${pn}&cu=INR`;
  let query = `pa=${cleanVpa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
  const usesMerchantMc = /^\d{4}$/.test(merchantMc);
  if (usesMerchantMc) {
    const tr = encodeURIComponent(orderId);
    const cbUrl = encodeURIComponent(`${BASE_URL}/?gw_cb=${encodeURIComponent(orderId)}`);
    query += `&mc=${merchantMc}&mam=${am}&tr=${tr}&url=${cbUrl}`;
  }
  const activeQuery = usesMerchantMc ? query : manualQuery;
  return {
    generic: `upi://pay?${query}`,
    manualQr: `upi://pay?${manualQuery}`,
    phonepe: `phonepe://pay?${activeQuery}`,
    gpay: `upi://pay?${activeQuery}`,
    paytm: `paytmmp://pay?${activeQuery}`,
    bhim: `bhim://upi/pay?${activeQuery}`,
    amazonpay: `upi://pay?${activeQuery}`,
    usesMerchantMc
  };
}

function buildSettlementSeal({ orderId, mid, amt, receiptId }) {
  return signActionToken({
    act: 'gw_receipt_seal',
    orderId: String(orderId || ''),
    mid: String(mid || ''),
    amt: Number(amt || 0),
    receiptId: String(receiptId || '')
  }, 30 * 60 * 1000);
}

function queryExternalPspStatus(orderId, expectedAmt) {
  return new Promise((resolve) => {
    const endpoint = String(process.env.UPI_GATEWAY_STATUS_URL || '').trim();
    if (!endpoint) return resolve({ configured: false, paid: false, status: 'PENDING' });
    try {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:') {
        return resolve({ configured: false, paid: false, status: 'PENDING', reason: 'HTTPS endpoint required for PSP status API' });
      }
      url.searchParams.set('orderId', orderId);
      url.searchParams.set('amount', String(expectedAmt));
      const req = https.request(url, {
        method: 'GET',
        headers: process.env.UPI_GATEWAY_API_KEY ? { Authorization: `Bearer ${process.env.UPI_GATEWAY_API_KEY.trim()}` } : {},
        timeout: 6000
      }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(body); } catch (e) {}
          const statusUp = String((parsed && (parsed.status || parsed.state || parsed.txnStatus)) || '').toUpperCase();
          const bankRef = String((parsed && (parsed.utr || parsed.rrn || parsed.bankRefNo || parsed.txnRef)) || '').trim();
          const respAmt = parsed && (parsed.amt !== undefined ? Number(parsed.amt) : (parsed.amount !== undefined ? Number(parsed.amount) : NaN));
          const amtMatches = Number.isFinite(respAmt) && Math.round(respAmt * 100) === Math.round(Number(expectedAmt) * 100);
          const orderMatches = Boolean(parsed && parsed.orderId && String(parsed.orderId) === String(orderId));
          const refValid = /^[A-Za-z0-9_-]{10,40}$/.test(bankRef);
          const isSuccessState = ['SUCCESS', 'COMPLETED', 'PAID', 'CAPTURED'].includes(statusUp);
          const isFailedState = ['FAILED', 'FAILURE', 'DECLINED', 'CANCELLED', 'REVERSED', 'EXPIRED'].includes(statusUp);
          const isVerifiedFlag = Boolean(parsed && (parsed.verified === true || parsed.paid === true));
          const isPaid = Boolean(
            res.statusCode >= 200 && res.statusCode < 300 &&
            isVerifiedFlag && isSuccessState && amtMatches && orderMatches && refValid
          );
          resolve({
            configured: true,
            paid: isPaid,
            failed: isFailedState,
            status: isPaid ? 'PAID' : (isFailedState ? statusUp : 'PENDING'),
            reason: !amtMatches && isSuccessState ? 'Amount mismatch on gateway response' : (!orderMatches && isSuccessState ? 'Order ID mismatch on gateway response' : ((parsed && (parsed.reason || parsed.message)) || '')),
            utr: isPaid ? bankRef : '',
            gatewayApp: (parsed && parsed.app) || ''
          });
        });
      });
      req.on('error', () => resolve({ configured: true, paid: false, status: 'PENDING' }));
      req.on('timeout', () => { req.destroy(); resolve({ configured: true, paid: false, status: 'PENDING' }); });
      req.end();
    } catch (e) {
      resolve({ configured: false, paid: false, status: 'PENDING' });
    }
  });
}

async function settleGatewayOrderDirect(db, m, order, utr, gatewayApp, callerIp, sourceLabel) {
  db.txns = Array.isArray(db.txns) ? db.txns : [];
  db.rcpts = Array.isArray(db.rcpts) ? db.rcpts : [];
  db.proofs = Array.isArray(db.proofs) ? db.proofs : [];
  db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
  db.gatewaySubmissions = Array.isArray(db.gatewaySubmissions) ? db.gatewaySubmissions : [];

  const existingOrdRcpt = db.rcpts.find((r) => r && r.gatewayOrderId === order.orderId);
  const existingOrdTxn = db.txns.find((t) => t && t.gatewayOrderId === order.orderId);
  if ((order.status === 'PAID' && order.receiptId) || existingOrdRcpt || existingOrdTxn) {
    return { ok: false, duplicateOrder: true, error: 'Gateway order has already been credited' };
  }

  const now = Date.now();
  const todayIst = istDate(now);
  const balBefore = computeBorrowerBalancesPaise(db, m.id);
  const creditAmt = Math.min(Math.max(1, Number(order.amt) || 0), Math.max(0, balBefore.dueRs));
  if (creditAmt <= 0) {
    return { ok: false, error: 'Loan balance is already cleared' };
  }
  const dupUtr = utr && (
    (db.txns || []).some((t) => t && t.utr === utr) ||
    (db.proofs || []).some((p) => p && p.utr === utr && p.status === 'verified')
  );
  if (dupUtr) {
    return { ok: false, error: 'This bank transaction reference has already been credited' };
  }

  const txnId = crypto.randomBytes(4).toString('hex');
  const receiptId = `GF-${todayIst.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const dueAfter = Math.max(0, balBefore.dueRs - creditAmt);

  db.txns.push({
    id: txnId,
    mid: m.id,
    type: 'pay',
    amt: creditAmt,
    mode: 'upi',
    utr,
    rcpt: receiptId,
    gatewayOrderId: order.orderId,
    d: todayIst,
    ts: now,
    updatedAt: now,
    by: sourceLabel || 'GangayaPay Gateway'
  });

  const rcpt = {
    id: receiptId,
    tid: txnId,
    mid: m.id,
    amt: creditAmt,
    mode: 'upi',
    utr,
    d: todayIst,
    ts: now,
    updatedAt: now,
    by: sourceLabel || 'GangayaPay Gateway',
    bal: dueAfter,
    gatewayOrderId: order.orderId,
    gatewayApp
  };
  db.rcpts.push(rcpt);

  let pf = db.proofs.find((p) => p && p.gatewayOrderId === order.orderId);
  if (!pf) {
    pf = {
      id: crypto.randomBytes(4).toString('hex'),
      mid: m.id,
      amt: creditAmt,
      utr,
      d: todayIst,
      status: 'verified',
      ts: now,
      updatedAt: now,
      gateway: 'gangaya_direct',
      gatewayApp,
      gatewayOrderId: order.orderId,
      receiptId
    };
    db.proofs.push(pf);
  } else {
    pf.status = 'verified';
    pf.utr = utr;
    pf.receiptId = receiptId;
    pf.updatedAt = now;
  }

  order.status = 'PAID';
  order.utr = utr;
  order.receiptId = receiptId;
  order.settledAt = now;

  db.gatewaySubmissions.unshift({
    id: pf.id,
    orderId: order.orderId,
    submissionReceiptNo: receiptId,
    mid: m.id,
    memberName: m.name,
    phone: m.phone,
    amt: creditAmt,
    utr,
    gatewayApp,
    vpa: order.vpa,
    d: todayIst,
    ts: now,
    status: 'PAID_AND_CREDITED'
  });
  if (db.gatewaySubmissions.length > 100) db.gatewaySubmissions = db.gatewaySubmissions.slice(0, 100);

  db.notifs.push({
    id: crypto.randomBytes(4).toString('hex'),
    mid: m.id,
    ts: now,
    read: false,
    en: `Payment Credited via ${gatewayApp}: ${inr(creditAmt)}${utr ? ' (Ref ' + utr + ')' : ''}. Official Receipt #${receiptId}.`,
    te: `${gatewayApp} చెల్లింపు జమ అయింది: ${inr(creditAmt)}${utr ? ' (Ref ' + utr + ')' : ''}. అధికారిక రసీదు #${receiptId}.`
  });

  appendAuditLog(db, {
    actor: sourceLabel || 'GangayaPay Gateway',
    ip: callerIp,
    action: 'gateway_payment_settled',
    targetId: receiptId,
    details: `mid=${m.id} app=${gatewayApp} amt=${creditAmt} utr=${utr || 'ADMIN_CONFIRM'} order=${order.orderId}`
  });

  const saveRes = await saveDb(db);
  if (process.env.VERCEL && !saveRes.cloud) {
    return { ok: false, cloudFailed: true, error: 'Cloud database sync failed — payment NOT credited and email NOT sent.' };
  }
  await sendReceiptEmail(m, rcpt, dueAfter, db).catch(() => {});
  await notifyAdminEvent('payment_proof', pf, db, { force: true }).catch(() => {});
  await saveDb(db).catch(() => {});

  return {
    ok: true,
    settled: true,
    status: 'PAID',
    orderId: order.orderId,
    submissionReceiptNo: receiptId,
    receiptId,
    settlementSeal: buildSettlementSeal({ orderId: order.orderId, mid: m.id, amt: creditAmt, receiptId }),
    proofId: pf.id,
    gatewayApp,
    vpa: order.vpa,
    firm: (db.settings && db.settings.firm) || 'Gangaya Finance',
    amt: creditAmt,
    utr,
    d: todayIst,
    ts: now,
    mid: m.id,
    memberName: m.name,
    phone: m.phone,
    dueBefore: balBefore.dueRs,
    estimatedDueAfter: dueAfter
  };
}

module.exports = async (req, res) => {
  setApiHeaders(res, 'POST, OPTIONS', req);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  try {
    const callerIp = clientIpOf(req) || 'unknown';
    const rl = await checkRateLimitAsync(`pgw:${callerIp}`, 60, 10 * 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'Too many payment gateway requests. Try again shortly.' });
    }

    const parsed = parseJsonBody(req);
    if (!parsed.ok) return res.status(parsed.status).json({ ok: false, error: parsed.error });
    const body = parsed.body;
    const action = String(body.action || '').trim();

    if (!['create_order', 'submit_payment', 'check_status', 'gateway_webhook', 'request_admin_confirm', 'admin_confirm_order', 'admin_reject_order'].includes(action)) {
      return res.status(400).json({ ok: false, error: 'Unsupported payment gateway action' });
    }

    const db = await loadDb();

    if (action === 'gateway_webhook') {
      const configuredSecret = String(process.env.UPI_GATEWAY_WEBHOOK_SECRET || '').trim();
      const hdrSecret = String((req.headers && (req.headers['x-webhook-secret'] || req.headers['x-gateway-secret'])) || body.webhookSecret || '').trim();
      const hdrSig = String((req.headers && req.headers['x-webhook-signature']) || '').trim();
      const staffSess = getStaffSession(req, body, db);
      let hmacOk = false;
      if (configuredSecret && hdrSig) {
        const expectedSig = crypto.createHmac('sha256', configuredSecret)
          .update(`${String(body.orderId || '')}|${String(body.utr || body.rrn || '')}|${String(body.amt ?? '')}|${String(body.status || '').toUpperCase()}`)
          .digest('hex');
        hmacOk = safeEqual(hdrSig.toLowerCase(), expectedSig.toLowerCase());
      }
      const isWebhookAuthed = Boolean(staffSess.ok && staffSess.role === 'a') || Boolean(configuredSecret && (hmacOk || safeEqual(hdrSecret, configuredSecret)));
      if (!isWebhookAuthed) {
        return res.status(403).json({ ok: false, error: 'Unauthorized gateway webhook caller' });
      }
      const wOrderId = String(body.orderId || '').trim();
      const wStatus = String(body.status || 'SUCCESS').trim().toUpperCase();
      const wUtr = String(body.utr || body.rrn || body.bankRefNo || body.txnRef || '').trim();
      const wApp = ALLOWED_GATEWAY_APPS.includes(String(body.gatewayApp || '')) ? String(body.gatewayApp) : 'UPI Gateway';
      db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
      const ord = db.gatewayOrders.find((o) => o && o.orderId === wOrderId);
      if (!ord) return res.status(404).json({ ok: false, error: 'Gateway order not found' });

      if (ord.status === 'PAID' && ord.receiptId) {
        return res.status(200).json({
          ok: true,
          settled: true,
          idempotent: true,
          status: 'PAID',
          orderId: ord.orderId,
          submissionReceiptNo: ord.receiptId,
          receiptId: ord.receiptId,
          settlementSeal: buildSettlementSeal({ orderId: ord.orderId, mid: ord.mid, amt: ord.amt, receiptId: ord.receiptId }),
          utr: ord.utr || '',
          gatewayApp: ord.gatewayApp || wApp,
          amt: ord.amt
        });
      }

      if (['FAILED', 'FAILURE', 'DECLINED', 'CANCELLED', 'REVERSED'].includes(wStatus)) {
        ord.status = 'FAILED';
        ord.failureReason = String(body.reason || 'Bank reported payment failed/declined').slice(0, 160);
        await saveDb(db);
        return res.status(200).json({ ok: true, settled: false, failed: true, status: 'FAILED', orderId: ord.orderId, error: ord.failureReason });
      }

      if (!['SUCCESS', 'COMPLETED', 'PAID', 'CAPTURED'].includes(wStatus)) {
        return res.status(200).json({ ok: true, settled: false, status: wStatus, orderId: ord.orderId });
      }
      if (ord.status === 'EXPIRED' && !(staffSess.ok && staffSess.role === 'a')) {
        return res.status(410).json({ ok: false, expired: true, error: 'Gateway order expired before webhook confirmation' });
      }
      if (body.amt !== undefined && Math.round(Number(body.amt) * 100) !== Math.round(Number(ord.amt) * 100)) {
        return res.status(400).json({ ok: false, error: 'Webhook amount mismatch against gateway order' });
      }
      if (!/^[A-Za-z0-9_-]{10,40}$/.test(wUtr)) {
        return res.status(400).json({ ok: false, error: 'Valid bank/PSP transaction reference is required for webhook settlement' });
      }
      const memRec = (db.members || []).find((x) => x && x.id === ord.mid && !x.arch);
      if (!memRec) return res.status(404).json({ ok: false, error: 'Order member not found' });
      const settled = await settleGatewayOrderDirect(db, memRec, ord, wUtr, wApp, callerIp, 'GangayaPay Bank/PSP Webhook');
      if (!settled.ok) return res.status(409).json(settled);
      return res.status(200).json(settled);
    }

    const staffSess = getStaffSession(req, body, db);
    const isStaff = Boolean(staffSess.ok);

    if (action === 'admin_confirm_order' || action === 'admin_reject_order') {
      if (!staffSess.ok || staffSess.role !== 'a') {
        return res.status(403).json({ ok: false, error: 'Only Admin can confirm or decline GangayaPay bank settlements' });
      }
      const targetOrderId = String(body.orderId || '').trim();
      if (!targetOrderId) {
        return res.status(400).json({ ok: false, error: 'Gateway orderId is required' });
      }
      db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
      db.proofs = Array.isArray(db.proofs) ? db.proofs : [];
      let ord = db.gatewayOrders.find((o) => o && o.orderId === targetOrderId);
      const linkedPf = db.proofs.find((p) => p && p.gatewayOrderId === targetOrderId);
      if (!ord && linkedPf) {
        ord = {
          orderId: targetOrderId,
          mid: linkedPf.mid,
          amt: Number(linkedPf.amt || 0),
          vpa: String((db.settings && db.settings.upiId) || '9398011913@superyes').trim(),
          status: 'AWAITING_ADMIN_BANK_CONFIRM',
          gatewayApp: linkedPf.gatewayApp || 'UPI App'
        };
        db.gatewayOrders.unshift(ord);
      }
      if (!ord) {
        return res.status(404).json({ ok: false, error: 'Gateway order not found' });
      }
      if (action === 'admin_reject_order') {
        if (ord.status === 'PAID') {
          return res.status(409).json({ ok: false, error: 'Order is already settled and paid' });
        }
        const reason = String(body.reason || 'Payment not received in bank statement').trim().slice(0, 160);
        ord.status = 'FAILED';
        ord.failureReason = reason;
        if (linkedPf) {
          linkedPf.status = 'rejected';
          linkedPf.reason = reason;
          linkedPf.updatedAt = Date.now();
        }
        const memRec = (db.members || []).find((x) => x && x.id === ord.mid);
        if (memRec) {
          db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
          db.notifs.push({
            id: crypto.randomBytes(4).toString('hex'),
            mid: memRec.id,
            ts: Date.now(),
            read: false,
            en: `GangayaPay Order ${ord.orderId} (${inr(ord.amt)}) declined by Admin: ${reason}`,
            te: `GangayaPay ఆర్డర్ ${ord.orderId} (${inr(ord.amt)}) తిరస్కరించబడింది: ${reason}`
          });
        }
        appendAuditLog(db, { actor: 'Admin', ip: callerIp, action: 'gateway_payment_rejected', targetId: ord.orderId, details: reason });
        const rejSave = await saveDb(db);
        if (process.env.VERCEL && !rejSave.cloud) {
          return res.status(503).json({ ok: false, error: 'Cloud database sync failed' });
        }
        return res.status(200).json({ ok: true, settled: false, failed: true, status: 'FAILED', orderId: ord.orderId, error: reason });
      }

      if (ord.status === 'PAID' && ord.receiptId) {
        return res.status(200).json({
          ok: true,
          settled: true,
          idempotent: true,
          status: 'PAID',
          orderId: ord.orderId,
          submissionReceiptNo: ord.receiptId,
          receiptId: ord.receiptId,
          settlementSeal: buildSettlementSeal({ orderId: ord.orderId, mid: ord.mid, amt: ord.amt, receiptId: ord.receiptId }),
          amt: ord.amt,
          utr: ord.utr || '',
          gatewayApp: ord.gatewayApp || 'UPI App'
        });
      }
      const memRec = (db.members || []).find((x) => x && x.id === ord.mid && !x.arch);
      if (!memRec) return res.status(404).json({ ok: false, error: 'Order member not found' });
      const optRefRaw = String(body.bankRef || body.utr || '').trim();
      const optRef = /^[A-Za-z0-9_-]{6,40}$/.test(optRefRaw) ? optRefRaw : '';
      const settled = await settleGatewayOrderDirect(db, memRec, ord, optRef, ord.gatewayApp || 'UPI App', callerIp, 'GangayaPay Admin Bank Confirm');
      if (!settled.ok) return res.status(settled.cloudFailed ? 503 : 409).json(settled);
      return res.status(200).json(settled);
    }

    let authedMember = null;
    if (!isStaff) {
      const custTok = extractCustomerTokenFromReq(req, body);
      const tokRes = verifyCustomerTokenWithDb(custTok, db);
      if (!tokRes || !tokRes.member) {
        return res.status(403).json({ ok: false, error: 'Authenticated borrower or staff session required' });
      }
      if (tokRes.isDemo || isDemoMember(tokRes.member)) {
        if (!isDemoPortalOpen(db)) {
          return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo inspection account is closed by Admin.' });
        }
        const demoPg = await applyDemoGatewayAction(db, action, body, ALLOWED_GATEWAY_APPS, buildUpiAppLinks, signActionToken);
        if (!demoPg) return res.status(403).json({ ok: false, demoClosed: true, error: 'Demo sandbox unavailable.' });
        return res.status(demoPg.status).json(demoPg.body);
      }
      authedMember = tokRes.member;
    }

    const targetMid = isStaff ? String(body.mid || '').trim() : authedMember.id;
    const m = (db.members || []).find((x) => x && x.id === targetMid && !x.arch);
    if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone])) {
      return res.status(403).json({ ok: false, error: 'Borrower account unavailable or blocked' });
    }
    if (!isStaff && m.id !== authedMember.id) {
      return res.status(403).json({ ok: false, error: 'Cross-account payment access denied' });
    }

    const bal = computeBorrowerBalancesPaise(db, m.id);
    const vpa = String((db.settings && db.settings.upiId) || '9494201305@ybl').trim();
    const firm = String((db.settings && db.settings.firm) || 'Gangaya Finance').trim();

    if (action === 'check_status') {
      const orderId = String(body.orderId || '').trim();
      const orderTok = String(body.orderToken || '').trim();
      db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
      let order = db.gatewayOrders.find((o) => o && o.orderId === orderId && o.mid === m.id);
      if (!order && orderTok) {
        const vt = verifyActionToken(orderTok);
        if (vt.ok && vt.data && vt.data.act === 'gpay_order' && vt.data.orderId === orderId && vt.data.mid === m.id) {
          order = {
            orderId,
            mid: m.id,
            amt: Number(vt.data.amt),
            vpa: vt.data.vpa || vpa,
            status: 'PENDING',
            expiresAt: Number(vt.data.expiresAt || (Date.now() + 300000))
          };
        }
      }
      if (!order) {
        return res.status(404).json({ ok: false, error: 'Gateway order not found' });
      }
      if (order.status === 'PAID' && order.receiptId) {
        return res.status(200).json({
          ok: true,
          settled: true,
          status: 'PAID',
          orderId: order.orderId,
          submissionReceiptNo: order.receiptId,
          receiptId: order.receiptId,
          settlementSeal: buildSettlementSeal({ orderId: order.orderId, mid: m.id, amt: order.amt, receiptId: order.receiptId }),
          utr: order.utr || '',
          gatewayApp: order.gatewayApp || 'UPI App',
          amt: order.amt,
          vpa: order.vpa || vpa,
          firm,
          d: istDate(order.settledAt || Date.now()),
          memberName: m.name,
          phone: m.phone,
          estimatedDueAfter: bal.dueRs
        });
      }

      if (order.status === 'FAILED') {
        return res.status(200).json({
          ok: true,
          settled: false,
          failed: true,
          status: 'FAILED',
          orderId: order.orderId,
          error: order.failureReason || 'Payment failed or declined by UPI bank'
        });
      }

      // Query genuine Bank/PSP server-to-server status API if configured
      const pspCheck = await queryExternalPspStatus(order.orderId, order.amt);
      if (pspCheck.failed) {
        order.status = 'FAILED';
        order.failureReason = pspCheck.reason || 'Bank reported payment failed/declined';
        await saveDb(db);
        return res.status(200).json({
          ok: true,
          settled: false,
          failed: true,
          status: 'FAILED',
          orderId: order.orderId,
          error: order.failureReason
        });
      }
      if (pspCheck.paid && /^[A-Za-z0-9_-]{10,40}$/.test(pspCheck.utr)) {
        const settled = await settleGatewayOrderDirect(db, m, order, pspCheck.utr, pspCheck.gatewayApp || order.gatewayApp || 'UPI App', callerIp, 'GangayaPay PSP Verify');
        if (settled.ok) return res.status(200).json(settled);
      }

      if (order.status === 'AWAITING_ADMIN_BANK_CONFIRM') {
        const confirmExpired = Number(order.confirmExpiresAt || 0) > 0 && Date.now() > Number(order.confirmExpiresAt);
        if (!confirmExpired) {
          return res.status(200).json({
            ok: true,
            settled: false,
            failed: false,
            expired: false,
            awaitingAdminConfirm: true,
            status: 'AWAITING_ADMIN_BANK_CONFIRM',
            orderId: order.orderId,
            amt: order.amt,
            vpa: order.vpa || vpa,
            pspConfigured: Boolean(pspCheck.configured || process.env.UPI_GATEWAY_WEBHOOK_SECRET)
          });
        }
      }

      // Security: Never auto-credit from untrusted browser URL parameters or screenshot colors!
      const isExpiredNow = order.status === 'EXPIRED' || (Number(order.expiresAt || 0) > 0 && Date.now() > Number(order.expiresAt));
      if (isExpiredNow) {
        if (order.status !== 'EXPIRED') {
          order.status = 'EXPIRED';
          const inDb = db.gatewayOrders.find((o) => o && o.orderId === order.orderId && o.mid === m.id);
          if (inDb) {
            inDb.status = 'EXPIRED';
            await saveDb(db);
          }
        }
        return res.status(200).json({
          ok: true,
          settled: false,
          failed: false,
          expired: true,
          status: 'EXPIRED',
          orderId: order.orderId,
          amt: order.amt,
          vpa: order.vpa || vpa,
          error: 'Payment session timed out (5-minute QR expired). Refresh to generate a new scanner and start a new payment.'
        });
      }

      return res.status(200).json({
        ok: true,
        settled: false,
        failed: false,
        expired: false,
        awaitingAdminConfirm: false,
        status: order.status || 'PENDING',
        orderId: order.orderId,
        amt: order.amt,
        vpa: order.vpa || vpa,
        pspConfigured: Boolean(pspCheck.configured || process.env.UPI_GATEWAY_WEBHOOK_SECRET)
      });
    }

    if (action === 'request_admin_confirm') {
      const orderId = String(body.orderId || '').trim().slice(0, 48);
      const orderTok = String(body.orderToken || '').trim();
      db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
      let order = db.gatewayOrders.find((o) => o && o.orderId === orderId && o.mid === m.id);
      if (!order && orderTok) {
        const vt = verifyActionToken(orderTok);
        if (vt.ok && vt.data && vt.data.act === 'gpay_order' && vt.data.orderId === orderId && vt.data.mid === m.id) {
          order = {
            orderId,
            mid: m.id,
            amt: Number(vt.data.amt),
            vpa: vt.data.vpa || vpa,
            status: 'PENDING',
            expiresAt: Number(vt.data.expiresAt || (Date.now() + 300000))
          };
          db.gatewayOrders.unshift(order);
        }
      }
      if (!order) {
        return res.status(404).json({ ok: false, error: 'Gateway order not found. Please refresh for a new scanner.' });
      }
      if (order.status === 'PAID' && order.receiptId) {
        return res.status(200).json({
          ok: true,
          settled: true,
          status: 'PAID',
          orderId: order.orderId,
          submissionReceiptNo: order.receiptId,
          receiptId: order.receiptId,
          settlementSeal: buildSettlementSeal({ orderId: order.orderId, mid: m.id, amt: order.amt, receiptId: order.receiptId }),
          utr: order.utr || '',
          gatewayApp: order.gatewayApp || 'UPI App',
          amt: order.amt,
          vpa: order.vpa || vpa,
          firm,
          d: istDate(order.settledAt || Date.now()),
          memberName: m.name,
          phone: m.phone,
          estimatedDueAfter: bal.dueRs
        });
      }
      const isExpiredOrd = order.status === 'EXPIRED' || (Number(order.expiresAt || 0) > 0 && Date.now() > Number(order.expiresAt));
      if (order.status !== 'AWAITING_ADMIN_BANK_CONFIRM' && isExpiredOrd) {
        order.status = 'EXPIRED';
        await saveDb(db).catch(() => {});
        return res.status(410).json({
          ok: false,
          expired: true,
          error: 'Payment session timed out (5-minute QR expired). Refresh to generate a new scanner and start a new payment.'
        });
      }
      if (bal.dueRs <= 0 || Number(order.amt) > bal.dueRs) {
        return res.status(400).json({ ok: false, error: bal.dueRs <= 0 ? 'Loan balance is already Rs. 0' : `Maximum payable balance is ${inr(bal.dueRs)}` });
      }

      const rawApp = String(body.gatewayApp || order.gatewayApp || 'UPI App').trim();
      const gatewayApp = ALLOWED_GATEWAY_APPS.includes(rawApp) ? rawApp : 'UPI App';
      const now = Date.now();
      const todayIst = istDate(now);

      // Cooldown against duplicate email spam on same order or excessive pending confirms
      if (order.status === 'AWAITING_ADMIN_BANK_CONFIRM' && order.adminConfirmRequestedAt && (now - Number(order.adminConfirmRequestedAt) < 60 * 1000)) {
        return res.status(200).json({
          ok: true,
          settled: false,
          awaitingAdminConfirm: true,
          alreadyNotified: true,
          status: 'AWAITING_ADMIN_BANK_CONFIRM',
          orderId: order.orderId,
          amt: Number(order.amt),
          gatewayApp: order.gatewayApp || gatewayApp,
          vpa: order.vpa || vpa,
          confirmExpiresAt: order.confirmExpiresAt
        });
      }
      const activeAwaitingCount = (db.gatewayOrders || []).filter((o) => o && o.mid === m.id && o.status === 'AWAITING_ADMIN_BANK_CONFIRM' && (!o.confirmExpiresAt || now < Number(o.confirmExpiresAt))).length;
      if (order.status !== 'AWAITING_ADMIN_BANK_CONFIRM' && activeAwaitingCount >= 5) {
        return res.status(429).json({ ok: false, error: 'Too many pending confirmation requests. Please wait for Admin verification.' });
      }

      order.status = 'AWAITING_ADMIN_BANK_CONFIRM';
      order.gatewayApp = gatewayApp;
      order.adminConfirmRequestedAt = now;
      order.confirmExpiresAt = now + 30 * 60 * 1000;

      db.proofs = Array.isArray(db.proofs) ? db.proofs : [];
      let pf = db.proofs.find((p) => p && p.gatewayOrderId === order.orderId);
      if (!pf) {
        pf = {
          id: crypto.randomBytes(4).toString('hex'),
          mid: m.id,
          amt: Number(order.amt),
          utr: '',
          noUtrMode: true,
          admSeen: false,
          d: todayIst,
          status: 'pending',
          ts: now,
          updatedAt: now,
          gateway: 'gangaya_direct_confirm',
          gatewayApp,
          gatewayOrderId: order.orderId
        };
        db.proofs.push(pf);
      } else {
        pf.gatewayApp = gatewayApp;
        pf.noUtrMode = true;
        pf.admSeen = false;
        pf.ts = now;
        pf.updatedAt = now;
      }

      appendAuditLog(db, {
        actor: isStaff ? 'Staff' : m.name,
        ip: callerIp,
        action: 'gateway_admin_confirm_requested',
        targetId: order.orderId,
        details: `mid=${m.id} app=${gatewayApp} amt=${order.amt} (zero-UTR direct confirm)`
      });

      const reqSave = await saveDb(db);
      if (process.env.VERCEL && !reqSave.cloud) {
        return res.status(503).json({ ok: false, error: 'Cloud database sync failed — Admin notification not sent. Please retry.' });
      }
      await notifyAdminEvent('payment_proof', pf, db, { force: true }).catch(() => {});
      await saveDb(db).catch(() => {});

      return res.status(200).json({
        ok: true,
        settled: false,
        awaitingAdminConfirm: true,
        status: 'AWAITING_ADMIN_BANK_CONFIRM',
        orderId: order.orderId,
        amt: Number(order.amt),
        gatewayApp,
        vpa: order.vpa || vpa,
        confirmExpiresAt: order.confirmExpiresAt
      });
    }

    const allowedAmounts = getAllowedFixedAmounts(bal);
    const requestedAmt = Number(body.amt || 0);
    if (!isValidPositiveRupees(requestedAmt, 5000000)) {
      return res.status(400).json({ ok: false, error: 'Enter a valid whole rupee amount above Rs. 0' });
    }
    if (bal.dueRs <= 0 || requestedAmt > bal.dueRs) {
      return res.status(400).json({ ok: false, error: bal.dueRs <= 0 ? 'Loan balance is already Rs. 0' : `Maximum payable balance is ${inr(bal.dueRs)}` });
    }
    if (!isStaff && allowedAmounts.length && !allowedAmounts.includes(requestedAmt)) {
      return res.status(400).json({
        ok: false,
        error: `Amount is fixed and cannot be edited. Choose an authorized plan: ${allowedAmounts.map(inr).join(', ')}`
      });
    }

    if (action === 'create_order') {
      const orderId = `GPAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const expiresAt = Date.now() + 5 * 60 * 1000;
      const upiLinks = buildUpiAppLinks({ vpa, firm, amt: requestedAmt, orderId, mid: m.id, custName: m.name });
      const orderToken = signActionToken({
        act: 'gpay_order',
        orderId,
        mid: m.id,
        amt: requestedAmt,
        vpa,
        expiresAt
      }, 15 * 60 * 1000);

      db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
      db.gatewayOrders.unshift({
        orderId,
        mid: m.id,
        amt: requestedAmt,
        vpa,
        status: 'PENDING',
        gatewayApp: String(body.gatewayApp || 'PhonePe'),
        createdAt: Date.now(),
        expiresAt
      });
      if (db.gatewayOrders.length > 100) db.gatewayOrders = db.gatewayOrders.slice(0, 100);

      appendAuditLog(db, {
        actor: isStaff ? 'Staff' : m.name,
        ip: callerIp,
        action: 'gateway_order_created',
        targetId: orderId,
        details: `mid=${m.id} amt=${requestedAmt} (locked)`
      });
      await saveDb(db);

      const vpa2 = String((db.settings && db.settings.upiId2) || '').trim();
      const bankInfo = (db.settings && db.settings.bankAcc && db.settings.bankIfsc) ? {
        bankName: String(db.settings.bankName || '').trim(),
        bankHolder: String(db.settings.bankHolder || firm).trim(),
        bankAcc: String(db.settings.bankAcc || '').trim(),
        bankIfsc: String(db.settings.bankIfsc || '').trim().toUpperCase()
      } : null;

      return res.status(200).json({
        ok: true,
        orderId,
        orderToken,
        amountLocked: true,
        usesMerchantMc: Boolean(upiLinks && upiLinks.usesMerchantMc),
        expiresAt,
        amt: requestedAmt,
        dueRs: bal.dueRs,
        vpa,
        vpa2,
        bankInfo,
        firm,
        mid: m.id,
        memberName: m.name,
        upiLinks,
        backupUpiLinks: vpa2 ? buildUpiAppLinks({ vpa: vpa2, firm, amt: requestedAmt, orderId, mid: m.id, custName: m.name }) : null
      });
    }

    // action === 'submit_payment'
    const orderId = String(body.orderId || '').trim().slice(0, 48);
    const orderToken = String(body.orderToken || '').trim();
    let tokOrdData = null;
    if (!isStaff) {
      if (!orderToken) {
        return res.status(400).json({ ok: false, error: 'Missing signed gateway order token (amount integrity check)' });
      }
      const tokOrd = verifyActionToken(orderToken);
      if (!tokOrd.ok || !tokOrd.data || tokOrd.data.act !== 'gpay_order' || tokOrd.data.orderId !== orderId || tokOrd.data.mid !== m.id || Number(tokOrd.data.amt) !== requestedAmt) {
        return res.status(403).json({ ok: false, error: 'Gateway order amount cannot be altered or order expired' });
      }
      tokOrdData = tokOrd.data;
    }

    db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
    const existingOrdCheck = db.gatewayOrders.find((o) => o && o.orderId === orderId && o.mid === m.id);
    const ordExpiresAt = Number((existingOrdCheck && existingOrdCheck.expiresAt) || (tokOrdData && tokOrdData.expiresAt) || 0);
    if ((existingOrdCheck && existingOrdCheck.status === 'EXPIRED') || (ordExpiresAt > 0 && Date.now() > ordExpiresAt)) {
      if (existingOrdCheck && existingOrdCheck.status !== 'EXPIRED') {
        existingOrdCheck.status = 'EXPIRED';
        await saveDb(db);
      }
      return res.status(410).json({
        ok: false,
        expired: true,
        error: 'Payment session timed out and QR expired. Please refresh for a new scanner and new payment.'
      });
    }

    const utr = String(body.utr || '').trim();
    if (!/^\d{12}$/.test(utr)) {
      return res.status(400).json({ ok: false, error: '12-digit UTR / UPI Transaction Reference is required' });
    }
    const usedUtr = (db.txns || []).some((t) => t && t.utr === utr) ||
      (db.proofs || []).some((p) => p && p.utr === utr && p.status !== 'rejected');
    if (usedUtr) {
      return res.status(409).json({ ok: false, error: 'This 12-digit UTR was already submitted' });
    }

    const rawApp = String(body.gatewayApp || 'Other UPI').trim();
    const gatewayApp = ALLOWED_GATEWAY_APPS.includes(rawApp) ? rawApp : 'Other UPI';
    const imgClean = sanitizeImageUpload(body.img, 2 * 1024 * 1024);
    if (!imgClean) {
      return res.status(400).json({ ok: false, error: 'Valid payment screenshot image (PNG/JPEG/WebP under 2MB) is required' });
    }

    const now = Date.now();
    const todayIst = istDate(now);
    const proofId = crypto.randomBytes(4).toString('hex');
    const submissionReceiptNo = `GPRC-${todayIst.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const pfItem = {
      id: proofId,
      mid: m.id,
      amt: requestedAmt,
      utr,
      d: todayIst,
      img: imgClean,
      status: 'pending',
      ts: now,
      updatedAt: now,
      gateway: 'gangaya_direct',
      gatewayApp,
      gatewayOrderId: orderId,
      submissionReceiptNo
    };

    db.proofs = Array.isArray(db.proofs) ? db.proofs : [];
    db.proofs.push(pfItem);

    db.gatewayOrders = Array.isArray(db.gatewayOrders) ? db.gatewayOrders : [];
    const existingOrd = db.gatewayOrders.find((o) => o && o.orderId === orderId);
    if (existingOrd) {
      existingOrd.status = 'SUBMITTED_AWAITING_VERIFY';
      existingOrd.utr = utr;
      existingOrd.gatewayApp = gatewayApp;
      existingOrd.submissionReceiptNo = submissionReceiptNo;
    }

    db.gatewaySubmissions = Array.isArray(db.gatewaySubmissions) ? db.gatewaySubmissions : [];
    db.gatewaySubmissions.unshift({
      id: proofId,
      orderId,
      submissionReceiptNo,
      mid: m.id,
      memberName: m.name,
      phone: m.phone,
      amt: requestedAmt,
      utr,
      gatewayApp,
      vpa,
      d: todayIst,
      ts: now,
      status: 'submitted_awaiting_verify'
    });
    if (db.gatewaySubmissions.length > 100) db.gatewaySubmissions = db.gatewaySubmissions.slice(0, 100);

    db.notifs = Array.isArray(db.notifs) ? db.notifs : [];
    db.notifs.push({
      id: crypto.randomBytes(4).toString('hex'),
      mid: m.id,
      ts: now,
      read: false,
      en: `GangayaPay Confirmed: ${inr(requestedAmt)} via ${gatewayApp} (UTR ${utr}, Rcpt #${submissionReceiptNo}). Admin verification in progress.`,
      te: `GangayaPay నిర్ధారణ: ${gatewayApp} ద్వారా ${inr(requestedAmt)} (UTR ${utr}, రసీదు #${submissionReceiptNo}). అడ్మిన్ ధృవీకరణ ప్రక్రియలో ఉంది.`
    });

    appendAuditLog(db, {
      actor: isStaff ? 'Staff' : m.name,
      ip: callerIp,
      action: 'gateway_payment_submitted',
      targetId: submissionReceiptNo,
      details: `mid=${m.id} app=${gatewayApp} amt=${requestedAmt} utr=${utr} order=${orderId}`
    });

    await notifyAdminEvent('payment_proof', pfItem, db, { force: true }).catch(() => {});
    if (isValidEmail(m.email)) {
      await sendCustomerEmail(m.email, {
        member: m,
        targetTab: 'passbook',
        badge: `GANGAYAPAY CONFIRMED · ${submissionReceiptNo}`,
        title: `Payment Submitted via ${gatewayApp} (${inr(requestedAmt)}) ✓`,
        subtitle: `${firm} · Direct UPI Gateway Submission Receipt`,
        subject: `[GangayaPay Receipt ${submissionReceiptNo}] ${inr(requestedAmt)} Received`,
        pairs: [
          ['Submission Receipt #', submissionReceiptNo],
          ['Gateway Order ID', orderId],
          ['UPI App Used', gatewayApp],
          ['Merchant UPI VPA', vpa],
          ['Amount Paid', inr(requestedAmt)],
          ['12-Digit UTR', utr],
          ['Status', 'Submitted & Confirmed ✓ (Admin Issuing Official Ledger Receipt)'],
          ['Date (IST)', todayIst]
        ],
        ctaLabel: 'View Your Passbook & Receipt Status →'
      }, db).catch(() => {});
    }

    await saveDb(db);

    return res.status(200).json({
      ok: true,
      proofId,
      orderId,
      submissionReceiptNo,
      gatewayApp,
      vpa,
      firm,
      amt: requestedAmt,
      utr,
      d: todayIst,
      ts: now,
      mid: m.id,
      memberName: m.name,
      phone: m.phone,
      dueBefore: bal.dueRs,
      estimatedDueAfter: Math.max(0, bal.dueRs - requestedAmt),
      baseUrl: BASE_URL
    });
  } catch (err) {
    captureException(err, { endpoint: '/api/payment-gateway' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
module.exports._getAllowedFixedAmounts = getAllowedFixedAmounts;
module.exports._buildUpiAppLinks = buildUpiAppLinks;
