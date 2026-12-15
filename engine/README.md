# TradeWinners Python Engine — Risk-Gated Execution

This Python service supports account-aware risk checks, broker reconciliation, contract monitoring, and a risk-gated Deriv BUY endpoint for explicitly selected Demo and Real accounts. The BUY route is implemented but is not operational until this service is deployed with persistent storage and the Worker secrets/variables are configured and verified.

## Included

- FastAPI service with a locked-by-default API (TRADEWINNERS_ENGINE_API_KEY).
- Risk/stake preview for demo and real account snapshots; enforces broker minimums, balance and daily-loss limits; it does not impose daily trade-count or concurrent-open-trade caps, and never rounds a stake up.
- Session coordinator with stop and latched emergency-stop behavior.
- Runtime capability detection for NautilusTrader, Freqtrade, Backtrader and QuantConnect LEAN. Detection is not an integration claim.
- Docker image for a separate Python compute host.
- Unit tests for risk and session invariants.

## No-cost deployment

A persistent OCI Always Free VM deployment with Docker Compose and an optional Cloudflare Tunnel is documented in [deploy/oci-always-free.md](deploy/oci-always-free.md). The Compose setup keeps SQLite on a persistent Docker volume and does not expose the engine port publicly.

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
- POST /v1/deriv/{account_type}/execute (`demo` or `real`; risk-gated, idempotent BUY)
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
- Deriv Direct Execution: a risk-gated, account-verified Python BUY endpoint and SmartTrader route are implemented. Production activation still requires a deployed Python runtime with persistent storage, Worker secrets/variables, automated tests, and verified Demo end-to-end execution before any deliberate Real-account use.

Do not describe any framework as integrated or any trade as executed until those adapters and tests exist.


## Demo preflight endpoint

The authenticated `POST /v1/deriv/demo/preflight` endpoint combines the existing demo-account verification and fresh proposal lookup with the persistent order-ledger risk context. It evaluates the requested stake against the default risk profile (2% risk budget, $0.35 minimum stake, $10 maximum stake and 5% daily-loss limit). Daily trade-count and concurrent-open-trade caps are not applied.

The response includes the fresh proposal and a structured risk decision. This is a **preflight only**: it never submits an order, and `order_submitted` is always false. A rejected stake is not silently resized or increased. A $1 balance will normally be rejected because the configured risk budget is below the $0.35 minimum.

This endpoint is useful for validating account authorization, proposal availability and risk gating before any separate demo execution work is considered. The existing inspection endpoint remains available for proposal inspection without ledger-aware risk evaluation.


## Dual-account preflight

The authenticated `POST /v1/deriv/preflight/{account_type}` endpoint supports the user's explicit `demo` or `real` selection. It verifies that the selected account ID belongs to the requested account type, obtains a short-lived account OTP, checks the account balance, requests a fresh proposal, and applies the persistent ledger's account-specific risk context. The response states `order_submitted: false`; this endpoint never places a trade.

The existing `POST /v1/deriv/demo/preflight` endpoint remains for backward compatibility. The risk evaluator no longer rejects real-account snapshots merely because they are real; the same configured risk checks apply to either account type. Real-money use still requires explicit user authorization and independent safeguards.

**Remaining before the Python engine can be called operational:** deploy the Python runtime with persistent storage, configure Worker variables/secrets and the matching host API key, run automated tests, and verify a complete Demo execution/settlement/reconciliation cycle. Real remains selectable but should not be used for verification until Demo is confirmed.


## Dual-account contract monitoring

The authenticated `POST /v1/deriv/{account_type}/contracts/{order_id}/refresh` route supports explicitly selected `demo` and `real` monitoring. Before requesting a contract snapshot, the service verifies that the authorized Deriv account ID exists and its broker-reported account type matches the requested mode, then checks that the short-lived WebSocket URL belongs to that same mode. The legacy `POST /v1/deriv/demo/contracts/{order_id}/refresh` route remains as a Demo compatibility wrapper.

A settled broker snapshot is recorded in the existing order journal. This is monitoring/reconciliation only; it does not create or submit a broker order. The current journal schema still keys records by account ID and does not persist account type on each order, so a follow-up migration is required before claiming full account-type isolation for historical order/risk accounting.


