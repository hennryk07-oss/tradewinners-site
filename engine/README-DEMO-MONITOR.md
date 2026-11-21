# Demo contract monitoring and reconciliation

This layer adds an authenticated, read-only contract status refresh for orders already recorded as OPEN.

## Endpoint

POST /v1/deriv/demo/contracts/{order_id}/refresh

Requires the engine API key in the Authorization header and a short-lived Deriv OAuth access token in the request body. The token is never written to the order ledger.

The service:
1. Loads the order from the persistent ledger.
2. Requires its state to be OPEN and uses the stored account and contract IDs.
3. Re-verifies that the exact Deriv account is a demo account.
4. Requests a fresh one-time WebSocket URL.
5. Fetches the specific contract using proposal_open_contract.
6. If Deriv reports is_sold=true, records the settlement snapshot in the order ledger.

Call the endpoint again to refresh an open contract. This is a polling interface, not a continuously running background worker.

## Safety boundary

- Read-only: this endpoint never buys, sells, or modifies a contract.
- Real accounts are rejected.
- It cannot monitor orders without a broker-confirmed contract ID.
- Tokens are request-scoped and are not persisted.
- The demo BUY executor and automated background polling worker are separate future stages.
