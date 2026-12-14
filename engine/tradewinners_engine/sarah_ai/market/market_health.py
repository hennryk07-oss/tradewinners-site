from __future__ import annotations

from dataclasses import dataclass
from math import isfinite


@dataclass(frozen=True, slots=True)
class MarketHealth:
    healthy: bool
    status: str
    reason: str
    last_tick_epoch: int | None
    tick_age_seconds: int | None


def assess_market_health(*, last_tick_epoch: int | None, now_epoch: int,
                         max_tick_age_seconds: int = 15,
                         abnormal_price: bool = False,
                         feed_connected: bool = True) -> MarketHealth:
    if not feed_connected:
        return MarketHealth(False, "OFFLINE", "Deriv market connection is unavailable.", last_tick_epoch, None)
    if abnormal_price:
        return MarketHealth(False, "DEGRADED", "Market data failed price-integrity checks.", last_tick_epoch, None)
    if last_tick_epoch is None:
        return MarketHealth(False, "STARTING", "No genuine Deriv tick has been received.", None, None)
    age = now_epoch - last_tick_epoch
    if age < 0:
        return MarketHealth(False, "DEGRADED", "Market tick timestamp is in the future.", last_tick_epoch, age)
    if age > max_tick_age_seconds:
        return MarketHealth(False, "STALE", "No sufficiently recent Deriv tick was received.", last_tick_epoch, age)
    return MarketHealth(True, "CONNECTED", "Deriv market data is fresh.", last_tick_epoch, age)
