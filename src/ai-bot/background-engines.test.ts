import { describe, expect, it } from '@jest/globals';
import { AI_BOT_TICK_WINDOW } from './green-digit-engine';
import { AI_BOT_BACKGROUND_ENGINES, runAiBotBackgroundEngines } from './background-engines';

describe('AI BOT background tick engines', () => {
  it('registers the requested background-only engines', () => {
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Timing Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Sniper Analysis Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Fetching Digit Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('AI Prediction Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Sniper Target Analysis Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Sniper Execution Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Bulk Execution Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Patterns Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Python Execution Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Python Analysis Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Market Detection Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Metrics Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Intelligent Recovery Engine');
    expect(AI_BOT_BACKGROUND_ENGINES).toContain('Even/Odd Recovery Picker Engine');
  });

  it('processes one live event with a bounded sample and no prediction gate', () => {
    const previousSamples = Array.from({ length: AI_BOT_TICK_WINDOW - 1 }, (_, index) => ({
      digit: index < 3 ? 4 : 2,
      epoch: index + 1,
    }));
    const result = runAiBotBackgroundEngines({
      quote: 100.4,
      pipSize: 1,
      epoch: AI_BOT_TICK_WINDOW,
      previousSamples,
    });
    expect(result).not.toBeNull();
    expect(result?.samples).toHaveLength(AI_BOT_TICK_WINDOW);
    expect(result?.summary.ready).toBe(true);
    expect(result?.greenEntry).toBe(false);
    expect(result?.repeatedTail).toBe(1);
    expect(result?.patterns.sampleCount).toBe(AI_BOT_TICK_WINDOW);
  });


  it.each([0, 1])('marks live entry digit %s green', (digit) => {
    const result = runAiBotBackgroundEngines({
      quote: 100 + digit / 10,
      pipSize: 1,
      epoch: 1800000000 + digit,
      previousSamples: [],
    });
    expect(result?.digit).toBe(digit);
    expect(result?.greenEntry).toBe(true);
  });

  it('does not create an unbounded history or accept an invalid quote', () => {
    const previousSamples = Array.from({ length: AI_BOT_TICK_WINDOW }, (_, index) => ({
      digit: index % 10,
      epoch: index + 1,
    }));
    const result = runAiBotBackgroundEngines({
      quote: Number.NaN,
      pipSize: 2,
      epoch: 20,
      previousSamples,
    });
    expect(result).toBeNull();
  });
});
