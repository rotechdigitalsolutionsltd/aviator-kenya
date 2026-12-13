const router = require('express').Router();
const crypto = require('crypto');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const optimapay = require('../services/optimapay');

const normalizePhone = value => {
  let p = String(value || '').replace(/[\s+()-]/g, '');
  if (p.startsWith('0')) p = '254' + p.slice(1);
  if (p.startsWith('7') || p.startsWith('1')) p = '254' + p;
  if (!/^254[17]\d{8}$/.test(p)) throw new Error('Enter a valid Kenyan M-Pesa number, e.g. 2547XXXXXXXX.');
  return p;
};
const ref = prefix => `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
const getDepositBonusPercent = () => {
  if (String(process.env.DEPOSIT_BONUS_ENABLED ?? 'true').toLowerCase() === 'false') return 0;
  const configured = Number(process.env.DEPOSIT_BONUS_PERCENT || 50);
  return Number.isFinite(configured) ? Math.max(0, Math.min(100, configured)) : 50;
};

// Authenticated wallet summary and transaction history.
router.get('/wallet', auth, async (req, res) => {
  const transactions = await WalletTransaction.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(30).lean();
  res.json({ balance: req.user.walletBalance || 0, cashBalance: req.user.cashBalance || 0, bonusBalance: req.user.bonusBalance || 0, currency: 'KES', depositBonusPercent: getDepositBonusPercent(), transactions });
});

// Start M-Pesa STK push. Credit is applied only after provider status verification.
router.post('/deposit', auth, async (req, res) => {
  let phone;
  try { phone = normalizePhone(req.body.phone); } catch (e) { return res.status(400).json({ error: e.message }); }
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount < 1 || amount > Number(process.env.MAX_DEPOSIT_KES || 100000)) return res.status(400).json({ error: 'Deposit amount is outside the allowed limits.' });
  const reference = ref('AKD');
  let tx = await WalletTransaction.create({ userId: req.user.id, type: 'deposit', reference, phone, amount, status: 'initiating' });
  try {
    const result = await optimapay.deposit({ phone, amount, reference });
    if (!result.success) {
      tx.status = 'failed'; tx.providerMessage = result.message || 'Deposit request rejected'; tx.rawProviderResponse = result; await tx.save();
      return res.status(502).json({ error: tx.providerMessage, reference });
    }
    tx.rawProviderResponse = result;
    tx.providerTransactionId = result.transaction_id;
    tx.checkoutRequestId = result.checkout_request_id || undefined;
    tx.status = 'pending';
    tx.providerMessage = result.message;
    await tx.save();
    if (result.status === 'completed') {
      const credited = Number(result.amount_added ?? result.amount);
      if (credited !== amount) {
        tx.status = 'reconciliation_required';
        tx.providerMessage = 'Immediate provider response amount did not match the requested deposit.';
        await tx.save();
      } else {
        await settleDeposit(tx, { status: 'completed', amount, phone, transaction_code: result.transaction_id, raw: result });
      }
    }
    tx = await WalletTransaction.findById(tx._id);
    return res.json({ success: true, status: tx.status, reference, depositAmount: tx.amount, bonusAmount: tx.bonusAmount || 0, creditedTotal: tx.creditedTotal || 0, bonusPercent: getDepositBonusPercent(), checkoutRequestId: tx.checkoutRequestId || null, message: result.message || 'Complete the M-Pesa prompt on your phone.' });
  } catch (e) {
    tx.status = 'reconciliation_required'; tx.providerMessage = e.message; await tx.save();
    return res.status(502).json({ error: 'Could not confirm the deposit request. Check transaction status before retrying.', reference });
  }
});

// User-initiated status check for a pending STK deposit.
router.get('/deposit/:reference/status', auth, async (req, res) => {
  const tx = await WalletTransaction.findOne({ reference: req.params.reference, userId: req.user.id, type: 'deposit' });
  if (!tx) return res.status(404).json({ error: 'Deposit not found.' });
  if (!tx.checkoutRequestId || ['completed', 'failed'].includes(tx.status)) return res.json({ status: tx.status, reference: tx.reference });
  try {
    const result = await optimapay.status(tx.checkoutRequestId);
    if (result.success && ['completed', 'failed'].includes(result.status)) await settleDeposit(tx, result);
    const latest = await WalletTransaction.findById(tx._id);
    res.json({ status: latest.status, reference: latest.reference, message: latest.providerMessage });
  } catch { res.status(202).json({ status: tx.status, reference: tx.reference, message: 'Payment status is still being checked.' }); }
});

function roundKes(value) { return Math.round((Number(value) + Number.EPSILON) * 100) / 100; }

async function creditDepositAndBonus(fresh, session, providerResult) {
  const bonusPercent = getDepositBonusPercent();
  const bonusAmount = roundKes(fresh.amount * bonusPercent / 100);
  const creditedTotal = roundKes(fresh.amount + bonusAmount);
  const increments = { walletBalance: creditedTotal, cashBalance: fresh.amount };
  if (bonusAmount > 0) increments.bonusBalance = bonusAmount;
  await User.updateOne({ _id: fresh.userId }, { $inc: increments }, { session });

  fresh.bonusPercent = bonusPercent;
  fresh.bonusAmount = bonusAmount;
  fresh.creditedTotal = creditedTotal;
  fresh.status = 'completed';
  fresh.creditedAt = new Date();
  fresh.settledAt = new Date();
  fresh.providerTransactionId = providerResult.transaction_code || providerResult.transaction_id || fresh.providerTransactionId;
  fresh.rawProviderResponse = providerResult.raw || providerResult;
  fresh.providerMessage = bonusAmount > 0
    ? `Deposit confirmed. KES ${bonusAmount.toFixed(2)} ${bonusPercent}% bonus credited.`
    : 'Deposit confirmed.';
  await fresh.save({ session });

  // A separate immutable ledger row makes the promotional credit auditable.
  // The unique reference and the parent-deposit status guard prevent duplicate bonuses.
  if (bonusAmount > 0) {
    await WalletTransaction.create([{
      userId: fresh.userId,
      type: 'deposit_bonus',
      reference: `${fresh.reference}_BONUS`,
      sourceReference: fresh.reference,
      phone: fresh.phone,
      amount: bonusAmount,
      bonusPercent,
      creditedTotal: bonusAmount,
      status: 'completed',
      creditedAt: new Date(),
      settledAt: new Date(),
      providerMessage: `Automatic ${bonusPercent}% deposit bonus for ${fresh.reference}.`
    }], { session });
  }
}

async function settleDeposit(tx, providerResult) {
  const session = await mongoose.startSession();
  try { await session.withTransaction(async () => {
    const fresh = await WalletTransaction.findOne({ _id: tx._id, type: 'deposit', status: { $nin: ['completed', 'failed'] } }).session(session);
    if (!fresh) return;
    let normalizedProviderPhone;
    try { normalizedProviderPhone = normalizePhone(providerResult.phone); } catch {
      fresh.status = 'reconciliation_required';
      fresh.providerMessage = 'Provider status did not include a valid payer phone; manual reconciliation required.';
      fresh.rawProviderResponse = providerResult;
      await fresh.save({ session });
      return;
    }
    const matches = Number(providerResult.amount) === Number(fresh.amount) && normalizedProviderPhone === fresh.phone;
    if (!matches) {
      fresh.status = 'reconciliation_required';
      fresh.providerMessage = 'Provider status details did not match stored amount/phone.';
      fresh.rawProviderResponse = providerResult;
      await fresh.save({ session });
      return;
    }
    if (providerResult.status === 'completed') {
      await creditDepositAndBonus(fresh, session, providerResult);
    } else {
      fresh.status = 'failed'; fresh.settledAt = new Date();
      fresh.rawProviderResponse = providerResult;
      fresh.providerMessage = `OptimaPay status: ${providerResult.status}`;
      await fresh.save({ session });
    }
  }); } finally { await session.endSession(); }
}

// Withdrawals reserve the wallet amount before sending the payout request.
router.post('/withdraw', auth, async (req, res) => {
  let phone;
  try { phone = normalizePhone(req.body.phone); } catch (e) { return res.status(400).json({ error: e.message }); }
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount < 25 || amount > Number(process.env.MAX_WITHDRAWAL_KES || 100000)) return res.status(400).json({ error: 'Withdrawal minimum is KES 25 and the amount must be within your configured limit.' });
  const reference = ref('AKW');
  const session = await mongoose.startSession();
  let tx;
  try { await session.withTransaction(async () => {
    const user = await User.findOneAndUpdate({ _id: req.user.id, cashBalance: { $gte: amount } }, { $inc: { walletBalance: -amount, cashBalance: -amount } }, { new: true, session });
    if (!user) throw new Error('Insufficient available wallet balance.');
    [tx] = await WalletTransaction.create([{ userId: req.user.id, type: 'withdrawal', reference, phone, amount, status: 'processing', debitedAt: new Date() }], { session });
  }); } catch (e) { await session.endSession(); return res.status(400).json({ error: e.message }); }
  await session.endSession();
  try {
    const result = await optimapay.payout({ phone, amount, reference });
    tx.rawProviderResponse = result; tx.providerTransactionId = result.transaction_id; tx.amountSent = result.amount_sent; tx.fee = result.fee_deducted;
    if (!result.success) {
      await refundWithdrawal(tx, result.message || 'Payout rejected');
      return res.status(502).json({ error: result.message || 'Payout was rejected.', reference });
    }
    // Provider documentation describes a later callback; do not mark paid from request acceptance alone.
    tx.status = 'processing'; tx.providerMessage = result.message || 'Payout accepted; awaiting provider callback.'; await tx.save();
    res.json({ success: true, status: tx.status, reference, amount, amountSent: result.amount_sent ?? null, fee: result.fee_deducted ?? null, message: tx.providerMessage });
  } catch (e) {
    tx.status = 'reconciliation_required'; tx.providerMessage = 'Payout request outcome uncertain: ' + e.message; await tx.save();
    res.status(202).json({ success: false, status: tx.status, reference, message: 'Payout outcome is being reconciled. Do not submit another withdrawal yet.' });
  }
});

async function refundWithdrawal(tx, reason) {
  const session = await mongoose.startSession();
  try { await session.withTransaction(async () => {
    const fresh = await WalletTransaction.findOne({ _id: tx._id, status: { $in: ['processing', 'reconciliation_required'] } }).session(session);
    if (!fresh) return;
    await User.updateOne({ _id: fresh.userId }, { $inc: { walletBalance: fresh.amount, cashBalance: fresh.amount } }, { session });
    fresh.status = 'failed'; fresh.providerMessage = reason; fresh.settledAt = new Date(); await fresh.save({ session });
  }); } finally { await session.endSession(); }
}

// Configure this full callback URL in OptimaPay. Token protects the endpoint because
// the published docs do not describe a signed webhook header or signature algorithm.
router.post('/webhook/optimapay/:token', async (req, res) => {
  const configured = process.env.OPTIMAPAY_WEBHOOK_TOKEN;
  const supplied = Buffer.from(String(req.params.token));
  const expected = Buffer.from(String(configured || 'missing-token'));
  if (!configured || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return res.sendStatus(401);
  const body = req.body || {};
  const tx = await WalletTransaction.findOne({ reference: String(body.reference || '') });
  if (!tx) return res.sendStatus(404);
  if (tx.type === 'deposit') {
    if (!tx.checkoutRequestId) return res.sendStatus(202);
    try {
      const status = await optimapay.status(tx.checkoutRequestId);
      if (status.success && ['completed', 'failed'].includes(status.status)) await settleDeposit(tx, status);
      return res.json({ acknowledged: true });
    } catch { return res.sendStatus(202); }
  }
  // Payout callback has no documented signature or dedicated status endpoint. Hold funds
  // in reconciliation until a trusted provider verification is available; never trust callback alone.
  tx.status = 'reconciliation_required'; tx.providerMessage = 'Payout callback received; manual/provider-side verification required.';
  tx.rawProviderResponse = body; tx.mpesaReceipt = body.mpesa_receipt; await tx.save();
  return res.json({ acknowledged: true, status: tx.status });
});

module.exports = router;
