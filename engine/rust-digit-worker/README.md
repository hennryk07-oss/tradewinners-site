# SEVEN 7 Rust Digit Worker

This Cloudflare Worker is a thin, read-only service adapter around the existing `seven7-digit-core` Rust library. It compiles to WebAssembly with `workers-rs` and is intended to be called through an internal Cloudflare Service Binding, not exposed as a public trading API.

## Endpoints

- `GET /health` — service health and explicit absence of execution authority.
- `POST /v1/analyze` — accepts one bounded batch of ordered quotes, applies the Deriv-provided decimal precision, extracts the last digit in Rust, rejects duplicate/out-of-order/invalid ticks, and returns rolling frequencies, streak, entropy and freshness.

Request body fields: `symbol`, `precision`, `now_epoch`, optional `max_age_seconds`, and `ticks` (each with `epoch` and `quote`). Maximum batch size is 10,000 observations.

## Safety

- No Deriv account token is accepted.
- No proposal or BUY operation exists.
- No account or bot strategy is changed.
- Every response has `execution_authority: none` and `trade_decision: not_authorized`.
- Invalid input, stale data and out-of-order observations cannot become a signal.

## Build and deploy

From this directory:

    cargo install worker-build@0.8.7
    worker-build --release
    npx wrangler deploy

The Worker is configured with `workers_dev = false`; attach it to the main Worker through a Cloudflare Service Binding before enabling any production caller. The central tick feed and strategy sessions must remain the source of truth. This adapter should receive already-validated bounded batches, not poll historical Deriv data.

## Parity

The Rust core and TypeScript central digit extractor consume the same fixture file at `engine/rust-digit-core/fixtures/digit-parity.csv`. Both test suites must pass before the service is wired into the shared market-data path.
