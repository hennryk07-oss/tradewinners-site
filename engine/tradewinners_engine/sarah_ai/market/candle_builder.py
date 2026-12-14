from __future__ import annotations

from dataclasses import dataclass
from math import isfinite
from typing import Iterable

from .tick_stream import Tick


@dataclass(frozen=True, slots=True)
class Candle:
    symbol: str
    interval: int
    epoch: int
    open: float
    high: float
    low: float
    close: float
    tick_count: int
    complete: bool = False

    def __post_init__(self) -> None:
        values = (self.open, self.high, self.low, self.close)
        if self.interval <= 0 or self.epoch < 0 or self.tick_count < 1:
            raise ValueError("Invalid candle metadata")
        if not all(isfinite(value) and value > 0 for value in values):
            raise ValueError("Candle prices must be finite and positive")
        if self.high < max(self.open, self.close, self.low):
            raise ValueError("Candle high is inconsistent")
        if self.low > min(self.open, self.close, self.high):
            raise ValueError("Candle low is inconsistent")


class CandleBuilder:
    """Builds epoch-aligned OHLC candles from real ticks; no synthetic fill is performed."""

    def __init__(self, symbol: str, interval: int) -> None:
        if interval not in {60, 300, 900, 1800, 3600}:
            raise ValueError("Unsupported candle interval")
        self.symbol = symbol
        self.interval = interval
        self._current: Candle | None = None
        self._completed: list[Candle] = []
        self._last_tick_epoch = -1

    def ingest(self, tick: Tick) -> Candle | None:
        if tick.symbol != self.symbol:
            raise ValueError("Tick symbol does not match candle builder")
        if tick.epoch < self._last_tick_epoch:
            return None
        if tick.epoch == self._last_tick_epoch and self._current and tick.quote == self._current.close:
            return None
        self._last_tick_epoch = tick.epoch
        bucket = tick.epoch - (tick.epoch % self.interval)
        if self._current is None:
            self._current = self._new_candle(bucket, tick.quote)
            return None
        if bucket < self._current.epoch:
            return None
        if bucket == self._current.epoch:
            c = self._current
            self._current = Candle(c.symbol, c.interval, c.epoch, c.open,
                                   max(c.high, tick.quote), min(c.low, tick.quote),
                                   tick.quote, c.tick_count + 1, False)
            return None
        completed = Candle(self._current.symbol, self._current.interval, self._current.epoch,
                           self._current.open, self._current.high, self._current.low,
                           self._current.close, self._current.tick_count, True)
        self._completed.append(completed)
        self._current = self._new_candle(bucket, tick.quote)
        return completed

    def _new_candle(self, epoch: int, quote: float) -> Candle:
        return Candle(self.symbol, self.interval, epoch, quote, quote, quote, quote, 1, False)

    @property
    def current(self) -> Candle | None:
        return self._current

    def completed(self) -> tuple[Candle, ...]:
        return tuple(self._completed)

    def reconcile(self, broker_candles: Iterable[Candle]) -> int:
        """Replace matching completed local candles with broker-authoritative OHLC rows."""
        authoritative = {c.epoch: c for c in broker_candles if c.symbol == self.symbol
                         and c.interval == self.interval and c.complete}
        if not authoritative:
            return 0
        merged: dict[int, Candle] = {c.epoch: c for c in self._completed}
        merged.update(authoritative)
        before = len(self._completed)
        self._completed = [merged[key] for key in sorted(merged)]
        return sum(1 for epoch, candle in authoritative.items()
                   if epoch not in {c.epoch for c in self._completed[:before]})

    def history(self, limit: int = 500) -> tuple[Candle, ...]:
        if limit < 1:
            raise ValueError("limit must be positive")
        return tuple(self._completed[-limit:])
