# Durable account risk context

The order journal now derives the daily risk counters used by execution from persisted
broker-order lifecycle records. Call `OrderLedger.risk_context(account_id)` to obtain:

- `trades_today`: orders submitted or attempted since 00:00 UTC; PREPARED intents are excluded.
- `open_trades`: SUBMITTING, OPEN, and UNKNOWN orders. UNKNOWN counts as exposure because
  the broker may have accepted a request even if the response was lost.
- `realized_daily_pnl`: sum of finite numeric profit values on orders settled since 00:00 UTC.
- `as_of` and `timezone`: the UTC snapshot boundary.

The method reads the journal; it does not accept client-supplied risk counters and does not
submit broker requests. Settlement timestamps use the order's UTC `updated_at` value.

This is a prerequisite for a future demo BUY flow, not a BUY implementation. Before BUY is
added, execution must also use a freshly fetched proposal, a user-approved maximum price,
verified demo-account balance/currency, the risk profile, and the atomic submission claim.
No live-account execution is enabled.
