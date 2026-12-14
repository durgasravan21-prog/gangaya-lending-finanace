// Dual Email Engine (Gmail SMTP + Resend API), HMAC Action Links & Report Builder
const https = require('https');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { SUPABASE_KEY, loadDb, saveDb } = require('./store');
const { BASE_URL, PASS_HASH, DEFAULT_ADMIN_EMAIL, esc, inr, istDate } = require('./security');

const ACTION_SECRET = process.env.MAIL_ACTION_SECRET || crypto.createHash('sha256').update((process.env.RESEND_API_KEY || SUPABASE_KEY) + '|' + PASS_HASH).digest('hex');

function sanitizeMailHeader(val) {
  return String(val || '').replace(/[\r\n\0]+/g, ' ').trim();
}

function cleanEnv(val) {
  return String(val || '').trim().replace(/^["']|["']$/g, '').trim();
}

function getGmailCreds() {
  const user = sanitizeMailHeader(cleanEnv(process.env.GMAIL_USER || process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL || ''));
  const pass = cleanEnv(process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  return { user, pass };
}

function isMailConfigured() {
  return Boolean(
    getGmailCreds().pass ||
    cleanEnv(process.env.RESEND_API_KEY) ||
    cleanEnv(process.env.BREVO_API_KEY) ||
    (cleanEnv(process.env.SMTP_HOST) && cleanEnv(process.env.SMTP_PASS))
  );
}

function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function recordMailLog(db, { event, to, subject, res }) {
  if (!db || typeof db !== 'object') return;
  db.mailLogs = Array.isArray(db.mailLogs) ? db.mailLogs : [];
  db.mailLogs.unshift({
    id: crypto.randomBytes(4).toString('hex'),
    ts: Date.now(),
    event: String(event || 'email'),
    to: String(to || ''),
    subject: String(subject || '').slice(0, 120),
    ok: Boolean(res && res.ok),
    code: (res && res.code) || (res && res.ok ? 'SENT' : 'FAILED'),
    error: (res && res.error) || ''
  });
  db.mailLogs = db.mailLogs.slice(0, 50);
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function b64urlDecode(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str || '').length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signActionToken(payloadObj, ttlMs) {
  const now = Date.now();
  const data = Object.assign({}, payloadObj, {
    iat: now,
    exp: now + (ttlMs || 14 * 86400 * 1000),
    nonce: crypto.randomBytes(6).toString('hex')
  });
  const body = b64urlEncode(JSON.stringify(data));
  const sig = crypto.createHmac('sha256', ACTION_SECRET).update(body).digest('hex');
  return body + '.' + sig;
}

function verifyActionToken(tokenStr) {
  const parts = String(tokenStr || '').split('.');
  if (parts.length !== 2) return { ok: false, error: 'Malformed action token' };
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', ACTION_SECRET).update(body).digest('hex');
  if (sig.length !== expected.length) return { ok: false, error: 'Invalid action signature' };
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (!crypto.timingSafeEqual(a, b)) return { ok: false, error: 'Signature verification failed' };
  let data;
  try {
    data = JSON.parse(b64urlDecode(body));
  } catch (e) {
    return { ok: false, error: 'Corrupted token payload' };
  }
  if (!data || !data.act) {
    return { ok: false, error: 'Corrupted token payload' };
  }
  if (data.exp && Date.now() > Number(data.exp)) {
    return {
      ok: false,
      expired: true,
      data,
      error: 'Action link has expired. Request a fresh link to continue.'
    };
  }
  return { ok: true, data };
}

function actionLink(payloadObj) {
  return `${BASE_URL}/api/mail-action?token=${encodeURIComponent(signActionToken(payloadObj))}`;
}

const _gmailPoolCache = new Map();

function getGmailTransporter(user, pass, port, secure, requireTLS) {
  const key = `${user}:${port}:${pass.slice(0, 4)}:${pass.length}`;
  if (_gmailPoolCache.has(key)) return _gmailPoolCache.get(key);
  const tr = nodemailer.createTransport({
    pool: true,
    maxConnections: 3,
    maxMessages: 50,
    host: 'smtp.gmail.com',
    port,
    secure,
    requireTLS: Boolean(requireTLS),
    family: 4,
    auth: { user, pass },
    connectionTimeout: 4500,
    greetingTimeout: 4000,
    socketTimeout: 7000
  });
  _gmailPoolCache.set(key, tr);
  return tr;
}

async function sendGmailSmtp({ to, subject, html, text, replyTo }) {
  const { user, pass } = getGmailCreds();
  if (!user || !pass) {
    return { ok: false, code: 'NO_GMAIL_CREDS', error: 'Gmail App Password is not configured' };
  }
  const recipients = Array.isArray(to) ? to.filter(Boolean) : [String(to || '').trim()].filter(Boolean);
  if (!recipients.length) {
    return { ok: false, code: 'NO_RECIPIENT', error: 'No recipient email configured' };
  }
  const cleanSubj = sanitizeMailHeader(subject || 'Gangaya Finance Notification').slice(0, 180);
  const plainText = text || stripHtmlToText(html) || cleanSubj;
  let lastErr = null;
  for (const cfg of [{ port: 465, secure: true }, { port: 587, secure: false, requireTLS: true }]) {
    try {
      const transporter = getGmailTransporter(user, pass, cfg.port, cfg.secure, cfg.requireTLS);
      const info = await transporter.sendMail({
        from: `Gangaya Finance <${user}>`,
        to: recipients.map(sanitizeMailHeader).join(', '),
        replyTo: replyTo ? sanitizeMailHeader(replyTo) : user,
        subject: cleanSubj,
        html: String(html || ''),
        text: plainText
      });
      return { ok: true, id: (info && info.messageId) || '', provider: 'gmail', from: user };
    } catch (err) {
      lastErr = err;
      const msg = String((err && err.message) || '');
      if (/535|EAUTH|Invalid login|Username and Password not accepted/i.test(msg)) break;
    }
  }
  return { ok: false, code: 'GMAIL_SMTP_ERR', error: (lastErr && lastErr.message) || 'Gmail SMTP send failed' };
}

function sendViaResendApi({ to, subject, html, text, replyTo }) {
  return new Promise((resolve) => {
    const apiKey = cleanEnv(process.env.RESEND_API_KEY);
    const fromEmail = cleanEnv(process.env.RESEND_FROM_EMAIL) || 'Gangaya Finance <onboarding@resend.dev>';
    if (!apiKey) {
      return resolve({
        ok: false,
        queued: true,
        code: 'NO_MAIL_KEY',
        error: 'Configure GMAIL_APP_PASSWORD or RESEND_API_KEY in Vercel environment variables.'
      });
    }
    const recipients = Array.isArray(to) ? to.filter(Boolean) : [String(to || '').trim()].filter(Boolean);
    if (!recipients.length) {
      return resolve({ ok: false, code: 'NO_RECIPIENT', error: 'No recipient email configured' });
    }
    const cleanSubj = sanitizeMailHeader(subject || 'Gangaya Finance Notification').slice(0, 180);
    const postData = JSON.stringify({
      from: sanitizeMailHeader(fromEmail),
      to: recipients.map(sanitizeMailHeader),
      reply_to: replyTo ? sanitizeMailHeader(replyTo) : undefined,
      subject: cleanSubj,
      html: String(html || ''),
      text: text || stripHtmlToText(html) || cleanSubj
    });
    const req = https.request({
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 8000
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(body); } catch (e) {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ ok: true, id: (parsed && parsed.id) || '', statusCode: res.statusCode, provider: 'resend' });
        } else {
          resolve({
            ok: false,
            code: 'RESEND_HTTP_' + res.statusCode,
            error: (parsed && (parsed.message || parsed.error)) || body || ('HTTP ' + res.statusCode)
          });
        }
      });
    });
    req.on('error', (err) => resolve({ ok: false, code: 'NET_ERR', error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, code: 'TIMEOUT', error: 'Resend request timed out' }); });
    req.write(postData);
    req.end();
  });
}

function sendViaBrevoApi({ to, subject, html, text, replyTo }) {
  return new Promise((resolve) => {
    const apiKey = (process.env.BREVO_API_KEY || '').trim();
    const senderEmail = (process.env.BREVO_FROM_EMAIL || process.env.RESEND_FROM_EMAIL || 'alerts@gangayafinance.in').replace(/.*<([^>]+)>.*/, '$1').trim();
    if (!apiKey) return resolve({ ok: false, code: 'NO_BREVO_KEY', error: 'BREVO_API_KEY not configured' });
    const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean).map((email) => ({ email: String(email).trim() }));
    if (!recipients.length) return resolve({ ok: false, code: 'NO_RECIPIENT', error: 'No recipient email' });
    const postData = JSON.stringify({
      sender: { name: 'Gangaya Finance', email: sanitizeMailHeader(senderEmail) },
      to: recipients.map((r) => ({ email: sanitizeMailHeader(r.email) })),
      replyTo: replyTo ? { email: sanitizeMailHeader(replyTo) } : undefined,
      subject: sanitizeMailHeader(subject || 'Gangaya Finance Notification').slice(0, 180),
      htmlContent: String(html || ''),
      textContent: text || undefined
    });
    const req = https.request({
      hostname: 'api.brevo.com',
      path: '/v3/smtp/email',
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 8000
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ ok: true, statusCode: res.statusCode, provider: 'brevo' });
        } else {
          resolve({ ok: false, code: 'BREVO_HTTP_' + res.statusCode, error: body || ('HTTP ' + res.statusCode) });
        }
      });
    });
    req.on('error', () => resolve({ ok: false, code: 'NET_ERR', error: 'Brevo request failed' }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, code: 'TIMEOUT', error: 'Brevo request timed out' }); });
    req.write(postData);
    req.end();
  });
}

