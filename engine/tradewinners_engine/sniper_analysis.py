from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from math import log2
from threading import RLock
from typing import Any
import math
import re
import time


@dataclass
class _ForwardState:
    last_epoch: int = 0
    pending: list[tuple[int, tuple[int, ...]]] = field(default_factory=list)
    last_scheduled_epoch: int = 0
    samples: Counter[int] = field(default_factory=Counter)
    hits: Counter[int] = field(default_factory=Counter)


_FORWARD: dict[tuple[str, str, str], _ForwardState] = {}
_FORWARD_LOCK = RLock()
_ALLOWED_SYMBOL = re.compile(r"^[A-Z0-9_]{2,30}$")


def _validate_ticks(ticks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not isinstance(ticks, list) or not 500 <= len(ticks) <= 1200:
        raise ValueError("Sniper analysis requires 500–1200 bounded ticks.")
    clean: list[dict[str, Any]] = []
    previous_epoch = 0
    for tick in ticks:
        if not isinstance(tick, dict):
            raise ValueError("Each tick must be an object.")
        quote, digit, epoch = tick.get("quote"), tick.get("digit"), tick.get("epoch")
        if isinstance(quote, bool) or not isinstance(quote, (int, float)) or not math.isfinite(float(quote)) or quote <= 0:
            raise ValueError("Tick quote must be a finite positive number.")
        if isinstance(digit, bool) or not isinstance(digit, int) or not 0 <= digit <= 9:
            raise ValueError("Tick digit must be an integer from 0 to 9.")
        if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch <= previous_epoch or epoch > 4102444800:
            raise ValueError("Tick epochs must be strictly increasing and valid.")
        clean.append({"quote": float(quote), "digit": digit, "epoch": epoch})
        previous_epoch = epoch
    return clean


def _forward_update(key: tuple[str, str, str], ticks: list[dict[str, Any]], candidates: list[int]) -> dict[int, dict[str, float | int | None]]:
    with _FORWARD_LOCK:
        state = _FORWARD.setdefault(key, _ForwardState())
        new_ticks = [tick for tick in ticks if tick["epoch"] > state.last_epoch]
        if not state.last_epoch:
            # Historical context is for ranking only. Never score old ticks as future outcomes.
            state.last_epoch = ticks[-1]["epoch"]
        else:
            for tick in new_ticks:
                if tick["epoch"] <= state.last_epoch:
                    continue
                if state.pending:
                    selected_epoch, targets = state.pending.pop(0)
                    if tick["epoch"] > selected_epoch:
                        for target in targets:
                            state.samples[target] += 1
                            state.hits[target] += int(tick["digit"] == target)
                state.last_epoch = tick["epoch"]
        if state.last_epoch < ticks[-1]["epoch"]:
            state.last_epoch = ticks[-1]["epoch"]
        if state.last_scheduled_epoch != state.last_epoch and len(state.pending) < 500:
            state.pending.append((state.last_epoch, tuple(candidates[:3])))
            state.last_scheduled_epoch = state.last_epoch
        return {
            digit: {
                "sample_count": state.samples[digit],
                "hits": state.hits[digit],
                "hit_rate": (state.hits[digit] / state.samples[digit]) if state.samples[digit] else None,
                "calibrated_confidence": None,
            }
            for digit in range(10)
        }


def analyze_sniper_ticks(payload: dict[str, Any]) -> dict[str, Any]:
    account_id = payload.get("account_id")
    account_type = payload.get("account_type")
    symbol = payload.get("symbol")
    if not isinstance(account_id, str) or not re.fullmatch(r"[A-Z0-9]{3,32}", account_id):
        raise ValueError("A valid selected Deriv account is required.")
    if account_type not in {"demo", "real"}:
        raise ValueError("Account type must be explicitly demo or real.")
    if not isinstance(symbol, str) or not _ALLOWED_SYMBOL.fullmatch(symbol):
        raise ValueError("Invalid market symbol.")
    ticks = _validate_ticks(payload.get("ticks"))
    current_epoch = int(time.time())
    if ticks[-1]["epoch"] > current_epoch + 2:
        raise ValueError("Latest tick timestamp is unexpectedly in the future.")
    digits = [tick["digit"] for tick in ticks]
    counts = Counter(digits)
    recent = digits[-min(200, len(digits)):]
    recent_counts = Counter(recent)
    rolling_100 = Counter(digits[-100:])
    rolling_300 = Counter(digits[-300:])
    last_seen: dict[int, int] = {}
    gaps: dict[int, int | None] = {}
    for index, digit in enumerate(digits):
        last_seen[digit] = index
    for digit in range(10):
        gaps[digit] = len(digits) - 1 - last_seen[digit] if digit in last_seen else None
    total = len(digits)
    recent_total = len(recent)
    entropy = -sum((n / total) * log2(n / total) for n in counts.values())
    rankings = []
    for digit in range(10):
        overall = counts[digit] / total
        recent_rate = recent_counts[digit] / recent_total
        # A ranking score only: not a win probability or calibrated prediction.
        score = 0.55 * overall + 0.45 * recent_rate
        rankings.append({
            "digit": digit, "count": counts[digit], "frequency": overall,
            "recent_count": recent_counts[digit], "recent_frequency": recent_rate,
            "rolling_100_count": rolling_100[digit], "rolling_300_count": rolling_300[digit],
            "gap_ticks": gaps[digit], "ranking_score": score,
        })
    rankings.sort(key=lambda item: (-item["ranking_score"], item["digit"]))
    runs: list[dict[str, int]] = []
    for digit in digits:
        if runs and runs[-1]["digit"] == digit:
            runs[-1]["length"] += 1
        else:
            runs.append({"digit": digit, "length": 1})
    pairs = Counter(f"{digits[i]}{digits[i + 1]}" for i in range(total - 1))
    triples = Counter(f"{digits[i]}{digits[i + 1]}{digits[i + 2]}" for i in range(total - 2))
    candidates = [item["digit"] for item in rankings[:3]]
    forward = _forward_update((account_type, account_id, symbol), ticks, candidates)
    forward_stats = [
        {"digit": digit, **forward[digit]}
        for digit in range(10)
    ]
    latest_epoch = ticks[-1]["epoch"]
    now = int(time.time())
    return {
        "engine": "tradewinners-unified-python-engine",
        "engine_version": "1.0.0",
        "strategy_id": "sniper-digit-match",
        "account_id": account_id,
        "account_type": account_type,
        "symbol": symbol,
        "latest_tick": ticks[-1],
        "latest_digit": digits[-1],
        "sample_count": total,
        "observation_window_ticks": total,
        "digit_entropy_bits": entropy,
        "digit_statistics": rankings,
        "ranked_candidates": candidates,
        "best_single": candidates[:1],
        "best_two": candidates[:2],
        "best_three": candidates[:3],
        "adaptive_candidates": candidates[:3],
        "latest_run_length": runs[-1]["length"],
        "longest_run_length": max(run["length"] for run in runs),
        "repeated_pairs": [{"pattern": key, "count": n} for key, n in pairs.most_common(5) if n > 1],
        "repeated_triples": [{"pattern": key, "count": n} for key, n in triples.most_common(5) if n > 1],
        "forward_test": {
            "method": "one subsequent unseen tick per candidate selection",
            "stats": forward_stats,
            "calibrated_confidence_available": False,
            "note": "Hit rates are empirical forward observations only; no probability is inferred from historical frequency.",
        },
        "selection_epoch": latest_epoch,
        "generated_at": now,
        "data_age_seconds": max(0, now - latest_epoch),
        "data_fresh": -2 <= now - latest_epoch <= 10,
        "execution_authority": "none",
        "trade_decision": "not_authorized",
    }
