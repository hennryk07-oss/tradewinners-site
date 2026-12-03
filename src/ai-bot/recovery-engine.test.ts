import { describe, expect, it } from '@jest/globals';
import { AI_BOT_RECOVERY_WINDOW, selectAiBotRecoverySide } from './recovery-engine';

const samples = (digits: number[]) => digits.map((digit, index) => ({ digit, epoch: 1800000000 + index }));

describe('AI BOT bounded Even/Odd recovery selector', () => {
  it('selects Even only when the bounded fresh sample has a clear majority', () => {
    const result = selectAiBotRecoverySide(samples([0, 2, 4, 6, 8, 1, 3, 5, 7, 9]));
    expect(result.side).toBeNull();
    expect(result.reason).toBe('no-clear-majority');
  });
  it('selects Even from a 7-of-10 observed majority', () => {
    const result = selectAiBotRecoverySide(samples([0, 2, 4, 6, 8, 0, 2, 1, 3, 5]));
    expect(result.side).toBe('EVEN');
    expect(result.evenCount).toBe(7);
  });
  it('selects Odd from a 7-of-10 observed majority', () => {
    const result = selectAiBotRecoverySide(samples([1, 3, 5, 7, 9, 1, 3, 0, 2, 4]));
    expect(result.side).toBe('ODD');
    expect(result.oddCount).toBe(6);
  });
  it('requires a complete ten-tick window', () => {
    expect(selectAiBotRecoverySide(samples([2, 4, 6])).reason).toBe('insufficient-sample');
    expect(AI_BOT_RECOVERY_WINDOW).toBe(10);
  });
  it('rejects duplicated or out-of-order tick epochs', () => {
    const invalid = samples([0, 2, 4, 6, 8, 0, 2, 4, 6, 8]);
    invalid[8].epoch = invalid[7].epoch;
    expect(selectAiBotRecoverySide(invalid).reason).toBe('invalid-or-stale-samples');
  });
});
