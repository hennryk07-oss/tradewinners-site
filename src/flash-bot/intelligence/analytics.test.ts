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
  test('applies the fixed Over 3 winning boundary without treating digit 3 as a win', () => {
    expect(isEligibleDigit(3, 3)).toBe(false);
    expect(isEligibleDigit(4, 3)).toBe(true);
    expect(isEligibleDigit(9, 3)).toBe(true);
    expect(isEligibleDigit(2, 3)).toBe(false);
  });
  test('extracts the displayed final digit using instrument precision', () => {
    expect(extractLastDigit(123.456, 3)).toBe(6);
    expect(extractLastDigit(123.4, 1)).toBe(4);
    expect(extractLastDigit(987, 0)).toBe(7);
    expect(extractLastDigit(Number.NaN, 2)).toBe(-1);
  });
  test('uses separate chronological training and out-of-sample observations', () => {
    const evidence = evaluateDurationOutOfSample(stableSamples(1000), 1);
    expect(evidence.trainObservations).toBeGreaterThan(35);
    expect(evidence.testObservations).toBeGreaterThan(10);
    expect(evidence.validated).toBe(true);
  });
  test('evaluates one-tick Over 3 outcomes against digits 4–9', () => {
    const over3 = Array.from({ length: 1000 }, (_, index) => ({
      digit: 4 + (index % 6), epoch: index + 1, quote: 100 + ((index % 6) / 100),
    }));
    const evidence = evaluateDurationOutOfSample(over3, 1, 3);
    expect(evidence.duration).toBe(1);
    expect(evidence.testWinRate).toBe(1);
    expect(evidence.validated).toBe(true);
  });
  test('keeps each forward expiry outcome inside its own chronological partition', () => {
    const input = Array.from({ length: 100 }, (_, index) => ({
      digit: 4, epoch: index + 1, quote: 100 + index / 100,
    }));
    const evidence = evaluateDurationOutOfSample(input, 1, 3, 'DIGITOVER', 4);
    expect(evidence.trainObservations).toBe(58);
    expect(evidence.validationObservations).toBe(18);
    expect(evidence.testObservations).toBe(18);
  });
  test('requires a 300-tick warm-up and a minimum independent holdout', () => {
    expect(evaluateDurationOutOfSample(stableSamples(299), 1).validated).toBe(false);
    const evidence = evaluateDurationOutOfSample(stableSamples(300), 1);
    expect(evidence.validationObservations).toBeGreaterThanOrEqual(20);
    expect(evidence.testObservations).toBeGreaterThanOrEqual(20);
    expect(evidence.validationObservations + evidence.testObservations).toBeGreaterThanOrEqual(40);
    expect(evidence.validated).toBe(true);
  });
  test('classifies stable, sufficiently sampled markets without predicting a digit', () => {
    expect(analyzeRegime(stableSamples(100)).regime).toBe('FAVOURABLE');
    expect(analyzeRegime(stableSamples(99)).regime).toBe('INSUFFICIENT');
  });
});
