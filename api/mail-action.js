// Direct One-Click Action Execution from Admin Emails (HMAC-SHA256 Secured)
const crypto = require('crypto');
const { loadDb, saveDb, appendAuditLog, clientIpOf } = require('../lib/store');
const { BASE_URL, esc, inr, istDate } = require('../lib/security');
const { checkRateLimitAsync } = require('../lib/security');
const { computeBorrowerBalancesPaise, getDepositPlan, computeDepositMetrics } = require('../lib/ledgerMath');
const { verifyActionToken, sendCustomerEmail, sendReceiptEmail, sendAccountActivationEmail, signActionToken } = require('../lib/mailer');

const uid = () => crypto.randomBytes(4).toString('hex');
const rid = () => 'GF' + Date.now().toString(36).slice(-4).toUpperCase() + uid().slice(0, 4).toUpperCase();

function findProofOrDepositProof(db, data) {
  const idStr = String((data && data.id) || '').trim();
  const midStr = String((data && data.mid) || '').trim();
  const pf = (db.proofs || []).find((x) => x && (x.id === idStr || (x.gatewayOrderId && x.gatewayOrderId === idStr)));
  if (pf) return { kind: 'loan_proof', pf };
  const depProofs = (db.depositProofs || []).filter((x) => x && (x.id === idStr || (x.certNo && x.certNo === idStr && (!midStr || x.mid === midStr))));
  if (depProofs.length) {
    const pick = depProofs.find((x) => x.status === 'pending') || depProofs[0];
    return { kind: 'deposit_proof', dp: pick };
  }
  return { kind: 'none' };
}

function safeImgSrc(src) {
  const s = String(src || '').trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return '';
}

