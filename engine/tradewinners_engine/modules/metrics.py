from __future__ import annotations
from statistics import mean
def summarize_engine_metrics(latencies_ms: list[float], *, ticks_seen: int, ticks_rejected: int) -> dict:
    values = [float(value) for value in latencies_ms if value >= 0]
    ordered = sorted(values)
    p95 = ordered[min(len(ordered) - 1, int((len(ordered) - 1) * 0.95))] if ordered else None
    return {"ticks_seen": max(0, ticks_seen), "ticks_rejected": max(0, ticks_rejected), "latency_count": len(values), "latency_mean_ms": mean(values) if values else None, "latency_p95_ms": p95, "metrics_are_observations": True}
