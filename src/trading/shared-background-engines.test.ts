import { describe, expect, it } from '@jest/globals';
import { SharedBackgroundEngines } from './shared-background-engines';

describe('shared background engines', () => {
  it('analyses accepted ticks in a bounded window without claiming prediction authority', () => {
    const engines = new SharedBackgroundEngines();
    let snapshot = null as ReturnType<SharedBackgroundEngines['observe']>;
    for (let index = 0; index < 140; index += 1) {
      snapshot = engines.observe({ symbol: '1HZ10V', quote: 100 + index / 100, epoch: 1_800_000_000 + index, digit: index % 10 });
    }
    expect(snapshot?.sampleCount).toBe(120);
    expect(snapshot?.ready).toBe(true);
    expect(snapshot?.frequencies).toHaveLength(10);
    expect(snapshot?.signalAuthority).toBe('BOT_STRATEGY_ONLY');
    expect(snapshot?.transitions.length).toBeGreaterThan(0);
  });

  it('detects repeated tails but does not reject or authorize trades', () => {
    const engines = new SharedBackgroundEngines();
    for (let index = 0; index < 4; index += 1) {
      engines.observe({ symbol: 'R_100', quote: 100 + index / 100, epoch: 1_800_000_000 + index, digit: 7 });
    }
    expect(engines.snapshot('R_100')?.repeatedTail).toBe(4);
    expect(engines.observe({ symbol: 'R_100', quote: 101, epoch: 1_800_000_003, digit: 7 })).toBeNull();
  });

  it('keeps symbols isolated and can reset bounded state', () => {
    const engines = new SharedBackgroundEngines();
    engines.observe({ symbol: 'R_10', quote: 10.1, epoch: 1_800_000_000, digit: 1 });
    engines.observe({ symbol: 'R_25', quote: 25.1, epoch: 1_800_000_000, digit: 2 });
    expect(engines.snapshot('R_10')?.latestDigit).toBe(1);
    engines.reset('R_10');
    expect(engines.snapshot('R_10')).toBeNull();
    expect(engines.snapshot('R_25')?.latestDigit).toBe(2);
  });
  it('caps tracked markets and evicts the least recently observed symbol', () => {
    const engines = new SharedBackgroundEngines();
    for (let index = 0; index < SharedBackgroundEngines.MAX_TRACKED_SYMBOLS + 1; index += 1) {
      engines.observe({
        symbol: 'R_' + (100 + index),
        quote: 100 + index,
        epoch: 1_800_000_000,
        digit: index % 10,
      });
    }
    expect(engines.trackedSymbolCount).toBe(SharedBackgroundEngines.MAX_TRACKED_SYMBOLS);
    expect(engines.snapshot('R_100')).toBeNull();
    expect(engines.snapshot('R_132')?.latestDigit).toBe(2);
  });

  it('rejects non-positive quotes before adding them to analysis', () => {
    const engines = new SharedBackgroundEngines();
    expect(engines.observe({ symbol: 'R_100', quote: 0, epoch: 1_800_000_000, digit: 1 })).toBeNull();
    expect(engines.trackedSymbolCount).toBe(0);
  });

});
