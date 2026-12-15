export type EngineMetricSnapshot = { events: number; failures: number; rejected: number; durationsMs: number[]; p50Ms: number; p95Ms: number; lastEventAt: number | null };

/** Lightweight in-process metrics. Export snapshots to Prometheus/OpenTelemetry adapters. */
export class EngineMetrics {
  private events = 0;
  private failures = 0;
  private rejected = 0;
  private readonly durations: number[] = [];
  private lastEventAt: number | null = null;
  constructor(private readonly sampleCapacity = 1000) {}
  record(status: 'success' | 'failure' | 'rejected', durationMs: number, at = Date.now()): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) throw new Error('Metric duration must be a non-negative finite number.');
    this.events += 1;
    if (status === 'failure') this.failures += 1;
    if (status === 'rejected') this.rejected += 1;
    this.durations.push(durationMs);
    if (this.durations.length > this.sampleCapacity) this.durations.shift();
    this.lastEventAt = at;
  }
  snapshot(): EngineMetricSnapshot {
    const sorted = [...this.durations].sort((a, b) => a - b);
    const percentile = (p: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] : 0;
    return { events: this.events, failures: this.failures, rejected: this.rejected, durationsMs: [...this.durations], p50Ms: percentile(0.5), p95Ms: percentile(0.95), lastEventAt: this.lastEventAt };
  }
  reset(): void { this.events = 0; this.failures = 0; this.rejected = 0; this.durations.length = 0; this.lastEventAt = null; }
}
