# TradeWinners Python market analysis — Phase 2

This phase adds a deterministic market-analysis module to the existing Python background Worker.

## Current capabilities
- Recent 10-tick versus 30-tick mean comparison.
- Recent return mean and volatility estimate.
- Descriptive regime labels: trending, range-bound, high-volatility.
- Directional watch labels for non-digit contracts.
- Conservative HOLD for digit contracts and elevated volatility.
- Minimum sample checks and input validation.

## Important boundaries
- A WATCH label is research telemetry, not a validated trading edge or a Deriv order instruction.
- Digit frequencies are descriptive; they do not predict the next digit.
- The Python Worker still has no execution authority and cannot submit Deriv BUY requests.
- The existing JavaScript Deriv client remains the current execution path.
- Real-money autonomous execution is not enabled.

## Next required phase
Before Python can become the primary decision and execution service, implement a strategy-specific signal contract, server-side risk checks, demo-only Deriv BUY adapter, persistent idempotency, authoritative contract reconciliation, and end-to-end demo tests. Deploy and verify these changes before considering any live-account capability.