### Account-type-scoped order ledger

Order intents now persist an explicit \`account_type\` (\`demo\` by default for backward compatibility). Existing SQLite databases are migrated in place: legacy rows are classified as Demo, and new risk-context queries are scoped by both account type and account ID. Contract refresh rejects a route whose selected account type does not match the journaled order. This separates Demo and Real trade counts, unresolved exposure, and realized daily P/L when account IDs coincide. The SQLite idempotency key is scoped by account type and account ID, so Demo and Real can safely use the same key even when their account IDs coincide. Existing databases are migrated in place by rebuilding the order table while preserving order events and existing order records.

## Cloudflare-to-Python preflight bridge

The Worker now exposes an authenticated server-to-server proxy at
`POST /api/smart-trader/python-preflight/demo` and
`POST /api/smart-trader/python-preflight/real`. It forwards the selected account,
proposal parameters, and the user's short-lived Deriv access token to the separately
hosted FastAPI engine. The engine API key stays in a Cloudflare Worker secret and is
never sent to the browser. The Python service independently verifies the selected
Deriv account type before returning a risk decision.

Configure the Worker only after deploying this FastAPI service to an HTTPS Python
host:

- Set the Worker variable `PYTHON_RISK_ENGINE_URL` to the service base URL, for
  example `https://your-python-service.example` (no trailing API path required).
- Set the Worker secret `TRADEWINNERS_ENGINE_API_KEY` to the exact same strong
  value as the Python host's `TRADEWINNERS_ENGINE_API_KEY`.
- Keep the Python host's SQLite database on persistent storage; an ephemeral
  container filesystem would lose the risk ledger after a restart.

For Cloudflare, use the Workers settings UI or Wrangler:
`wrangler secret put TRADEWINNERS_ENGINE_API_KEY`. Configure
`PYTHON_RISK_ENGINE_URL` as a Worker variable. Never place either value in
frontend code, a committed `.env` file, or a public build variable.

The preflight bridge is called by SmartTrader before an eligible proposal is purchased. The later Python execution route obtains its own fresh proposal and repeats the risk check immediately before submission. If the Worker explicitly reports that the Python host is not configured, SmartTrader may use the existing JavaScript executor; ambiguous execution outcomes and other errors never trigger a second BUY. Deployment and end-to-end verification are still required before claiming production Python execution.

## SmartTrader preflight integration

SmartTrader now requests the Python account preflight before it asks Deriv for the final streaming proposal for supported contracts: CALL, PUT, DIGITEVEN, DIGITODD, DIGITOVER, DIGITUNDER, DIGITMATCH and DIGITDIFF. Digit contracts pass their selected 0–9 barrier through the authenticated Worker proxy to the Python proposal lookup. A rejected risk decision stops that entry; no stake is silently increased or resized.

SmartTrader now routes supported contract purchases exclusively through the authenticated Cloudflare Worker proxy to the Python `/v1/deriv/{account_type}/execute` endpoint. The browser no longer submits Deriv BUY requests directly. Python verifies the selected account mode, obtains its own fresh proposal, evaluates the account-scoped risk gate, persists and claims an idempotency key, then submits at most one BUY. The Worker supplements Python's ledger context with account-scoped D1 activity.\n\n**Fail-closed execution policy:** if the Python host is missing, unavailable, rejects the request, times out, returns an uncertain outcome, or cannot confirm the contract, SmartTrader stops and does not fall back to a browser-side JavaScript BUY. Users must reconcile the Deriv account before retrying an uncertain execution. This avoids bypassing risk checks and prevents accidental duplicate purchases.\n\nThe current risk context combines the Python SQLite order ledger, eligible fresh complete Deriv broker reconciliation, and Cloudflare D1 client-reported trade events. D1 rows are not independently verified broker statements; account-wide risk accuracy still depends on complete broker reconciliation.

The Python service must be deployed and both Worker settings configured before successful preflight responses can occur. This integration has not yet been verified against live Demo or Real accounts.

