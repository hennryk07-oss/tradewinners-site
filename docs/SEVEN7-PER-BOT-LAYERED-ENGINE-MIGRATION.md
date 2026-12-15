# SEVEN 7 Per-Bot Layered Digit Intelligence Migration

## Purpose

Replace the legacy background strategy/intelligence stacks for the digit bots with independently layered bot engines. Keep all engine work server/background-side; do not add intelligence panels to bot dashboards.

This is a migration, not a platform rewrite. Preserve the website, account/OAuth flows, Telegram, Render services, Cloudflare Worker, D1 database, Deriv integration and existing bindings.

## Protected systems and invariants

- Sarah AI Raise/Fall is out of scope. Do not edit its dashboard, Rise/Fall strategy, strategy-session path, or protected engine files.
- Preserve the existing Python research/intelligence service and Python execution/risk service. Each bot adapter must be able to call the appropriate Python endpoints; Python research remains non-authoritative and off the latency-critical tick-to-buy path.
- Preserve the central Demo-only backend enforcement, D1 order ledger, Deriv auth, shared live-tick transport, watchdog/health infrastructure and existing account coordination.
- Never enable Real-account execution.
- Never let analysis or an ML model authorize a BUY on its own.
- Keep each bot's configuration, strategy policy, independent state, locks, scan deadline, event namespace and execution identity isolated.
- Do not create a duplicate market feed, broker gateway, database, Python service or watchdog.
- Do not delete a legacy module while production imports or runtime dependencies still reference it. Decommission it only after the replacement is active, parity-tested and passes broker-confirmed Demo settlement tests.

## Bot scope

The user listed these eight digit bots in the supplied specification: Smart Trader, Diamond, Hybrid AI, Flash AI, Classic, Spin, Speed and AI Bot. These are treated as eight separate digit-bot adapters. Sarah AI Raise/Fall is the separately protected ninth bot and is not part of this migration.

## Target architecture

Use common infrastructure only for transport and safety. Each bot owns its own layered pipeline and must not share mutable strategy state with another bot.

For each bot, create a distinct namespace/module with these layers:

1. **Bot policy/config layer** — explicit allowed contract families, candidate range, duration, barrier semantics, stake policy, scan deadline and user settings. No silent strategy changes.
2. **Tick intake adapter** — consumes the canonical shared feed, validates symbol/precision/sequence/freshness, and maintains bot-local bounded windows.
3. **Digit/repetition layer** — extracts digits using verified quote precision; computes repeated-digit runs, repetition counts, gaps, streaks and sequence features. These are descriptive features, not predictions.
4. **Statistical analysis layer** — rolling frequencies, entropy, transition counts, chi-square diagnostics, Bayesian estimates with uncertainty, Wilson intervals and out-of-sample/walk-forward evaluation.
5. **Regime/drift layer** — change-point and drift diagnostics; may pause or reject a candidate, never authorize a trade.
6. **Candidate selection layer** — evaluates candidate digits 3–9 against the bot's permitted contract families and correct expiry horizon; ranks only eligible candidates using out-of-sample evidence, uncertainty, regime stability and current quoted payout/price. A rank winner is not automatically a trade.
7. **Strategy decision layer** — applies only that bot's documented strategy rules to candidate evidence. Returns QUALIFIED or NO_QUALIFYING_SETUP with explicit reasons.
8. **Python research adapter** — calls the retained Python research endpoints asynchronously/outside the critical tick path. Research output is diagnostic only.
9. **Python execution/risk adapter** — retains the existing Python execution/risk service integration, with server-side Demo enforcement, balance/stake/exposure checks and durable idempotency. It must not be bypassed by a bot-local BUY path.
10. **Execution adapter** — submits through the existing shared Deriv gateway; fresh proposal, proposal validation, BUY acknowledgement, open-contract monitoring and broker-confirmed settlement.
11. **Watchdog/health layer** — bot-local health state and deadlines using the retained watchdog/health infrastructure; finite reconnect and retry budgets.
12. **Audit/metrics layer** — real tick, decision, proposal, acknowledgement and settlement events. No fabricated live status.

The per-bot layers are separate modules/adapters and independent instances. Shared transport and shared execution safety are dependencies, not a single shared strategy brain.

## Autonomous multi-index candidate selection

- Discover symbols through Deriv's official active-symbol API; validate contracts with contracts_for.
- Maintain an explicit manifest of exactly 13 approved volatility symbols only after their actual codes, precision and availability are verified from Deriv. Never infer a code or mark all 13 healthy from a static UI list.
- Subscribe once per symbol through the existing canonical shared feed; keep separate symbol state and bounded histories.
- Evaluate candidate digits 3, 4, 5, 6, 7, 8 and 9. Distinguish:
  - DIGITMATCH barrier d (exact final digit d),
  - DIGITOVER barrier b (winning digits strictly greater than b),
  - DIGITUNDER barrier b (winning digits strictly less than b).
