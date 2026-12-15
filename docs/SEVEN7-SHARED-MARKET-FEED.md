# SEVEN 7 shared Deriv market feed

## Scope of this phase

This phase introduces a single public Deriv tick stream per symbol, served by the existing `ODD_MASTER_WORKERS` Durable Object namespace. It does not replace authenticated Deriv sockets used for account authorization, proposals, buys, contract monitoring or settlements.

## Flow

1. The main Worker validates the symbol and forwards a WebSocket upgrade to the existing per-symbol Durable Object.
2. The Durable Object subscribes once to Deriv's public tick/history stream for that symbol.
3. It sends a bounded 300-tick initialization snapshot and broadcasts accepted live ticks to all connected consumers for that symbol.
4. The browser-side `SharedMarketFeedClient` keeps one WebSocket per symbol and fans validated events out to independent listeners.
5. `StrategyMarketScanner` consumes this stream when a production strategy session explicitly injects the shared feed. Historical samples warm up evidence only; only a fresh live event updates the live cursor.
6. The strategy's authenticated socket remains responsible for account state and contract availability/proposal/execution messages.

## Safety and bounded operation

- Allowed symbols are explicitly validated.
- Quotes are converted using Deriv's decimal-place precision; last-known history precision is used if the live tick frame omits it.
- Duplicate and out-of-order ticks are rejected by the Durable Object and the client.
- The browser client and Durable Object both have bounded reconnect budgets.
- A connection timeout is enforced in the client; stale ticks do not update a strategy's live cursor.
- Each consumer receives its own event callback and unsubscribe function. One callback throwing cannot interrupt other listeners.
- The shared feed has no account token, proposal, buy, sell or settlement authority.
- No dashboard or UI status is used as evidence of feed health.

## Current integration boundary

The shared feed is wired into the existing `StrategyBotSession` consumers (Diamond, Flash/Even-Odd, Speed and strategy-terminal sessions) through explicit injection. Digit-combination terminal sessions also receive the shared feed. Existing strategies and their contract rules are unchanged.

Smart Trader's independent multi-market scanner, Classic Bot, Spin Bot and AI Bot still require their own carefully tested migration to this feed or an engine-level adapter. This PR does not claim all eight bots have migrated.

## Operational note

The feed uses the existing `ODD_MASTER_WORKERS` Durable Object binding and existing Worker route; no new Durable Object class, D1 database, queue, service or secret is introduced. It is not yet a deployed production service until the main Worker is deployed with this change and live tick reception is verified from the deployed endpoint.