## Follow-up validation fix

The Cloudflare Worker proxy validates the same ten contract types supported by the Python preflight, including Digit Over, Under, Matches and Differs. It also rejects missing or out-of-range (0–9) barriers for those four contracts before forwarding the request. This keeps the Worker boundary aligned with the Python request model.

## Cloudflare D1 risk-context supplement

The Worker now queries the selected account's Cloudflare D1 `trade_executions` journal before forwarding a Python preflight request. It passes today's UTC trade count, current open/unknown count, and negative realized P/L for the selected Demo or Real account. Python combines these with its SQLite ledger conservatively: trade and open counts use the larger source, and realized P/L uses the more negative value. Positive D1-reported profit never offsets a loss. The Worker returns 503 if it cannot read the D1 journal, allowing the existing frontend's documented fallback behavior.

**Important trust limitation:** D1 trade rows are currently written from authenticated browser-reported Deriv events (`source='deriv-client-event'`). They are not independently verified against a complete Deriv statement. This supplement improves continuity between the JavaScript executor and Python preflight, but it is not an authoritative account-wide risk ledger and must not be represented as one. Broker-side reconciliation of all trades, settlements, and open contracts remains required. Demo and Real rows are filtered by the verified account ID and account type.


## Read-only Deriv broker reconciliation preview

The authenticated `POST /v1/deriv/{account_type}/reconciliation/preview` endpoint retrieves a broker-side snapshot for the explicitly selected `demo` or `real` account. Its request contains `access_token`, `account_id`, and UTC epoch-second `date_from` / `date_to` values.

The service verifies the selected account ID and Deriv-reported account type, obtains a short-lived OTP WebSocket URL, checks that URL's Demo/Real mode, then reads:

- `portfolio: 1` for currently open positions;
- `profit_table: 1` for closed-trade profit records, with `description: 1`, `sort: "DESC"`, and `limit: 500` per page.

Profit Table's documented maximum page size is 500. The reader advances `offset` until a short page is returned, with a hard 10,000-record ceiling. If that ceiling is reached while a full page is still being returned, the response marks `profit_table_complete: false` and `profit_table_truncated: true`; callers must not treat that snapshot as complete history.

This endpoint is read-only with respect to Deriv trading: it does not create or submit BUY/SELL requests. After the verified broker read succeeds, the returned snapshot is imported into the Python SQLite reconciliation tables. It does not modify D1 or local order statuses. The Worker proxy and SmartTrader refresh flow are documented below. Access tokens and OTP WebSocket URLs are not returned in the response.


## Durable broker reconciliation import

A successful authenticated `POST /v1/deriv/{account_type}/reconciliation/preview` now imports the returned broker snapshot into SQLite after Deriv account verification and retrieval succeed. The schema adds `broker_reconciliation_snapshots` and `broker_contracts`; broker contract rows are deduplicated by `(account_type, account_id, contract_id)`. Repeated snapshots update the existing broker contract, and a later closed Profit Table record advances an earlier open portfolio record to `closed`.

The import response reports locally matched contracts, broker contracts absent from the Python order ledger, and obvious broker/local status mismatches. These are reconciliation observations only: the importer does not silently change local order states, mark unmatched orders settled, or submit BUY/SELL requests. Broker snapshots are kept separate for Demo and Real even if account IDs happen to match.

Use authenticated `GET /v1/deriv/{account_type}/reconciliation/summary/{account_id}` to retrieve persisted open/closed broker-contract counts and the latest snapshot metadata.

**Risk-gate limitation:** broker records are consumed by preflight only when the latest snapshot is complete, covers the full current UTC day, and is no more than five minutes old. A truncated or partial snapshot is never treated as complete account history. Matching local and broker contracts are deduplicated by contract ID. This improves the risk context but does not claim a fully authoritative risk gate or live account verification.


## Fresh broker-backed risk context

Python preflight can now use imported Deriv reconciliation records only when the latest snapshot is marked complete, covers the current UTC day from midnight through the preflight time, and is no more than five minutes old. Each imported contract records the snapshot in which it was last observed, so an old open position is not mistaken for a currently open position after a newer portfolio read. Contract IDs are unioned with matching local ledger records to avoid counting the same contract twice; unresolved local orders remain counted conservatively when broker and local status disagree.

