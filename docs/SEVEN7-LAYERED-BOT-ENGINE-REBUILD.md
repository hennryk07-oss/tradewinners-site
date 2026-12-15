# SEVEN 7 Layered Bot Engine Rebuild

## Non-negotiable scope

Rebuild the seven digit-bot background intelligence stacks as isolated, independently stateful layers. Preserve the Sarah AI Raise/Fall implementation without edits. Keep the existing Python intelligence/research service, the separate Python risk/execution service, Rust digit core, canonical Deriv tick feed, central risk controls, watchdog, D1 database, Durable Objects, OAuth, Telegram, Render and Cloudflare infrastructure.

This is an incremental migration, not a production reset. Do not delete a legacy module while an active route imports it. Retire each old module only after the replacement is wired, tests pass, and a broker-confirmed Demo settlement test proves parity.

## Seven digit bots

- Smart Trader
- Diamond
- Hybrid AI
- Flash AI
- Classic
- Spin
- Speed
- AI Bot

The product currently has eight digit-bot identities in addition to Sarah AI/Raise-Fall in some documentation. The implementation must preserve the eight named digit bots and separately protect Sarah AI; never infer bot count from the phrase "seven bots".

## Per-bot isolated background layers

Each bot receives its own layer instances, configuration, event state, evidence windows, thresholds, locks, decisions and audit trail. The layers are logically and operationally separated; shared infrastructure is limited to canonical market data, reusable stateless algorithms, central account/risk authorization, the Python execution service, and the broker gateway.

1. Tick ingestion adapter: consumes validated canonical tick events; no private duplicate WebSocket.
2. Digit recognition: quote-precision-aware digit extraction and freshness validation.
3. Repetition-pattern layer: run lengths, repeated groups, transitions and sequence descriptors; descriptive only.
4. Statistical analysis: bounded windows, frequency, entropy, confidence intervals, calibration and out-of-sample validation.
5. Volatility/index analysis: eligible symbols, contract availability, feed health and per-index context.
6. ML/regime research: River drift, optional offline models, change points and regime labels; shadow-only and never on the critical buy path.
7. Candidate selector: evaluates digits 3–9 only; digits 0–2 are ineligible. Candidate digit is a separate field from contract type and barrier.
8. Strategy adapter: applies only the bot's explicitly configured contract semantics, duration, trigger and parameters.
9. Consensus: combines timestamp-aligned completed evidence; vetoes stale, missing, contradictory or weak evidence. No simple majority vote.
10. Risk/loss prevention: per-bot state plus mandatory central Python risk authorization, Demo-only, stake/exposure/drawdown/cooldown/duplicate controls.
11. Execution scheduler: fresh proposal, price/payout checks, idempotent intent, broker acknowledgement and ambiguous-timeout reconciliation.
12. Trade monitor/settlement: broker-confirmed contract monitoring and ledger reconciliation.
13. Learning/metrics: learns only from verified settlements and records real metrics.

## Smart Trader correction

The old Smart Trader digit-2 entry trigger must not be carried into the replacement. The candidate-selection layer must evaluate digits 3, 4, 5, 6, 7, 8 and 9 automatically. It must not wait for a fixed entry digit of 2. The selected candidate digit must remain distinct from the contract barrier. The strategy adapter must construct and validate the actual Deriv contract request from the selected candidate and configured contract family. No hard-coded digit-2 entry condition may remain in the replacement Smart Trader path.

The legacy Smart Trader implementation is not removed in this baseline phase. First migrate the decision path behind a feature flag and prove it with unit, integration and Demo settlement tests; then remove the obsolete trigger/timing modules and imports in a later focused change.

## Shared infrastructure to preserve

