import { ClassicBotRecoveryMarketRotation } from './classic-bot-recovery-market-rotation';

describe('Classic Bot recovery market rotation', () => {
  it('starts from the last active market and rotates after its time budget', () => {
    const rotation = new ClassicBotRecoveryMarketRotation(['R_10', 'R_25', 'R_50'], 12_000, 20);
    expect(rotation.start('R_25', 100_000)).toBe('R_25');
    expect(rotation.advanceIfExpired(111_999)).toBe(false);
    expect(rotation.currentMarket).toBe('R_25');
    expect(rotation.advanceIfExpired(112_000)).toBe(true);
    expect(rotation.currentMarket).toBe('R_50');
  });

  it('begins loss recovery on a different index from the one that just lost', () => {
    const rotation = new ClassicBotRecoveryMarketRotation(['R_10', 'R_25', 'R_50'], 12_000, 20);
    expect(rotation.startNext('R_10', 100_000)).toBe('R_25');
    expect(rotation.startNext('R_50', 100_000)).toBe('R_10');
  });

  it('rotates after the fresh-tick budget even if the time budget has not elapsed', () => {
    const rotation = new ClassicBotRecoveryMarketRotation(['R_10', 'R_25'], 12_000, 3);
    rotation.start('R_10', 100_000);
    expect(rotation.recordFreshTick('R_25', 101_000)).toBe(false);
    expect(rotation.recordFreshTick('R_10', 101_000)).toBe(false);
    expect(rotation.recordFreshTick('R_10', 102_000)).toBe(false);
    expect(rotation.recordFreshTick('R_10', 103_000)).toBe(true);
    expect(rotation.currentMarket).toBe('R_25');
  });

  it('finishes one bounded pass and never selects a non-active market tick', () => {
    const rotation = new ClassicBotRecoveryMarketRotation(['R_10', 'R_25'], 12_000, 1);
    rotation.start('R_10', 100_000);
    expect(rotation.recordFreshTick('R_25', 101_000)).toBe(false);
    expect(rotation.recordFreshTick('R_10', 101_000)).toBe(true);
    expect(rotation.currentMarket).toBe('R_25');
    expect(rotation.advanceIfExpired(113_000)).toBe(true);
    expect(rotation.currentMarket).toBe('R_25');
    expect(rotation.cycleComplete).toBe(true);
  });
  it('completes after one bounded pass across every configured market', () => {
    const rotation = new ClassicBotRecoveryMarketRotation(['R_10', 'R_25', 'R_50'], 100, 1);
    rotation.start('R_10', 1000);
    expect(rotation.recordFreshTick('R_10', 1001)).toBe(true);
    expect(rotation.cycleComplete).toBe(false);
    expect(rotation.currentMarket).toBe('R_25');
    expect(rotation.recordFreshTick('R_25', 1002)).toBe(true);
    expect(rotation.cycleComplete).toBe(false);
    expect(rotation.currentMarket).toBe('R_50');
    expect(rotation.recordFreshTick('R_50', 1003)).toBe(true);
    expect(rotation.cycleComplete).toBe(true);
  });

});
