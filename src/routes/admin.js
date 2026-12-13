const router = require('express').Router();
const auth = require('../middleware/auth');
const User = require('../models/User');
const Bet = require('../models/Bet');
const GameRound = require('../models/GameRound');
router.use(auth, (req, res, next) => req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Administrator access required.' }));
router.get('/stats', async (req, res) => {
  const [players, rounds, bets, recentRounds] = await Promise.all([
    User.countDocuments({ role: 'player' }), GameRound.countDocuments(), Bet.countDocuments(),
    GameRound.find().sort({ createdAt: -1 }).limit(12).select('roundId status crashPoint createdAt')
  ]);
  res.json({ players, rounds, bets, recentRounds, mode: 'DEMO_ONLY' });
});
router.get('/players', async (req, res) => {
  const players = await User.find({ role: 'player' }).sort({ createdAt: -1 }).limit(100).select('name email demoBalance createdAt');
  res.json(players);
});
module.exports = router;
