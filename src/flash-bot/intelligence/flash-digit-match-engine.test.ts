import { analyzeFlashDigitMatches } from './flash-digit-match-engine';

describe('Flash Digit Matches background intelligence', () => {
  it('scores all ten digits and chooses any digit that clears the configured signal threshold', () => {
    const samples = Array.from({ length: 480 }, (_, index) => ({
      quote: 100 + index * 0.01, epoch: index + 1, digit: index % 10,
    }));
    for (let index = 0; index < 120; index++) {
      const digit = index >= 115 ? 7 : index % 4 === 0 ? 7 : index % 6;
      samples.push({ quote: 105 + index * 0.01, epoch: 481 + index, digit });
    }
    const result = analyzeFlashDigitMatches(samples, 80);
    expect(result.scores).toHaveLength(10);
    expect(result.scores.map(item => item.digit).sort()).toEqual([0,1,2,3,4,5,6,7,8,9]);
    expect(result.selected?.confidenceScore).toBeGreaterThanOrEqual(80);
    expect(result.selected?.digit).toBe(7);
  });

  it('does not invent a score before the 120-tick observation window is ready', () => {
    const samples = Array.from({ length: 119 }, (_, index) => ({
      quote: 100 + index * 0.01, epoch: index + 1, digit: index % 10,
    }));
    const result = analyzeFlashDigitMatches(samples, 80);
    expect(result.selected).toBeNull();
    expect(result.scores).toHaveLength(0);
    expect(result.reason).toMatch(/120 live and historical ticks/i);
  });

  it('labels its score as signal strength rather than next-tick probability', () => {
    const samples = Array.from({ length: 480 }, (_, index) => ({
      quote: 100 + index * 0.01, epoch: index + 1, digit: index % 10,
    }));
    for (let index = 0; index < 120; index++) {
      const digit = index >= 115 ? 7 : index % 4 === 0 ? 7 : index % 6;
      samples.push({ quote: 105 + index * 0.01, epoch: 481 + index, digit });
    }
    const result = analyzeFlashDigitMatches(samples, 80);
    expect(result.selected).not.toBeNull();
    expect(result.reason).toMatch(/not a next-tick win probability/i);
  });
});
