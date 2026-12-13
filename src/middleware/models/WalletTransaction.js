const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['deposit', 'deposit_bonus', 'withdrawal'], required: true },
  provider: { type: String, default: 'optimapay' },
  reference: { type: String, required: true, unique: true },
  checkoutRequestId: { type: String, sparse: true, unique: true },
  providerTransactionId: String,
  mpesaReceipt: String,
  phone: { type: String, required: true },
  amount: { type: Number, required: true, min: 0.01 },
  bonusAmount: { type: Number, default: 0, min: 0 },
  creditedTotal: { type: Number, default: 0, min: 0 },
  bonusPercent: { type: Number, default: 0, min: 0 },
  sourceReference: { type: String, index: true },
  amountSent: Number,
  fee: Number,
  status: { type: String, enum: ['initiating', 'pending', 'processing', 'completed', 'failed', 'reconciliation_required'], default: 'initiating', index: true },
  providerMessage: String,
  creditedAt: Date,
  debitedAt: Date,
  settledAt: Date,
  rawProviderResponse: mongoose.Schema.Types.Mixed
}, { timestamps: true });
schema.index({ userId: 1, createdAt: -1 });
module.exports = mongoose.model('WalletTransaction', schema);