- Existing Rust digit core and Worker/WASM adapter; do not duplicate.
- Existing central per-symbol Deriv live tick transport and shared market feed client; do not create another feed.
- Existing Python statistical/research engine; keep off the latency-critical tick-to-buy path.
- Existing separate Python risk/order/execution service; retain as the authoritative risk/execution service after its Demo-only deployment and persistence checks.
- Existing D1 ledger and Durable Object coordination; do not create another database or strategy registry.
- Existing watchdog/health monitoring; extend it to report each bot layer's real health.
- Existing website, bot interfaces, OAuth, Telegram, Render and Cloudflare services.
- Sarah AI Raise/Fall: protected and excluded from all edits.

## 13-index coverage

Discover active Deriv symbols at runtime and verify contract support using the official API. Maintain a manifest of up to 13 explicitly approved volatility indices only when all configured symbols are actually available. Never fabricate symbol codes or declare the scanner healthy when a configured market is missing. One canonical stream per symbol fans out to isolated bot subscribers.

## Bounded lifecycle

Every bot scan has finite deadlines and explicit states. Background research updates asynchronously; slow research cannot block live tick processing. No qualifying candidate means NO_QUALIFYING_SETUP. No timer expiry, model score or pattern can force a purchase. Existing open contracts continue to be monitored while a bot is paused.

## Migration sequence and gates

### Phase 0 — audit and baseline (this branch)
- Inventory each bot's active imports, background modules, strategy contract, Python calls, execution route and tests.
- Record Sarah AI protected paths and enforce a changed-file denylist in review.
- Identify duplicate/orphan modules and distinguish active production paths from unused code.
- Add no dashboard panels and no production secret changes.

### Phase 1 — Smart Trader vertical slice
- Implement isolated Smart Trader layers and automatic 3–9 candidate evaluation.
- Remove the digit-2 entry rule from the new path.
- Keep contract barrier semantics explicit and independently validated.
- Wire canonical tick feed, existing Python risk/execution service and existing broker gateway.
- Feature-flag the new path; run parity and independent Demo settlement tests.
- Only after passing, remove Smart Trader's obsolete background/entry/timing code.

### Phase 2 — shared layer contracts and remaining seven bot adapters
Migrate Diamond, Hybrid AI, Flash AI, Classic, Spin, Speed and AI Bot individually. Preserve each verified strategy configuration; do not silently change strategy semantics. Every bot receives independent state and locks while reusing canonical data and shared infrastructure.

### Phase 3 — Rust/Python/ML and 13-index integration
Attach Rust through the existing Worker service binding after parity and benchmark checks. Keep Python research asynchronous and shadow-only. Validate active symbols, per-index precision, contracts_for and reconnect behavior.

### Phase 4 — central risk/execution and settlement proof
Verify Demo-only enforcement at all entry points, persistent idempotency, concurrent bot isolation, ambiguous BUY reconciliation, contract monitoring and broker-confirmed settlements.

### Phase 5 — retire legacy modules
Delete only modules with zero active imports/references after replacement tests, route tests, typecheck/build and independent Demo E2E pass. Never edit Sarah AI Raise/Fall.

## Required verification

- Candidate eligibility: 0,1,2 rejected; 3–9 evaluated but not presumed profitable.
- Repetition patterns are descriptive and cannot independently authorize trades.
- Exact-digit, Over and Under barrier semantics tested separately.
- Rust/TypeScript digit parity.
- Statistical tests, sample sufficiency, confidence intervals and out-of-sample evaluation.
- 13-index discovery, missing symbols, contracts_for, precision and per-symbol feed recovery.
- Stale/duplicate/out-of-order tick rejection.
- Conflicting evidence and no-candidate bounded termination.
- Demo-only rejection at every backend boundary.
- Concurrent bot locks, duplicate intents, stale proposals and ambiguous BUY timeouts.
- Broker-confirmed contract IDs, settlement and D1 reconciliation for every bot.
- Sarah AI protected paths unchanged.
- CI build, tests and deployment checks.

## Reporting rules

Report each layer as NOT STARTED, IMPLEMENTED, INTEGRATED, TESTED or DEMO-VERIFIED. A file existing is not proof of integration. A passing unit test is not proof of live Demo execution. Never claim a production deployment, real latency, successful trade or broker settlement without evidence.
