import { analyzeSniperTarget } from './sniper-target-analysis';
import type { MarketSnapshot } from './market-scanner';

const market = (overrides: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  symbol: 'R_75', label: 'Volatility 75', connection: 'SUBSCRIBED', latestQuote: 100.07,
  lastDigit: 7, latestEpoch: 1000, score: 75, regime: 'FAVOURABLE',
  evidence: { 1: { validated: true } as any, 2: { validated: true } as any },
  selected: true, sampleCount: 500, historicalCount: 300, historyStatus: 'LOADED',
  historyError: null, contractSupported: true, contractCheckComplete: true, digitIntelligence: null, ...overrides,
});

describe('Sniper Target Analysis', () => {
  test('approves a fresh verified Over 3 target with validated two-tick evidence', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(true);
  });

  test('rejects digit 3 because it does not win DIGITOVER barrier 3', () => {
    const result = analyzeSniperTarget(market(), { quote: 100.03, digit: 3, epoch: 1000 }, 1000);
    expect(result.approved).toBe(false);
    expect(result.reason).toMatch(/winning set/);
  });

  test('rejects stale ticks and unverified markets', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.07, digit: 7, epoch: 990 }, 1000).approved).toBe(false);
    expect(analyzeSniperTarget(market({ contractSupported: false }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
  });

  test('rejects missing two-tick validation or insufficient samples', () => {
    expect(analyzeSniperTarget(market({ sampleCount: 299 }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
    expect(analyzeSniperTarget(market({ evidence: null }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
  });
});
