import { analyzeRegime, evaluateDurationOutOfSample, extractLastDigit, isEligibleDigit } from './analytics';

const stableSamples = (count: number) => Array.from({ length: count }, (_, index) => ({
  digit: 3 + (index % 7),
  epoch: index + 1,
  quote: 100 + ((index % 7) / 100),
}));

describe('volatility intelligence analytics', () => {
  test.each([3, 4, 5, 6, 7, 8, 9])('accepts eligible digit %i', digit => {
    expect(isEligibleDigit(digit)).toBe(true);
  });
  test.each([0, 1, 2, 10, -1, 3.5])('rejects ineligible digit %s', digit => {
    expect(isEligibleDigit(digit)).toBe(false);
  });
  test('extracts the displayed final digit using instrument precision', () => {
    expect(extractLastDigit(123.456, 3)).toBe(6);
    expect(extractLastDigit(123.4, 1)).toBe(4);
    expect(extractLastDigit(987, 0)).toBe(7);
    expect(extractLastDigit(Number.NaN, 2)).toBe(-1);
  });
  test('uses separate chronological training and out-of-sample observations', () => {
    const evidence = evaluateDurationOutOfSample(stableSamples(60), 1);
    expect(evidence.trainObservations).toBeGreaterThan(10);
    expect(evidence.testObservations).toBeGreaterThan(5);
    expect(evidence.validated).toBe(true);
  });
  test('uses a bounded 30-tick minimum instead of waiting for 1000 ticks', () => {
    expect(evaluateDurationOutOfSample(stableSamples(29), 1).validated).toBe(false);
    const evidence = evaluateDurationOutOfSample(stableSamples(30), 1);
    expect(evidence.validationObservations + evidence.testObservations).toBeGreaterThanOrEqual(8);
    expect(evidence.validated).toBe(true);
  });
  test('classifies stable, sufficiently sampled markets without predicting a digit', () => {
    expect(analyzeRegime(stableSamples(30)).regime).toBe('FAVOURABLE');
    expect(analyzeRegime(stableSamples(20)).regime).toBe('INSUFFICIENT');
  });
});
