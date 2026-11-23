# TradeWinners Even/Odd Python Worker

Dedicated Cloudflare Python Worker for the 18-layer Even/Odd diagnostics.

## Runtime
- Cloudflare Python Workers via Pyodide and `pywrangler`.
- No Render URL or Python API secret.
- No public `workers.dev` endpoint; invoked through the main Worker's service binding.
- Strictly read-only: no proposal purchase, BUY, account mutation, or trade authorization.

## Deploy
From this directory, use a Python/Node environment with `uv` installed:

```sh
uv sync
uv run pywrangler deploy
```

Deploy this service before deploying the main Worker that binds to it. The service name must remain `tradewinners-even-odd-python`.

## Routes
- `GET /health`
- `POST /v1/parity/analyze`

The main Worker verifies the signed-in owner session and selected Deriv Demo/Real account against Deriv before forwarding analysis requests.
