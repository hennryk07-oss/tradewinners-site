import { analyzeFlashDigitMatches } from './flash-digit-match-engine';

describe('Flash Digit Matches background intelligence', () => {
  const samples = Array.from({ length: 240 }, (_, index) => ({
    quote: 100 + index * 0.01,
    epoch: index + 1,
    digit: (index * 7 + Math.floor(index / 9)) % 10,
  }));

  it('scores all ten digits and lets the Digit Selection Engine rank a live candidate', () => {
    const result = analyzeFlashDigitMatches(samples, 0);
    expect(result.scores).toHaveLength(10);
    expect(result.scores.map(item => item.digit).sort()).toEqual([0,1,2,3,4,5,6,7,8,9]);
    expect(result.selected).not.toBeNull();
    expect(result.selected?.digit).toBeGreaterThanOrEqual(0);
    expect(result.selected?.digit).toBeLessThanOrEqual(9);
  });

  it('can select a candidate as soon as the 30-tick warm-up is met', () => {
    const fastSamples = samples.slice(0, 30);
    const result = analyzeFlashDigitMatches(fastSamples, 0);
    expect(result.scores).toHaveLength(10);
    expect(result.selected).not.toBeNull();
  });

  it('does not invent a score before the 30-tick fast observation window is ready', () => {
    const result = analyzeFlashDigitMatches(samples.slice(0, 29), 0);
    expect(result.selected).toBeNull();
    expect(result.scores).toHaveLength(0);
    expect(result.reason).toMatch(/30 live and historical ticks/i);
  });

  it('does not reuse recently selected target digits when another candidate is available', () => {
    const first = analyzeFlashDigitMatches(samples, 0);
    expect(first.selected).not.toBeNull();
    const next = analyzeFlashDigitMatches(samples, 0, [first.selected!.digit]);
    expect(next.selected).not.toBeNull();
    expect(next.selected?.digit).not.toBe(first.selected?.digit);
  });

  it('stands aside when no candidate can meet the configured threshold', () => {
    const result = analyzeFlashDigitMatches(samples, 101);
    expect(result.scores).toHaveLength(10);
    expect(result.selected).toBeNull();
    expect(result.reason).toMatch(/without forcing a trade/i);
  });

  it('labels its score as signal strength rather than next-tick probability', () => {
    const result = analyzeFlashDigitMatches(samples, 0);
    expect(result.selected).not.toBeNull();
    expect(result.reason).toMatch(/not a next-tick win probability/i);
  });
});
