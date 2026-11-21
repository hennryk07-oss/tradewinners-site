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
- `execution_intents`: idempotency keys and execution lifecycle states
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
- Execution-intent idempotency is represented in the schema but must be connected to the BUY workflow before it can prevent duplicate Deriv purchases end to end.

## Required next implementation phases
1. Connect SmartTrader lifecycle events and contract updates to these authenticated endpoints.
2. Implement authoritative Deriv contract/transaction reconciliation and restart recovery.
3. Implement server-side risk/stake validation and idempotent execution-intent lifecycle.
4. Add a stateful per-account orchestrator and immediate stop/emergency-stop semantics.
5. Deploy compatible external compute adapters for the named quant frameworks, then add demo-only integration tests.
6. Expose only measured, persisted backend metrics in the dashboard.
