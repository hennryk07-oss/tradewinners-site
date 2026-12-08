import { analyzeDigitMatch, canStartFlashSession, extractLastDigit, isDigitMatchQuoteEligible } from './flash-bot-engine';

describe('Flash Bot Digit Match engine', () => {
  test('extracts the final digit using broker precision', () => {
    expect(extractLastDigit('123.40', 2)).toBe(0);
    expect(extractLastDigit('123.47', 2)).toBe(7);
    expect(extractLastDigit('123', 0)).toBe(3);
    expect(extractLastDigit('bad', 2)).toBeNull();
  });

  test('waits until enough genuine samples exist and chooses the most frequent digit', () => {
    const samples = Array.from({ length: 500 }, (_, i) => ({
      digit: i < 180 ? 7 : i % 9,
      epoch: 1000 + i,
      quote: 100 + i / 100,
    }));
    expect(analyzeDigitMatch(samples.slice(0, 299))).toBeNull();
    expect(analyzeDigitMatch(samples)?.digit).toBe(7);
    expect(analyzeDigitMatch(samples)?.observations).toBe(500);
    expect(analyzeDigitMatch(samples)?.historyDigits).toHaveLength(500);
    expect(analyzeDigitMatch(samples)?.historyEpochs.at(-1)).toBe(1499);
  });

  test('rejects duplicate tick epochs before counting', () => {
    const samples = Array.from({ length: 300 }, (_, i) => ({ digit: 4, epoch: 1000 + i, quote: i }));
    samples.push(samples[299]);
    expect(analyzeDigitMatch(samples)?.observations).toBe(300);
  });

  test('requires exact fresh quote and quote break-even evidence', () => {
    const signal = {
      digit: 4, observations: 500, hits: 200, frequency: 0.4,
      wilsonLowerBound: 0.36, latestEpoch: 1000, historyDigits: Array(500).fill(4),
      historyEpochs: Array.from({ length: 500 }, (_, index) => 501 + index), strategyId: 'rolling-digit-frequency-v1' as const,
    };
    const base = {
      signal, quoteId: 'q1', contractType: 'DIGITMATCH', barrier: 4,
      askPrice: 0.35, payout: 1, spotEpoch: 1000, latestTickEpoch: 1000,
      nowEpoch: 1000, stake: 0.35,
    };
    expect(isDigitMatchQuoteEligible(base).eligible).toBe(true);
    expect(isDigitMatchQuoteEligible({ ...base, barrier: 3 }).eligible).toBe(false);
    expect(isDigitMatchQuoteEligible({ ...base, latestTickEpoch: 1001 }).eligible).toBe(false);
    expect(isDigitMatchQuoteEligible({ ...base, contractType: 'DIGITODD' }).eligible).toBe(false);
    expect(isDigitMatchQuoteEligible({ ...base, payout: 0.3 }).eligible).toBe(false);
  });

  test('validates minimum stake and available balance', () => {
    expect(canStartFlashSession(0.35, 10, 'USD').valid).toBe(true);
    expect(canStartFlashSession(0.34, 10, 'USD').valid).toBe(false);
    expect(canStartFlashSession(1000.01, 4000, 'USD').valid).toBe(false);
    expect(canStartFlashSession(1, 0.5, 'USD').valid).toBe(false);
  });
});
