const mongoose = require('mongoose');
const betSchema = new mongoose.Schema({
  roundId: { type: String, required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  slot: { type: Number, enum: [1, 2], required: true },
  stake: { type: Number, required: true, min: 1 },
  autoCashout: { type: Number, default: null },
  status: { type: String, enum: ['active', 'cashed_out', 'lost'], default: 'active' },
  cashoutMultiplier: Number,
  payout: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  settledAt: Date
});
betSchema.index({ roundId: 1, userId: 1, slot: 1 }, { unique: true });
module.exports = mongoose.model('Bet', betSchema);
