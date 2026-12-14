from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from math import isfinite
from typing import Deque


@dataclass(frozen=True, slots=True)
class Tick:
    symbol: str
    quote: float
    epoch: int
    tick_id: str | None = None

    def __post_init__(self) -> None:
        if not self.symbol or len(self.symbol) > 30:
            raise ValueError("Invalid market symbol")
        if not isfinite(self.quote) or self.quote <= 0:
            raise ValueError("Tick quote must be a finite positive number")
        if isinstance(self.epoch, bool) or self.epoch < 0:
            raise ValueError("Tick epoch must be a non-negative integer")


class TickStream:
    """Bounded, ordered tick intake. Duplicate and out-of-order ticks are rejected."""

    def __init__(self, symbol: str, capacity: int = 20_000) -> None:
        if capacity < 2:
            raise ValueError("capacity must be at least 2")
        self.symbol = symbol
        self._ticks: Deque[Tick] = deque(maxlen=capacity)
        self._seen_ids: set[str] = set()
        self._last_epoch = -1
        self.duplicates = 0
        self.out_of_order = 0
        self.invalid = 0

    def ingest(self, tick: Tick) -> bool:
        if tick.symbol != self.symbol:
            self.invalid += 1
            return False
        if tick.tick_id and tick.tick_id in self._seen_ids:
            self.duplicates += 1
            return False
        if tick.epoch < self._last_epoch:
            self.out_of_order += 1
            return False
        if tick.epoch == self._last_epoch and self._ticks and tick.quote == self._ticks[-1].quote:
            self.duplicates += 1
            return False
        self._ticks.append(tick)
        self._last_epoch = tick.epoch
        if tick.tick_id:
            self._seen_ids.add(tick.tick_id)
        # Bound the ID cache to the same order of magnitude as retained ticks.
        if len(self._seen_ids) > self._ticks.maxlen:
            retained = {item.tick_id for item in self._ticks if item.tick_id}
            self._seen_ids.intersection_update(retained)
        return True

    @property
    def latest(self) -> Tick | None:
        return self._ticks[-1] if self._ticks else None

    def snapshot(self) -> tuple[Tick, ...]:
        return tuple(self._ticks)

    def is_stale(self, now_epoch: int, max_age_seconds: int = 15) -> bool:
        latest = self.latest
        return latest is None or now_epoch - latest.epoch > max_age_seconds
