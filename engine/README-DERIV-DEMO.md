# Deriv demo connection and proposal preview

This phase adds a server-side, demo-account-only Deriv connection check and price-proposal preview.

## Endpoint

POST /v1/deriv/demo/inspect

Requires the engine API key in the Authorization header. JSON body:

    {
      "access_token": "<short-lived user OAuth access token>",
      "account_id": "YOUR_DEMO_ACCOUNT_ID",
      "symbol": "R_100",
      "contract_type": "CALL",
      "stake": 0.35,
      "duration": 1,
      "duration_unit": "m"
    }

The service:
1. Uses the token only for the duration of the request; it does not write it to the database.
2. Retrieves the authenticated user's Options accounts.
3. Requires an exact account ID match and account_type=demo.
4. Requests a one-time WebSocket OTP and opens the returned demo-only WebSocket URL.
5. Retrieves the account balance and a live proposal.
6. Returns quote and balance data, but does not send a BUY request.

Real accounts are explicitly rejected. The token must never be logged or included in error responses. The caller must use HTTPS and must not persist the access token in browser storage.

## Current limitation

This is a proposal/connection phase only. It does not buy contracts, run an autonomous loop, persist open-contract state, or recover trades. Those require the next execution-intent/idempotency and monitoring integration, followed by demo end-to-end testing.
