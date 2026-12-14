from __future__ import annotations

import asyncio
import json
import re
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

import websockets
from websockets.exceptions import WebSocketException

from .candle_builder import Candle
from .tick_stream import Tick


class DerivMarketDataError(RuntimeError):
    """Safe market-data error; never includes credentials or full broker payloads."""


_SYMBOL = re.compile(r"^[A-Z0-9_]{2,30}$")


def public_ws_url(app_id: str) -> str:
    if not app_id.isdigit() or not 1 <= len(app_id) <= 12:
        raise ValueError("A valid Deriv application ID is required")
    return f"wss://ws.derivws.com/websockets/v3?app_id={app_id}"


def parse_tick(message: dict[str, Any]) -> Tick:
    tick = message.get("tick")
    if not isinstance(tick, dict):
        raise DerivMarketDataError("Deriv returned a malformed tick message")
    symbol = tick.get("symbol")
    quote = tick.get("quote")
    epoch = tick.get("epoch")
    if not isinstance(symbol, str) or not isinstance(epoch, int) or isinstance(epoch, bool):
        raise DerivMarketDataError("Deriv tick is missing its market or timestamp")
    try:
        price = float(quote)
        return Tick(symbol=symbol, quote=price, epoch=epoch,
                    tick_id=str(tick["id"]) if tick.get("id") is not None else None)
    except (TypeError, ValueError):
        raise DerivMarketDataError("Deriv tick contains an invalid quote") from None


def parse_history(message: dict[str, Any], symbol: str, interval: int) -> tuple[Candle, ...]:
    history = message.get("candles")
    if not isinstance(history, list):
        raise DerivMarketDataError("Deriv returned no historical candle collection")
    result: list[Candle] = []
    for row in history:
        if not isinstance(row, dict):
            continue
        try:
            epoch = int(row["epoch"])
            candle = Candle(symbol=symbol, interval=interval, epoch=epoch,
                            open=float(row["open"]), high=float(row["high"]),
                            low=float(row["low"]), close=float(row["close"]),
                            tick_count=1, complete=True)
        except (KeyError, TypeError, ValueError, OverflowError):
            raise DerivMarketDataError("Deriv historical data contains an invalid candle") from None
        result.append(candle)
    result.sort(key=lambda candle: candle.epoch)
    if len({c.epoch for c in result}) != len(result):
        raise DerivMarketDataError("Deriv historical data contains duplicate candle timestamps")
    return tuple(result)


class DerivPublicMarketConnection:
    """Short-lived public Deriv market-data socket. No account token or trading methods."""

    def __init__(self, app_id: str, *, timeout_seconds: float = 12.0) -> None:
        self.url = public_ws_url(app_id)
        self.timeout_seconds = timeout_seconds
        self._ws: Any | None = None
        self._next_req_id = 1

    async def __aenter__(self) -> "DerivPublicMarketConnection":
        try:
            self._ws = await websockets.connect(
                self.url, open_timeout=8, close_timeout=3,
                ping_interval=20, ping_timeout=20, max_size=1_000_000,
            )
            return self
        except (OSError, WebSocketException, asyncio.TimeoutError):
            raise DerivMarketDataError("Could not connect to Deriv public market data") from None

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if self._ws is not None:
            await self._ws.close()
            self._ws = None

    def _require_socket(self) -> Any:
        if self._ws is None:
            raise DerivMarketDataError("Deriv market-data connection is not open")
        return self._ws

    async def _request(self, payload: dict[str, Any]) -> dict[str, Any]:
        ws = self._require_socket()
        req_id = self._next_req_id
        self._next_req_id += 1
        request = {**payload, "req_id": req_id}
        try:
            await asyncio.wait_for(ws.send(json.dumps(request)), timeout=self.timeout_seconds)
            # Ignore unrelated subscription notifications while waiting for this request.
            for _ in range(20):
                raw = await asyncio.wait_for(ws.recv(), timeout=self.timeout_seconds)
                message = json.loads(raw)
                if not isinstance(message, dict):
                    continue
                if message.get("req_id") != req_id:
                    continue
                if message.get("error"):
                    code = message["error"].get("code", "APIError")
                    raise DerivMarketDataError(f"Deriv rejected market-data request ({code})")
                return message
            raise DerivMarketDataError("Deriv did not return a matching market-data response")
        except DerivMarketDataError:
            raise
        except (OSError, WebSocketException, asyncio.TimeoutError, json.JSONDecodeError, TypeError):
            raise DerivMarketDataError("Deriv market-data request failed or timed out") from None

    async def history(self, symbol: str, interval: int, *, count: int = 500) -> tuple[Candle, ...]:
        if not _SYMBOL.fullmatch(symbol):
            raise ValueError("Invalid Deriv market symbol")
        if interval not in {60, 300, 900, 1800, 3600}:
            raise ValueError("Unsupported candle interval")
        if not 2 <= count <= 5000:
            raise ValueError("History count must be between 2 and 5000")
        message = await self._request({
            "ticks_history": symbol, "adjust_start_time": 1,
            "count": count, "end": "latest", "granularity": interval,
            "style": "candles",
        })
        return parse_history(message, symbol, interval)

    async def subscribe_ticks(self, symbol: str) -> dict[str, Any]:
        if not _SYMBOL.fullmatch(symbol):
            raise ValueError("Invalid Deriv market symbol")
        message = await self._request({"ticks": symbol, "subscribe": 1})
        return parse_tick(message).__dict__ if hasattr(parse_tick(message), "__dict__") else {
            "symbol": parse_tick(message).symbol,
            "quote": parse_tick(message).quote,
            "epoch": parse_tick(message).epoch,
            "tick_id": parse_tick(message).tick_id,
            "subscription_id": message.get("subscription", {}).get("id"),
        }

    async def receive_tick(self) -> Tick:
        ws = self._require_socket()
        try:
            while True:
                raw = await asyncio.wait_for(ws.recv(), timeout=self.timeout_seconds)
                message = json.loads(raw)
                if isinstance(message, dict) and "tick" in message:
                    return parse_tick(message)
                if isinstance(message, dict) and message.get("error"):
                    code = message["error"].get("code", "APIError")
                    raise DerivMarketDataError(f"Deriv market feed error ({code})")
        except DerivMarketDataError:
            raise
        except (OSError, WebSocketException, asyncio.TimeoutError, json.JSONDecodeError, TypeError):
            raise DerivMarketDataError("Deriv tick stream disconnected or timed out") from None

    async def forget(self, subscription_id: str) -> None:
        if not subscription_id or len(subscription_id) > 128:
            return
        await self._request({"forget": subscription_id})