Daily realized P/L uses broker-reported profit when present (otherwise sell price minus buy price) for closed contracts sold during the UTC day, plus settled local orders that have no matching broker contract ID. The broker snapshot is ignored for risk calculations when it is stale, incomplete, or does not cover the required UTC interval; the existing local-ledger and D1 supplement remain in use. Demo and Real are queried independently.

This improves broker-backed risk context but is not a guarantee of perfect account-wide reconciliation: it depends on a complete Deriv Profit Table response, a current Portfolio response, correct broker timestamps, and a deployed Python service with persistent storage. The reconciliation feature itself is read-only. Tests are added for freshness, completeness, contract deduplication, and Demo/Real isolation, but must be run in CI or a local Python environment before release.


## SmartTrader broker reconciliation bridge

The Cloudflare Worker exposes authenticated, same-origin routes:

- `POST /api/smart-trader/python-reconciliation/demo`
- `POST /api/smart-trader/python-reconciliation/real`

The browser sends only the selected `account_id` and its short-lived Deriv bearer token in the Authorization header. The Worker requires the existing SmartTrader owner-access cookie, independently verifies that Deriv reports the selected account type, and forwards the request to the configured Python host using the server-side engine API key. The Worker chooses the current UTC midnight as `date_from` and a short future upper bound as `date_to` so network latency does not make the snapshot appear to end before the subsequent preflight. The response exposed to the browser contains only import counts and completeness metadata, not the full trade history.

SmartTrader attempts this reconciliation before the selected-account Python preflight. A complete snapshot is refreshed at most once every four minutes per selected account; failed or incomplete attempts are retried after one minute. Demo and Real use separate cache keys. Reconciliation failure is logged and does not disable the existing JavaScript executor; the following preflight still runs and can use its available Python SQLite/D1 context. A successful broker snapshot is eligible for broker-backed risk only while it remains within the Python engine's five-minute freshness window and passes the full-UTC-day completeness checks.

This reconciliation bridge does not itself submit BUY/SELL orders. Python BUY submission is implemented separately through the authenticated execution endpoint documented below. The JavaScript executor remains available only as the explicit not-configured fallback; Demo and Real remain selectable. The integration requires the separate Python FastAPI host and Worker variables/secrets described above. No live Demo/Real run or deployment verification is claimed.


## Python BUY execution and duplicate protection

The authenticated `POST /v1/deriv/{account_type}/execute` endpoint supports the explicitly selected `demo` or `real` account. The Cloudflare Worker exposes matching same-origin routes `/api/smart-trader/python-execute/demo` and `/api/smart-trader/python-execute/real`. The browser forwards the selected account's short-lived Deriv token to the Worker; the Worker verifies the account mode and forwards the token server-to-server with the private engine API key.

Python opens a single selected-account OTP WebSocket session, checks the account balance, requests a fresh proposal, applies the account-scoped risk gate, persists an order intent, and atomically claims its idempotency key before sending one BUY. The broker-confirmed contract ID is saved to the Python order ledger. This Worker route requires an explicit strategy identity: Smart Trader permits only DIGITOVER barrier 3 for 2 ticks, while Speed Bot retains DIGITUNDER barrier 8 for 1 tick. Other bots use their separate execution paths.

A repeated idempotency key never sends a second BUY. A confirmed broker rejection is journaled REJECTED. If the BUY may have reached Deriv but its response is lost, the order is journaled UNKNOWN and is not retried automatically; reconcile the selected account before taking further action. Smart Trader uses the Python execution route exclusively. If the Python host is unavailable or unconfigured, execution remains disabled; there is no browser BUY fallback. A timeout, uncertain response, risk rejection, account mismatch, or other execution error never falls through to a second BUY.

