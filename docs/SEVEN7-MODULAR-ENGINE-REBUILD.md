# SEVEN 7 Modular Engine Rebuild

## Rollout contract

- Demo account only. Real-account execution is rejected by the new risk engine and execution gate.
- Strict fixed stake, one open contract, no Martingale and no automatic recovery.
- Existing product infrastructure, bot interfaces, OAuth, Telegram and database contracts are preserved during the migration.
- Raise/Fall is protected: do not edit `src/flash-bot/intelligence/rise-fall-engine.ts`, `strategy-engine-core.ts`, Rise/Fall pages, or their strategy-session code as part of this migration. The new engine package is isolated from those files.
- Legacy bot implementations are not deleted until their replacements pass parity tests and broker-confirmed demo settlement tests. This avoids breaking the production application while the replacement is incomplete.

## New independent departments

1. Market ingestion and tick normalization
2. Digit recognition and digit processing
3. Digit candidate selection
4. Statistical evidence (out-of-sample only)
5. Sniper timing and signal expiry
6. Strategy decision (Smart Trader Over 3)
7. Strict demo risk authorization
8. Execution authorization and idempotency
9. Deriv transport adapter (next integration phase)
10. Contract monitoring and settlement reconciliation (next integration phase)
11. Metrics and observability (next integration phase)
12. Python research and model evaluation (shadow mode; never on the critical buy path)

## Bounded execution rules

- Every decision is evaluated against a new tick sequence.
- One tick can produce at most one decision.
- A signal expires 1.8 seconds after receipt in the initial policy.
- Insufficient, stale, expired or non-out-of-sample evidence returns standby/reject; no indefinite wait loop.
- An open contract blocks new execution until broker-confirmed settlement.
- Execution keys are deterministic per strategy/account/symbol/tick to prevent duplicate buys after reconnect.
- Uncertain buy outcomes must be reconciled with Deriv before retrying.

## Smart Trader Over 3

- Remove the old trigger-digit requirement from the replacement strategy.
- The strategy is fixed to one-tick `DIGITOVER`, barrier `3`.
- The decision engine consumes a versioned, out-of-sample evidence package; raw digit frequency alone is not accepted as predictive evidence.
- Proposal price, payout, expiry, account, balance, stake and open-contract count are validated before execution.
- The new implementation does not claim a predictive edge or profitability without measured evidence.

## Migration sequence

1. Add isolated engine contracts and pure engines (this commit).
2. Add unit tests and validate TypeScript build.
3. Add a Deriv demo adapter with proposal/buy/contract subscription and idempotent reconciliation.
4. Add broker-confirmed settlement ledger integration.
5. Port each non-Rise/Fall bot as an independent strategy module, one at a time.
6. Run demo acceptance tests per bot and verify contract IDs, buy prices, settlement and balance deltas.
7. Switch each UI/Telegram adapter to the new strategy only after acceptance tests pass.
8. Retire old engine modules only after references are removed and protected Raise/Fall tests remain green.

## Explicit non-goals

- No real-account trades.
- No guaranteed win rate or profit claims.
- No market scan that waits indefinitely for an ideal pattern.
- No background analysis result can directly execute a trade.
- No blind retry after an ambiguous broker response.
