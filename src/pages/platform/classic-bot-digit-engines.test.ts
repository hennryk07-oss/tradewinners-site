import {
  ClassicBotDigitEngines, DigitFrequencyAnalyzer, Over2ProbabilityEngine,
  PayoutOptimizationEngine, RiskProtectionEngine, SniperBarrierEngine, TimingEngine,
} from './classic-bot-digit-engines';

const history = (count = 40) => Array.from({ length: count }, (_, index) => ({
  digit: [3, 4, 5, 6, 7, 8, 9][index % 7], epoch: 1_800_000_000 + index,
}));

describe('Classic Bot background analysis and protection engines', () => {
  it('recognizes a fresh Differs 9 qualifying digit without a long historical warm-up', () => {
    const engines = new ClassicBotDigitEngines();
    engines.seed(history());
    expect(engines.processTick(123.49, 2, 1_800_000_041)).toMatchObject({
      digit: 9, triggerReady: true, fresh: true, sampleSize: 41, analysisScore: 100,
    });
  });

  it('accepts only fresh entry digit 9 for the fixed Differs 9 contract', () => {
    const engines = new ClassicBotDigitEngines();
    engines.seed(history());
    expect(engines.processTick(123.42, 2, 1_800_000_041)).toMatchObject({ digit: 2, triggerReady: false, fresh: true });
    expect(engines.processTick(123.43, 2, 1_800_000_042)).toMatchObject({ digit: 3, triggerReady: false, fresh: true });
    expect(engines.processTick(123.49, 2, 1_800_000_043)).toMatchObject({ digit: 9, triggerReady: true, fresh: true });
  });

  it('requires the exact entry-confirmation digit 9', () => {
    const engines = new ClassicBotDigitEngines();
    engines.seed(history());
    expect(engines.processTick(123.45, 2, 1_800_000_041)).toMatchObject({ digit: 5, triggerReady: false, fresh: true });
  });

  it('does not reuse a duplicate tick epoch', () => {
    const engines = new ClassicBotDigitEngines();
    engines.seed(history());
    engines.processTick(123.41, 2, 1_800_000_041);
    expect(engines.processTick(123.45, 2, 1_800_000_041)).toMatchObject({
      digit: 5, triggerReady: false, fresh: false,
    });
  });

  it('does not block eligible ticks behind a historical-frequency threshold', () => {
    const frequency = new DigitFrequencyAnalyzer();
    const probability = new Over2ProbabilityEngine();
    expect(probability.evaluate(frequency.analyze(history(12).map(item => item.digit))).eligible).toBe(true);
    expect(probability.evaluate(frequency.analyze([])).eligible).toBe(false);
    expect(probability.evaluate(frequency.analyze(history(40).map(item => item.digit))).eligible).toBe(true);
    expect(frequency.analyze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).counts).toEqual([1,1,1,1,1,1,1,1,1,1]);
  });

  it('allows only Differs 9 and the guarded Under/Over 5 recovery barriers', () => {
    const barrier = new SniperBarrierEngine();
    expect(barrier.validate('DIGITDIFF', 9)).toBe(true);
    expect(barrier.validate('DIGITUNDER', 5)).toBe(true);
    expect(barrier.validate('DIGITOVER', 5)).toBe(true);
    expect(barrier.validate('DIGITUNDER', 2)).toBe(false);
    expect(barrier.validate('DIGITOVER', 3)).toBe(false);
    expect(barrier.validate('DIGITOVER', '5.0')).toBe(false);
  });

  it('uses fresh-tick timing, payout, and risk guards', () => {
    expect(new TimingEngine().isFresh(1_800_000_000, 1_800_000_002)).toBe(true);
    expect(new TimingEngine().isFresh(1_800_000_000, 1_800_000_010)).toBe(false);
    expect(new TimingEngine().selectDuration({ observedRate: 0.90, sampleSize: 100, currentRunLength: 1 })).toBe(1);
    expect(new TimingEngine().selectDuration({ observedRate: 0.84, sampleSize: 60, currentRunLength: 2 })).toBe(2);
    expect(new TimingEngine().selectDuration({ observedRate: 0.76, sampleSize: 40, currentRunLength: 3 })).toBe(3);
    expect(new PayoutOptimizationEngine().accepts(0.35, 0.62)).toBe(true);
    expect(new PayoutOptimizationEngine().accepts(0.35, 0.35)).toBe(false);
    const risk = new RiskProtectionEngine();
    expect(risk.canStart(0.01, 10)).toBe(true);
    expect(risk.canStart(0, 10)).toBe(false);
    expect(risk.canStart(11, 10)).toBe(false);
    expect(risk.canContinue({ settledTrades: 1, consecutiveLosses: 2, sessionNet: -1, stake: 0.35 })).toBe(false);
  });
});
