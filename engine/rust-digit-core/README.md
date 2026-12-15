# SEVEN 7 Rust Digit Core (Phase 1)

This crate is the first native Rust component in the multi-engine rollout. It is a
small, deterministic analysis library intended to sit beside the existing
Cloudflare Worker, D1 database, Python services, Deriv WebSocket integration and
eight existing bot strategies.

## Current scope

- Bounded per-instance tick window (maximum 10,000 samples).
- Tick validation, duplicate rejection and out-of-order rejection.
- Rolling digit counts and frequencies.
- Current repeated-digit streak length.
- Normalized Shannon entropy as a descriptive statistic.
- Explicit freshness status; stale or future observations are never marked fresh.
- No prediction, no signal generation and no order submission.

## Test

Run from this directory:

    cargo test

## Integration boundary

This is a library, not a deployed network service. It is not yet called by the
website or Telegram bot. The next integration phase must expose it behind an
authenticated, bounded internal API or compile it to a Worker-compatible WASM
module, then compare its output with the existing TypeScript central tick store.

The Deriv feed remains the source of truth. Subscribe to live ticks and avoid
polling historical data in the decision loop. A signal must be rejected when its
market cursor is stale, the stream is disconnected, or the strategy's own
bounded evaluation deadline expires.

## Execution safety

This crate cannot buy contracts. The existing Deriv execution gateway remains the
only order path. Before a Demo purchase is enabled, the gateway must verify the
linked account is Demo, obtain a fresh proposal, apply risk checks, persist an
idempotent intent, buy by proposal ID exactly once, monitor the resulting
contract subscription, and reconcile the final broker settlement. An ambiguous
buy timeout must be reconciled against the Deriv statement before any retry.

No Real-account execution is enabled by this phase.