function buildRecordPreviewHtml(data, db) {
  if (!data || !db) return '';
  const act = data.act;
  const members = db.members || [];
  const villages = db.villages || [];
  const findM = (id) => members.find((m) => m && m.id === id);
  const findV = (vid) => villages.find((v) => v && v.id === vid);

  if (act === 'cust_activate') {
    const m = findM(data.mid) || (db.members || []).find((x) => x && x.phone === data.phone && !x.arch);
    if (!m) return '';
    const v = findV(m.vid);
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>ACCOUNT ACTIVATION · #${esc(String(m.id || '').toUpperCase())}</span>
          <span class="chip ${m.activated ? 'ok' : 'warn'}">${m.activated ? 'ACTIVATED ✓' : 'PENDING ACTIVATION'}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Borrower</span><b>${esc(m.name || '-')}</b></div>
          <div><span class="k">Mobile</span><b>${esc(m.phone || '-')}</b></div>
          <div><span class="k">Email</span><b>${esc(m.email || data.email || '-')}</b></div>
          <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
        </div>
      </div>`;
  }

  if (act === 'proof_approve' || act === 'proof_reject') {
    const found = findProofOrDepositProof(db, data);
    if (found.kind === 'deposit_proof') {
      const dp = found.dp;
      const dep = (db.deposits || []).find((d) => d && (d.id === dp.depositId || d.certNo === dp.certNo));
      const m = findM(dp.mid);
      const v = m ? findV(m.vid) : null;
      const imgUrl = safeImgSrc(dp.img);
      const st = String(dp.status || 'pending').toUpperCase();
      return `
        <div class="proof-panel">
          <div class="proof-head">
            <span>FD / RD DEPOSIT PAYMENT PROOF</span>
            <span class="chip ${dp.status === 'verified' ? 'ok' : dp.status === 'rejected' ? 'bad' : 'warn'}">${esc(st)}</span>
          </div>
          <div class="proof-grid">
            <div><span class="k">Customer</span><b>${esc(m ? m.name : 'Customer')}</b></div>
            <div><span class="k">Mobile</span><b>${esc(m ? m.phone : '-')}</b></div>
            <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
            <div><span class="k">Certificate #</span><b style="font-family:monospace">${esc((dep && dep.certNo) || dp.certNo || '-')}</b></div>
            <div><span class="k">Amount</span><b style="color:#4ADE80">${esc(inr(dp.amt))}</b></div>
            <div><span class="k">UTR Reference</span><b style="font-family:monospace">${esc(dp.utr || '-')}</b></div>
            <div><span class="k">Date</span><b>${esc(dp.d || '-')}</b></div>
          </div>
          ${imgUrl ? `
            <div class="proof-img-wrap">
              <div class="proof-img-cap">Uploaded FD / RD Payment Receipt</div>
              <img src="${imgUrl}" alt="Uploaded FD/RD Payment Proof">
            </div>
          ` : `<div class="proof-noimg">No screenshot image was attached to this deposit proof.</div>`}
        </div>`;
    }
    const pf = found.pf;
    if (!pf) return '';
    const m = findM(pf.mid);
    const v = m ? findV(m.vid) : null;
    const rcpt = (db.rcpts || []).find((r) => r && ((pf.receiptId && r.id === pf.receiptId) || (pf.gatewayOrderId && r.gatewayOrderId === pf.gatewayOrderId) || (r.mid === pf.mid && ((pf.utr && r.utr === pf.utr) || Number(r.amt) === Number(pf.amt)))));
    const imgUrl = safeImgSrc(pf.img);
    const st = String(pf.status || 'pending').toUpperCase();
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>UPI PAYMENT PROOF DETAILS</span>
          <span class="chip ${pf.status === 'verified' ? 'ok' : pf.status === 'rejected' ? 'bad' : 'warn'}">${esc(st)}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Borrower</span><b>${esc(m ? m.name : 'Borrower')}</b></div>
          <div><span class="k">Mobile</span><b>${esc(m ? m.phone : '-')}</b></div>
          <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
          <div><span class="k">Amount</span><b style="color:#4ADE80">${esc(inr(pf.amt))}</b></div>
          <div><span class="k">Verification Ref</span><b style="font-family:monospace">${esc(pf.utr || pf.gatewayOrderId || 'Direct Bank Check (Zero-UTR)')}</b></div>
          <div><span class="k">Date</span><b>${esc(pf.d || '-')}</b></div>
          ${pf.gatewayApp ? `<div><span class="k">UPI App</span><b>${esc(pf.gatewayApp)} · GangayaPay</b></div>` : ''}
          ${rcpt ? `<div style="grid-column:1/-1"><span class="k">Official Receipt ID</span><b style="color:#4ADE80;font-family:monospace">${esc(rcpt.id)}</b></div>` : ''}
          ${pf.reason ? `<div style="grid-column:1/-1"><span class="k">Note / Reason</span><b>${esc(pf.reason)}</b></div>` : ''}
        </div>
        ${imgUrl ? `
          <div class="proof-img-wrap">
            <div class="proof-img-cap">Uploaded Payment Screenshot</div>
            <img src="${imgUrl}" alt="Uploaded UPI Payment Proof">
          </div>
        ` : `<div class="proof-noimg">${pf.noUtrMode ? 'Zero-UTR Direct UPI Confirmation: verify credit in your bank/Super.money SMS before approving.' : 'No screenshot image was attached to this proof.'}</div>`}
      </div>`;
  }

  if (act === 'kyc_verify' || act === 'kyc_redo') {
    const k = db.kyc && db.kyc[data.mid];
    const m = findM(data.mid);
    if (!k || !m) return '';
    const v = findV(m.vid);
    const aImg = safeImgSrc(k.aadharPhoto || k.photo);
    const xImg = safeImgSrc(k.xeroxPhoto);
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>BORROWER KYC &amp; XEROX DOCUMENTS</span>
          <span class="chip ${k.status === 'verified' && !k.redo ? 'ok' : 'warn'}">${esc(String(k.status || 'submitted').toUpperCase())}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Borrower</span><b>${esc(m.name)}</b></div>
          <div><span class="k">Mobile</span><b>${esc(m.phone)}</b></div>
          <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
          <div><span class="k">Aadhaar</span><b>${esc(k.aadhaar ? 'XXXX-XXXX-' + k.aadhaar : '-')}</b></div>
          <div style="grid-column:1/-1"><span class="k">Address</span><b>${esc(k.addr || '-')}</b></div>
        </div>
        ${aImg ? `<div class="proof-img-wrap"><div class="proof-img-cap">Aadhaar Photo</div><img src="${aImg}" alt="Aadhaar Photo"></div>` : ''}
        ${xImg ? `<div class="proof-img-wrap"><div class="proof-img-cap">Signed &amp; Thumb Xerox</div><img src="${xImg}" alt="Signed & Thumb Xerox"></div>` : ''}
      </div>`;
  }

  if (act === 'loan_approve' || act === 'loan_reject') {
    const reqObj = (db.reqs || []).find((x) => x.id === data.id);
    if (!reqObj) return '';
    const m = findM(reqObj.mid);
    const v = m ? findV(m.vid) : null;
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>LOAN REQUEST SUMMARY</span>
          <span class="chip ${reqObj.status === 'approved' ? 'ok' : reqObj.status === 'rejected' ? 'bad' : 'warn'}">${esc(String(reqObj.status || 'pending').toUpperCase())}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Borrower</span><b>${esc(m ? m.name : 'Borrower')}</b></div>
          <div><span class="k">Mobile</span><b>${esc(m ? m.phone : '-')}</b></div>
          <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
          <div><span class="k">Principal</span><b>${esc(inr(reqObj.amt))}</b></div>
          <div><span class="k">Repayable</span><b>${esc(inr(reqObj.repay || Math.round(Number(reqObj.amt || 0) * 1.2)))}</b></div>
          <div><span class="k">By</span><b>${esc(reqObj.by || 'Collector')}</b></div>
        </div>
      </div>`;
  }

  if (act === 'pnote_approve' || act === 'pnote_reject') {
    const pn = (db.pnotes || []).find((x) => x.id === data.id);
    if (!pn) return '';
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>PROMISSORY NOTE / AGREEMENT PREVIEW</span>
          <span class="chip ${pn.status === 'approved' ? 'ok' : pn.status === 'rejected' ? 'bad' : 'warn'}">${esc(String(pn.status || 'approved').toUpperCase())}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Executant</span><b>${esc(pn.bName || '-')}</b></div>
          <div><span class="k">Document Type</span><b>${pn.docType === 'agreement' ? 'Loan Agreement' : 'Promissory Note'}</b></div>
          <div><span class="k">Principal</span><b>${esc(inr(pn.amt || 0))}</b></div>
          <div><span class="k">Execution Date</span><b>${esc(pn.date || '-')}</b></div>
          <div><span class="k">Submitted By</span><b>${esc(pn.createdBy || 'Collector')}</b></div>
          <div><span class="k">Witness / Surety</span><b>${esc(pn.witness || pn.surety || '-')}</b></div>
        </div>
      </div>`;
  }

  if (act === 'bug_resolve') {
    const b = (db.bugs || []).find((x) => x.id === data.id);
    if (!b) return '';
    const m = b.mid ? findM(b.mid) : null;
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>ISSUE / HELPDESK TICKET</span>
          <span class="chip ${b.status === 'resolved' ? 'ok' : 'warn'}">${esc(String(b.status || 'open').toUpperCase())}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Reported By</span><b>${esc(m ? m.name : 'Borrower')}</b></div>
          <div><span class="k">Mobile</span><b>${esc(m ? m.phone : '-')}</b></div>
          <div style="grid-column:1/-1"><span class="k">Issue Description</span><b>${esc(b.text || '-')}</b></div>
          ${b.reply ? `<div style="grid-column:1/-1"><span class="k">Official Reply</span><b style="color:#4ADE80">${esc(b.reply)}</b></div>` : ''}
        </div>
      </div>`;
  }

  if (act === 'support_reply') {
    const m = findM(data.mid);
    const v = m ? findV(m.vid) : null;
    const msgs = ((db.chats && db.chats[data.mid]) || []).slice(-5);
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>SUPPORT CHAT THREAD</span>
          <span class="chip ok">ACTIVE THREAD</span>
        </div>
        <div class="proof-grid" style="margin-bottom:10px">
          <div><span class="k">Borrower</span><b>${esc(m ? m.name : 'Borrower')}</b></div>
          <div><span class="k">Mobile · Village</span><b>${esc((m ? m.phone : '-') + (v ? ' · ' + v.name : ''))}</b></div>
        </div>
        ${msgs.map((msg) => `<div style="padding:7px 10px;margin-top:6px;border-radius:5px;background:${msg.from === 'admin' ? '#1E293B' : '#262626'};font-size:12.5px"><b>${msg.from === 'admin' ? 'Admin' : 'Borrower'}:</b> ${esc(msg.text || '')}</div>`).join('') || '<div class="proof-noimg">No messages in thread yet.</div>'}
      </div>`;
  }

  if (act === 'device_unlock' || act === 'device_block') {
    const lk = (db.locks && db.locks[data.id]) || (db.blocked && db.blocked[data.id]);
    if (!lk) return '';
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>DEVICE SECURITY FORENSICS</span>
          <span class="chip ${db.blocked && db.blocked[data.id] ? 'bad' : 'warn'}">${db.blocked && db.blocked[data.id] ? 'BLOCKED' : 'LOCKED'}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Device ID</span><b style="font-family:monospace">${esc(data.id)}</b></div>
          <div><span class="k">Attempted Role</span><b>${esc(lk.attemptedRole || '-')}</b></div>
          <div><span class="k">User / Mobile</span><b>${esc(lk.appealWho || (lk.knownUser && (lk.knownUser.name || lk.knownUser.phone)) || 'Unknown')}</b></div>
          <div><span class="k">Location / IP</span><b>${esc([lk.city, lk.region, lk.ip].filter(Boolean).join(', ') || '-')}</b></div>
          <div style="grid-column:1/-1"><span class="k">Appeal Message</span><b>${esc(lk.appeal || 'No appeal sent')}</b></div>
        </div>
      </div>`;
  }

  if (act === 'authorize_ip') {
    const ips = (db.settings && db.settings.allowedAdminIps) || [];
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>ADMIN IP APPROVAL</span>
          <span class="chip ${ips.includes(data.id) ? 'ok' : 'warn'}">${ips.includes(data.id) ? 'AUTHORIZED ✓' : 'PENDING'}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Requested IP</span><b style="font-family:monospace">${esc(data.id)}</b></div>
          <div><span class="k">Approval Status</span><b>${ips.includes(data.id) ? 'Already Approved' : 'Awaiting 1-Tap Confirmation'}</b></div>
        </div>
      </div>`;
  }

  if (act === 'app_approve' || act === 'app_reject') {
    const app = (db.applications || []).find((a) => a && a.id === data.id);
    if (!app) return '';
    const v = findV(app.vid);
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>CUSTOMER APPLICATION · ${esc(app.id)}</span>
          <span class="chip ${app.status === 'approved' || app.status === 'completed' ? 'ok' : app.status === 'rejected' ? 'bad' : 'warn'}">${esc(String(app.status || 'pending').toUpperCase())}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Applicant</span><b>${esc(app.name || '-')}</b></div>
          <div><span class="k">Mobile</span><b>${esc(app.phone || '-')}</b></div>
          <div><span class="k">Email</span><b>${esc(app.email || '-')}</b></div>
          <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
          <div><span class="k">Occupation / Income</span><b>${esc((app.occupation || '-') + (app.income ? ' · ' + inr(app.income) + '/mo' : ''))}</b></div>
          <div><span class="k">Requested Loan</span><b>${app.amt ? esc(inr(app.amt)) : 'Onboarding Only'}</b></div>
          <div style="grid-column:1/-1"><span class="k">Address</span><b>${esc(app.address || '-')}</b></div>
        </div>
      </div>`;
  }

  if (act === 'cust_activate') {
    const m = findM(data.mid) || (db.members || []).find((x) => x && x.phone === data.phone && !x.arch);
    if (!m) return '';
    const v = findV(m.vid);
    return `
      <div class="proof-panel">
        <div class="proof-head">
          <span>ACCOUNT ACTIVATION · #${esc(String(m.id || '').toUpperCase())}</span>
          <span class="chip ${m.activated ? 'ok' : 'warn'}">${m.activated ? 'ACTIVATED ✓' : 'PENDING ACTIVATION'}</span>
        </div>
        <div class="proof-grid">
          <div><span class="k">Borrower</span><b>${esc(m.name || '-')}</b></div>
          <div><span class="k">Mobile</span><b>${esc(m.phone || '-')}</b></div>
          <div><span class="k">Email</span><b>${esc(m.email || data.email || '-')}</b></div>
          <div><span class="k">Village</span><b>${esc(v ? v.name : '-')}</b></div>
        </div>
      </div>`;
  }

  return '';
}

