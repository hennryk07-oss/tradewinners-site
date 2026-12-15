# SEVEN 7 modular engine architecture — Phase 1

## Scope and safety boundary

This change adds independent, deterministic engine modules to the existing Python trading service. It does not replace existing website bots, Telegram services, Cloudflare Workers, D1 tables, or existing execution adapters.

The first reference strategy is Over 4 (DIGITOVER, barrier 4, one tick). This is a contract definition, not a claim that the strategy predicts the next digit or is profitable. The strategy decision module requires separately validated positive out-of-sample expected value before it can issue an execution command. Historical digit frequency is explicitly descriptive only.

## Independent departments

- Market data: tick identity, timestamp and freshness validation.
- Digit recognition: final digit using the market's explicit pip size.
- Data processing: duplicate removal, ordering and bounded windows.
- Digit picker: descriptive frequency ranking only; no predictive authority.
- Sniper timing: single-event freshness window; no polling or indefinite scans.
- Sniper target: strategy contract validation and out-of-sample evidence gate.
- Metrics: measured processing latency and rejected-tick counts.
- Risk: Demo-only fixed $0.35 stake, 1% per-trade balance ceiling, 2% daily loss ceiling, five trades/day and one open contract maximum.
- Decision: joins strategy evidence, signal freshness and risk authorization.
- Settlement: accepts only a broker snapshot for the exact journaled contract ID.
- Python analytics: remains a separate computational service and is not placed in the synchronous BUY path.
- Execution: remains in the existing Deriv adapter and durable order ledger.

## Important constraints

- The global Deriv order-submission adapter is Demo-only for this rollout. Real-account BUY attempts fail closed.
- A signal older than two seconds is rejected. Market ticks older than three seconds are rejected.
- No engine may force an entry to end a scan window.
- Duplicate execution is prevented by the existing account-scoped idempotency ledger; uncertain BUY outcomes are never retried automatically.
- The new engine modules are deterministic and have no network, timer, broker, or database side effects.
- No trade is described as verified until a Demo contract ID, broker settlement, and account-ledger reconciliation are observed.

## Rollout sequence

1. Merge and run unit/contract tests for these isolated modules and Demo-only adapter gate.
2. Deploy the Python service with persistent storage and locked API credentials.
3. Validate Demo authorization and proposal retrieval without buying.
4. Run a controlled Demo execution using a user-authorized Demo token and verify broker contract ID.
5. Monitor the contract, retrieve broker settlement and reconcile the ledger.
6. Connect the remaining existing bots one by one through strategy adapters while preserving their strategy-specific behaviour.

## Not yet claimed

This phase does not claim that the full autonomous engine fleet, external NATS/Redis infrastructure, ML models, or all existing bots are deployed. It does not claim a successful live Deriv Demo trade or settlement until the end-to-end test is completed.
