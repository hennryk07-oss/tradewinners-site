from tradewinners_engine.parity_analysis import analyze_parity_history

def make_ticks(count=200, now=1_800_000_000):
    return [
        {"quote": 1000.0 + i * 0.1, "digit": i % 10, "epoch": now - count + i}
        for i in range(count)
    ]

def test_analysis_is_read_only_and_returns_18_layers():
    result = analyze_parity_history({
        "strategy": "even", "account_type": "demo", "symbol": "1HZ100V",
        "ticks": make_ticks(), "now_epoch": 1_800_000_000,
    })
    assert len(result["layers"]) == 18
    assert result["analysis_only"] is True
    assert result["trade_authorized"] is False
    assert result["waiting"] == 2

def test_stale_or_short_history_never_authorizes_trading():
    result = analyze_parity_history({
        "strategy": "odd", "account_type": "demo", "symbol": "1HZ100V",
        "ticks": make_ticks(20, now=1_800_000_000), "now_epoch": 1_800_000_000,
    })
    assert result["status"] == "BLOCKED"
    assert result["trade_authorized"] is False
