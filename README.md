# AVIATOR KENYA — Crash Game Demo

A mobile-first, Aviator-inspired crash-game software starter with a Node.js/Express backend, MongoDB, Mongoose, Socket.IO, and an OptimaPay M-Pesa wallet API adapter. It includes player registration/login, two independent demo bet slots, server-authoritative round progression, manual and automatic cash-out, recent round history, and a protected read-only admin overview.

> **Important:** The crash-game engine remains DEMO-only and uses virtual credits. The OptimaPay wallet API adapter is implemented separately, but must be configured and tested before use. Wallet funds are not connected to gameplay stakes or payouts. Do not enable real-money wagering until the production game engine, regulatory conditions, certification, security review, responsible-gambling controls and payment reconciliation have all been completed.

## Requirements

- Node.js 20 or later
- MongoDB Atlas cluster (or local MongoDB replica set)
- npm

## Setup

1. Extract the ZIP and open a terminal in the `aviator-kenya` folder.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env` and configure:
   - `MONGODB_URI`: your MongoDB Atlas connection string.
   - `JWT_SECRET`: a unique random secret of at least 32 characters.
   - `CLIENT_ORIGIN`: your local or deployed origin.
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`: initial administrator credentials. Change the sample password before starting.

4. Start the server:

   ```bash
   npm start
   ```

5. Open `http://localhost:3000`.
6. Create a demo player account. To access `/admin.html`, sign in with the administrator credentials configured in `.env`.

## OptimaPay M-Pesa wallet API

The backend includes these authenticated routes:

- `GET /api/payments/wallet` — wallet balance and recent transactions.
- `POST /api/payments/deposit` — body `{ "phone": "2547XXXXXXXX", "amount": 100 }`; initiates OptimaPay `topup.php` STK push.
- `GET /api/payments/deposit/:reference/status` — checks pending STK status using OptimaPay `status.php`.
- `POST /api/payments/withdraw` — body `{ "phone": "2547XXXXXXXX", "amount": 100 }`; reserves wallet funds and calls OptimaPay `payout.php`.
- `POST /api/payments/webhook/optimapay/:token` — callback receiver. Configure the matching URL with OptimaPay.

Deposits are credited only once, after a completed provider response/status and amount/phone matching. The platform applies an automatic 50% deposit bonus by default after provider confirmation: a KES 100 deposit credits KES 100 cash plus KES 50 promotional bonus, displaying KES 150 total. The cash and bonus portions are separately recorded in MongoDB; bonus funds are not directly withdrawable as cash. The bonus percentage can be changed with `DEPOSIT_BONUS_PERCENT`, and the feature can be disabled with `DEPOSIT_BONUS_ENABLED=false`. Withdrawals reserve only the player’s cash balance, not promotional bonus funds, before payout. A provider rejection refunds the reservation. An uncertain payout is placed in `reconciliation_required` and is not automatically retried, to prevent duplicate disbursements.

**Provider-documentation limitation:** the published guide describes a callback payload but does not specify a cryptographic webhook signature/header or a dedicated payout-status verification endpoint. Therefore, payout callbacks are retained for reconciliation and do not automatically finalize a withdrawal. Confirm with OptimaPay whether they support signed callbacks, callback IP ranges, and a payout query endpoint before enabling unattended payout settlement. The guide's top-up section states a 6% service-wallet fee; payout responses may include `amount_sent` and `fee_deducted`. Confirm exact commercial fee treatment with OptimaPay.

Keep API secrets only in hosting environment variables. Never put them in frontend JavaScript, source control, or chat. Do not reuse credential-looking strings shown in public documentation examples.

For an existing database, run `npm run migrate:wallet` once after setting `MONGODB_URI`; this classifies pre-existing wallet balances as cash before the cash/bonus split. MongoDB must run as a replica set because wallet credits, debits and ledger changes use transactions. Test duplicate callbacks, concurrent withdrawals, timeouts and provider outages before production.

## Automatic 50% deposit bonus

- Enabled by default with `DEPOSIT_BONUS_ENABLED=true` and `DEPOSIT_BONUS_PERCENT=50`.
- The bonus is awarded only after OptimaPay confirms the exact deposit amount and payer phone.
- Deposit amount, bonus amount, percentage, and total credited are recorded in the deposit ledger row; a second unique `deposit_bonus` row records the promotional credit.
- The parent deposit status guard, unique bonus reference, and MongoDB transaction prevent duplicate bonuses on repeated callbacks/status checks.
- Wallet UI shows total, cash, and bonus balances separately. Withdrawals can debit only `cashBalance`; bonus funds are not directly withdrawable.
- The game engine remains demo-only. The displayed real wallet is not connected to gameplay stakes or winnings until the real-money game engine and applicable approvals/certification are completed.

## Demo gameplay

- New player accounts receive the configured `DEMO_STARTING_CREDITS` (default 10,000).
- Each player can place one bet in each of two slots per round.
- Stake range: 10–5,000 demo credits.
- Optional auto cash-out range: 1.01x–1,000x.
- Bets close after `BETTING_WINDOW_MS` (default 10 seconds).
- The server controls the multiplier and validates cash-out requests.
- Demo round outcomes are generated with Node's cryptographic primitives. The server-seed hash is published before the round and the seed is revealed after the crash for basic verification.

## MongoDB collections

- `users` — player/admin account profiles, demo balances and separate cash wallet balances.
- `wallettransactions` — deposit, separate deposit-bonus, and withdrawal ledger entries with provider references.
- User wallet fields: `walletBalance` (display total), `cashBalance` (cash portion), and `bonusBalance` (promotional portion).
- `gamerounds` — round state, crash point and seed commitment/reveal.
- `bets` — individual slot stakes, cash-out and settlement records.

MongoDB transactions require a replica set. MongoDB Atlas supports this. For local development, use a local replica-set configuration rather than a standalone MongoDB process.

## Deployment notes

Deploy the Node.js server to a host that supports persistent processes and WebSockets. Configure the environment variables in the hosting dashboard. Use HTTPS, a production MongoDB Atlas database, strong secrets, backups and restrictive network access. Set `CLIENT_ORIGIN` to the exact public origin.

Do not deploy with the example credentials or JWT secret. Do not expose `.env` or commit it to source control.

## Production-readiness gaps

This is a functional demo starter, not a certified gambling product. Before any real-money use, it needs a formal threat model and penetration test, regulator-approved licence path, independent RNG/game-math certification, independent fairness verification, operational monitoring, robust KYC/AML and age controls, responsible-gambling tools, payment-provider integration and reconciliation, withdrawal controls, segregated player funds, dispute handling, disaster recovery, audit retention, and a legal review. The current admin panel is read-only. The payment adapter is present, but payout callback finalization and reconciliation require OptimaPay confirmation and production hardening.

## Main files

```text
aviator-kenya/
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── admin.html
│   └── admin.js
├── src/
│   ├── middleware/auth.js
│   ├── models/{User,GameRound,Bet,WalletTransaction}.js
│   ├── routes/{auth,admin,payments}.js
│   ├── services/optimapay.js
│   └── server.js
├── .env.example
├── package.json
└── README.md
```
