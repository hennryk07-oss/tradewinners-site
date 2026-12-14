# Render Python analysis service

This Blueprint deploys the existing FastAPI observer from `python-worker/` as a
separate Render web service named `seven7-python-analysis`.

## What this first Render deployment does

- Hosts the bounded Python observer endpoints for Smart Trader, Flash AI, and AI Bot.
- Uses NumPy and Pandas for descriptive return, rolling-mean, and volatility calculations.
- Exposes `GET /health` for Render health checks.
- Does not store Deriv access tokens, persist an order ledger, approve trades, or submit Deriv BUY requests.
- Does not change Sarah AI's existing TypeScript analysis or execution path.

## Deploy

1. In Render, choose **New → Blueprint** and select this repository.
2. Render reads the root `render.yaml` and creates the free `seven7-python-analysis` web service.
3. Wait for the first deploy to finish.
4. Check the service's `/health` endpoint. It must report `status: healthy`,
   `role: shadow_observer`, and `execution_authority: none`.

The free instance can spin down when idle, so its first request after inactivity may
be delayed. It has no persistent disk. This is acceptable only for stateless
observation; do not point the production BUY/execution bridge or persistent risk
ledger at this service.

## Observer endpoints

- `POST /v1/ai-bot/observe`
- `POST /v1/smart-trader/observe`
- `POST /v1/flash-ai/observe`

These endpoints return descriptive telemetry only. Their outputs are not trade
instructions. Digit-frequency statistics do not predict the next digit.

## Next integration gate

Do not connect the Render observer as an execution authority. Before any bot uses
it in a decision path, add and test a strategy-specific signal contract for that
bot. Before the existing Python BUY engine is hosted on Render, it needs persistent
storage for its SQLite order ledger (a paid Render disk or a properly configured
managed database) and a separate Demo end-to-end test of proposal, idempotent BUY,
contract settlement, and broker reconciliation. Do not enable Real execution as
part of this observer deployment.