function renderActionPage({ badge, badgeTone, title, desc, previewHtml, formHtml, resultOk }) {
  const color = badgeTone === 'ok' ? '#15803D' : badgeTone === 'bad' ? '#B91C1C' : '#B45309';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gangaya Finance · Email Action</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=nf5">
<link rel="icon" type="image/png" href="/icon-192.png?v=nf5">
<link rel="alternate icon" type="image/x-icon" href="/favicon.ico?v=nf5">
<link rel="apple-touch-icon" href="/icon-192.png?v=nf5">
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:#141414;color:#FFFFFF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px}
  .card{max-width:560px;width:100%;background:#181818;border:1px solid #2E2E2E;border-top:4px solid #E50914;border-radius:8px;padding:28px 24px;box-shadow:0 18px 48px rgba(0,0,0,0.65)}
  .brand{display:flex;align-items:center;gap:10px;font-size:20px;font-weight:900;letter-spacing:2px;color:#E50914;margin-bottom:14px}
  .brand img{width:26px;height:26px;border-radius:6px;display:block}
  .chip{display:inline-block;padding:4px 10px;border-radius:4px;font-size:11px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;background:${color};color:#FFFFFF}
  .chip.ok{background:#15803D}.chip.bad{background:#B91C1C}.chip.warn{background:#B45309}
  h1{margin:12px 0 8px;font-size:22px;line-height:1.3}
  p{color:#B3B3B3;font-size:14.5px;line-height:1.55;margin:0 0 16px}
  .box{background:#222222;border:1px solid #333333;border-radius:6px;padding:12px 14px;margin:14px 0;font-size:13.5px;color:#E5E5E5;line-height:1.6}
  .proof-panel{background:#121212;border:1px solid #2F2F2F;border-radius:8px;padding:14px;margin:14px 0}
  .proof-head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;font-weight:800;letter-spacing:.8px;color:#B3B3B3;margin-bottom:10px}
  .proof-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;font-size:13px}
  .proof-grid .k{display:block;font-size:10.5px;text-transform:uppercase;color:#8E8E8E;letter-spacing:.5px;margin-bottom:2px}
  .proof-grid b{color:#FFFFFF;word-break:break-word}
  .proof-img-wrap{margin-top:12px;border:1px solid #333333;border-radius:6px;background:#0A0A0A;padding:10px;text-align:center}
  .proof-img-cap{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:#B3B3B3;margin-bottom:8px;text-align:left}
  .proof-img-wrap img{max-width:100%;max-height:420px;border-radius:4px;object-fit:contain;display:block;margin:0 auto}
  .proof-noimg{margin-top:10px;font-size:12.5px;color:#8E8E8E;font-style:italic}
  label{display:block;font-size:11.5px;text-transform:uppercase;color:#B3B3B3;font-weight:700;margin:12px 0 5px}
  input[type=text]{width:100%;padding:10px 12px;border-radius:4px;border:1px solid #444;background:#121212;color:#FFF;font-size:14px}
  .row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
  button,.btn{padding:11px 18px;border-radius:5px;border:none;font-size:14px;font-weight:800;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
  .btn-ok{background:#15803D;color:#FFFFFF;flex:1}
  .btn-bad{background:#B91C1C;color:#FFFFFF;flex:1}
  .btn-red{background:#E50914;color:#FFFFFF;flex:1}
  .btn-ghost{background:transparent;color:#FFFFFF;border:1px solid #444444}
  @media(max-width:460px){.proof-grid{grid-template-columns:1fr}}
</style>
</head>
<body>
  <div class="card">
    <div class="brand"><img src="/icon-192.png?v=nf5" alt="">GANGAYA FINANCE</div>
    <span class="chip">${esc(badge)}</span>
    <h1>${esc(title)}</h1>
    <p>${esc(desc)}</p>
    ${previewHtml || ''}
    ${formHtml || ''}
    ${resultOk ? `<div class="row">
      <a class="btn btn-red" href="intent://gangaya-money-lending.vercel.app/admin#Intent;scheme=https;package=in.gangayafinance.app;S.browser_fallback_url=${encodeURIComponent(BASE_URL + '/admin')};end">Open in Gangaya App ✓</a>
      <a class="btn btn-ghost" href="${BASE_URL}/admin">Open in Browser →</a>
    </div>` : ''}
  </div>
</body>
</html>`;
}

function describeAction(data, db) {
  const act = data.act;
  const members = db.members || [];
  const findM = (id) => members.find((m) => m && m.id === id);

  if (act === 'loan_approve' || act === 'loan_reject') {
    const reqObj = (db.reqs || []).find((x) => x.id === data.id);
    if (!reqObj) return { err: 'Loan request was not found in the ledger.' };
    const m = findM(reqObj.mid);
    const name = m ? m.name : 'Borrower';
    if (reqObj.status !== 'pending' && reqObj.status !== 'waiting') {
      return { done: `Loan request for ${name} (${inr(reqObj.amt)}) is already marked "${reqObj.status}".` };
    }
    const isApprove = act === 'loan_approve';
    return {
      isApprove,
      needsReason: !isApprove,
      summary: `${isApprove ? 'Approve & Disburse' : 'Reject'} loan of ${inr(reqObj.amt)} for ${name}`,
      detail: `Borrower: ${name} | Repayable: ${inr(reqObj.repay || Math.round(reqObj.amt * 1.2))} | Requested By: ${reqObj.by || 'Collector'}`
    };
  }

  if (act === 'proof_approve' || act === 'proof_reject') {
    const found = findProofOrDepositProof(db, data);
    if (found.kind === 'deposit_proof') {
      const dp = found.dp;
      const m = findM(dp.mid);
      const name = m ? m.name : 'Customer';
      if (dp.status !== 'pending' && dp.status !== 'waiting') {
        return { done: `Deposit proof (${dp.certNo || dp.id}) for ${name} is already "${dp.status}".` };
      }
      const isApprove = act === 'proof_approve';
      return {
        isApprove,
        needsReason: !isApprove,
        summary: `${isApprove ? 'Verify FD/RD Deposit & Issue Certificate' : 'Reject FD/RD Proof'} (${inr(dp.amt)}) for ${name}`,
        detail: `Customer: ${name} | Cert #: ${dp.certNo || '-'} | UTR: ${dp.utr || '-'} | Date: ${dp.d || '-'}`
      };
    }
    const pf = found.pf;
    if (!pf) return { err: 'Payment proof was not found.' };
    const m = findM(pf.mid);
    const name = m ? m.name : 'Borrower';
    if (pf.status !== 'pending' && pf.status !== 'waiting') {
      return { done: `UPI proof (Ref: ${pf.utr || pf.gatewayOrderId || '-'}) for ${name} is already "${pf.status}".` };
    }
    const isApprove = act === 'proof_approve';
    return {
      isApprove,
      needsReason: !isApprove,
      summary: `${isApprove ? 'Verify & Credit' : 'Reject'} ${inr(pf.amt)} payment proof for ${name}`,
      detail: `Borrower: ${name} | Ref: ${pf.utr || pf.gatewayOrderId || 'Direct Bank Check'} | Date: ${pf.d || '-'}`
    };
  }

  if (act === 'kyc_verify' || act === 'kyc_redo') {
    const k = db.kyc && db.kyc[data.mid];
    const m = findM(data.mid);
    if (!k || !m) return { err: 'KYC submission or borrower was not found.' };
    if (act === 'kyc_verify' && k.status === 'verified' && !k.redo) {
      return { done: `KYC & Xerox documents for ${m.name} are already verified and locked.` };
    }
    const isApprove = act === 'kyc_verify';
    return {
      isApprove,
      needsReason: !isApprove,
      summary: `${isApprove ? 'Verify & Permanently Lock KYC' : 'Request Re-Upload for'} ${m.name}`,
      detail: `Mobile: ${m.phone} | Address: ${k.addr || '-'} | Aadhaar: XXXX-XXXX-${k.aadhaar || 'XXXX'}`
    };
  }

  if (act === 'pnote_approve' || act === 'pnote_reject') {
    const pn = (db.pnotes || []).find((x) => x.id === data.id);
    if (!pn) return { err: 'Promissory Note / Agreement draft was not found.' };
    if (act === 'pnote_approve' && (pn.status || 'approved') === 'approved') {
      return { done: `Document for ${pn.bName} (${inr(pn.amt)}) is already approved & unlocked.` };
    }
    const isApprove = act === 'pnote_approve';
    return {
      isApprove,
      needsReason: !isApprove,
      summary: `${isApprove ? 'Approve Form & Unlock Print' : 'Return Form to Collector'} for ${pn.bName}`,
      detail: `Principal: ${inr(pn.amt)} | Type: ${pn.docType === 'agreement' ? 'Agreement' : 'Promissory Note'} | Submitted By: ${pn.createdBy || 'Collector'}`
    };
  }

  if (act === 'bug_resolve') {
    const b = (db.bugs || []).find((x) => x.id === data.id);
    if (!b) return { err: 'Bug / issue report was not found.' };
    if (b.status === 'resolved') return { done: 'This issue ticket is already marked Resolved.' };
    return {
      isApprove: true,
      needsReason: true,
      reasonLabel: 'Optional Official Reply to Borrower',
      summary: `Mark Issue Resolved`,
      detail: `Reported Issue: ${b.text || '-'}`
    };
  }

  if (act === 'device_unlock' || act === 'device_block') {
    const isUnlock = act === 'device_unlock';
    const lk = db.locks && db.locks[data.id];
    const blk = db.blocked && db.blocked[data.id];
    if (isUnlock && !lk && !blk) return { done: `Device ${data.id} is already unlocked.` };
    if (!isUnlock && blk) return { done: `Device ${data.id} is already permanently blocked.` };
    return {
      isApprove: isUnlock,
      needsReason: !isUnlock,
      summary: `${isUnlock ? 'Unlock Device' : 'Permanently Block Device'} (${data.id})`,
      detail: lk ? `User: ${lk.appealWho || (lk.knownUser && lk.knownUser.name) || 'Unknown'} | Appeal: ${lk.appeal || 'None'}` : `Device ID: ${data.id}`
    };
  }

  if (act === 'authorize_ip') {
    const ips = (db.settings && db.settings.allowedAdminIps) || [];
    if (ips.includes(data.id)) {
      return { done: `IP Address ${data.id} is already authorized for Admin access.` };
    }
    return {
      isApprove: true,
      needsReason: false,
      summary: `Authorize Device IP (${data.id}) for Admin Access`,
      detail: `Adding IP ${data.id} to Gangaya Finance Admin IP Allowlist.`
    };
  }

  if (act === 'support_reply') {
    const m = findM(data.mid);
    if (!m) return { err: 'Borrower not found in ledger.' };
    return {
      isApprove: true,
      needsReason: true,
      reasonLabel: 'Reply Message to Send to ' + m.name,
      summary: `Reply to Support Message (${m.name})`,
      detail: `Mobile: ${m.phone} · Sending a reply updates borrower's Support Chat immediately.`
    };
  }

  if (act === 'app_approve' || act === 'app_reject') {
    const app = (db.applications || []).find((a) => a && a.id === data.id);
    if (!app) return { err: 'Customer application was not found.' };
    if (app.status !== 'pending' && app.status !== 'waiting') {
      return { done: `Application #${app.id} for ${app.name} is already "${app.status}".` };
    }
    const isApprove = act === 'app_approve';
    return {
      isApprove,
      needsReason: !isApprove,
      summary: `${isApprove ? 'Approve Application & Onboard' : 'Decline Application'} (${app.name})`,
      detail: `Email: ${app.email || '-'} | Mobile: ${app.phone} | Amount: ${app.amt ? inr(app.amt) : 'Profile Onboarding'}`
    };
  }

  if (act === 'cust_activate') {
    const m = findM(data.mid) || (db.members || []).find((x) => x && x.phone === data.phone && !x.arch);
    if (!m) return { err: 'Customer account not found.' };
    if (m.activated && m.emailVerified && (!data.email || m.email === data.email)) {
      return { done: `Account for ${m.name} (${m.email || m.phone}) is already activated ✓.` };
    }
    return {
      isApprove: true,
      needsReason: false,
      summary: `Activate Gangaya Digital Khata Account (${m.name})`,
      detail: `Confirming email (${data.email || m.email || '-'}) & activating account #${String(m.id || '').toUpperCase()} for receipts and alerts.`
    };
  }

  return { err: 'Unknown email action type.' };
}

function executeAction(data, db, reason, callerIp) {
  const members = db.members || [];
  const findM = (id) => members.find((m) => m && m.id === id);
  const addNote = (mid, en, te) => {
    db.notifs = db.notifs || [];
    db.notifs.push({ id: uid(), mid, ts: Date.now(), read: false, en, te });
  };
  const act = data.act;
  const actorIp = callerIp || 'email';

  if (act === 'loan_approve' || act === 'loan_reject') {
    const reqObj = (db.reqs || []).find((x) => x.id === data.id);
    if (!reqObj) return { err: 'Loan request not found.' };
    if (reqObj.status !== 'pending' && reqObj.status !== 'waiting') {
      return { done: 'Already processed earlier.' };
    }
    const m = findM(reqObj.mid);
    if (act === 'loan_approve') {
      const a = Number(reqObj.amt || 0);
      const r = Number(reqObj.repay || Math.round(a * 1.2));
      const i = Number(reqObj.inst || Math.max(1, Math.round(r / 20)));
      db.txns = db.txns || [];
      db.txns.push({ id: uid(), mid: reqObj.mid, type: 'loan', amt: a, repay: r, inst: i, d: istDate(), ts: Date.now(), by: 'Admin (Email)', sent: false });
      reqObj.status = 'approved';
      addNote(reqObj.mid, `Your loan of ${inr(a)} has been approved & disbursed.`, `మీ ${inr(a)} రుణం ఆమోదించబడింది & మంజూరైంది.`);
      return {
        done: `Approved & disbursed ${inr(a)} for ${m ? m.name : 'borrower'}. Ledger updated.`,
        customerEmail: m && m.email ? {
          to: m.email,
          badge: 'LOAN APPROVED ✓',
          title: `Loan of ${inr(a)} Approved & Disbursed`,
          subject: `[Gangaya Finance] Loan of ${inr(a)} Disbursed`,
          pairs: [['Borrower', m.name], ['Principal', inr(a)], ['Total Repayable', inr(r)], ['Weekly Installment', inr(i)], ['Status', 'Disbursed ✓']]
        } : null
      };
    }
    reqObj.status = 'rejected';
    reqObj.reason = reason || 'Rejected by Admin via email';
    addNote(reqObj.mid, `Loan request of ${inr(reqObj.amt)} was declined: ${reqObj.reason}`, `మీ ${inr(reqObj.amt)} రుణ అభ్యర్థన తిరస్కరించబడింది: ${reqObj.reason}`);
    return {
      done: `Loan request rejected and borrower notified.`,
      customerEmail: m && m.email ? {
        to: m.email,
        badge: 'LOAN REQUEST UPDATE',
        title: `Loan Request Status Update`,
        subject: `[Gangaya Finance] Loan Request Update`,
        pairs: [['Borrower', m.name], ['Requested Amount', inr(reqObj.amt)], ['Status', 'Declined'], ['Note', reqObj.reason]]
      } : null
    };
  }

  if (act === 'proof_approve' || act === 'proof_reject') {
    const found = findProofOrDepositProof(db, data);
    if (found.kind === 'deposit_proof') {
      const dp = found.dp;
      if (dp.status !== 'pending' && dp.status !== 'waiting') {
        return { done: 'This deposit payment proof was already processed earlier.' };
      }
      const dep = (db.deposits || []).find((d) => d && (d.id === dp.depositId || d.certNo === dp.certNo));
      if (!dep) return { err: 'Deposit account not found.' };
      if (['closed_early', 'closed_matured', 'closed_premature', 'matured_closed'].includes(dep.status)) {
        return { err: 'Deposit account is already closed.' };
      }
      const m = findM(dp.mid);
      const today = istDate();
      const now = Date.now();
      if (act === 'proof_approve') {
        dp.status = 'verified';
        dp.verifiedAt = now;
        dp.updatedAt = now;
        if (dep.type === 'fd') {
          const verifiedAmt = Number(dp.amt || dep.principal || 0);
          const plan = getDepositPlan(dep.planCode, 'fd');
          if (verifiedAmt >= (plan ? plan.minAmt : 1000) && Number(dep.totalDeposited || 0) === 0 && verifiedAmt !== Number(dep.principal || 0)) {
            dep.principal = verifiedAmt;
            const updatedMet = computeDepositMetrics(Object.assign({}, dep, { principal: verifiedAmt, totalDeposited: verifiedAmt, expectedMaturityAmt: 0 }), today);
            dep.expectedMaturityAmt = updatedMet.expectedMaturityAmt;
          }
          dep.totalDeposited = Number(dep.principal || dp.amt || 0);
          dep.paidInstallments = 1;
        } else {
          dep.totalDeposited = Number(dep.totalDeposited || 0) + Number(dp.amt || 0);
          dep.paidInstallments = Number(dep.paidInstallments || 0) + 1;
        }
        dep.certIssued = true;
        dep.certIssuedAt = dep.certIssuedAt || now;
        if (!dep.activatedDate) dep.activatedDate = today;
        const postMet = computeDepositMetrics(dep, today);
        dep.status = postMet.isPremature ? 'active' : 'matured';
        dep.verifiedBy = 'Admin (Email)';
        dep.updatedAt = now;
        addNote(dep.mid, `${dep.type.toUpperCase()} #${dep.certNo} (${inr(dp.amt)}) verified via Email & Official Certificate issued!`, `${dep.type.toUpperCase()} #${dep.certNo} (${inr(dp.amt)}) ఈమెయిల్ ద్వారా నిర్ధారించబడింది & అధికారిక సర్టిఫికెట్ జారీ చేయబడింది!`);
        appendAuditLog(db, { actor: 'Admin (Email)', ip: actorIp, action: 'deposit_proof_verified', targetId: dep.certNo, details: `dp=${dp.id} amt=${dp.amt} via=mail_action` });
        return {
          done: `FD/RD deposit proof verified (${inr(dp.amt)}), certificate #${dep.certNo} activated, and saved to live server ledger.`,
          customerEmail: m && m.email ? {
            member: m,
            targetTab: 'deposits',
            badge: 'DEPOSIT CERTIFICATE ISSUED ✓',
            title: `${dep.type.toUpperCase()} Certificate #${dep.certNo} Verified`,
            subject: `[Gangaya Finance] ${dep.type.toUpperCase()} Certificate #${dep.certNo} Issued (${inr(dp.amt)})`,
            pairs: [['Certificate No', dep.certNo], ['Holder', m.name], ['Amount Verified', inr(dp.amt)], ['Total Deposited', inr(dep.totalDeposited)], ['Maturity Date', dep.maturityDate || '-']],
            ctaLabel: 'Open Deposit & Certificate →',
            ctaUrl: `${BASE_URL}/#vd-fd-${encodeURIComponent(dep.certNo)}`
          } : null
        };
      }
      dp.status = 'rejected';
      dp.rejectedAt = now;
      dp.updatedAt = now;
      dp.reason = reason || 'Rejected by Admin via email';
      const hasOtherPending = (db.depositProofs || []).some((x) => x && x.id !== dp.id && x.depositId === dep.id && x.status === 'pending');
      if (dep.status === 'pending_verify' && !hasOtherPending) {
        dep.status = 'pending_proof';
        dep.certIssued = false;
      }
      dep.updatedAt = now;
      addNote(dep.mid, `${dep.type.toUpperCase()} #${dep.certNo} payment proof rejected: ${dp.reason}`, `${dep.type.toUpperCase()} #${dep.certNo} రుజువు తిరస్కరించబడింది: ${dp.reason}`);
      appendAuditLog(db, { actor: 'Admin (Email)', ip: actorIp, action: 'deposit_proof_rejected', targetId: dep.certNo, details: `dp=${dp.id} amt=${dp.amt} via=mail_action` });
      return { done: `FD/RD deposit proof rejected and customer notified.` };
    }

    const pf = found.pf;
    if (!pf) return { err: 'Payment proof not found.' };
    if (pf.status !== 'pending' && pf.status !== 'waiting') {
      return { done: 'This payment proof was already processed earlier.' };
    }
    const m = findM(pf.mid);
    if (!m) return { err: 'Borrower account not found.' };
    if (act === 'proof_approve') {
      db.txns = Array.isArray(db.txns) ? db.txns : [];
      db.rcpts = Array.isArray(db.rcpts) ? db.rcpts : [];
      db.gatewaySubmissions = Array.isArray(db.gatewaySubmissions) ? db.gatewaySubmissions : [];
      if (pf.gatewayOrderId) {
        const dupOrdRcpt = db.rcpts.find((r) => r && r.gatewayOrderId === pf.gatewayOrderId);
        if (dupOrdRcpt) {
          pf.status = 'verified';
          pf.receiptId = dupOrdRcpt.id;
          pf.updatedAt = Date.now();
          return { done: `Gateway order ${pf.gatewayOrderId} was already credited with Receipt #${dupOrdRcpt.id}.` };
        }
      }
      if (pf.utr && db.txns.some((t) => t && t.type === 'pay' && t.utr === pf.utr)) {
        return { err: `UTR ${pf.utr} has already been credited in the ledger.` };
      }
      const balBefore = computeBorrowerBalancesPaise(db, pf.mid);
      const due = Math.max(0, balBefore.dueRs);
      const amt = Number(pf.amt || 0);
      if (due <= 0) return { err: 'Loan is already fully cleared.' };
      if (amt <= 0 || amt > due) return { err: `Proof amount (${inr(amt)}) exceeds current remaining due (${inr(due)}).` };
      const now = Date.now();
      const tId = uid();
      const d = istDate(now);
      const receiptId = pf.gatewayOrderId
        ? `GF-${d.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
        : rid();
      const sourceLabel = pf.gatewayOrderId ? 'GangayaPay Admin Email Confirm' : 'Admin (Email)';

      db.txns.push({
        id: tId,
        mid: pf.mid,
        type: 'pay',
        amt,
        mode: 'upi',
        utr: pf.utr || '',
        rcpt: receiptId,
        gatewayOrderId: pf.gatewayOrderId || '',
        d,
        ts: now,
        updatedAt: now,
        by: sourceLabel,
        sent: false
      });

      const balAfter = computeBorrowerBalancesPaise(db, pf.mid).dueRs;
      const newRcpt = {
        id: receiptId,
        tid: tId,
        mid: pf.mid,
        amt,
        mode: 'upi',
        utr: pf.utr || '',
        d,
        ts: now,
        updatedAt: now,
        by: sourceLabel,
        bal: balAfter,
        gatewayOrderId: pf.gatewayOrderId || '',
        gatewayApp: pf.gatewayApp || '',
        via: 'email_action'
      };
      db.rcpts.push(newRcpt);

      pf.status = 'verified';
      pf.receiptId = receiptId;
      pf.updatedAt = now;
      pf.ts = Math.max(Number(pf.ts || 0), now);

      if (pf.gatewayOrderId && Array.isArray(db.gatewayOrders)) {
        const gOrd = db.gatewayOrders.find((o) => o && o.orderId === pf.gatewayOrderId);
        if (gOrd) {
          gOrd.status = 'PAID';
          gOrd.receiptId = receiptId;
          gOrd.settledAt = now;
        }
        const existingSub = db.gatewaySubmissions.find((s) => s && s.orderId === pf.gatewayOrderId);
        if (existingSub) {
          existingSub.submissionReceiptNo = receiptId;
          existingSub.status = 'PAID_AND_CREDITED';
          existingSub.ts = now;
        } else {
          db.gatewaySubmissions.unshift({
            id: pf.id,
            orderId: pf.gatewayOrderId,
            submissionReceiptNo: receiptId,
            mid: m.id,
            memberName: m.name,
            phone: m.phone,
            amt,
            utr: pf.utr || '',
            gatewayApp: pf.gatewayApp || 'UPI',
            vpa: gOrd ? gOrd.vpa : '',
            d,
            ts: now,
            status: 'PAID_AND_CREDITED'
          });
          if (db.gatewaySubmissions.length > 100) db.gatewaySubmissions = db.gatewaySubmissions.slice(0, 100);
        }
      }

      addNote(pf.mid, `UPI payment of ${inr(amt)} verified & receipt #${receiptId} issued.`, `${inr(amt)} UPI చెల్లింపు ధృవీకరించబడింది & రసీదు #${receiptId} జారీ అయింది.`);
      appendAuditLog(db, {
        actor: sourceLabel,
        ip: actorIp,
        action: pf.gatewayOrderId ? 'gateway_payment_settled' : 'mail_receipt_issued',
        targetId: receiptId,
        details: `mid=${m.id} amt=${amt} utr=${pf.utr || '-'} via=email_action`
      });
      return {
        done: `Payment proof verified (${inr(amt)}), saved to live ledger & receipt history (#${receiptId}), and shared with ${m.name}.`,
        receipt: newRcpt,
        member: m,
        balAfter
      };
    }
    const nowRej = Date.now();
    pf.status = 'rejected';
    pf.updatedAt = nowRej;
    pf.ts = Math.max(Number(pf.ts || 0), nowRej);
    pf.reason = reason || 'Rejected by Admin via email';
    if (pf.gatewayOrderId && Array.isArray(db.gatewayOrders)) {
      const gOrd = db.gatewayOrders.find((o) => o && o.orderId === pf.gatewayOrderId);
      if (gOrd && gOrd.status !== 'PAID') {
        gOrd.status = 'FAILED';
        gOrd.failureReason = pf.reason;
      }
    }
    addNote(pf.mid, `UPI proof (${inr(pf.amt)}) rejected: ${pf.reason}`, `UPI చెల్లింపు రుజువు తిరస్కరించబడింది: ${pf.reason}`);
    appendAuditLog(db, { actor: 'Admin (Email)', ip: actorIp, action: 'proof_rejected', targetId: pf.id, details: `mid=${m.id} amt=${pf.amt} via=email_action` });
    return {
      done: 'UPI payment proof rejected and borrower notified.',
      customerEmail: m && m.email ? {
        to: m.email,
        member: m,
        badge: 'PAYMENT PROOF RETURNED',
        title: `Payment Proof (${inr(pf.amt)}) Returned`,
        subject: `[Gangaya Finance] Payment Proof Review Notice`,
        pairs: [['Borrower', m.name], ['Amount', inr(pf.amt)], ['UTR', pf.utr || '-'], ['Reason', pf.reason]]
      } : null
    };
  }

  if (act === 'kyc_verify' || act === 'kyc_redo') {
    const k = db.kyc && db.kyc[data.mid];
    const m = findM(data.mid);
    if (!k || !m) return { err: 'KYC submission not found.' };
    if (act === 'kyc_verify') {
      k.status = 'verified';
      k.redo = false;
      k.signRequested = false;
      k.redoReason = '';
      k.locked = true;
      k.verifiedAt = Date.now();
      m.agreement = Object.assign({}, m.agreement || {}, { signed: true, locked: true, verifiedAt: Date.now() });
      addNote(data.mid, 'Your Aadhaar, Signed Thumb Xerox & KYC are verified and permanently locked.', 'మీ ఆధార్, సంతకం మరియు బొటనవేలి ముద్ర జిరాక్స్ ధృవీకరించబడి లాక్ చేయబడ్డాయి.');
      return { done: `KYC & Signed Thumb Xerox verified and permanently locked for ${m.name}.` };
    }
    k.redo = true;
    k.locked = false;
    k.signRequested = true;
    k.redoReason = reason || 'Please re-upload clearer Aadhaar / signed thumb xerox.';
    k.status = 'submitted';
    addNote(data.mid, `Please re-upload your Aadhaar / Signed Thumb Xerox: ${k.redoReason}`, `దయచేసి ఆధార్ / సంతకం జిరాక్స్ మళ్లీ అప్‌లోడ్ చేయండి: ${k.redoReason}`);
    return { done: `Re-upload requested from ${m.name}.` };
  }

  if (act === 'pnote_approve' || act === 'pnote_reject') {
    const pn = (db.pnotes || []).find((x) => x.id === data.id);
    if (!pn) return { err: 'Promissory Note / Agreement not found.' };
    if (act === 'pnote_approve') {
      pn.status = 'approved';
      pn.rejectReason = '';
      pn.reviewedAt = Date.now();
      return { done: `Approved & unlocked printing for ${pn.bName} (${inr(pn.amt)}). Collector can now print PDF.` };
    }
    pn.status = 'rejected';
    pn.rejectReason = reason || 'Please review and correct the highlighted details.';
    pn.reviewedAt = Date.now();
    return { done: `Returned document for ${pn.bName} to Collector with feedback.` };
  }

  if (act === 'bug_resolve') {
    const b = (db.bugs || []).find((x) => x.id === data.id);
    if (!b) return { err: 'Issue ticket not found.' };
    b.status = 'resolved';
    b.reply = reason || b.reply || 'Resolved by Admin.';
    if (b.mid) addNote(b.mid, `Your issue ticket was resolved: ${b.reply}`, `మీ సమస్య పరిష్కరించబడింది: ${b.reply}`);
    return { done: 'Issue report marked Resolved and borrower notified.' };
  }

  if (act === 'device_unlock') {
    if (db.locks) delete db.locks[data.id];
    if (db.blocked) delete db.blocked[data.id];
    return { done: `Device ${data.id} unlocked successfully.` };
  }

  if (act === 'device_block') {
    const fromLock = (db.locks && db.locks[data.id]) || {};
    db.blocked = db.blocked || {};
    db.blocked[data.id] = Object.assign({}, fromLock, {
      ts: Date.now(),
      lockTs: fromLock.ts || undefined,
      reason: reason || 'Blocked by Admin via email',
      blockedBy: 'Admin'
    });
    if (db.locks) delete db.locks[data.id];
    return { done: `Device ${data.id} permanently blocked.` };
  }

  if (act === 'authorize_ip') {
    const newIp = String(data.id || '').trim();
    if (!newIp) return { err: 'Invalid IP address.' };
    db.settings = db.settings || {};
    db.settings.allowedAdminIps = Array.isArray(db.settings.allowedAdminIps) ? db.settings.allowedAdminIps : [];
    if (!db.settings.allowedAdminIps.includes(newIp)) {
      db.settings.allowedAdminIps.push(newIp);
    }
    if (Array.isArray(db.ipRequests)) {
      db.ipRequests.forEach((r) => {
        if (r && r.status === 'pending' && String(r.ip || '').trim() === newIp) {
          r.status = 'approved';
          r.resolvedAt = Date.now();
          r.resolvedBy = 'email_link';
        }
      });
    }
    return { done: `IP ${newIp} is now authorized! Re-open ${BASE_URL}/admin on your phone to sign into Admin.` };
  }

  if (act === 'support_reply') {
    const m = findM(data.mid);
    if (!m) return { err: 'Borrower not found.' };
    const replyText = String(reason || '').trim();
    if (!replyText) return { err: 'Please enter a reply message before submitting.' };
    db.chats = db.chats && typeof db.chats === 'object' ? db.chats : {};
    db.chats[data.mid] = Array.isArray(db.chats[data.mid]) ? db.chats[data.mid] : [];
    db.chats[data.mid].push({ from: 'admin', text: replyText, ts: Date.now() });
    addNote(data.mid, `Admin replied: ${replyText}`, `అడ్మిన్ సమాధానం: ${replyText}`);
    return { done: `Reply sent to ${m.name} in Support Chat and borrower notified.` };
  }

  if (act === 'app_approve' || act === 'app_reject') {
    const app = (db.applications || []).find((a) => a && a.id === data.id);
    if (!app) return { err: 'Customer application not found.' };
    if (app.status !== 'pending' && app.status !== 'waiting') {
      return { done: `Application #${app.id} was already "${app.status}".` };
    }
    if (act === 'app_approve') {
      db.members = Array.isArray(db.members) ? db.members : [];
      let m = db.members.find((x) => x && x.phone === app.phone && !x.arch);
      if (!m) {
        m = {
          id: uid(),
          name: app.name,
          te: app.te || app.name,
          phone: app.phone,
          email: app.email,
          dob: app.dob || '',
          vid: app.vid,
          address: app.address || '',
          occupation: app.occupation || '',
          income: app.income || 0,
          aadhaarLast4: app.aadhaar || '',
          customData: (app.customData && typeof app.customData === 'object') ? app.customData : {},
          appSubmitted: true,
          appUpdatedAt: Date.now(),
          pass: '',
          hasPass: false,
          arch: false
        };
        db.members.push(m);
      } else {
        m.email = app.email || m.email;
        if (app.dob) m.dob = app.dob;
        m.address = app.address || m.address;
        m.occupation = app.occupation || m.occupation;
        m.income = app.income || m.income;
        m.appSubmitted = true;
        m.appUpdatedAt = Date.now();
      }
      app.mid = m.id;
      app.status = 'approved';
      app.updatedAt = Date.now();
      if (Number(app.amt || 0) > 0) {
        const a = Number(app.amt);
        const r = Number(app.repay || Math.round(a * 1.2));
        const i = Number(app.inst || Math.max(1, Math.round(r / (app.weeks || 20))));
        db.txns = db.txns || [];
        db.txns.push({ id: uid(), mid: m.id, type: 'loan', amt: a, repay: r, inst: i, d: istDate(), ts: Date.now(), updatedAt: Date.now(), by: 'Admin (Email App)', sent: false });
      }
      addNote(m.id, `Welcome to Gangaya Finance! Your application #${app.id} is approved.`, `గంగయ్య ఫైనాన్స్‌కు స్వాగతం! మీ దరఖాస్తు #${app.id} ఆమోదించబడింది.`);
      return {
        done: `Approved application #${app.id} and registered ${m.name}${app.amt ? ` with ${inr(app.amt)} loan` : ''}.`,
        customerEmail: app.email ? {
          to: app.email,
          badge: 'APPLICATION APPROVED ✓',
          title: `Congratulations ${app.name}! Application #${app.id} Approved`,
          subject: `[Gangaya Finance] Application #${app.id} Approved!`,
          pairs: [
            ['Application ID', app.id],
            ['Member Name', app.name],
            ['Login Mobile', app.phone],
            ['Approved Loan', app.amt ? inr(app.amt) : 'Borrower Account Activated'],
            ['Next Step', 'Sign in with your mobile number & DOB to create your strong password and open your Digital Khata.']
          ],
          ctaLabel: 'Open Your Digital Khata →',
          ctaUrl: BASE_URL + '/'
        } : null
      };
    }
    app.status = 'rejected';
    app.updatedAt = Date.now();
    app.reason = reason || 'Declined by Admin';
    return {
      done: `Application #${app.id} declined.`,
      customerEmail: app.email ? {
        to: app.email,
        badge: 'APPLICATION UPDATE',
        title: `Gangaya Finance Application #${app.id} Update`,
        subject: `[Gangaya Finance] Application #${app.id} Status`,
        pairs: [['Application ID', app.id], ['Applicant', app.name], ['Status', 'Declined'], ['Reason', app.reason]]
      } : null
    };
  }

  if (act === 'cust_activate') {
    const m = findM(data.mid) || (db.members || []).find((x) => x && x.phone === data.phone && !x.arch);
    if (!m) return { err: 'Customer account not found.' };
    if (m.activated && m.emailVerified && (!data.email || m.email === data.email)) {
      return { done: `Account for ${m.name} (${m.email || m.phone}) is already activated ✓.` };
    }
    m.activated = true;
    m.emailVerified = true;
    m.activatedAt = Date.now();
    if (data.email && !m.email) m.email = data.email;
    addNote(m.id, 'Your account & email address have been activated ✓.', 'మీ ఖాతా & ఈమెయిల్ విజయవంతంగా యాక్టివేట్ చేయబడ్డాయి ✓.');
    return { done: `Account activated for ${m.name} (${m.email || m.phone})! You can now log in or set a strong password.` };
  }

  return { err: 'Unknown action' };
}

function readTokenAndReason(req) {
  let token = (req.query && req.query.token) || '';
  let reason = '';
  let reissue = '';
  const body = req.body;
  if (typeof body === 'string') {
    if (body.trim().startsWith('{')) {
      try {
        const j = JSON.parse(body);
        token = token || j.token || '';
        reason = j.reason || '';
        reissue = j.reissue || '';
      } catch (e) {}
    } else {
      const sp = new URLSearchParams(body);
      token = token || sp.get('token') || '';
      reason = sp.get('reason') || '';
      reissue = sp.get('reissue') || '';
    }
  } else if (body && typeof body === 'object') {
    token = token || body.token || '';
    reason = body.reason || '';
    reissue = body.reissue || '';
  }
  return {
    token: String(token || '').trim(),
    reason: String(reason || '').trim().slice(0, 240),
    reissue: String(reissue || '').trim()
  };
}

function buildExpiredActionGuidance(data, token) {
  const act = (data && data.act) || '';
  if (act === 'cust_activate') {
    return {
      title: 'Activation Link Expired',
      desc: 'This account activation link has expired. Tap below to send a fresh activation link to your registered email address.',
      formHtml: `
        <form method="POST" action="${BASE_URL}/api/mail-action">
          <input type="hidden" name="token" value="${esc(token)}">
          <input type="hidden" name="reissue" value="1">
          <div class="row">
            <button type="submit" class="btn-red">Send Fresh Activation Link to Email →</button>
            <a class="btn btn-ghost" href="${BASE_URL}/">Open Portal</a>
          </div>
        </form>`
    };
  }
  if (act === 'authorize_ip') {
    return {
      title: 'IP Approval Link Expired',
      desc: 'This Admin IP authorization link has expired. Open the Admin Portal on your device and tap "Send IP Approval Link to Owner Email" to receive a new link.',
      formHtml: `<div class="row"><a class="btn btn-red" href="${BASE_URL}/admin">Open Admin Security Screen →</a></div>`
    };
  }
  return {
    title: 'Email Action Link Expired',
    desc: 'This one-time Admin approval link exceeded its 14-day validity window. Sign in to the Admin Portal (/admin) to review pending requests live.',
    formHtml: `<div class="row"><a class="btn btn-red" href="${BASE_URL}/admin">Review Live Queue in Admin Portal →</a></div>`
  };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', `default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; form-action 'self' ${BASE_URL}; base-uri 'self'; frame-ancestors 'none'`);
  const { token, reason, reissue } = readTokenAndReason(req);
  const check = verifyActionToken(token);
  if (!check.ok) {
    if (req.method === 'POST' && reissue === '1' && check.expired && check.data && check.data.act === 'cust_activate') {
      const callerIp = String((req.headers && (req.headers['x-real-ip'] || req.headers['x-forwarded-for'])) || 'unknown').split(',')[0].trim();
      const rl = await checkRateLimitAsync(`act_reissue:${callerIp}`, 5, 10 * 60 * 1000);
      if (!rl.allowed) {
        return res.status(429).send(renderActionPage({ badge: 'RATE LIMITED', badgeTone: 'warn', title: 'Too Many Requests', desc: `Please wait ${rl.retryAfterSec}s before requesting another activation link.` }));
      }
      const db = await loadDb();
      const m = (db.members || []).find((x) => x && !x.arch && (x.id === check.data.mid || (check.data.phone && x.phone === check.data.phone)));
      if (!m || m.blocked || (db.blockedPhones && db.blockedPhones[m.phone]) || !m.email) {
        return res.status(403).send(renderActionPage({ badge: 'UNAVAILABLE', badgeTone: 'bad', title: 'Account Unavailable', desc: 'Unable to issue activation link for this account. Contact Gangaya Finance Admin.' }));
      }
      if (m.activated && m.emailVerified) {
        return res.status(200).send(renderActionPage({ badge: 'ALREADY ACTIVATED ✓', badgeTone: 'ok', title: 'Account Already Activated ✓', desc: 'Your Gangaya Finance account is already active. You can sign in directly.', resultOk: true }));
      }
      const freshTok = signActionToken({ act: 'cust_activate', mid: m.id, phone: m.phone, email: m.email }, 7 * 86400 * 1000);
      const sent = await sendAccountActivationEmail(m, freshTok, db).catch(() => ({ ok: false }));
      await saveDb(db);
      return res.status(200).send(renderActionPage({
        badge: sent && sent.ok ? 'FRESH LINK SENT ✓' : 'DELIVERY ISSUE',
        badgeTone: sent && sent.ok ? 'ok' : 'warn',
        title: sent && sent.ok ? 'Fresh Activation Link Sent ✓' : 'Could Not Email Activation Link',
        desc: sent && sent.ok
          ? 'A brand-new 7-day activation link has been emailed to your registered inbox. Please check Inbox or Spam.'
          : 'Temporary mail delivery issue. Please try again shortly or sign in to request an activation link from your Profile tab.'
      }));
    }
    if (check.expired && check.data) {
      const guidance = buildExpiredActionGuidance(check.data, token);
      return res.status(410).send(renderActionPage({
        badge: 'LINK EXPIRED',
        badgeTone: 'warn',
        title: guidance.title,
        desc: guidance.desc,
        formHtml: guidance.formHtml
      }));
    }
    return res.status(400).send(renderActionPage({
      badge: 'INVALID OR EXPIRED LINK',
      badgeTone: 'bad',
      title: 'Unable to Verify Email Action Link',
      desc: check.error,
      resultOk: true
    }));
  }

  const db = await loadDb();
  const nonce = String((check.data && check.data.nonce) || '').trim();
  const usedNonces = Array.isArray(db.usedActionNonces) ? db.usedActionNonces : [];
  const isReplay = Boolean(nonce && usedNonces.some((n) => n && n.nonce === nonce));

  if (req.method === 'GET') {
    const preview = describeAction(check.data, db);
    const previewHtml = buildRecordPreviewHtml(check.data, db);
    if (isReplay) {
      return res.status(200).send(renderActionPage({ badge: 'ALREADY EXECUTED ✓', badgeTone: 'ok', title: 'Action Already Completed ✓', desc: 'This one-time email action link was already used and recorded.', previewHtml, resultOk: true }));
    }
    if (preview.err) {
      return res.status(404).send(renderActionPage({ badge: 'NOT FOUND', badgeTone: 'bad', title: 'Record Not Found', desc: preview.err, resultOk: true }));
    }
    if (preview.done) {
      return res.status(200).send(renderActionPage({ badge: 'ALREADY COMPLETED', badgeTone: 'ok', title: 'Action Already Completed ✓', desc: preview.done, previewHtml, resultOk: true }));
    }
    const formHtml = `
      <div class="box"><b>Action Details:</b><br>${esc(preview.detail)}</div>
      <form method="POST" action="${BASE_URL}/api/mail-action">
        <input type="hidden" name="token" value="${esc(token)}">
        ${preview.needsReason ? `
          <label for="rsn">${esc(preview.reasonLabel || 'Optional Reason / Note for Record')}</label>
          <input id="rsn" type="text" name="reason" maxlength="200" placeholder="Enter reason or note (optional)">
        ` : ''}
        <div class="row">
          <button type="submit" class="${preview.isApprove ? 'btn-ok' : 'btn-bad'}">CONFIRM &amp; EXECUTE NOW ✓</button>
          <a class="btn btn-ghost" href="${BASE_URL}/admin">Open Portal Instead</a>
        </div>
      </form>`;
    return res.status(200).send(renderActionPage({
      badge: preview.isApprove ? 'CONFIRM APPROVAL' : 'CONFIRM ACTION',
      badgeTone: preview.isApprove ? 'ok' : 'warn',
      title: preview.summary,
      desc: 'Review the details & uploaded proof below and tap Confirm to apply this change live on the Gangaya Finance cloud database.',
      previewHtml,
      formHtml
    }));
  }

  if (req.method === 'POST') {
    const callerIp = clientIpOf(req) || 'email';
    const previewHtml = buildRecordPreviewHtml(check.data, db);
    if (isReplay) {
      return res.status(409).send(renderActionPage({ badge: 'LINK ALREADY USED', badgeTone: 'warn', title: 'One-Time Action Link Already Executed', desc: 'This signed action link has already been executed once and cannot be replayed.', previewHtml, resultOk: true }));
    }
    const outcome = executeAction(check.data, db, reason, callerIp);
    if (outcome.err) {
      return res.status(400).send(renderActionPage({ badge: 'CANNOT EXECUTE', badgeTone: 'bad', title: 'Action Could Not Be Completed', desc: outcome.err, previewHtml, resultOk: true }));
    }
    if (nonce) {
      db.usedActionNonces = usedNonces.concat([{ nonce, ts: Date.now() }]).slice(-250);
    }
    const saveRes = await saveDb(db);
    if (process.env.VERCEL && !saveRes.cloud) {
      return res.status(503).send(renderActionPage({
        badge: 'CLOUD SYNC FAILED',
        badgeTone: 'bad',
        title: 'Temporary Cloud Sync Error',
        desc: 'Could not persist this action to the cloud ledger. Please retry in a moment.',
        previewHtml
      }));
    }
    let emailDispatched = false;
    if (outcome.receipt && outcome.member && outcome.member.email) {
      await sendReceiptEmail(outcome.member, outcome.receipt, outcome.balAfter, db).catch(() => {});
      emailDispatched = true;
    } else if (outcome.customerEmail && outcome.customerEmail.to) {
      await sendCustomerEmail(outcome.customerEmail.to, outcome.customerEmail, db).catch(() => {});
      emailDispatched = true;
    }
    if (emailDispatched) {
      await saveDb(db).catch(() => {});
    }
    const updatedPreviewHtml = buildRecordPreviewHtml(check.data, db);
    return res.status(200).send(renderActionPage({
      badge: 'EXECUTED LIVE ✓',
      badgeTone: 'ok',
      title: 'Completed on Live Cloud Ledger ✓',
      desc: outcome.done,
      previewHtml: updatedPreviewHtml,
      resultOk: true
    }));
  }

  return res.status(405).send(renderActionPage({ badge: 'METHOD NOT ALLOWED', badgeTone: 'bad', title: 'Method Not Allowed', desc: 'Use GET or POST.' }));
};
