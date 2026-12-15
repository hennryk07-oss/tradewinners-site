# SEVEN 7 layered digit-engine rebuild

## Scope and protected boundary

This rebuild targets every non-Sarah digit bot. The current repository's bot inventory names Smart Trader, Diamond, Hybrid AI, Flash AI, Classic Bot, Spin Bot, Speed Bot and AI Bot (eight names); the migration audit must reconcile the requested bot count against the actual product registry before assigning work. Sarah AI Raise/Fall is a protected, separate system: do not edit its dashboard, strategy, engine, sessions, account flow or execution path.

The dashboard remains a presentation layer. All intelligence, pattern analysis, strategy decisions, Python services, risk checks and execution orchestration run in background/system modules.

## Required architecture

Each digit bot owns an isolated set of layers and state. Do not put every bot's strategy or state into one shared monolithic engine.

Per-bot layers:

1. **Market input layer** — consumes the canonical Deriv tick stream; maintains symbol precision, sequence, freshness and per-symbol state.
2. **Digit feature layer** — derives last digits and bounded rolling features.
3. **Repetition-pattern layer** — measures repeated digits, adjacent pairs, streak lengths and sequence summaries. These are descriptive features, never a claim that a digit is due.
4. **Statistical analysis layer** — computes frequencies, uncertainty, transition counts, entropy, significance and walk-forward diagnostics.
5. **Python research layer** — retains the existing Python analytics engine for statistical research, backtesting and model evaluation; slow work cannot block tick ingestion or authorize orders.
6. **Regime/drift layer** — optional change-point and online-drift diagnostics; unstable conditions can pause evaluation.
7. **Candidate selection layer** — evaluates candidate digits 3–9 and ranks only candidates that meet configured evidence thresholds. Digits 0–2 are ineligible. No candidate is forced.
8. **Strategy adapter layer** — independently validates each bot's contract type, barrier semantics, duration and approved configuration. Candidate digit and contract barrier are distinct concepts.
9. **Python execution adapter layer** — retain the existing Python execution engine integration for each bot through its own adapter. It must not be removed during this rebuild.
10. **Risk authorization layer** — shared policy implementation with per-account and per-bot context; Demo-only, stake, balance, exposure, loss limits, cooldown, locks and emergency stop.
11. **Execution coordination layer** — idempotent intent, fresh proposal validation, BUY acknowledgement, ambiguous-timeout reconciliation and broker-confirmed settlement.
12. **Watchdog/health layer** — independent feed, Python-service, analysis, execution and settlement health checks.

Shared infrastructure may provide common transport, policy primitives and broker coordination, but every bot retains its own adapter, configuration, lifecycle, state and observability labels. One bot's decision must never trigger another bot's trade.

## Candidate selection semantics

- The engine evaluates candidate digits 3, 4, 5, 6, 7, 8 and 9 dynamically; there is no fixed Smart Trader entry trigger of digit 2.
- Contract type and barrier are validated separately. For example, a DIGITOVER barrier of 4 wins on expiry digits 5–9; the candidate digit must not be silently substituted for a barrier.
- Candidate ranking must use out-of-sample evidence, sample sufficiency, confidence bounds, regime stability, fresh proposal payout and expected value after the actual quote.
- Recent absence is not evidence that a digit is due.
- If no candidate passes every gate, return NO_QUALIFYING_SETUP.

## Migration and removal rules

Do not delete existing bot engines in a bulk change. For each bot:

1. Inventory all strategy engines, background tools, imports, API routes, Python endpoints and execution paths.
2. Build the replacement layers under that bot's own directory.
3. Add deterministic unit and property tests.
4. Run old/new shadow parity comparisons without allowing shadow output to place orders.
5. Connect the replacement to the bot's Python execution adapter and the Demo-only execution safeguards.
6. Run an independent Deriv Demo end-to-end test and verify contract ID, BUY acknowledgement, broker settlement and ledger reconciliation.
7. Remove the old bot-specific background modules only after all imports are migrated, tests pass and the replacement has broker-confirmed Demo evidence.

The Python analytics engine, Python execution engine, central risk policy, watchdog, shared market feed, D1 database, existing bindings and Sarah AI Raise/Fall system are not deletion targets.

## Safety and operational rules

- Demo-only enforcement must exist at the backend BUY boundary.
- Candidate digits below 3 are rejected at the backend gateway.
- Never increase stake after a loss.
- Never retry an ambiguous BUY until broker history has been reconciled.
- Use finite scan deadlines and bounded queues. Slow Python research and ML must not block live tick handling.
- Preserve existing accounts, OAuth, Telegram, Render, Cloudflare, D1 and website behavior.
- All strategy output remains labelled: **Illustrative strategy evaluation — not a live signal.**
- No fabricated ticks, signals, latency measurements, trades or settlements.

## Current implementation status

This document describes the target architecture, not a claim that the migration is complete. The first Smart Trader candidate-selection and repetition-pattern modules are isolated foundations; they are not yet wired into the live bot or execution path. Existing Smart Trader digit-2 trigger code and legacy background imports remain until the replacement is integrated and verified.

## Acceptance gates

A bot is complete only when its own layers are connected, its Python research and Python execution adapters remain functional, candidate digits 3–9 are evaluated dynamically, candidate/contract semantics are validated, risk and Demo-only checks pass, scan deadlines work, and independent broker-confirmed Demo settlement tests pass. Sarah AI Raise/Fall must remain unchanged throughout.
