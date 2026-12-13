const mongoose = require('mongoose');
const roundSchema = new mongoose.Schema({
  roundId: { type: String, unique: true, required: true },
  status: { type: String, enum: ['betting', 'running', 'crashed'], default: 'betting' },
  crashPoint: { type: Number, required: true },
  serverSeedHash: { type: String, required: true },
  serverSeed: { type: String, required: true },
  startedAt: Date,
  crashedAt: Date,
  createdAt: { type: Date, default: Date.now }
});
module.exports = mongoose.model('GameRound', roundSchema);
