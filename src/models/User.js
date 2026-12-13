const mongoose = require('mongoose');
const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['player', 'admin'], default: 'player' },
  demoBalance: { type: Number, default: 10000, min: 0 },
  // walletBalance is the total displayed wallet balance. Cash and promotional bonus
  // are tracked separately so promotional credit cannot be withdrawn as cash.
  walletBalance: { type: Number, default: 0, min: 0 },
  cashBalance: { type: Number, default: 0, min: 0 },
  bonusBalance: { type: Number, default: 0, min: 0 },
  createdAt: { type: Date, default: Date.now }
});
module.exports = mongoose.model('User', userSchema);
