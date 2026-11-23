from __future__ import annotations

from math import isfinite
from statistics import median
from typing import Any

def analyze_parity_history(payload: dict[str, Any]) -> dict[str, Any]:
    """Return diagnostics only. This function never authorizes or submits a trade."""
    ticks = payload.get("ticks", [])
    strategy = payload.get("strategy")
    now = int(payload.get("now_epoch") or __import__("time").time())
    layers: list[dict[str, Any]] = []

    def add(number: int, name: str, passed: bool, detail: str, *, blocking: bool = False, waiting: bool = False) -> None:
        status = "WAITING" if waiting else ("PASS" if passed else ("BLOCK" if blocking else "WARN"))
        layers.append({"id": number, "name": name, "status": status, "detail": detail, "blocking": blocking and not passed})

    count = len(ticks)
    digits = [int(t["digit"]) for t in ticks]
    quotes = [float(t["quote"]) for t in ticks]
    epochs = [int(t["epoch"]) for t in ticks]
    ordered = all(epochs[i] <= epochs[i + 1] for i in range(max(0, count - 1)))
    unique_epochs = len(set(epochs)) == count
    positive_quotes = all(isfinite(q) and q > 0 for q in quotes)
    fresh = bool(epochs) and epochs[-1] <= now + 2 and now - epochs[-1] <= 120
    even_count = sum(d % 2 == 0 for d in digits)
    odd_count = count - even_count
    even_rate = even_count / count if count else 0.0
    recent = digits[-200:]
    recent_even_rate = sum(d % 2 == 0 for d in recent) / len(recent) if recent else 0.0
    half = max(1, len(recent) // 2)
    prior_rate = sum(d % 2 == 0 for d in recent[:half]) / len(recent[:half]) if recent else 0.0
    drift = abs(recent_even_rate - prior_rate) if recent else 1.0
    transitions = [recent[i] % 2 == recent[i - 1] % 2 for i in range(1, len(recent))]
    same_rate = sum(transitions) / len(transitions) if transitions else 0.0
    longest = run = 0
    previous = None
    for digit in recent:
        parity = digit % 2
        run = run + 1 if parity == previous else 1
        longest = max(longest, run)
        previous = parity
    returns = [abs(quotes[i] - quotes[i - 1]) for i in range(1, len(quotes))]
    baseline = returns[:-min(100, len(returns))] if len(returns) > 100 else returns
    current = returns[-100:]
    baseline_median = median(baseline) if baseline else 0.0
    current_median = median(current) if current else 0.0
    vol_ratio = current_median / baseline_median if baseline_median > 0 else (1.0 if current_median == 0 else float("inf"))
    side_count = even_count if strategy == "even" else odd_count

    add(1, "Tick payload integrity", count > 0 and all(0 <= d <= 9 for d in digits), "Digits and tick payload passed schema validation.", blocking=True)
    add(2, "Minimum history", count >= 100, f"{count} ticks received; 100 minimum.", blocking=True)
    add(3, "Chronological order", ordered, "Ticks are in nondecreasing server-time order.", blocking=True)
    add(4, "Duplicate tick control", unique_epochs, "Tick epochs are unique.", blocking=True)
    add(5, "Quote integrity", positive_quotes, "All quotes are finite and positive.", blocking=True)
    add(6, "Both parity classes", even_count > 0 and odd_count > 0, f"Even: {even_count}; odd: {odd_count}.")
    add(7, "Training coverage", int(count * 0.6) >= 35, f"{int(count * 0.6)} chronological training observations; 35 target.")
    add(8, "Validation coverage", int(count * 0.2) >= 15, f"{int(count * 0.2)} validation observations; 15 target.")
    add(9, "Untouched test coverage", count - int(count * 0.8) >= 20, f"{count - int(count * 0.8)} holdout observations; 20 target.")
    add(10, "Parity distribution monitor", count >= 100 and 0.30 <= even_rate <= 0.70, f"Even share: {even_rate * 100:.1f}%; monitored, not forecast.")
    add(11, "Distribution drift", len(recent) >= 100 and drift <= 0.20, f"Even-share window shift: {drift * 100:.1f} percentage points.")
    add(12, "Transition dependence", len(transitions) >= 50 and 0.30 <= same_rate <= 0.70, f"Same-parity transition rate: {same_rate * 100:.1f}%.")
    add(13, "Streak concentration", len(recent) >= 100 and longest <= 12, f"Longest same-parity run: {longest} ticks; streaks are not predictive.")
    add(14, "Volatility stability", len(returns) >= 40 and 0.2 <= vol_ratio <= 3.5, f"Recent/baseline median absolute-return ratio: {vol_ratio:.2f}." if isfinite(vol_ratio) else "Volatility baseline unavailable.")
    add(15, "Fresh market sample", fresh, "Latest tick must be no more than 120 seconds old.", blocking=True)
    add(16, "Selected parity sample", side_count >= 20, f"{strategy.title()} observations: {side_count}; 20 minimum.")
    add(17, "Fresh Deriv proposal", False, "Not evaluated by the Python history analyzer; the bot must obtain and validate a fresh contract-matched Deriv proposal.", waiting=True)
    add(18, "Execution authorization", False, "Analysis endpoint is read-only. Account, risk, proposal and settlement guards must independently pass before any order.", waiting=True)

    blocked = sum(1 for item in layers if item["status"] == "BLOCK")
    return {
        "service": "tradewinners-even-odd-python",
        "strategy": strategy,
        "symbol": payload.get("symbol"),
        "account_type": payload.get("account_type"),
        "analysis_only": True,
        "trade_authorized": False,
        "status": "BLOCKED" if blocked else ("ANALYSIS_READY" if count >= 100 and fresh else "COLLECTING_HISTORY"),
        "sample_count": count,
        "even_count": even_count,
        "odd_count": odd_count,
        "selected_parity_count": side_count,
        "even_share": round(even_rate, 6),
        "same_parity_transition_rate": round(same_rate, 6),
        "longest_same_parity_run": longest,
        "volatility_ratio": round(vol_ratio, 6) if isfinite(vol_ratio) else None,
        "layers": layers,
        "passed": sum(1 for item in layers if item["status"] == "PASS"),
        "warnings": sum(1 for item in layers if item["status"] == "WARN"),
        "blocked": blocked,
        "waiting": sum(1 for item in layers if item["status"] == "WAITING"),
        "note": "Even/Odd outcomes are random. Historical parity diagnostics do not predict the next digit or guarantee profit.",
    }
