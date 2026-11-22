# TradeWinners Python Engine — Phase 1

This is the Python service foundation for TradeWinners SmartTrader. It supports account-aware market/risk preparation for explicitly selected Deriv demo and real accounts. It does **not yet submit Deriv BUY requests**.

## Included

- FastAPI service with a locked-by-default API (TRADEWINNERS_ENGINE_API_KEY).
- Risk/stake preview for demo and real account snapshots; enforces broker minimums, balance, daily-loss, trade-count and open-trade limits, and never rounds a stake up.
- Session coordinator with stop and latched emergency-stop behavior.
- Runtime capability detection for NautilusTrader, Freqtrade, Backtrader and QuantConnect LEAN. Detection is not an integration claim.
- Docker image for a separate Python compute host.
- Unit tests for risk and session invariants.

## Run locally

    cd engine
    python -m venv .venv
    . .venv/bin/activate
    pip install -e '.[dev]'
    export TRADEWINNERS_ENGINE_API_KEY='set-a-long-random-secret'
    uvicorn tradewinners_engine.api:app --reload
    pytest

Health endpoint: GET /health

Authenticated endpoints:
- GET /v1/engines
- POST /v1/risk/preview
- POST /v1/deriv/preflight/{account_type} (`demo` or `real`)
- POST /v1/deriv/{account_type}/contracts/{order_id}/refresh (`demo` or `real`)

Send Authorization: Bearer <TRADEWINNERS_ENGINE_API_KEY> to authenticated endpoints.

## Critical deployment boundary

The production app is a Cloudflare Worker + D1 + React/Rsbuild application. Cloudflare Workers do not host this Python service as a normal long-running Python/FastAPI process. Deploy this container to a separate Python-capable compute provider, configure the API key as a host secret, then connect it to the Worker through a server-to-server authenticated route.

No compute host, API key, Deriv trading token, or deployment credentials are present in this repository change. Therefore this PR does not deploy the Python service or enable live orders.

## Framework integration status

- NautilusTrader: runtime discovery only; Deriv adapter and deployment remain to be implemented and validated.
- Freqtrade: runtime discovery only; Deriv is not a native exchange integration and requires a purpose-built adapter.
- Backtrader: research/backtesting role only; not a live order router.
- QuantConnect LEAN: CLI discovery only; LEAN is a separate .NET engine and needs a compatible brokerage integration.
- Deriv Direct Execution: deliberately disabled. A server-side Deriv adapter, contract reconciliation, persistent idempotency, account authorization, demo end-to-end tests and explicit live-trading approval are still required.

Do not describe any framework as integrated or any trade as executed until those adapters and tests exist.


## Demo preflight endpoint

The authenticated `POST /v1/deriv/demo/preflight` endpoint combines the existing demo-account verification and fresh proposal lookup with the persistent order-ledger risk context. It evaluates the requested stake against the default risk profile (2% risk budget, $0.35 minimum stake, $10 maximum stake, 5% daily-loss limit, 20 trades/day and one open trade).

The response includes the fresh proposal and a structured risk decision. This is a **preflight only**: it never submits an order, and `order_submitted` is always false. A rejected stake is not silently resized or increased. A $1 balance will normally be rejected because the configured risk budget is below the $0.35 minimum.

This endpoint is useful for validating account authorization, proposal availability and risk gating before any separate demo execution work is considered. The existing inspection endpoint remains available for proposal inspection without ledger-aware risk evaluation.


## Dual-account preflight

The authenticated `POST /v1/deriv/preflight/{account_type}` endpoint supports the user's explicit `demo` or `real` selection. It verifies that the selected account ID belongs to the requested account type, obtains a short-lived account OTP, checks the account balance, requests a fresh proposal, and applies the persistent ledger's account-specific risk context. The response states `order_submitted: false`; this endpoint never places a trade.

The existing `POST /v1/deriv/demo/preflight` endpoint remains for backward compatibility. The risk evaluator no longer rejects real-account snapshots merely because they are real; the same configured risk checks apply to either account type. Real-money use still requires explicit user authorization and independent safeguards.

**Remaining before the Python engine can be called operational:** broker order submission, persistent submission/reconciliation workflow, account-type-verified contract monitoring for both account types, account-type persistence in the order ledger, SmartTrader-to-Python service integration, a deployed Python runtime, and end-to-end verification. This PR does not claim those pieces are complete.


## Dual-account contract monitoring

The authenticated `POST /v1/deriv/{account_type}/contracts/{order_id}/refresh` route supports explicitly selected `demo` and `real` monitoring. Before requesting a contract snapshot, the service verifies that the authorized Deriv account ID exists and its broker-reported account type matches the requested mode, then checks that the short-lived WebSocket URL belongs to that same mode. The legacy `POST /v1/deriv/demo/contracts/{order_id}/refresh` route remains as a Demo compatibility wrapper.

A settled broker snapshot is recorded in the existing order journal. This is monitoring/reconciliation only; it does not create or submit a broker order. The current journal schema still keys records by account ID and does not persist account type on each order, so a follow-up migration is required before claiming full account-type isolation for historical order/risk accounting.


### Account-type-scoped order ledger

Order intents now persist an explicit \`account_type\` (\`demo\` by default for backward compatibility). Existing SQLite databases are migrated in place: legacy rows are classified as Demo, and new risk-context queries are scoped by both account type and account ID. Contract refresh rejects a route whose selected account type does not match the journaled order. This separates Demo and Real trade counts, unresolved exposure, and realized daily P/L when account IDs coincide. The legacy SQLite uniqueness constraint remains stricter than the new account-type scope for reusing an identical idempotency key across account modes; use distinct keys across Demo and Real.
