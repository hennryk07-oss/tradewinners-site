# Persistent order ledger (demo execution foundation)

This module adds the durable order journal required before broker execution is enabled.

## What it does
- Stores order intents and state transitions in SQLite.
- Enforces a unique account plus idempotency-key constraint.
- Returns the original order for an identical retry and rejects key reuse with a different payload.
- Uses an atomic state transition to let only one worker claim a prepared order.
- Records append-only lifecycle events.
- Records UNKNOWN outcomes so a timeout after a broker send is reconciled rather than blindly retried.
- Keeps access tokens and credentials out of order records.

## States
PREPARED -> SUBMITTING -> OPEN -> SETTLED

A lost broker response is recorded as UNKNOWN. Reconciliation may later confirm OPEN, SETTLED, or REJECTED. An unknown or submitting order is never automatically re-submitted.

## API
- POST /v1/orders/intents creates or retrieves an idempotent prepared intent.
- GET /v1/orders/{order_id} returns the stored order and event history.

Both routes require the engine API key. Creating an intent does not buy a contract.

## Persistence requirement
Set TRADEWINNERS_DATABASE_PATH to a database file on a persistent mounted volume. The default ./data/tradewinners.sqlite3 is suitable for local development only. Do not deploy this SQLite file on an ephemeral filesystem or share it across multiple hosts. For multi-instance production, use a managed transactional database such as PostgreSQL before enabling workers.

## Safety boundary
This PR deliberately does not submit Deriv BUY requests. The current Deriv adapter only verifies demo accounts and fetches proposals. Broker BUY, contract subscription/recovery, and full demo end-to-end tests must be implemented and validated as a separate next step. Real-account execution remains disabled.