async function sendViaCustomSmtp({ to, subject, html, text, replyTo }) {
  const host = String(process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();
  const from = String(process.env.SMTP_FROM || process.env.RESEND_FROM_EMAIL || `Gangaya Finance <${user}>`).trim();
  if (!host || !user || !pass) return { ok: false, code: 'NO_SMTP_CREDS', error: 'Custom SMTP/SES credentials not configured' };
  const recipients = Array.isArray(to) ? to.filter(Boolean) : [String(to || '').trim()].filter(Boolean);
  if (!recipients.length) return { ok: false, code: 'NO_RECIPIENT', error: 'No recipient email configured' };
  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
      connectionTimeout: 8000,
      greetingTimeout: 6000,
      socketTimeout: 10000
    });
    const info = await transporter.sendMail({
      from: sanitizeMailHeader(from),
      to: recipients.map(sanitizeMailHeader).join(', '),
      replyTo: replyTo ? sanitizeMailHeader(replyTo) : undefined,
      subject: sanitizeMailHeader(subject || 'Gangaya Finance Notification').slice(0, 180),
      html: String(html || ''),
      text: text || undefined
    });
    return { ok: true, id: (info && info.messageId) || '', provider: 'smtp' };
  } catch (err) {
    return { ok: false, code: 'SMTP_ERR', error: 'Custom SMTP send failed' };
  }
}

async function sendResendEmail(opts) {
  const providerErrors = [];
  // Prefer verified custom-domain provider (Resend custom domain, Brevo, or Amazon SES/SMTP) first when configured
  const customResendFrom = cleanEnv(process.env.RESEND_FROM_EMAIL);
  const hasCustomResend = Boolean(cleanEnv(process.env.RESEND_API_KEY) && customResendFrom && !customResendFrom.includes('onboarding@resend.dev'));
  if (hasCustomResend) {
    const r = await sendViaResendApi(opts);
    if (r && r.ok) return r;
    if (r && r.error) providerErrors.push(`Resend: ${r.error}`);
  }
  if (cleanEnv(process.env.BREVO_API_KEY)) {
    const b = await sendViaBrevoApi(opts);
    if (b && b.ok) return b;
    if (b && b.error) providerErrors.push(`Brevo: ${b.error}`);
  }
  if (cleanEnv(process.env.SMTP_HOST) && cleanEnv(process.env.SMTP_PASS)) {
    const s = await sendViaCustomSmtp(opts);
    if (s && s.ok) return s;
    if (s && s.error) providerErrors.push(`SMTP: ${s.error}`);
  }
  const { pass } = getGmailCreds();
  if (pass) {
    const gmailRes = await sendGmailSmtp(opts);
    if (gmailRes && gmailRes.ok) return gmailRes;
    if (gmailRes && gmailRes.error) providerErrors.push(`Gmail: ${gmailRes.error}`);
  }
  const fallback = await sendViaResendApi(opts);
  if (fallback && fallback.ok) return fallback;
  if (fallback && fallback.error) providerErrors.push(`Resend: ${fallback.error}`);
  return Object.assign({}, fallback || { ok: false, code: 'MAIL_FAILED' }, {
    error: providerErrors.join(' | ') || (fallback && fallback.error) || 'Email delivery failed'
  });
}

