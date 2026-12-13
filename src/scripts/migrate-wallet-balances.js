require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

(async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  await mongoose.connect(process.env.MONGODB_URI);
  // Existing walletBalance values pre-date the cash/bonus split and are treated as cash.
  const result = await User.updateMany({}, [{ $set: {
    cashBalance: { $ifNull: ['$cashBalance', { $ifNull: ['$walletBalance', 0] }] },
    bonusBalance: { $ifNull: ['$bonusBalance', 0] },
    walletBalance: { $ifNull: ['$walletBalance', 0] }
  } }]);
  console.log(`Wallet migration complete. Matched ${result.matchedCount}; modified ${result.modifiedCount}.`);
  await mongoose.disconnect();
})().catch(async error => {
  console.error('Wallet migration failed:', error.message);
  try { await mongoose.disconnect(); } catch {}
  process.exitCode = 1;
});
