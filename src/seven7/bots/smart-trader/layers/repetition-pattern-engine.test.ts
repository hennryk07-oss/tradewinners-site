import { describe, expect, it } from 'vitest';
import { analyzeRepetitionPatterns } from './repetition-pattern-engine';

describe('Smart Trader repetition-pattern layer', () => {
  it('counts adjacent repetitions and longest runs descriptively', () => {
    const result = analyzeRepetitionPatterns([
      { digit: 3, epoch: 1, sequence: 1 },
      { digit: 3, epoch: 2, sequence: 2 },
      { digit: 8, epoch: 3, sequence: 3 },
      { digit: 8, epoch: 4, sequence: 4 },
      { digit: 8, epoch: 5, sequence: 5 },
    ]);
    expect(result.repeatedAdjacentPairs).toBe(3);
    expect(result.longestSameDigitRun).toBe(3);
    expect(result.repeatedDigitCounts['8']).toBe(3);
  });

  it('bounds the observation window and handles empty input', () => {
    const result = analyzeRepetitionPatterns([
      { digit: 1, epoch: 1, sequence: 1 },
      { digit: 2, epoch: 2, sequence: 2 },
      { digit: 3, epoch: 3, sequence: 3 },
    ], 2);
    expect(result.sampleCount).toBe(2);
    expect(result.lastObservedDigit).toBe(3);
    expect(analyzeRepetitionPatterns([]).lastObservedDigit).toBeNull();
  });
});
