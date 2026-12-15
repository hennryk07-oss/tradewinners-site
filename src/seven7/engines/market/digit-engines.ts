import type { DigitFeatures, Tick } from '../contracts';

/** Extracts the final digit using the market's quote precision supplied by Deriv. */
export function recognizeLastDigit(quote: string, pipSize: number): number {
  if (!/^\d+(\.\d+)?$/.test(quote) || !Number.isFinite(pipSize) || pipSize <= 0) throw new Error('Invalid quote or market pip size.');
  const decimals = Math.max(0, (pipSize.toString().split('.')[1] || '').length);
  const normalized = Number(quote).toFixed(decimals);
  return Number(normalized.replace('.', '').slice(-1));
}

/** Validates and normalizes one live tick; rejects malformed, duplicate or stale data. */
export function processTick(input: Omit<Tick, 'digit'> & { digit?: number }, expectedPipSize: number, now = Date.now()): Tick {
  if (!input.symbol || !Number.isFinite(input.epoch) || !Number.isInteger(input.sequence) || input.sequence < 0) throw new Error('Malformed tick metadata.');
  if (!Number.isFinite(input.receivedAtMs) || now - input.receivedAtMs > 3000 || input.receivedAtMs > now + 1000) throw new Error('Stale or future tick rejected.');
  const digit = recognizeLastDigit(input.quote, expectedPipSize);
  if (input.digit !== undefined && input.digit !== digit) throw new Error('Supplied digit does not match quote precision.');
  return { ...input, digit };
}

/** Independent rolling digit processor. No prediction or execution authority. */
export class DigitProcessor {
  private readonly ticks: Tick[] = [];
  constructor(private readonly capacity = 500) {
    if (!Number.isInteger(capacity) || capacity < 20) throw new Error('Digit processor capacity must be at least 20.');
  }
  ingest(tick: Tick): DigitFeatures {
    const previous = this.ticks[this.ticks.length - 1];
    if (previous && (tick.sequence <= previous.sequence || tick.epoch < previous.epoch)) throw new Error('Duplicate or out-of-order tick.');
    this.ticks.push(tick);
    if (this.ticks.length > this.capacity) this.ticks.shift();
    const frequencies = Array.from({ length: 10 }, (_, digit) => this.ticks.filter(item => item.digit === digit).length);
    return { symbol: tick.symbol, count: this.ticks.length, lastDigit: tick.digit, frequencies, observedAt: tick.receivedAtMs, valid: true };
  }
  snapshot(): Tick[] { return [...this.ticks]; }
  reset(): void { this.ticks.length = 0; }
}

/** Candidate selector only; intentionally does not claim that frequency predicts the next digit. */
export function pickDigitCandidates(features: DigitFeatures): number[] {
  if (!features.valid || features.count < 20 || features.frequencies.length !== 10) return [];
  return features.frequencies.map((count, digit) => ({ digit, count })).sort((a, b) => a.count - b.count || a.digit - b.digit).slice(0, 5).map(item => item.digit);
}
