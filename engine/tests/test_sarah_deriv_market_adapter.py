import pytest

from tradewinners_engine.sarah_ai.market.deriv_connection import (
    DerivMarketDataError, parse_history, parse_tick, public_ws_url,
)


def test_public_ws_url_requires_numeric_app_id():
    assert public_ws_url("12345") == "wss://ws.derivws.com/websockets/v3?app_id=12345"
    with pytest.raises(ValueError):
        public_ws_url("bad-id")


def test_parse_tick_preserves_market_price_epoch_and_id():
    tick = parse_tick({"tick": {"symbol": "R_100", "quote": "123.45", "epoch": 100, "id": "t-1"}})
    assert (tick.symbol, tick.quote, tick.epoch, tick.tick_id) == ("R_100", 123.45, 100, "t-1")


def test_parse_tick_rejects_invalid_data():
    with pytest.raises(DerivMarketDataError):
        parse_tick({"tick": {"symbol": "R_100", "quote": "nan", "epoch": 100}})


def test_parse_history_returns_sorted_completed_broker_candles():
    rows = [
        {"epoch": 180, "open": "12", "high": "14", "low": "11", "close": "13"},
        {"epoch": 120, "open": "10", "high": "12", "low": "9", "close": "11"},
    ]
    candles = parse_history({"candles": rows}, "R_100", 60)
    assert [c.epoch for c in candles] == [120, 180]
    assert all(c.complete for c in candles)


def test_parse_history_rejects_duplicate_epochs_and_invalid_ohlc():
    row = {"epoch": 120, "open": "10", "high": "12", "low": "9", "close": "11"}
    with pytest.raises(DerivMarketDataError):
        parse_history({"candles": [row, row]}, "R_100", 60)
    with pytest.raises(DerivMarketDataError):
        parse_history({"candles": [{**row, "high": "8"}]}, "R_100", 60)
