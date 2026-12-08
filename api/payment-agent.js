// Automated Payment Verification & Borrower Account Credit Agent Endpoint
const { loadDb, saveDb } = require('../lib/store');
const { parseJsonBody, setApiHeaders } = require('../lib/security');
const { isAdminOnlySession, isAuthorizedCron } = require('../lib/session');
const { sendReceiptEmail } = require('../lib/mailer');
const { runPaymentVerificationAgent, memberBalance } = require('../lib/paymentAgent');
const { captureException } = require('../lib/monitor');
const paymentGatewayHandler = require('../lib/paymentGatewayHandler');

module.exports = async (req, res) => {
  if (req && req.query && req.query.subroute === 'payment-gateway') {
    return paymentGatewayHandler(req, res);
  }
  setApiHeaders(res, 'GET, POST, OPTIONS', req);

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const parsed = parseJsonBody(req);
    const body = parsed.ok ? parsed.body : {};
    const db = await loadDb();
    const isCron = isAuthorizedCron(req);
    const isAdmin = isAdminOnlySession(req, body, db);

    if (!isAdmin && !isCron) {
      return res.status(403).json({ ok: false, error: 'Unauthorized: Admin credentials or Cron trigger required' });
    }
    const dryRun = Boolean(req.method === 'GET' || body.dryRun);
    if (dryRun) {
      const copy = JSON.parse(JSON.stringify(db));
      const preview = runPaymentVerificationAgent(copy, { autoApprovePending: body.autoApprovePending !== false, actor: 'Preview Agent' });
      return res.status(200).json({
        ok: true,
        dryRun: true,
        verifiedCount: preview.verifiedCount,
        reconciledCount: preview.reconciledCount,
        flaggedCount: preview.flaggedCount,
        totalCredited: preview.totalCredited,
        flagged: preview.flagged
      });
    }

    const actor = isAdmin ? 'Admin Payment Agent' : 'Scheduled Payment Agent';
    const result = runPaymentVerificationAgent(db, { autoApprovePending: body.autoApprovePending !== false, actor });

    let receiptsEmailed = 0;
    for (const item of result.creditedReceipts) {
      if (item && item.member && item.member.email) {
        const remDue = memberBalance(db, item.member.id);
        const er = await sendReceiptEmail(item.member, item.receipt, remDue, db).catch(() => ({ ok: false }));
        if (er && er.ok) receiptsEmailed++;
      }
    }

    await saveDb(db);
    return res.status(200).json({
      ok: true,
      verifiedCount: result.verifiedCount,
      reconciledCount: result.reconciledCount,
      flaggedCount: result.flaggedCount,
      totalCredited: result.totalCredited,
      receiptsEmailed,
      flagged: result.flagged,
      receipts: result.creditedReceipts.map((c) => ({
        receiptId: c.receipt.id,
        memberName: c.member.name,
        amt: c.receipt.amt,
        utr: c.receipt.utr,
        reason: c.reason
      })),
      runLog: result.runLog
    });
  } catch (err) {
    captureException(err, { endpoint: '/api/payment-agent' });
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
};