The Python endpoint and UI integration are code changes only. They do not deploy the Python FastAPI service, provision a free host, configure Worker secrets, or prove a live trade. Before enabling Python execution, deploy the service on a Python-capable host with persistent SQLite storage, configure `PYTHON_RISK_ENGINE_URL` and `TRADEWINNERS_ENGINE_API_KEY` in Cloudflare and the matching engine secret, then verify Demo end-to-end. Only after Demo verification should Real be deliberately selected and tested with a minimal acceptable stake. No profitability is guaranteed.


## Smart Trader Over 3 execution lock

The authenticated Worker execution route requires an explicit strategy identity. Smart Trader requests are rejected unless the contract is exactly `DIGITOVER`, barrier `3`, duration `2`, duration unit `t`; Speed Bot retains its separate `DIGITUNDER`, barrier `8`, one-tick contract. The Worker checks the request before forwarding it, and the Python execution API repeats the same policy check before opening a Deriv execution session.

Python also validates the proposal's `echo_req` against the requested contract, market, stake, currency, barrier and duration, and rejects missing/stale proposal timestamps or expired quotes before claiming and submitting a BUY. The order ledger still atomically claims idempotency and journals uncertain outcomes as UNKNOWN; no automatic second BUY is permitted.

Smart Trader's 13-market scanner now uses the central per-symbol tick store and a bounded, coalescing background-analysis queue. A live Over 3 tick is eligible only after the two-tick, candidate-conditioned out-of-sample evidence and favourable-regime checks pass, in addition to Deriv contract availability and tick freshness. The Smart Trader session trade-count cap has been removed; existing stake, account, daily-loss and execution-integrity checks remain. These statistics describe historical observations and do not guarantee future outcomes.

## SEVEN 7 Sniper Digit Match — local TypeScript and Deriv execution

The Sniper Matches browser workflow no longer calls the FastAPI Python analysis, session-coordination, execution, or settlement endpoints. Its Cloudflare Worker proxy routes under `/api/sniper-digit-match/python-*` have been removed.

Sniper now:

- Builds digit rankings and forward-test observations locally in TypeScript from verified Deriv ticks.
- Requests fresh one-tick `DIGITMATCH` proposals directly from its authenticated Deriv WebSocket.
- Sends the approved `buy` request directly over that same Deriv WebSocket, using the exact streamed proposal ID and ask price.
- Confirms the broker contract ID from Deriv's BUY response and monitors settlement through `proposal_open_contract`.
- Retains its Demo-only start guard, fixed-stake and balance checks, loss/target stops, duplicate-signal cooldown, uncertain-execution lock, and D1 trade/event journal. The Python execution gate does not impose a concurrent-open-trade cap; Deriv's own broker/account restrictions can still reject a BUY.

The Python Sniper endpoints and analysis module are legacy server-side code and are not part of the active Sniper request path. The shared Python risk/execution service remains available to other supported bots; this change does not remove or reconfigure it.

Local historical rankings and forward-test statistics are diagnostics, not calibrated probabilities or guarantees. Direct browser execution does not provide the former Python service's independent account-wide ledger checks. Keep Sniper in Demo and verify a broker-confirmed Demo purchase and settlement before considering any further rollout.


## SEVEN 7 shadow intelligence package

The authenticated `POST /v1/intelligence/shadow` endpoint accepts a bounded, ordered batch of tick digits and returns descriptive digit statistics, Over-barrier historical outcomes, Wilson confidence intervals, chi-square diagnostics, Markov transitions, and optional change-point/HMM diagnostics. It is a shadow-analysis endpoint only: it has no order submission code and always returns `execution_authority: none`.

Install optional analytics dependencies with:

    pip install -e '.[intelligence]'

The optional intelligence group includes NumPy, SciPy, Pandas, Numba, scikit-learn, River, ruptures and hmmlearn. Offline research dependencies are separate:

    pip install -e '.[research]'

XGBoost and LightGBM are research-only extras. Neither online nor offline model output is an execution authorization. The River adapter evaluates predictions prequentially and latches a shadow-model suspension when ADWIN detects drift. The current API replays only the supplied bounded batch; persistent online learning state is not claimed until a durable model-state store is connected.

These diagnostics are deliberately outside the tick-to-buy critical path. A timeout or missing optional dependency must never delay or force a trade.
