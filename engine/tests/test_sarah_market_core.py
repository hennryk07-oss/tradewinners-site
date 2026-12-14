from tradewinners_engine.sarah_ai.market import CandleBuilder, Tick, TickStream
from tradewinners_engine.sarah_ai.market.market_health import assess_market_health


def test_tick_stream_rejects_duplicates_and_out_of_order_ticks():
    stream = TickStream("R_100")
    assert stream.ingest(Tick("R_100", 100.1, 100, "a"))
    assert not stream.ingest(Tick("R_100", 100.1, 100, "a"))
    assert not stream.ingest(Tick("R_100", 99.9, 99, "b"))
    assert stream.duplicates == 1
    assert stream.out_of_order == 1
    assert stream.latest.epoch == 100


def test_tick_stream_rejects_wrong_market_and_detects_stale_feed():
    stream = TickStream("R_100")
    assert not stream.ingest(Tick("R_50", 50.0, 100, "x"))
    assert stream.is_stale(100)
    assert stream.ingest(Tick("R_100", 100.0, 100, "y"))
    assert not stream.is_stale(110, 15)
    assert stream.is_stale(116, 15)


def test_candle_builder_only_emits_completed_candles_on_next_bucket():
    builder = CandleBuilder("R_100", 60)
    assert builder.ingest(Tick("R_100", 100, 120, "1")) is None
    assert builder.ingest(Tick("R_100", 103, 140, "2")) is None
    assert builder.current.open == 100
    assert builder.current.high == 103
    assert builder.current.low == 100
    completed = builder.ingest(Tick("R_100", 102, 180, "3"))
    assert completed is not None
    assert completed.complete is True
    assert completed.epoch == 120
    assert completed.open == 100
    assert completed.high == 103
    assert completed.close == 103
    assert builder.current.epoch == 180
    assert builder.current.complete is False


def test_candle_builder_does_not_fill_missing_intervals():
    builder = CandleBuilder("R_100", 60)
    builder.ingest(Tick("R_100", 100, 120, "1"))
    completed = builder.ingest(Tick("R_100", 105, 300, "2"))
    assert completed.epoch == 120
    assert [c.epoch for c in builder.completed()] == [120]


def test_market_health_fails_closed_for_stale_or_missing_feed():
    assert not assess_market_health(last_tick_epoch=None, now_epoch=100).healthy
    assert not assess_market_health(last_tick_epoch=70, now_epoch=100).healthy
    assert not assess_market_health(last_tick_epoch=99, now_epoch=100, feed_connected=False).healthy
    assert assess_market_health(last_tick_epoch=99, now_epoch=100).healthy