function wrapEmailLayout(badge, title, subtitle, rowsHtml, buttonsHtml, footerNote, layoutOpts) {
  const btns = (buttonsHtml || []).filter(Boolean).join('');
  // Default to customer-safe layout unless the caller explicitly sets isCustomer:false or isAdmin:true
  const isAdminLayout = Boolean(layoutOpts && (layoutOpts.isAdmin === true || layoutOpts.isCustomer === false));
  const isCustomer = !isAdminLayout;
  const defaultFooterTxt = isCustomer
    ? 'Please keep this email private for your account security. Open your Digital Khata anytime for receipts, dues & helpdesk.'
    : 'Action buttons above execute securely in 1 tap on your live Gangaya Finance ledger (protected against email link pre-fetching via quick confirm step).';
  const bottomBarHtml = isCustomer
    ? `Gangaya Finance · Official Borrower Mail Desk · <a href="${BASE_URL}/" style="color:#E50914;font-weight:700;text-decoration:none">Open Borrower Portal</a>`
    : `Gangaya Finance · Official Automated Mail Desk · <a href="${BASE_URL}/admin" style="color:#E50914;font-weight:700;text-decoration:none">Open Admin Studio</a>`;
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#141414">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#111111;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:8px;overflow:hidden;border:1px solid #2B2B2B">
        <tr>
          <td style="background:#080808;padding:18px 24px;border-bottom:3px solid #E50914">
            <table width="100%" cellspacing="0" cellpadding="0">
              <tr>
                <td>
                  <div style="font-size:22px;font-weight:900;letter-spacing:2px;color:#E50914;line-height:1">GANGAYA FINANCE</div>
                  <div style="font-size:11px;color:#B3B3B3;margin-top:4px;letter-spacing:0.6px;text-transform:uppercase">${esc(subtitle || (isCustomer ? 'Borrower Digital Khata Desk' : 'Admin Executive Mail Desk'))}</div>
                </td>
                <td align="right">
                  <span style="display:inline-block;padding:4px 10px;background:#290A0D;border:1px solid #E50914;border-radius:4px;color:#FF6B6B;font-size:11px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase">${esc(badge)}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:24px">
            <h1 style="margin:0 0 12px;font-size:21px;line-height:1.3;color:#141414">${esc(title)}</h1>
            <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:14px 0 18px;border:1px solid #E5E5E5;border-radius:6px;overflow:hidden">
              ${rowsHtml}
            </table>
            ${btns ? `<div style="margin:20px 0 8px">${btns}</div>` : ''}
            <div style="margin-top:18px;padding-top:14px;border-top:1px dashed #D4D4D4;font-size:12px;color:#525252;line-height:1.5">
              ${esc(footerNote || defaultFooterTxt)}
            </div>
          </td>
        </tr>
        <tr>
          <td style="background:#F4F4F4;padding:12px 24px;font-size:11.5px;color:#666666;border-top:1px solid #E5E5E5">
            ${bottomBarHtml}
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function mailBtn(label, href, kind) {
  const bg = kind === 'primary' ? '#E50914' : (kind === 'ok' ? '#15803D' : (kind === 'bad' ? '#B91C1C' : '#262626'));
  return `<a href="${esc(href)}" style="display:inline-block;margin:4px 8px 4px 0;padding:11px 18px;background:${bg};color:#FFFFFF;text-decoration:none;border-radius:5px;font-size:13px;font-weight:700">${esc(label)}</a>`;
}

function kvRows(pairs) {
  return pairs.filter(([, v]) => v !== undefined && v !== null && String(v) !== '').map(([k, v], i) => `
    <tr style="background:${i % 2 === 0 ? '#FAFAFA' : '#FFFFFF'}">
      <td style="padding:9px 12px;border-bottom:1px solid #EEEEEE;font-size:12.5px;font-weight:700;color:#525252;width:38%">${esc(k)}</td>
      <td style="padding:9px 12px;border-bottom:1px solid #EEEEEE;font-size:13.5px;color:#141414;font-weight:600">${esc(v)}</td>
    </tr>`).join('');
}

function findMem(db, mid) {
  return (db.members || []).find((m) => m && m.id === mid) || null;
}
function findVil(db, vid) {
  return (db.villages || []).find((v) => v && v.id === vid) || { name: '-' };
}

function buildEventEmail(event, payload, db) {
  const p = payload || {};
  if (event === 'loan_request') {
    const reqObj = (db.reqs || []).find((x) => x.id === p.id) || p;
    const m = findMem(db, reqObj.mid || p.mid);
    const v = m ? findVil(db, m.vid) : { name: '-' };
    const name = m ? m.name : (p.memberName || 'Borrower');
    const phone = m ? m.phone : (p.phone || '-');
    const isUrgent = Boolean(reqObj.isUrgent || p.isUrgent || reqObj.kind === 'urgency' || p.kind === 'urgency');
    const urg = (reqObj.urgency && typeof reqObj.urgency === 'object') ? reqObj.urgency : ((p.urgency && typeof p.urgency === 'object') ? p.urgency : null);
    const pairs = [
      ['Borrower', name],
      ['Mobile', phone],
      ['Village', v.name],
      ['Requested Principal', inr(reqObj.amt || p.amt)],
      ['Total Repayable', inr(reqObj.repay || p.repay || Math.round((reqObj.amt || 0) * 1.2))],
      ['Weekly Installment', inr(reqObj.inst || p.inst)],
      ['Submitted By', reqObj.by || p.by || 'Collector'],
      ['Date', reqObj.d || istDate()]
    ];
    if (isUrgent && urg) {
      pairs.push(
        ['Quarterly Slot', reqObj.quarterLabel || reqObj.quarterKey || p.quarterKey || 'Quarterly Slot'],
        ['Urgency Category', String(urg.category || '-').toUpperCase()],
        ['Hospital / Authority', urg.issuer || '-'],
        ['Bill / Case Ref No.', urg.docRef || '-'],
        ['Incident / Need-By Date', `${urg.incidentDate || '-'} -> Needed by ${urg.neededBy || '-'}`],
        ['Preferred Payout Mode', urg.payoutMode === 'upi_instant' ? 'Same-Day Bank / UPI' : 'Priority Cash Handover'],
        ['Verification Contact', `${urg.contactName || '-'} (${urg.contactPhone || '-'})`],
        ['Urgency Reason', urg.reason || '-'],
        ['Proof Packet Attached', (reqObj.urgencyProofImg || p.hasUrgencyProof || p.urgencyProofImg) ? 'YES (Open Admin Queue to Inspect Photo)' : 'Pending Media']
      );
    }
    const html = wrapEmailLayout(
      isUrgent ? 'URGENT QUARTERLY LOAN' : 'NEW LOAN REQUEST',
      isUrgent ? `URGENT Loan Request: ${name} (${inr(reqObj.amt || p.amt)})` : `Loan Request: ${name} (${inr(reqObj.amt || p.amt)})`,
      isUrgent ? `Once-Per-Quarter Verified Urgency Submission (${reqObj.quarterKey || 'Active Quarter'})` : 'Incoming Field / Borrower Request',
      kvRows(pairs),
      [
        mailBtn('Approve & Disburse Loan ✓', actionLink({ act: 'loan_approve', id: reqObj.id, mid: reqObj.mid }), 'ok'),
        mailBtn('Reject Request ✕', actionLink({ act: 'loan_reject', id: reqObj.id, mid: reqObj.mid }), 'bad'),
        mailBtn(isUrgent ? 'Inspect Urgency Proofs' : 'Open Queue in App', `${BASE_URL}/admin#nl`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return {
      subject: isUrgent
        ? `[URGENT QUARTERLY LOAN · ${reqObj.quarterKey || 'Priority'}] ${name} requested ${inr(reqObj.amt || p.amt)}`
        : `[Loan Request] ${name} requested ${inr(reqObj.amt || p.amt)}`,
      html
    };
  }

  if (event === 'payment_proof') {
    const pf = (db.proofs || []).find((x) => x.id === p.id) || p;
    const m = findMem(db, pf.mid || p.mid);
    const v = m ? findVil(db, m.vid) : { name: '-' };
    const name = m ? m.name : (p.memberName || 'Borrower');
    const isGw = Boolean(pf.gateway || p.gateway || pf.gatewayOrderId || p.gatewayOrderId);
    const pairs = [
      ['Borrower', name],
      ['Mobile', m ? m.phone : '-'],
      ['Village', v.name],
      ['Amount Paid', inr(pf.amt || p.amt)],
      ['Verification Mode', pf.noUtrMode ? 'Zero-UTR Direct UPI (Verify Bank/Super.money SMS)' : (pf.utr || p.utr || '-')],
      ['Date', pf.d || istDate()]
    ];
    if (isGw) {
      pairs.push(
        ['Payment Gateway', 'GangayaPay Direct UPI'],
        ['UPI App Used', pf.gatewayApp || p.gatewayApp || 'UPI'],
        ['Gateway Order ID', pf.gatewayOrderId || p.gatewayOrderId || '-'],
        ['Submission Receipt #', pf.submissionReceiptNo || p.submissionReceiptNo || '-']
      );
    }
    const html = wrapEmailLayout(
      isGw ? 'GANGAYAPAY SUBMISSION' : 'UPI PROOF UPLOADED',
      isGw ? `Payment Received (${pf.gatewayApp || 'UPI'}): ${name} (${inr(pf.amt || p.amt)})` : `Verify Payment Proof: ${name} (${inr(pf.amt || p.amt)})`,
      isGw ? `GangayaPay Direct Merchant Confirmation (${pf.gatewayOrderId || pf.submissionReceiptNo || 'Live'})` : 'Incoming Borrower UPI Proof',
      kvRows(pairs),
      [
        mailBtn('Verify & Issue Official Receipt ✓', actionLink({ act: 'proof_approve', id: pf.id, mid: pf.mid }), 'ok'),
        mailBtn('Reject Proof ✕', actionLink({ act: 'proof_reject', id: pf.id, mid: pf.mid }), 'bad'),
        mailBtn('Open Verify Queue in App', `${BASE_URL}/admin#ac`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return {
      subject: isGw
        ? `[GangayaPay Confirmation] ${name} paid ${inr(pf.amt || p.amt)} via ${pf.gatewayApp || 'UPI'} (Rcpt ${pf.submissionReceiptNo || pf.utr || '-'})`
        : `[UPI Proof] ${name} submitted ${inr(pf.amt || p.amt)} (UTR: ${pf.utr || p.utr || '-'})`,
      html
    };
  }

  if (event === 'kyc_upload') {
    const mid = p.mid;
    const k = (db.kyc && db.kyc[mid]) || p;
    const m = findMem(db, mid);
    const v = m ? findVil(db, m.vid) : { name: '-' };
    const name = m ? m.name : (p.memberName || 'Borrower');
    const html = wrapEmailLayout(
      'KYC & XEROX SUBMITTED',
      `Verify & Lock Docs: ${name}`,
      'Aadhaar Photo, Signed & Thumb Xerox',
      kvRows([
        ['Borrower', name],
        ['Mobile', m ? m.phone : '-'],
        ['Village', v.name],
        ['Address', k.addr || p.addr || '-'],
        ['Aadhaar Last 4', k.aadhaar ? 'XXXX-XXXX-' + k.aadhaar : '-'],
        ['Documents Uploaded', [k.aadharPhoto || k.photo ? 'Aadhaar Photo' : '', k.xeroxPhoto ? 'Signed & Thumb Xerox' : '', k.digSign ? 'Digital Signature' : ''].filter(Boolean).join(', ') || 'Submitted']
      ]),
      [
        mailBtn('Verify & Lock Permanently ✓', actionLink({ act: 'kyc_verify', mid }), 'ok'),
        mailBtn('Request Re-Upload ✕', actionLink({ act: 'kyc_redo', mid }), 'bad'),
        mailBtn('View Uploaded Photos', `${BASE_URL}/admin#ac`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return { subject: `[KYC Docs] ${name} uploaded Aadhaar / Signed Xerox for verification`, html };
  }

  if (event === 'pnote_submit') {
    const pn = (db.pnotes || []).find((x) => x.id === p.id) || p;
    const docTitle = pn.docType === 'agreement' ? 'Detailed Loan Agreement' : 'Promissory Note';
    const html = wrapEmailLayout(
      'COLLECTOR FORM FOR REVIEW',
      `${docTitle}: ${pn.bName || 'Borrower'} (${inr(pn.amt || 0)})`,
      'Print & Action Locked Until Admin Approves',
      kvRows([
        ['Document Type', docTitle],
        ['Borrower / Executant', pn.bName || '-'],
        ['Principal Amount', inr(pn.amt || 0)],
        ['Execution Date', pn.date || istDate()],
        ['Submitted By', pn.createdBy || 'Collector'],
        ['Penalty Till Date', pn.penaltyTillDate || 'None'],
        ['Post-Date Surety Action', pn.penaltyAction || '-']
      ]),
      [
        mailBtn('Approve Form & Unlock Print ✓', actionLink({ act: 'pnote_approve', id: pn.id }), 'ok'),
        mailBtn('Send Back to Collector ✕', actionLink({ act: 'pnote_reject', id: pn.id }), 'bad'),
        mailBtn('Review Full Document', `${BASE_URL}/admin#pn`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return { subject: `[Collector Review] ${pn.bName || 'Form'} · ${docTitle} (${inr(pn.amt || 0)})`, html };
  }

  if (event === 'bug_report') {
    const b = (db.bugs || []).find((x) => x.id === p.id) || p;
    const m = findMem(db, b.mid || p.mid);
    const v = m ? findVil(db, m.vid) : { name: '-' };
    const name = m ? m.name : (p.memberName || 'Borrower');
    const html = wrapEmailLayout(
      'ISSUE / BUG REPORT',
      `Issue Reported by ${name}`,
      'Borrower Helpdesk Ticket',
      kvRows([
        ['Borrower', name],
        ['Mobile', m ? m.phone : '-'],
        ['Village', v.name],
        ['Reported Issue', b.text || p.text || '-'],
        ['Date', istDate(b.ts)]
      ]),
      [
        mailBtn('Mark Resolved & Reply ✓', actionLink({ act: 'bug_resolve', id: b.id, mid: b.mid }), 'ok'),
        mailBtn('Open Helpdesk Desk', `${BASE_URL}/admin#bg`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return { subject: `[Issue Report] ${name}: ${String(b.text || p.text || '').slice(0, 60)}`, html };
  }

  if (event === 'support_message') {
    const m = findMem(db, p.mid);
    const v = m ? findVil(db, m.vid) : { name: '-' };
    const name = m ? m.name : (p.memberName || 'Borrower');
    const html = wrapEmailLayout(
      'SUPPORT CHAT MESSAGE',
      `New Message from ${name}`,
      'Incoming Borrower Chat',
      kvRows([
        ['Borrower', name],
        ['Mobile', m ? m.phone : '-'],
        ['Village', v.name],
        ['Message', p.text || '-']
      ]),
      [
        mailBtn('Reply to Borrower in 1 Tap ✓', actionLink({ act: 'support_reply', mid: p.mid }), 'ok'),
        mailBtn('Open Support Desk', `${BASE_URL}/admin#su`, 'primary')
      ],
      '',
      { isCustomer: false }
    );
    return { subject: `[Support Chat] Message from ${name}`, html };
  }

  if (event === 'device_lock' || event === 'device_appeal') {
    const devId = p.dev || '-';
    const lk = (db.locks && db.locks[devId]) || p.entry || {};
    const title = event === 'device_appeal' ? `Device Unlock Appeal (${devId})` : `Security Alert: Device Locked (${devId})`;
    const html = wrapEmailLayout(
      event === 'device_appeal' ? 'UNLOCK APPEAL' : 'DEVICE LOCKED',
      title,
      'Passkey Security Enforcement',
      kvRows([
        ['Device ID', devId],
        ['Attempted Role', lk.attemptedRole || '-'],
        ['Known User / Identity', (lk.appealWho || (lk.knownUser && (lk.knownUser.name || lk.knownUser.phone))) || 'Unknown'],
        ['Device / Browser', lk.ua || '-'],
        ['Location / IP', [lk.city, lk.region, lk.ip].filter(Boolean).join(', ') || '-'],
        ['Appeal Message', lk.appeal || p.appeal || 'No appeal sent yet']
      ]),
      [
        mailBtn('Unlock Device Now ✓', actionLink({ act: 'device_unlock', id: devId }), 'ok'),
        mailBtn('Block Device Permanently ✕', actionLink({ act: 'device_block', id: devId }), 'bad'),
        mailBtn('Open Security Console', `${BASE_URL}/admin#lk`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return { subject: `[Security Alert] ${title}`, html };
  }

  if (event === 'ip_authorize_request') {
    const reqIp = p.ip || '-';
    const html = wrapEmailLayout(
      'ADMIN IP APPROVAL',
      `Authorize New Device IP for Admin Access`,
      'Admin IP Lock Security Request',
      kvRows([
        ['Requested IP Address', reqIp],
        ['Device / Browser', p.ua || '-'],
        ['Location / Region', [p.city, p.region, p.country].filter(Boolean).join(', ') || '-'],
        ['Requested At', new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })]
      ]),
      [
        mailBtn(`Authorize This IP (${reqIp}) ✓`, actionLink({ act: 'authorize_ip', id: reqIp }), 'ok'),
        mailBtn('Open Security Settings', `${BASE_URL}/admin#st`, 'ghost')
      ],
      'Only click Authorize if this is your own phone/computer trying to open the Admin portal.',
      { isCustomer: false }
    );
    return { subject: `[Admin IP Approval] Authorize ${reqIp} for Gangaya Admin`, html };
  }

  if (event === 'new_application') {
    const app = (db.applications || []).find((a) => a && a.id === p.id) || p;
    const v = findVil(db, app.vid);
    const title = app.existingMember
      ? `Applicant Profile & Email Updated: ${app.name}`
      : `New Customer Application: ${app.name}`;
    const rows = [
      ['Application ID', app.id || '-'],
      ['Applicant Name', app.name || '-'],
      ['Mobile Number', app.phone || '-'],
      ['Email Address', app.email || '-'],
      ['Village', v.name || '-'],
      ['Residential Address', app.address || '-'],
      ['Occupation / Purpose', [app.occupation, app.purpose].filter(Boolean).join(' · ') || '-'],
      ['Monthly Income', app.income ? inr(app.income) : '-'],
      ['Aadhaar Last 4', app.aadhaar ? 'XXXX-XXXX-' + app.aadhaar : '-']
    ];
    if (Number(app.amt || 0) > 0) {
      rows.push(['Requested Loan', `${inr(app.amt)} (${app.weeks || 20} wks · Est. ${inr(app.inst || 0)}/wk)`]);
    }
    if (app.customData && typeof app.customData === 'object') {
      const cfMap = new Map((db.customFields || []).filter(Boolean).map((f) => [f.id, f.label || f.id]));
      for (const [k, val] of Object.entries(app.customData)) {
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          rows.push([cfMap.get(k) || k, String(val)]);
        }
      }
    }
    const html = wrapEmailLayout(
      app.existingMember ? 'APPLICANT PROFILE UPDATED' : 'NEW CUSTOMER APPLICATION',
      title,
      'Customer Onboarding & Email Notification Opt-In',
      kvRows(rows),
      [
        mailBtn('Approve Application ✓', actionLink({ act: 'app_approve', id: app.id }), 'ok'),
        mailBtn('Decline Application ✕', actionLink({ act: 'app_reject', id: app.id }), 'bad'),
        mailBtn('Review in Admin Portal', `${BASE_URL}/admin#nl`, 'ghost')
      ],
      '',
      { isCustomer: false }
    );
    return { subject: `[Application] ${app.name || 'Customer'} (${v.name || 'Village'}) · ${app.phone || ''}`, html };
  }

  // Fallback / test_email
  const html = wrapEmailLayout(
    'EMAIL VERIFIED',
    'Gangaya Finance Email Automation Is Active',
    'Admin Notification & Monthly Report Test',
    kvRows([
      ['Configured Admin Email', (db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL],
      ['Real-Time Alerts', (db.settings && db.settings.emailAlerts !== false) ? 'Enabled' : 'Disabled'],
      ['Monthly Auto-Report', '1st of every month at 09:00 AM IST'],
      ['Direct Email Actions', 'Enabled (HMAC-SHA256 Secured)']
    ]),
    [mailBtn('Open Admin Command Center', `${BASE_URL}/admin#fa`, 'primary')],
    '',
    { isCustomer: false }
  );
  return { subject: '[Gangaya Finance] Email Alerts & Monthly Report Verified', html };
}

function getPreviousMonthKey(dateObj) {
  const istNow = new Date(new Date(dateObj || Date.now()).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  istNow.setDate(1);
  istNow.setMonth(istNow.getMonth() - 1);
  const y = istNow.getFullYear();
  const m = String(istNow.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}
function getCurrentMonthKey(dateObj) {
  return istDate(dateObj).slice(0, 7);
}

function buildMonthlyReportEmail(db, targetMonth) {
  const monthKey = /^\d{4}-\d{2}$/.test(String(targetMonth || '')) ? String(targetMonth) : getCurrentMonthKey();
  const members = (db.members || []).filter((m) => m && !m.arch);
  const txns = db.txns || [];
  const monthTxns = txns.filter((t) => String(t.d || '').startsWith(monthKey));
  const mLoans = monthTxns.filter((t) => t.type === 'loan');
  const mPays = monthTxns.filter((t) => t.type === 'pay');

  const loansPrincipal = mLoans.reduce((s, t) => s + Number(t.amt || 0), 0);
  const loansRepayable = mLoans.reduce((s, t) => s + Number(t.repay || t.amt || 0), 0);
  const paysTotal = mPays.reduce((s, t) => s + Number(t.amt || 0), 0);
  const cashTotal = mPays.filter((t) => (t.mode || 'cash') === 'cash').reduce((s, t) => s + Number(t.amt || 0), 0);
  const upiTotal = mPays.filter((t) => t.mode === 'upi').reduce((s, t) => s + Number(t.amt || 0), 0);

  let totalPortfolioDue = 0;
  let clearedCount = 0;
  const dueRows = [];
  for (const m of members) {
    const mt = txns.filter((t) => t.mid === m.id);
    const totRep = mt.filter((t) => t.type === 'loan').reduce((s, t) => s + Number(t.repay || t.amt || 0), 0);
    const totPaid = mt.filter((t) => t.type === 'pay').reduce((s, t) => s + Number(t.amt || 0), 0);
    const bal = Math.max(0, totRep - totPaid);
    totalPortfolioDue += bal;
    if (bal <= 0 && totRep > 0) clearedCount++;
    if (bal > 0) dueRows.push({ m, bal, vil: findVil(db, m.vid).name });
  }
  dueRows.sort((a, b) => b.bal - a.bal);

  const pendingLoans = (db.reqs || []).filter((r) => r.status === 'pending' || r.status === 'waiting').length;
  const pendingProofs = (db.proofs || []).filter((p) => p.status === 'pending').length;
  const pendingKyc = Object.values(db.kyc || {}).filter((k) => k && k.status === 'submitted' && !k.redo).length;
  const pendingPNotes = (db.pnotes || []).filter((n) => (n.status || 'approved') === 'pending_review').length;

  const txnTableRows = monthTxns.slice().reverse().slice(0, 40).map((t) => {
    const m = findMem(db, t.mid);
    const isLoan = t.type === 'loan';
    return `<tr>
      <td style="padding:7px 10px;border-bottom:1px solid #EEE;font-size:12px">${esc(t.d || '')}</td>
      <td style="padding:7px 10px;border-bottom:1px solid #EEE;font-size:12px;font-weight:700">${esc(m ? m.name : '-')}</td>
      <td style="padding:7px 10px;border-bottom:1px solid #EEE;font-size:12px">${isLoan ? 'Loan Disbursed' : (t.mode === 'upi' ? 'UPI Collection' : 'Cash Collection')}</td>
      <td align="right" style="padding:7px 10px;border-bottom:1px solid #EEE;font-size:12px;font-weight:700;color:${isLoan ? '#E50914' : '#15803D'}">${isLoan ? '+' : ''}${esc(inr(t.amt))}</td>
    </tr>`;
  }).join('');

  const topDuesRows = dueRows.slice(0, 15).map((r) => `<tr>
    <td style="padding:6px 10px;border-bottom:1px solid #EEE;font-size:12px;font-weight:700">${esc(r.m.name)}</td>
    <td style="padding:6px 10px;border-bottom:1px solid #EEE;font-size:12px">${esc(r.vil)} · ${esc(r.m.phone || '')}</td>
    <td align="right" style="padding:6px 10px;border-bottom:1px solid #EEE;font-size:12px;font-weight:800;color:#B45309">${esc(inr(r.bal))}</td>
  </tr>`).join('');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#141414">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#111111;padding:24px 10px">
    <tr><td align="center">
      <table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background:#FFFFFF;border-radius:8px;overflow:hidden;border:1px solid #2B2B2B">
        <tr>
          <td style="background:#080808;padding:20px 24px;border-bottom:3px solid #E50914">
            <div style="font-size:24px;font-weight:900;letter-spacing:2px;color:#E50914">GANGAYA FINANCE</div>
            <div style="font-size:12px;color:#D4D4D4;margin-top:4px;text-transform:uppercase;letter-spacing:0.8px">Whole-Month Business &amp; Collections Report · ${esc(monthKey)}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:22px 24px">
            <h2 style="margin:0 0 12px;font-size:20px">Monthly Executive Summary (${esc(monthKey)})</h2>
            <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E5E5;margin-bottom:18px">
              ${kvRows([
                ['Total Repayments Collected', `${inr(paysTotal)} (${mPays.length} payments)`],
                ['Cash vs UPI Split', `Cash: ${inr(cashTotal)} | UPI: ${inr(upiTotal)}`],
                ['Loans Disbursed in Month', `${inr(loansPrincipal)} Principal (${mLoans.length} loans · Repayable ${inr(loansRepayable)})`],
                ['Total Portfolio Outstanding Due', `${inr(totalPortfolioDue)} across ${dueRows.length} active borrowers`],
                ['Active Members / Cleared Loans', `${members.length} active members · ${clearedCount} fully cleared`],
                ['Pending Admin Approvals', `Loans: ${pendingLoans} | UPI Proofs: ${pendingProofs} | KYC: ${pendingKyc} | Promissory Notes: ${pendingPNotes}`]
              ])}
            </table>

            <h3 style="margin:18px 0 8px;font-size:15px;border-bottom:2px solid #E50914;padding-bottom:4px">Transactions in ${esc(monthKey)} (${monthTxns.length} total${monthTxns.length > 40 ? ', latest 40 shown' : ''})</h3>
            ${monthTxns.length ? `
              <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E5E5;margin-bottom:16px">
                <tr style="background:#141414;color:#FFFFFF;font-size:11.5px;text-align:left">
                  <th style="padding:8px 10px">Date</th>
                  <th style="padding:8px 10px">Borrower</th>
                  <th style="padding:8px 10px">Type</th>
                  <th align="right" style="padding:8px 10px">Amount</th>
                </tr>
                ${txnTableRows}
              </table>
            ` : `<p style="color:#666;font-size:13px">No disbursements or repayments recorded during ${esc(monthKey)}.</p>`}

            ${dueRows.length ? `
              <h3 style="margin:18px 0 8px;font-size:15px;border-bottom:2px solid #141414;padding-bottom:4px">Top Outstanding Balances (${dueRows.length} borrowers with dues)</h3>
              <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E5E5;margin-bottom:16px">
                <tr style="background:#F4F4F4;font-size:11.5px;text-align:left">
                  <th style="padding:7px 10px">Borrower</th>
                  <th style="padding:7px 10px">Village &amp; Mobile</th>
                  <th align="right" style="padding:7px 10px">Due</th>
                </tr>
                ${topDuesRows}
              </table>
            ` : ''}

            <div style="margin-top:18px">
              ${mailBtn('Open Full Monthly Analytics in App', `${BASE_URL}/admin#lg`, 'primary')}
              ${mailBtn('Open Approval Center', `${BASE_URL}/admin#ac`, 'ghost')}
            </div>
          </td>
        </tr>
        <tr>
          <td style="background:#F4F4F4;padding:12px 24px;font-size:11.5px;color:#666666;border-top:1px solid #E5E5E5">
            Automated Monthly Report · Sent on 1st of month (or manual trigger) to ${esc((db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL)}
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return {
    monthKey,
    subject: `[Monthly Report · ${monthKey}] Collected ${inr(paysTotal)} | Disbursed ${inr(loansPrincipal)} | Total Due ${inr(totalPortfolioDue)}`,
    html,
    summary: { monthKey, paysTotal, cashTotal, upiTotal, loansPrincipal, totalPortfolioDue, txnCount: monthTxns.length }
  };
}

async function notifyAdminEvent(event, payload, providedDb, opts) {
  const db = providedDb || await loadDb();
  const settings = db.settings || {};
  const force = Boolean(opts && opts.force);
  if (!force && settings.emailAlerts === false) {
    return { ok: false, skipped: true, reason: 'Email alerts turned off in Admin Settings' };
  }
  const to = (settings.adminEmail || DEFAULT_ADMIN_EMAIL).trim();
  const { subject, html } = buildEventEmail(event, payload, db);
  const res = await sendResendEmail({ to, subject, html });
  db.mailLogs = Array.isArray(db.mailLogs) ? db.mailLogs : [];
  db.mailLogs.unshift({
    id: crypto.randomBytes(4).toString('hex'),
    ts: Date.now(),
    event,
    to,
    subject: subject.slice(0, 120),
    ok: Boolean(res.ok),
    code: res.code || (res.ok ? 'SENT' : 'FAILED'),
    error: res.error || ''
  });
  db.mailLogs = db.mailLogs.slice(0, 50);
  if (!providedDb) await saveDb(db);
  return Object.assign({ to, subject }, res);
}

function issueCustomerPortalLink(member, opts) {
  if (!member || !member.id || !member.phone) return `${BASE_URL}/`;
  const o = opts || {};
  const openPay = Boolean(o.openPay);
  const targetTab = String(o.targetTab || 'loan').trim();
  const tok = signActionToken({
    act: 'email_portal',
    mid: String(member.id),
    phone: String(member.phone),
    secVer: Number(member.secVer || 1),
    tab: targetTab,
    openPay,
    payAmt: Number(o.payAmt || 0),
    receiptId: o.receiptId ? String(o.receiptId) : ''
  }, 72 * 60 * 60 * 1000);
  return `${BASE_URL}/?pt=${encodeURIComponent(tok)}${openPay ? '&pay=1' : ''}`;
}

function buildCustomerEmailHtml(recipientEmail, { badge, title, subtitle, subject, pairs, ctaLabel, ctaUrl, footerNote, member, mid, targetTab, openPay, payAmt, receiptId, useOneTimePortalLink }, db) {
  const to = String(recipientEmail || '').trim();
  const settings = (db && db.settings) || {};
  const firm = settings.firm || 'Gangaya Finance';
  const resolvedMember = member || (mid ? findMem(db || {}, mid) : null) || ((db && Array.isArray(db.members)) ? db.members.find((m) => m && !m.arch && String(m.email || '').trim().toLowerCase() === to.toLowerCase()) : null);
  const badgeUp = String(badge || '').toUpperCase();
  const subjStr = String(subject || '');
  const isPaymentIntent = openPay === true || (openPay !== false && (badgeUp.includes('REMINDER') || /reminder|due|installment|pay/i.test(subjStr)) && !badgeUp.includes('RECEIPT'));
  let finalCtaUrl = ctaUrl;
  if (finalCtaUrl && (/\/admin\b|[?&#]ac=adm\b/i.test(String(finalCtaUrl)))) {
    finalCtaUrl = `${BASE_URL}/`;
  }
  const safeCtaLabel = String(ctaLabel || '').replace(/open\s*admin\s*studio|admin\s*studio/gi, 'Digital Khata');
  const safeFooterNote = footerNote ? String(footerNote).replace(/open\s*admin\s*studio|admin\s*studio/gi, 'Open Borrower Portal') : '';
  const safeSubtitle = String(subtitle || `${firm} Official Notification`).replace(/open\s*admin\s*studio|admin\s*studio/gi, 'Borrower Portal');
  const shouldUsePortalToken = useOneTimePortalLink !== false && resolvedMember && (!finalCtaUrl || finalCtaUrl === `${BASE_URL}/` || finalCtaUrl === BASE_URL || targetTab || openPay !== undefined);
  if (shouldUsePortalToken) {
    finalCtaUrl = issueCustomerPortalLink(resolvedMember, {
      targetTab: targetTab || (badgeUp.includes('RECEIPT') ? 'passbook' : 'loan'),
      openPay: isPaymentIntent,
      payAmt: Number(payAmt || 0),
      receiptId: receiptId || ''
    });
  }
  const buttons = finalCtaUrl ? [mailBtn(safeCtaLabel || (isPaymentIntent ? 'Pay Directly via GangayaPay →' : 'Open Your Portal (One-Time Link) →'), finalCtaUrl, 'primary')] : [mailBtn('Open Your Digital Khata', BASE_URL + '/', 'primary')];
  const defaultFooter = shouldUsePortalToken
    ? `Security Note: This button opens ONLY your personal portal once and ends immediately when you close the tab. Do not forward this email.`
    : `This official notification was sent by ${firm}. Use Help & Support inside your Digital Khata for office assistance.`;
  const html = wrapEmailLayout(
    badge || 'GANGAYA NOTICE',
    title || firm,
    safeSubtitle,
    kvRows(pairs || []),
    buttons,
    safeFooterNote || defaultFooter,
    { isCustomer: true }
  );
  return {
    html,
    firm,
    resolvedMember,
    subject: subject || `[${firm}] ${title || 'Account Update'}`
  };
}

async function sendCustomerEmail(recipientEmail, opts, db) {
  const to = String(recipientEmail || '').trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { ok: false, skipped: true, reason: 'Customer email not configured' };
  }
  const publicReplyEmail = String(process.env.PUBLIC_SUPPORT_EMAIL || '').trim();
  const built = buildCustomerEmailHtml(to, opts || {}, db);
  const { html, subject } = built;
  const { title } = opts || {};
  const res = await sendResendEmail({
    to,
    replyTo: publicReplyEmail || undefined,
    subject,
    html
  });
  if (db) {
    db.mailLogs = Array.isArray(db.mailLogs) ? db.mailLogs : [];
    db.mailLogs.unshift({
      id: crypto.randomBytes(4).toString('hex'),
      ts: Date.now(),
      event: 'customer_email',
      to,
      subject: String(subject || title || '').slice(0, 120),
      ok: Boolean(res.ok),
      code: res.code || (res.ok ? 'SENT' : 'FAILED'),
      error: res.error || ''
    });
    db.mailLogs = db.mailLogs.slice(0, 50);
  }
  return Object.assign({ to }, res);
}

async function sendReceiptEmail(m, receipt, remDue, db) {
  if (!m || !m.email || !receipt) return { ok: false, skipped: true, reason: 'No member email or receipt' };
  const v = findVil(db || {}, m.vid);
  const dueLeft = Math.max(0, Number(remDue !== undefined ? remDue : (receipt.bal || 0)));
  return sendCustomerEmail(m.email, {
    badge: 'OFFICIAL RECEIPT ✓',
    title: `Payment Receipt #${receipt.id} · ${inr(receipt.amt)}`,
    subtitle: 'Gangaya Finance · Official Verified Receipt',
    subject: `[Gangaya Finance] Official Receipt #${receipt.id} (${inr(receipt.amt)})`,
    pairs: [
      ['Receipt Number', receipt.id],
      ['Borrower Name', m.name],
      ['Khata Account', '#' + String(m.id || '').toUpperCase()],
      ['Village', v.name || '-'],
      ['Amount Credited', inr(receipt.amt)],
      ['Mode / UTR', receipt.mode === 'upi' ? `UPI (${receipt.utr || '-'})` : 'Cash'],
      ['Payment Date', receipt.d || istDate()],
      ['Remaining Balance Due', dueLeft > 0 ? inr(dueLeft) : 'Rs. 0 (Loan Cleared ✓)'],
      ['Verified By', receipt.by || 'Gangaya Admin']
    ],
    ctaLabel: 'View / Print Receipt in Digital Khata →',
    ctaUrl: `${BASE_URL}/#vr-${encodeURIComponent(receipt.id)}`
  }, db);
}

async function sendPasswordResetEmail(m, token, db) {
  if (!m || !m.email || !token) return { ok: false, skipped: true, reason: 'No email configured for member' };
  const resetUrl = `${BASE_URL}/?reset=${encodeURIComponent(token)}`;
  return sendCustomerEmail(m.email, {
    useOneTimePortalLink: false,
    badge: 'PASSWORD RESET',
    title: `Reset Your Gangaya Finance Password`,
    subtitle: '30-Minute Secure One-Time Reset Link',
    subject: `[Gangaya Finance] Password Reset Link for ${m.name}`,
    pairs: [
      ['Account Holder', m.name],
      ['Mobile Number', m.phone],
      ['Validity', '30 Minutes (Single-Use Link)'],
      ['Password Policy', 'Min 8 chars, 1 Uppercase, 1 Lowercase, 1 Number, 1 Special Char (No Name / Phone / DOB)']
    ],
    ctaLabel: 'Set New Strong Password →',
    ctaUrl: resetUrl,
    footerNote: 'If you did not request a password reset, ignore this email. Never share your reset link with anyone.'
  }, db);
}

async function sendAccountActivationEmail(m, token, db) {
  if (!m || !m.email || !token) return { ok: false, skipped: true, reason: 'No email configured for member' };
  const actUrl = `${BASE_URL}/api/mail-action?token=${encodeURIComponent(token)}`;
  return sendCustomerEmail(m.email, {
    useOneTimePortalLink: false,
    badge: 'ACTIVATE ACCOUNT',
    title: `Activate Your Gangaya Digital Khata`,
    subtitle: 'Official Account & Email Verification',
    subject: `[Gangaya Finance] Activate Account for ${m.name}`,
    pairs: [
      ['Borrower Name', m.name],
      ['Mobile Number', m.phone],
      ['Registered Email', m.email],
      ['Action Needed', 'Tap Activate below to confirm your email & enable all receipts and alerts.']
    ],
    ctaLabel: 'Activate My Account Now ✓',
    ctaUrl: actUrl
  }, db);
}

function buildEveningReportEmail(db, targetDateStr, agentSummary) {
  const dayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(targetDateStr || '')) ? String(targetDateStr) : istDate();
  const txns = Array.isArray(db.txns) ? db.txns : [];
  const rcpts = Array.isArray(db.rcpts) ? db.rcpts : [];
  const proofs = Array.isArray(db.proofs) ? db.proofs : [];
  const reqs = Array.isArray(db.reqs) ? db.reqs : [];
  const apps = Array.isArray(db.applications) ? db.applications : [];
  const members = (db.members || []).filter((m) => m && !m.arch);

  const dayPays = txns.filter((t) => t && t.type === 'pay' && String(t.d || '').startsWith(dayKey));
  const dayLoans = txns.filter((t) => t && t.type === 'loan' && String(t.d || '').startsWith(dayKey));
  const dayRcpts = rcpts.filter((r) => r && String(r.d || '').startsWith(dayKey));
  const dayProofs = proofs.filter((p) => p && String(p.d || '').startsWith(dayKey));
  const dayApps = apps.filter((a) => a && String(a.d || '').startsWith(dayKey));

  const collectedTotal = dayPays.reduce((s, t) => s + Number(t.amt || 0), 0);
  const cashTotal = dayPays.filter((t) => String(t.mode || 'cash').toLowerCase() === 'cash').reduce((s, t) => s + Number(t.amt || 0), 0);
  const upiTotal = dayPays.filter((t) => String(t.mode || '').toLowerCase() === 'upi').reduce((s, t) => s + Number(t.amt || 0), 0);
  const disbursedTotal = dayLoans.reduce((s, t) => s + Number(t.amt || 0), 0);

  const collectorPays = dayPays.filter((t) => String(t.by || '').toLowerCase() === 'collector');
  const collectorCollected = collectorPays.reduce((s, t) => s + Number(t.amt || 0), 0);
  const collectorCash = collectorPays.filter((t) => String(t.mode || 'cash').toLowerCase() === 'cash').reduce((s, t) => s + Number(t.amt || 0), 0);
  const collectorUpi = collectorPays.filter((t) => String(t.mode || '').toLowerCase() === 'upi').reduce((s, t) => s + Number(t.amt || 0), 0);
  const collectorRcpts = dayRcpts.filter((r) => String(r.by || '').toLowerCase() === 'collector');
  const collectorPnotes = (Array.isArray(db.pnotes) ? db.pnotes : []).filter((n) => {
    if (!n) return false;
    const dStr = String(n.date || n.d || (n.ts ? new Date(Number(n.ts)).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : ''));
    return dStr.startsWith(dayKey) && String(n.createdBy || n.by || '').toLowerCase() === 'collector';
  });
  const collectorAudits = (Array.isArray(db.auditLogs || db.auditLog) ? (db.auditLogs || db.auditLog) : []).filter((a) => (
    a && (!a.ist || String(a.ist) === dayKey) && String(a.actor || '').toLowerCase() === 'collector'
  ));

  const pendingProofs = proofs.filter((p) => p && p.status === 'pending').length;
  const pendingLoans = reqs.filter((r) => r && (r.status === 'pending' || r.status === 'waiting')).length;
  const dayStartMs = new Date(dayKey + 'T00:00:00+05:30').getTime();
  const dayMailCount = (db.mailLogs || []).filter((l) => l && Number(l.ts || 0) >= dayStartMs && l.ok).length;

  // Single-pass O(M + T) indexing eliminates N+1 scans per member & receipt
  const txnsByMid = new Map();
  for (const t of txns) {
    if (!t || !t.mid) continue;
    let bucket = txnsByMid.get(t.mid);
    if (!bucket) { bucket = { rep: 0, paid: 0 }; txnsByMid.set(t.mid, bucket); }
    if (t.type === 'loan') bucket.rep += Number(t.repay || t.amt || 0);
    else if (t.type === 'pay') bucket.paid += Number(t.amt || 0);
  }
  const memberById = new Map((db.members || []).filter(Boolean).map((m) => [m.id, m]));
  const villageById = new Map((db.villages || []).filter(Boolean).map((v) => [v.id, v]));

  let totalDue = 0;
  for (const m of members) {
    const b = txnsByMid.get(m.id);
    if (b) totalDue += Math.max(0, b.rep - b.paid);
  }

  const rcptRows = dayRcpts.map((r) => {
    const m = memberById.get(r.mid);
    const v = m ? (villageById.get(m.vid) || { name: '-' }) : { name: '-' };
    return `<tr>
      <td style="padding:7px 9px;border-bottom:1px solid #EEE;font-family:monospace;font-size:12px">${esc(r.id)}</td>
      <td style="padding:7px 9px;border-bottom:1px solid #EEE;font-size:12px"><b>${esc(m ? m.name : 'Borrower')}</b> · ${esc(v.name)}</td>
      <td style="padding:7px 9px;border-bottom:1px solid #EEE;font-size:12px">${r.mode === 'upi' ? 'UPI (' + esc(r.utr || '-') + ')' : 'Cash'}${String(r.by || '').toLowerCase() === 'collector' ? ' · <b>Collector</b>' : ''}</td>
      <td align="right" style="padding:7px 9px;border-bottom:1px solid #EEE;font-size:12px;font-weight:700;color:#15803D">${esc(inr(r.amt))}</td>
      <td align="right" style="padding:7px 9px;border-bottom:1px solid #EEE;font-size:12px">${esc(inr(r.bal || 0))}</td>
    </tr>`;
  }).join('');

  const collectorEvents = [];
  collectorRcpts.forEach((r) => {
    const m = memberById.get(r.mid);
    collectorEvents.push({
      ts: Number(r.ts || 0),
      kind: r.mode === 'upi' ? 'UPI Collection' : 'Cash Collection',
      who: `${m ? m.name : 'Borrower'} (#${r.id})`,
      detail: `${inr(r.amt)}${r.utr ? ' · UTR ' + r.utr : ''} · Bal Left ${inr(r.bal || 0)}`
    });
  });
  collectorPnotes.forEach((n) => {
    const m = memberById.get(n.mid);
    collectorEvents.push({
      ts: Number(n.ts || 0),
      kind: 'Promissory Note / Form',
      who: m ? m.name : (n.bName || 'Borrower'),
      detail: `${inr(n.amt || 0)} · Status: ${String(n.status || 'pending_review').toUpperCase()}`
    });
  });
  collectorAudits.forEach((a) => {
    if (a.action === 'payment_recorded') return;
    collectorEvents.push({
      ts: Number(a.ts || 0),
      kind: String(a.action || 'activity').replace(/_/g, ' ').toUpperCase(),
      who: String(a.targetId || a.ip || '-'),
      detail: String(a.details || '')
    });
  });
  collectorEvents.sort((a, b) => a.ts - b.ts);
  const collectorRowsHtml = collectorEvents.map((ev) => {
    const timeTxt = ev.ts ? new Date(ev.ts).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '-';
    return `<tr>
      <td style="padding:6px 9px;border-bottom:1px solid #EEE;font-size:12px">${esc(timeTxt)}</td>
      <td style="padding:6px 9px;border-bottom:1px solid #EEE;font-size:12px"><b>${esc(ev.kind)}</b></td>
      <td style="padding:6px 9px;border-bottom:1px solid #EEE;font-size:12px">${esc(ev.who)}</td>
      <td style="padding:6px 9px;border-bottom:1px solid #EEE;font-size:12px">${esc(ev.detail)}</td>
    </tr>`;
  }).join('');

  const agentLine = agentSummary
    ? `Verified: ${agentSummary.verifiedCount || 0} | Reconciled: ${agentSummary.reconciledCount || 0} | Flagged: ${agentSummary.flaggedCount || 0}`
    : 'Reconciled cleanly';

  const html = wrapEmailLayout(
    'EVENING REPORT',
    `Daily Evening Summary · ${dayKey}`,
    'Automated Daily Receipts, Collections, Collector Activity & Agent Audit',
    kvRows([
      ['Report Date (IST)', dayKey],
      ['Today Total Collected & Credited', `${inr(collectedTotal)} across ${dayPays.length} payments (Cash: ${inr(cashTotal)} | UPI: ${inr(upiTotal)})`],
      ['Collector Activity Summary', `${inr(collectorCollected)} across ${collectorPays.length} collection(s) (Cash: ${inr(collectorCash)} | UPI: ${inr(collectorUpi)}) · ${collectorPnotes.length} note(s) · ${collectorEvents.length} total field event(s)`],
      ['Official Receipts Issued Today', `${dayRcpts.length} receipts (All credited in borrower ledgers ✓)`],
      ['Loans Disbursed Today', `${inr(disbursedTotal)} (${dayLoans.length} loan(s))`],
      ['Applications Received Today', `${dayApps.length} application(s)`],
      ['Payment Proofs Processed Today', `${dayProofs.length} today (${pendingProofs} still pending review overall)`],
      ['Verification Agent Status', agentLine],
      ['Emails Dispatched Today', `${dayMailCount} email(s)`],
      ['Total Portfolio Outstanding Due', inr(totalDue)],
      ['Remaining Queue', `Pending Loans: ${pendingLoans} | Pending Proofs: ${pendingProofs}`]
    ]) + (collectorEvents.length ? `
      <h3 style="margin:18px 0 8px;font-size:15px;border-bottom:2px solid #F59E0B;padding-bottom:4px">Collector Field Activity Breakdown (${collectorEvents.length})</h3>
      <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E5E5;margin-bottom:12px">
        <tr style="background:#1E293B;color:#FFFFFF;font-size:11.5px;text-align:left">
          <th style="padding:8px 9px">Time (IST)</th>
          <th style="padding:8px 9px">Action</th>
          <th style="padding:8px 9px">Borrower / Ref</th>
          <th style="padding:8px 9px">Details</th>
        </tr>
        ${collectorRowsHtml}
      </table>
    ` : `<p style="color:#666;font-size:13px;margin-top:14px"><b>Collector Activity:</b> No field collector actions were recorded on ${esc(dayKey)}.</p>`) + (dayRcpts.length ? `
      <h3 style="margin:18px 0 8px;font-size:15px;border-bottom:2px solid #E50914;padding-bottom:4px">Today's Verified &amp; Credited Receipts (${dayRcpts.length})</h3>
      <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E5E5;margin-bottom:12px">
        <tr style="background:#141414;color:#FFFFFF;font-size:11.5px;text-align:left">
          <th style="padding:8px 9px">Receipt ID</th>
          <th style="padding:8px 9px">Borrower · Village</th>
          <th style="padding:8px 9px">Mode / UTR</th>
          <th align="right" style="padding:8px 9px">Credited</th>
          <th align="right" style="padding:8px 9px">Bal Left</th>
        </tr>
        ${rcptRows}
      </table>
    ` : `<p style="color:#666;font-size:13px">No receipts were recorded on ${esc(dayKey)}.</p>`),
    [
      mailBtn('Open Admin Studio', `${BASE_URL}/admin#fa`, 'primary'),
      mailBtn('Open Receipts Archive', `${BASE_URL}/admin#rc`, 'ghost')
    ],
    'Sent automatically every evening (7:00 PM IST) after running the Payment Verification & Credit Agent.',
    { isCustomer: false }
  );

  return {
    dayKey,
    subject: `[Evening Report · ${dayKey}] Collected ${inr(collectedTotal)} (Collector: ${inr(collectorCollected)} · ${dayRcpts.length} Receipts)`,
    html,
    summary: {
      dayKey, collectedTotal, cashTotal, upiTotal, receiptsCount: dayRcpts.length, disbursedTotal, pendingProofs, pendingLoans, totalDue,
      collectorSummary: { collectedTotal: collectorCollected, cashTotal: collectorCash, upiTotal: collectorUpi, receiptsCount: collectorRcpts.length, pnotesCount: collectorPnotes.length, eventsCount: collectorEvents.length }
    }
  };
}

function buildPendingReminderAdminEmail(db, dayKey, summary) {
  const s = summary || {};
  const today = dayKey || istDate();
  const rows = [
    ['Pending UPI Payment Proofs', `${Number(s.pendingProofs || 0)} awaiting verification`],
    ['Pending Loan Requests', `${Number(s.pendingLoans || 0)} new loan requests`],
    ['Pending Customer Applications', `${Number(s.pendingApps || 0)} onboarding applications`],
    ['Submitted KYC Profiles', `${Number(s.pendingKyc || 0)} KYC packets waiting`],
    ['Pending Promissory Notes', `${Number(s.pendingPnotes || 0)} signed notes waiting`],
    ['Pending DPDP Privacy Requests', `${Number(s.pendingDpdp || 0)} requests`],
    ['Open Bug Reports / Locked Accounts', `${Number(s.openBugs || 0)} open bugs · ${Number(s.activeLocks || 0)} locked`],
    ['Due Today / Overdue Watchlist', `${Number(s.dueTodayCount || 0)} due today · ${Number(s.overdueCount || 0)} overdue (Total Due: ${inr(s.totalDueRs || 0)})`],
    ['Automated Borrower Reminder Emails', `${Number(s.emailsSent || 0)} sent (${Number(s.emailsFailed || 0)} failed, ${Number(s.skippedNoEmail || 0)} no email, ${Number(s.inAppSent || 0)} in-app notices)`]
  ];
  const sampleHtml = Array.isArray(s.overdueSample) && s.overdueSample.length
    ? `<h3 style="margin:18px 0 8px;font-size:15px;border-bottom:2px solid #E50914;padding-bottom:4px">Top Overdue / Due-Today Accounts (${s.overdueSample.length})</h3>
       <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E5E5;margin-bottom:12px">
         <tr style="background:#141414;color:#FFFFFF;font-size:11.5px;text-align:left">
           <th style="padding:8px 9px">Borrower</th>
           <th style="padding:8px 9px">Village</th>
           <th style="padding:8px 9px">Status</th>
           <th align="right" style="padding:8px 9px">Balance Due</th>
         </tr>
         ${s.overdueSample.map((x) => `<tr style="font-size:12px;border-bottom:1px solid #EEE">
           <td style="padding:7px 9px"><strong>${esc(x.name || '-')}</strong></td>
           <td style="padding:7px 9px">${esc(x.village || '-')}</td>
           <td style="padding:7px 9px">${esc(x.reason || '-')}</td>
           <td align="right" style="padding:7px 9px"><strong>${inr(x.dueRs || 0)}</strong></td>
         </tr>`).join('')}
       </table>`
    : '';
  const totalPending = Number(s.totalPendingItems || 0);
  const html = wrapEmailLayout(
    'DAILY PENDING & REMINDER DIGEST',
    `${totalPending} Pending Queue Item(s) · ${Number(s.dueTodayCount || 0) + Number(s.overdueCount || 0)} Due/Overdue`,
    `Gangaya Finance · Automated Daily Operations Reminder (${today})`,
    kvRows(rows) + sampleHtml,
    [
      mailBtn('Review Reminders', `${BASE_URL}/admin#rm`, 'primary'),
      mailBtn('Review Verify Queue', `${BASE_URL}/admin#ac`, 'ghost'),
      mailBtn('Open Admin Studio', `${BASE_URL}/admin#fa`, 'ghost')
    ],
    'Sent automatically every morning (8:00 AM IST) or when triggered manually from the Reminders panel.',
    { isCustomer: false }
  );
  return {
    dayKey: today,
    subject: `[Pending & Reminders · ${today}] ${totalPending} Pending | ${Number(s.emailsSent || 0)} Borrower Reminders Sent`,
    html
  };
}

async function sendAdmin2faCodeEmail(recipientEmail, code, meta, db) {
  const to = sanitizeMailHeader(recipientEmail || (db && db.settings && db.settings.adminEmail) || DEFAULT_ADMIN_EMAIL);
  const m = meta || {};
  const subject = `[Gangaya Security] Your 2FA Code is ${sanitizeMailHeader(code)}`;
  const html = wrapEmailLayout(
    'ADMIN 2FA CODE',
    `Verification Code: ${esc(code)}`,
    'Gangaya Finance Executive Two-Factor Authentication',
    kvRows([
      ['One-Time Passcode', `${code}`],
      ['Valid For', '10 Minutes (Single Use)'],
      ['Request IP', m.ip || '-'],
      ['Location / Device', [m.city, m.region, m.uaRaw].filter(Boolean).join(' · ') || '-']
    ]),
    [],
    'Never share this 2FA verification code with anyone. If you did not attempt to log in, rotate your Admin passkey immediately.',
    { isCustomer: false }
  );
  const res = await sendResendEmail({
    to,
    subject,
    html,
    text: `Gangaya Finance Admin 2FA Code: ${code} (valid for 10 minutes). Never share this code with anyone.`
  });
  recordMailLog(db, { event: 'admin_2fa_otp', to, subject, res });
  return res;
}

async function sendCustomerLoginOtpEmail(member, code, meta, db) {
  const to = sanitizeMailHeader(member && member.email);
  if (!to) return { ok: false, skipped: true, code: 'NO_EMAIL', reason: 'No borrower email', error: 'No registered borrower email' };
  const m = meta || {};
  const subject = `[Gangaya Finance] Your Login OTP is ${sanitizeMailHeader(code)}`;
  const html = wrapEmailLayout(
    'BORROWER LOGIN OTP',
    `Your Login OTP: ${esc(code)}`,
    'Gangaya Finance Borrower Portal Security Verification',
    kvRows([
      ['Borrower Name', member.name || '-'],
      ['Mobile Number', member.phone || '-'],
      ['One-Time Passcode', `${code}`],
      ['Valid For', '10 Minutes (Single Use)'],
      ['Sign-in IP / Device', [m.ip, m.city, m.uaRaw].filter(Boolean).join(' · ') || '-']
    ]),
    [],
    'Never share this login OTP with anyone, including staff. If you did not try to sign in, change your password immediately.',
    { isCustomer: true }
  );
  const res = await sendResendEmail({
    to,
    subject,
    html,
    text: `Gangaya Finance Login OTP for ${member.name || member.phone}: ${code} (valid for 10 minutes). Never share this code.`
  });
  recordMailLog(db, { event: 'customer_login_otp', to, subject, res });
  return res;
}

module.exports = {
  BASE_URL,
  PASS_HASH,
  DEFAULT_ADMIN_EMAIL,
  sanitizeMailHeader,
  signActionToken,
  verifyActionToken,
  actionLink,
  issueCustomerPortalLink,
  isMailConfigured,
  sendGmailSmtp,
  sendResendEmail,
  sendEmail: sendResendEmail,
  buildCustomerEmailHtml,
  sendCustomerEmail,
  sendReceiptEmail,
  sendAdmin2faCodeEmail,
  sendCustomerLoginOtpEmail,
  sendPasswordResetEmail,
  sendAccountActivationEmail,
  buildEventEmail,
  buildMonthlyReportEmail,
  buildEveningReportEmail,
  buildPendingReminderAdminEmail,
  getPreviousMonthKey,
  getCurrentMonthKey,
  notifyAdminEvent,
  wrapEmailLayout
};
