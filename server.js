require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');
const User = require('./models/User');
const Bet = require('./models/Bet');
const GameRound = require('./models/GameRound');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const paymentRoutes = require('./routes/payments');
const jwt = require('jsonwebtoken');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.CLIENT_ORIGIN || 'http://localhost:3000' } });
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:3000' }));
app.use(express.json({ limit: '20kb' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 40 }), authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/payments', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }), paymentRoutes);
app.use(express.static('public'));
app.get('/api/health', (req, res) => res.json({ ok: true, gameMode: 'DEMO_ONLY', payments: 'OPTIMAPAY_CONFIGURABLE', database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' }));
app.get('/api/history', async (req, res) => {
  const rows = await GameRound.find({ status: 'crashed' }).sort({ createdAt: -1 }).limit(15).select('roundId crashPoint serverSeedHash serverSeed createdAt');
  res.json(rows.map(r => ({ roundId: r.roundId, multiplier: r.crashPoint, serverSeedHash: r.serverSeedHash, serverSeed: r.serverSeed, createdAt: r.createdAt })));
});

let current = null;
let roundTimer = null;
let tickTimer = null;
let phase = 'connecting';
let multiplier = 1;
const bettingMs = Number(process.env.BETTING_WINDOW_MS || 10000);
const gapMs = Number(process.env.ROUND_GAP_MS || 5000);
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
function generateCrash(seed) {
  // Demo-only crash distribution. Production gaming requires independent certification and regulator approval.
  const n = crypto.createHmac('sha256', seed).update('aviator-kenya-demo').digest().readUInt32BE(0);
  const unit = (n + 1) / 4294967297;
  return Math.max(1, Math.floor((0.99 / (1 - unit)) * 100) / 100);
}
function snapshot() {
  return { phase, roundId: current?.roundId || null, multiplier: Number(multiplier.toFixed(2)), bettingClosesIn: phase === 'betting' ? Math.max(0, Math.ceil((current.betCloseAt - Date.now()) / 1000)) : 0, serverSeedHash: current?.serverSeedHash || null };
}
async function newRound() {
  clearInterval(tickTimer); clearTimeout(roundTimer);
  const serverSeed = crypto.randomBytes(32).toString('hex');
  const roundId = `AK-${Date.now().toString(36).toUpperCase()}`;
  const crashPoint = generateCrash(serverSeed);
  current = { roundId, serverSeed, serverSeedHash: hash(serverSeed), crashPoint, betCloseAt: Date.now() + bettingMs, startedAt: null };
  phase = 'betting'; multiplier = 1;
  await GameRound.create({ ...current, status: 'betting' });
  io.emit('round:update', snapshot());
  roundTimer = setTimeout(startFlight, bettingMs);
}
async function startFlight() {
  if (!current) return;
  phase = 'running'; current.startedAt = Date.now();
  await GameRound.updateOne({ roundId: current.roundId }, { status: 'running', startedAt: new Date() });
  io.emit('round:update', snapshot());
  tickTimer = setInterval(async () => {
    const elapsed = (Date.now() - current.startedAt) / 1000;
    multiplier = Math.max(1, Math.exp(elapsed * 0.105));
    // Server validates all auto cash-outs; clients cannot set the multiplier.
    await autoCashoutBets();
    if (multiplier >= current.crashPoint) return crashRound();
    io.emit('round:tick', { ...snapshot(), multiplier: Number(multiplier.toFixed(2)) });
  }, 100);
}
async function autoCashoutBets() {
  const due = await Bet.find({ roundId: current.roundId, status: 'active', autoCashout: { $ne: null, $lte: multiplier } });
  for (const bet of due) await settleBet(bet, bet.autoCashout);
}
async function settleBet(bet, at) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const fresh = await Bet.findOne({ _id: bet._id, status: 'active' }).session(session);
      if (!fresh) return;
      const payout = Math.floor(fresh.stake * at * 100) / 100;
      fresh.status = 'cashed_out'; fresh.cashoutMultiplier = Number(at.toFixed(2)); fresh.payout = payout; fresh.settledAt = new Date();
      await fresh.save({ session });
      await User.updateOne({ _id: fresh.userId }, { $inc: { demoBalance: payout } }, { session });
      io.to(String(fresh.userId)).emit('bet:update', { slot: fresh.slot, status: 'cashed_out', multiplier: fresh.cashoutMultiplier, payout });
    });
  } finally { await session.endSession(); }
  const updatedUser = await User.findById(bet.userId).select('demoBalance');
  if (updatedUser) io.to(String(bet.userId)).emit('wallet:balance', { demoBalance: updatedUser.demoBalance });
}
async function crashRound() {
  if (phase !== 'running') return;
  clearInterval(tickTimer); phase = 'crashed'; multiplier = current.crashPoint;
  await Bet.updateMany({ roundId: current.roundId, status: 'active' }, { status: 'lost', settledAt: new Date() });
  await GameRound.updateOne({ roundId: current.roundId }, { status: 'crashed', crashedAt: new Date() });
  io.emit('round:crash', { ...snapshot(), multiplier: current.crashPoint, serverSeed: current.serverSeed, serverSeedHash: current.serverSeedHash });
  io.emit('round:update', snapshot());
  roundTimer = setTimeout(newRound, gapMs);
}
// Public spectator connections do not require an account. Authentication is only
// used to enable account-specific betting and wallet events.
io.on('connection', socket => {
  const token = socket.handshake.auth?.token;
  if (token) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = payload.sub;
      socket.join(String(socket.userId));
    } catch {
      // Keep the socket connected as a spectator if the saved token has expired.
      socket.userId = null;
    }
  }
  socket.emit('round:update', snapshot());
  socket.on('bet:place', async (data, cb = () => {}) => {
    try {
      if (!socket.userId) throw new Error('Create an account or sign in to place demo bets.');
      if (phase !== 'betting') throw new Error('Bets are closed for this round.');
      const slot = Number(data?.slot), stake = Number(data?.stake), auto = data?.autoCashout == null || data.autoCashout === '' ? null : Number(data.autoCashout);
      if (![1, 2].includes(slot) || !Number.isInteger(stake) || stake < 10 || stake > 5000) throw new Error('Stake must be KES 10–5,000 demo credits.');
      if (auto !== null && (!Number.isFinite(auto) || auto < 1.01 || auto > 1000)) throw new Error('Auto cash-out must be between 1.01x and 1000x.');
      const session = await mongoose.startSession();
      let bet;
      try { await session.withTransaction(async () => {
        const user = await User.findById(socket.userId).session(session);
        if (!user || user.demoBalance < stake) throw new Error('Insufficient demo credits.');
        const exists = await Bet.findOne({ roundId: current.roundId, userId: socket.userId, slot }).session(session);
        if (exists) throw new Error(`Bet slot ${slot} is already used this round.`);
        user.demoBalance -= stake; await user.save({ session });
        [bet] = await Bet.create([{ roundId: current.roundId, userId: socket.userId, slot, stake, autoCashout: auto }], { session });
      }); } finally { await session.endSession(); }
      const user = await User.findById(socket.userId).select('demoBalance');
      cb({ ok: true, bet: { slot, stake, autoCashout: auto }, demoBalance: user.demoBalance });
      socket.emit('wallet:balance', { demoBalance: user.demoBalance });
    } catch (e) { cb({ ok: false, error: e.message || 'Could not place bet.' }); }
  });
  socket.on('bet:cashout', async (data, cb = () => {}) => {
    try {
      if (!socket.userId) throw new Error('Create an account or sign in to cash out demo bets.');
      if (phase !== 'running') throw new Error('Cash-out is only available during flight.');
      const slot = Number(data?.slot);
      const bet = await Bet.findOne({ roundId: current.roundId, userId: socket.userId, slot, status: 'active' });
      if (!bet) throw new Error('No active bet found in this slot.');
      const at = multiplier;
      await settleBet(bet, at);
      const user = await User.findById(socket.userId).select('demoBalance');
      cb({ ok: true, multiplier: Number(at.toFixed(2)), payout: Math.floor(bet.stake * at * 100) / 100, demoBalance: user.demoBalance });
      socket.emit('wallet:balance', { demoBalance: user.demoBalance });
    } catch (e) { cb({ ok: false, error: e.message || 'Cash-out failed.' }); }
  });
});

async function bootstrapAdmin() {
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) return;
  const bcrypt = require('bcryptjs');
  const email = process.env.ADMIN_EMAIL.toLowerCase();
  if (!(await User.exists({ email }))) await User.create({ name: 'Platform Admin', email, passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD, 12), role: 'admin', demoBalance: 0 });
}
async function start() {
  if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) throw new Error('MONGODB_URI and JWT_SECRET are required. Copy .env.example to .env and configure them.');
  await mongoose.connect(process.env.MONGODB_URI);
  await bootstrapAdmin();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`Aviator Kenya demo platform listening on ${port}`));
  newRound().catch(console.error);
}
start().catch(err => { console.error(err); process.exit(1); });
