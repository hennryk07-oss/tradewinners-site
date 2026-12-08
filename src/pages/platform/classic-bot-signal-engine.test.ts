import { predictOddDigit } from './classic-bot-signal-engine';

describe('Classic Bot live multi-window odd Digit Match signal engine', () => {
  it('returns only an odd target supported across multiple live windows', () => {
    const history: number[] = [];
    for (let index = 0; index < 100; index += 1) {
      history.push(2, 7, 4, 7, 6, 7, 8, 7, 0, 7, 2, 7);
    }
    history.push(2);
    const signal = predictOddDigit(history);
    expect(signal).not.toBeNull();
    expect([1, 3, 5, 7, 9]).toContain(signal?.digit);
    expect(signal?.lowerBound).toBeGreaterThan(0.10);
    expect(signal?.windowsSupported).toBeGreaterThanOrEqual(2);
  });

  it('stands aside when there is insufficient history', () => {
    expect(predictOddDigit([1, 2, 3, 4, 5])).toBeNull();
  });

  it('stands aside when conditional outcomes do not beat the baseline', () => {
    const history = Array.from({ length: 500 }, (_, index) => index % 10);
    expect(predictOddDigit(history)).toBeNull();
  });

  it('never selects an even barrier or invalid digit', () => {
    const history: number[] = [];
    for (let index = 0; index < 100; index += 1) history.push(2, 5, 2, 5, 2, 5, 2, 5, 2, 5);
    history.push(2, 5);
    const signal = predictOddDigit([...history, 10, -1, 3.5]);
    expect(signal === null || [1, 3, 5, 7, 9].includes(signal.digit)).toBe(true);
  });

  it('does not issue a signal when evidence exists in only one window', () => {
    const history: number[] = [];
    for (let index = 0; index < 24; index += 1) history.push(2, 7, 4, 7, 6, 7, 8, 7, 0, 7, 2, 7);
    history.push(2);
    expect(predictOddDigit(history)).toBeNull();
  });
});
