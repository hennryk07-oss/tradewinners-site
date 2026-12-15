from __future__ import annotations
from dataclasses import asdict
from .contracts import MarketTick
MAX_TICK_AGE_SECONDS = 3
def validate_market_tick(tick: MarketTick, *, now_epoch: int) -> dict:
    if not tick.symbol or not tick.sequence_id:
        raise ValueError("Tick symbol and sequence ID are required.")
    if tick.epoch <= 0 or tick.epoch > now_epoch + 1:
        raise ValueError("Tick timestamp is invalid or in the future.")
    if now_epoch - tick.epoch > MAX_TICK_AGE_SECONDS:
        raise ValueError("Market tick is stale; no signal may be authorized.")
    return asdict(tick)
