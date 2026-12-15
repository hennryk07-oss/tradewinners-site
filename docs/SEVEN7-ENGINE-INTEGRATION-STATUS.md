# SEVEN 7 multi-engine integration status

## Architecture boundary

The dashboard is a client interface only. Engine implementations, strategy sessions, risk decisions and broker execution remain in backend/system modules. A bot must not gain execution authority from a dashboard status or an ML prediction.

## Existing components to reuse

- Rust descriptive digit core: `engine/rust-digit-core`, plus a new Worker-compatible WebAssembly adapter in `engine/rust-digit-worker`. The adapter has no account, proposal or BUY capability; it is not yet deployed or attached to the main Worker.
- TypeScript digit recognition and statistics: `src/flash-bot/intelligence/digit-match-engine.ts`.
- Shared background digit ranking and walk-forward diagnostics: `src/flash-bot/intelligence/background-digit-processor.ts`.
- Shared diagnostic layers: `src/flash-bot/intelligence/background-analysis-layers.ts`.
- Existing Smart Trader timing and target checks: `smart-trader-sniper-timing-engine.ts` and `sniper-target-analysis.ts`.
- Existing descriptive regime engine: `src/services/market-regime-intelligence.service.ts`.
- Shared background coordinator: `src/flash-bot/intelligence/background-intelligence-coordinator.ts`.
- Existing Python risk/order engine and broker adapter: `engine/tradewinners_engine/api.py`, `deriv.py`, and `order_ledger.py`.
- Existing Python observer: `python-worker/src/worker.py` (read-only, request/response observer; it is not a streaming feed or execution gateway).
- Existing D1 tables include `execution_intents`, `trading_engine_events`, and `engine_health`.

Do not create another tick feed, database, strategy registry, or broker adapter when an existing component can be extended safely.

## Eight bot identities

The existing Durable Object allow-list contains: Smart Trader, Diamond, Hybrid AI, Flash AI, Classic Bot, Spin Bot, Speed Bot, and AI Bot. This list is a bot identity registry, not proof that every bot is already connected to one shared feed or execution gateway.

## Phase 2 Python intelligence

The Python intelligence package is shadow-only:
- Rolling digit frequencies, normalized Shannon entropy, Markov transition counts, chi-square goodness-of-fit, Wilson confidence intervals, and bounded rolling windows.
- Over-barrier historical outcomes use the correct strict comparison: Over 4 means digits 5–9.
- Optional `ruptures` and `hmmlearn` diagnostics report retrospective change points and latent-state labels; neither produces a next-digit trade signal.
- Optional River online model uses prequential outcomes and ADWIN drift detection. Drift suspends the shadow model pending manual review.
- NumPy/SciPy/Pandas/Numba/scikit-learn/River/ruptures/hmmlearn are isolated in an optional analytics dependency group; XGBoost and LightGBM are offline research extras.
- This service does not sit in the tick-to-buy critical path and cannot authorize a trade.

## Remaining integration gates

1. Deploy the Rust Worker through Cloudflare, add its internal Service Binding to the main Worker, and benchmark the Rust/TypeScript parity fixture and representative rolling windows.
2. Introduce one shared live Deriv tick stream with reconnect, cursor, precision and freshness checks. Do not call historical endpoints inside the tick-to-buy loop.
3. Add a per-account execution coordinator using the existing D1 idempotency ledger and Durable Object namespace. Do not use the current heartbeat-only BotController as an execution gateway.
4. Extend the existing Python Deriv adapter only after the strict Demo-only backend policy and durable ledger are verified.
5. Register one strategy adapter for each of the eight bots, preserving each existing contract, barrier, duration, trigger and recovery behavior.
6. Move bot entry points onto the shared gateway one at a time. Do not retire existing paths until the replacement passes broker-confirmed Demo settlement tests.
7. Run separate end-to-end Demo tests for every bot and verify contract IDs, buy prices, final settlement and ledger reconciliation.

## Safety status

This phase adds analytics only. It does not place trades, enable real accounts, modify the eight bot strategies, modify Raise/Fall, or deploy services. The existing Python execution API still contains Demo/Real routes and must be hardened before the platform can claim platform-wide Demo-only enforcement.


## Phase 3 shared live tick transport

The existing `ODD_MASTER_WORKERS` Durable Object namespace already owns a per-symbol public Deriv stream under IDs `sarah-public-ticks:<symbol>`. Reuse that feed; do not create a second public WebSocket collector or another Durable Object namespace.

- The existing `GET /api/deriv/live-ticks` route now also proxies a same-origin WebSocket upgrade to the same per-symbol object.
- `OddMasterBackgroundWorker` broadcasts the initial bounded history, accepted live ticks and connection status to tagged WebSocket subscribers.
- Each tick includes a monotonically increasing per-stream sequence and the Deriv quote precision.
- The server validates quote precision and recomputes the last digit before broadcasting.
- The server rejects duplicate/out-of-order ticks and stops reconnecting after a finite retry budget.
- `src/trading/shared-market-feed-client.ts` multiplexes listeners onto one browser WebSocket per symbol, validates the Rust/TypeScript digit convention, isolates listener errors and uses bounded reconnects.
- No D1 schema, new namespace, new dependency, dashboard panel or Rise/Fall strategy change is introduced.

The feed transport and the existing StrategyMarketScanner integration are implemented in the current pull request, but not deployed. The strategy sessions using StrategyMarketScanner now receive bounded shared history and live ticks through one WebSocket per symbol; their account-authenticated socket remains responsible for market discovery, contract availability, proposals and purchases. Historical warm-up cannot set a live entry cursor, stale live ticks are rejected, and feed errors stop that market rather than looping. Other independent bot engines (including Smart Trader and the remaining legacy bot paths) are not yet migrated.


## Strategy evaluation disclosure (all eight bots)

Every bot's strategy output is an **Illustrative strategy evaluation — not a live signal.** This applies to Smart Trader, Diamond, Hybrid AI, Flash AI, Classic Bot, Spin Bot, Speed Bot and AI Bot, including historical examples, statistical summaries, backtests, pattern matches and confidence displays. Such output is educational/descriptive only; it is not a prediction, trade instruction, broker quote, or authorization to buy a contract. A strategy match must never be presented as a live entry signal. The Telegram strategy adapter therefore labels qualifying rule matches as `illustrative_evaluation`, not `signal`; it has no order-submission capability. Bots without a verified evaluator remain explicitly not implemented rather than receiving invented results.


## Phase 4 Demo-only execution hardening

- The Python broker BUY primitive rejects every account type except Deriv Demo before opening an authenticated network session.
- API execution routes for Sniper Digit Match, strategy execution and Speed Bot reject Real mode at the route boundary.
- The durable Python order ledger refuses to prepare new Real-account intents. Existing historical Real rows remain readable for audit/reconciliation; this change does not rewrite or delete history.
- These controls are backend enforcement, not a dashboard toggle. They do not activate automated trading, connect all eight bots, or establish production deployment. Broker-confirmed Demo end-to-end tests remain required before enabling any bot.


### Follow-up audit: legacy Robot Bot burst route

The legacy `/v1/deriv/{account_type}/robot-burst` route is also guarded at its API boundary by `require_demo_execution_account`. Real-account requests are rejected before strategy validation, locking, ledger writes, or broker access. This closes a route-level omission found during the post-merge execution endpoint audit.