- Do not confuse the candidate final digit with an Over/Under barrier.
- Candidate digit 2 is not a Smart Trader entry trigger. Smart Trader's replacement must autonomously evaluate candidates 3–9 and must not wait for digit 2.
- Each bot's policy determines which of the evaluated contract families it is permitted to use. No cross-bot strategy borrowing.
- Cross-index ranking may select a best eligible candidate only after all required gates pass. If none pass, return NO_QUALIFYING_SETUP. Never force a trade because one candidate ranks highest.
- Historical frequencies, repetition patterns, Markov counts, entropy, ML and regime labels do not establish that a digit is due or predict the next outcome.

## Explicit scan lifecycle

CONNECTING -> RECEIVING_TICKS -> ANALYZING -> QUALIFIED -> REQUESTING_PROPOSAL -> BUYING -> OPEN_CONTRACT -> SETTLED

Terminal/safety states: NO_QUALIFYING_SETUP, PAUSED, ERROR.

Every stage has a bounded deadline. Stale ticks/proposals expire. A timed-out or ambiguous BUY is reconciled against Deriv and the durable ledger before any retry. One bot's open contract or lock cannot mutate another bot's state.

## Smart Trader correction

The current legacy Smart Trader code has an explicit live digit-2 entry gate for Over 3. That gate is incompatible with the user's new instruction and must not be carried into the replacement.

Replacement requirements:
- no fixed entry digit 2;
- evaluate candidate digits 3–9 autonomously;
- evaluate the configured exact-digit/Over/Under alternatives with correct barrier and expiry semantics;
- retain statistical uncertainty and out-of-sample checks;
- select only a candidate that passes Smart Trader's policy and fresh Deriv pricing/risk checks;
- no forced trade, no guarantee of winning, and no live signal claim from descriptive analysis.

The existing legacy path must be disconnected only after the replacement adapter passes tests and Demo settlement acceptance. Until that switch is made, the old path must not be represented as having been replaced.

## Migration phases

### Phase 0 — repository inventory and protected-path audit
- Enumerate every import, caller, background timer, worker, endpoint and test for each digit bot.
- Identify Python research, Python execution/risk, watchdog, tick transport and execution gateway dependencies.
- Identify every Sarah AI/Rise-Fall protected file and prove no changes touch it.
- Produce a per-bot legacy-to-new-layer mapping before deleting anything.

### Phase 1 — layered engine contracts and Smart Trader candidate evaluator
- Add typed interfaces and isolated Smart Trader layers.
- Add candidate 3–9 evaluation, repetition features, expiry-aligned backtests and deterministic tests.
- Remove digit-2 entry-trigger dependency from the replacement only.
- Do not change the production execution route yet.

### Phase 2 — Smart Trader Demo adapter and shadow parity
- Consume the canonical live feed and verified symbol manifest.
- Invoke Python research asynchronously and Python risk/execution through the existing guarded service.
- Run replacement and legacy logic in non-authoritative comparison mode; no duplicate BUYs.
- Verify no stale/duplicate ticks, no unbounded scans and no unauthorized execution.

### Phase 3 — Smart Trader controlled route cutover
- Switch only after unit/integration tests and broker-confirmed Demo settlement evidence.
- Keep rollback feature flag.
- Remove the old Smart Trader background imports/files only when all references are gone and tests pass.

### Phase 4 — migrate remaining digit bots one at a time
- Diamond, Hybrid AI, Flash AI, Classic, Spin, Speed and AI Bot each receive their own layered modules, policy, state, tests and Demo acceptance.
- Preserve each existing strategy unless the user explicitly approves a documented change.
- Spin's manual-only behavior remains manual unless separately specified.
- AI Bot recovery/martingale must not be silently enabled.

### Phase 5 — 13-index validation and full acceptance
- Verify all 13 symbols and contracts against live Deriv discovery.
- Verify all bots consume live ticks and retain independent state.
- Verify Demo-only enforcement, proposal integrity, duplicate protection, ambiguous BUY reconciliation and final settlement.
- Remove legacy background modules only after their import graph is empty and all relevant tests pass.

## Acceptance evidence

A bot is not complete because files exist or a dashboard says "active". Required evidence includes passing unit/integration tests, real tick freshness and precision validation, no unauthorized BUY, Demo broker contract IDs, broker-confirmed settlement and D1 reconciliation. No production deployment or actual trade is claimed by this design document.
