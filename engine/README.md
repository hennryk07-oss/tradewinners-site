# TradeWinners Python Engine — Phase 1

This is the Python service foundation for TradeWinners SmartTrader. It is intentionally **not a live trading bot** and cannot submit Deriv BUY requests.

## Included

- FastAPI service with a locked-by-default API (TRADEWINNERS_ENGINE_API_KEY).
- Risk/stake preview that refuses live accounts, enforces broker minimums, balance, daily-loss, trade-count and open-trade limits, and never rounds a stake up.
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
