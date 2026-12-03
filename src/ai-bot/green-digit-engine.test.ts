import { describe, expect, it } from '@jest/globals';
import {
  AI_BOT_TICK_WINDOW,
  extractAiBotDigit,
  isAiBotGreenEntry,
  summarizeAiBotDigits,
} from './green-digit-engine';

describe('AI BOT green-digit rules', () => {
  it('extracts the last displayed decimal digit using market precision', () => {
    expect(extractAiBotDigit(123.456, 3)).toBe(6);
    expect(extractAiBotDigit(123, 0)).toBe(3);
    expect(extractAiBotDigit(Number.NaN, 2)).toBeNull();
  });

  it('uses exactly the latest ten samples and selects the three most frequent digits', () => {
    const samples = Array.from({ length: AI_BOT_TICK_WINDOW + 5 }, (_, index) => ({
      digit: index < 5 ? 9 : index % 3,
      epoch: index + 1,
    }));
    const result = summarizeAiBotDigits(samples);
    expect(result.sampleCount).toBe(10);
    expect(result.ready).toBe(true);
    expect(result.green).toEqual([0, 1, 2]);
    expect(result.red).toHaveLength(7);
  });

  it('breaks frequency ties by digit ascending and rejects excluded entries', () => {
    const result = summarizeAiBotDigits(Array.from({ length: AI_BOT_TICK_WINDOW }, (_, index) => ({
      digit: index % 10,
      epoch: index + 1,
    })));
    expect(result.green).toEqual([0, 1, 2]);
    expect(isAiBotGreenEntry(1, result.green)).toBe(true);
    expect(isAiBotGreenEntry(1, result.green, [1])).toBe(false);
    expect(isAiBotGreenEntry(9, result.green)).toBe(false);
  });

  it('does not mark a partially warmed window ready', () => {
    const result = summarizeAiBotDigits([{ digit: 4, epoch: 1 }]);
    expect(result.ready).toBe(false);
    expect(result.sampleCount).toBe(1);
  });
});
