const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const auth = require('../middleware/auth');
const startBalance = Number(process.env.DEMO_STARTING_CREDITS || 10000);
router.post('/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password || String(password).length < 8) return res.status(400).json({ error: 'Enter your name, a valid email and a password of at least 8 characters.' });
    const normalized = String(email).trim().toLowerCase();
    if (await User.exists({ email: normalized })) return res.status(409).json({ error: 'An account with this email already exists.' });
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ name, email: normalized, passwordHash, demoBalance: startBalance });
    const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email, demoBalance: user.demoBalance, walletBalance: user.walletBalance || 0, cashBalance: user.cashBalance || 0, bonusBalance: user.bonusBalance || 0, role: user.role } });
  } catch (e) { res.status(500).json({ error: 'Could not create account.' }); }
});
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = await User.findOne({ email: String(email || '').trim().toLowerCase() });
  if (!user || !(await bcrypt.compare(password || '', user.passwordHash))) return res.status(401).json({ error: 'Incorrect email or password.' });
  const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, demoBalance: user.demoBalance, walletBalance: user.walletBalance || 0, cashBalance: user.cashBalance || 0, bonusBalance: user.bonusBalance || 0, role: user.role } });
});
router.get('/me', auth, (req, res) => res.json({ user: { id: req.user.id, name: req.user.name, email: req.user.email, demoBalance: req.user.demoBalance, walletBalance: req.user.walletBalance || 0, cashBalance: req.user.cashBalance || 0, bonusBalance: req.user.bonusBalance || 0, role: req.user.role } }));
module.exports = router;
