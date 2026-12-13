import { analyzeSniperTarget } from './sniper-target-analysis';
import type { MarketSnapshot } from './market-scanner';

const market = (overrides: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  symbol: 'R_75', label: 'Volatility 75', connection: 'SUBSCRIBED', latestQuote: 100.07,
  lastDigit: 7, latestEpoch: 1000, score: 75, regime: 'FAVOURABLE',
  evidence: { 1: { validated: true, duration: 1 } as any, 2: { validated: true, duration: 2 } as any },\n  underEvidence: { validated: true, duration: 1 } as any,
  selected: true, sampleCount: 500, historicalCount: 300, historyStatus: 'LOADED',
  historyError: null, contractSupported: true, contractCheckComplete: true, digitIntelligence: null, ...overrides,
});

describe('Sniper Target Analysis', () => {
  test('approves a fresh verified Over 3 target with one-tick holdout evidence', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(true);
  });

  test('approves a fresh Under 4 target with its independent one-tick evidence', () => {\n    expect(analyzeSniperTarget(market({ lastDigit: 2 }), { quote: 100.02, digit: 2, epoch: 1000 }, 1000, 'DIGITUNDER', 4).approved).toBe(true);\n  });\n\n  test('rejects digit 3 because it does not win DIGITOVER barrier 3', () => {
    const result = analyzeSniperTarget(market(), { quote: 100.03, digit: 3, epoch: 1000 }, 1000);
    expect(result.approved).toBe(false);
    expect(result.reason).toMatch(/winning set/);
  });

  test('rejects stale ticks and unverified markets', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.07, digit: 7, epoch: 990 }, 1000).approved).toBe(false);
    expect(analyzeSniperTarget(market({ contractSupported: false }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
  });

  test('does not block a fresh live tick for incomplete historical evidence', () => {
    expect(analyzeSniperTarget(market({ sampleCount: 1, evidence: null, regime: 'UNFAVOURABLE', score: 0 }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(true);
  });
});
