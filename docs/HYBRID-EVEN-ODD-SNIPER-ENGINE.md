# SEVEN 7 Hybrid EVEN/ODD Sniper Engine

## Scope

This strategy is a separate DigitComboBotSession instance using the existing shared Deriv market feed and account-scoped execution lifecycle. It does not modify Smart Trader Diamond, Flash AI, Spin Bot, or the Telegram-only legacy Over 1 / Under 7 adapter. The existing Hybrid dashboard route is redirected to this new EVEN/ODD terminal.

Route: /platform/strategy-terminal/even-odd

Contracts: DIGITEVEN and DIGITODD, one tick, fixed stake, one open contract maximum.

## Background layers

1. Shared live Deriv tick ingestion.
2. Tick sequence, timestamp, quote precision and duplicate validation.
3. Last-decimal-digit extraction (0–9).
4. Even/odd classification.
5. Rolling digit and parity distribution.
6. Repetition and transition diagnostics.
7. Entropy / data-quality diagnostics.
8. Chronological holdout evaluation.
9. Proposal-specific break-even and conservative expected-net calculation.
10. Parity contract ranking.
11. Market/contract availability validation.
12. Fresh streamed proposal validation.
13. Account, balance and portfolio reconciliation.
14. Fixed-stake capital risk guardian.
15. Duplicate execution-intent protection.
16. Single Deriv BUY request.
17. Open-contract monitoring and settlement reconciliation.
18. Session P/L, consecutive-loss and stop-limit tracking.

## Decision method

The strategy requires at least 100 valid ordered observations. It uses the final 20% as an untouched chronological holdout; the training segment is not reused as holdout evidence. EVEN and ODD are evaluated independently against their own live Deriv payout.

For each side:
- Calculate holdout win rate.
- Calculate the 95% Wilson lower confidence bound.
- Calculate proposal break-even probability as ask price / payout.
- Calculate conservative expected net as Wilson lower bound × payout − ask price.

A leg is eligible only if its holdout has at least 20 outcomes, its Wilson lower bound exceeds its proposal break-even probability, and conservative expected net is positive. If neither leg qualifies, the bot stands aside. This is a historical evidence filter, not a prediction of the next random digit and not a promise of profitability.

## Sniper execution

The session only evaluates when both parity contracts are verified by Deriv for the market and one-tick duration. It requests fresh streamed quotes for both legs, validates contract type, market, duration, barrier absence, fixed stake, timestamp and validity, then selects at most one candidate. The normal account portfolio and capital guards run immediately before a single BUY request.

An uncertain BUY acknowledgement is reconciled against the Deriv portfolio; it is never blindly retried. Accepted contracts are monitored until Deriv confirms settlement.

## Risk and scan controls

- One open contract maximum.
- Fixed stake; no Martingale or stake escalation.
- Configured daily stop-loss, daily profit target and consecutive-loss stop.
- No trade when account balance, portfolio, tick integrity, quote freshness or contract availability is uncertain.
- Bounded market discovery and proposal timeouts reuse the existing scanner/session watchdog.
- A no-qualified-signal scan pauses after the existing 60-second session scan budget.
- Manual stop blocks new purchases but allows an already accepted contract to settle.

## Validation required before release

Run the digit-combination unit suite, repository type-check, full test suite and production build. Then use a controlled Deriv Demo account to verify both parity proposals, one-leg selection, one BUY maximum, settlement reconciliation, stop-loss, consecutive-loss stop, duplicate protection and manual stop. Real-account deployment should remain subject to explicit operator review after successful Demo verification.