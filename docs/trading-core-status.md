# TradeWinners Trading Core — implementation status

## Phase 1: persistent execution ledger foundation

This phase adds a Cloudflare D1 database and same-origin Worker API foundation. It does not claim that all external quant frameworks or unattended live execution are deployed.

### Provisioned infrastructure
- Cloudflare D1 database: `tradewinners-trading-core`
- Primary location hint: APAC
- D1 database ID is configured in `wrangler.jsonc`
- GitHub deployment workflow applies versioned D1 migrations before deploying the Worker

### Tables
- `trading_accounts`: Deriv account identity/type/currency only; never stores access tokens
- `trading_preferences`: per-account configuration JSON
- `trade_executions`: contract-level ledger with unique (account, contract) identity
- `trading_engine_events`: idempotent event/audit log
- `execution_intents`: D1 shadow journal for the existing Python idempotency lifecycle; Smart Trader now persists a validated intent before forwarding to Python and records confirmed contract IDs or uncertain outcomes. The Python order ledger remains the broker execution idempotency authority.
- `engine_health`: health state for separately deployed engine adapters

### Worker API
- `GET /api/trading/health`: checks Worker-to-D1 connectivity; it is not a trade-execution health claim
- `POST /api/trading/events`: records an allow-listed engine event after verifying the bearer token against the Deriv options-account endpoint and confirming account ownership
- `POST /api/trading/trades`: records or updates a Deriv client-reported contract after account verification; contract identity is unique per account
- `GET /api/trading/trades?account_id=...&limit=...`: returns the verified account's ledger records

The Worker does not persist OAuth tokens. Trade records are explicitly tagged `deriv-client-event` and are marked as awaiting server reconciliation. They must not be presented as independently reconciled until a server-side Deriv contract/transaction reconciliation adapter is implemented.

### Not yet deployed / not yet claimed functional
- Deriv BUY execution from the server-side orchestrator (the existing SmartTrader client execution path remains the current execution path)
- Server-side contract monitoring and authoritative recovery/reconciliation after browser disconnects
- Per-user durable WebSocket orchestration and emergency-stop coordination
- NautilusTrader, Freqtrade, Backtrader, and QuantConnect LEAN runtime deployments/adapters
- Backtest/research workers, queue consumers, external compute deployment, and monitoring dashboards
- End-to-end demo-account verification of the complete autonomous workflow

### Safety invariants
- No automatic stake escalation after losses is introduced by this backend phase.
- No real-money autonomous trading is enabled by this backend phase.
- A browser-reported settlement is not treated as an authoritative server reconciliation.
- D1 execution-intent journaling is connected to the Smart Trader request path for durable audit/recovery state. It does not independently authorize BUY or replace the Python order ledger's idempotency enforcement; duplicate-purchase prevention remains dependent on that existing Python execution boundary.

## Required next implementation phases
1. Continue linking SmartTrader contract confirmations and settlements to the D1 intent journal, then verify end-to-end recovery across Worker and Python restarts.
2. Implement authoritative Deriv contract/transaction reconciliation and restart recovery.
3. Implement server-side risk/stake validation and idempotent execution-intent lifecycle.
4. Add a stateful per-account orchestrator and immediate stop/emergency-stop semantics.
5. Deploy compatible external compute adapters for the named quant frameworks, then add demo-only integration tests.
6. Expose only measured, persisted backend metrics in the dashboard.
