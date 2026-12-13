import { analyzeSniperTarget } from './sniper-target-analysis';
import type { MarketSnapshot } from './market-scanner';

const market = (overrides: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  symbol: 'R_75', label: 'Volatility 75', connection: 'SUBSCRIBED', latestQuote: 100.02,
  lastDigit: 2, latestEpoch: 1000, score: 75, regime: 'FAVOURABLE',
  evidence: null, underEvidence: null, selected: true, sampleCount: 1, historicalCount: 0,
  historyStatus: 'PENDING', historyError: null, contractSupported: true,
  contractCheckComplete: true, digitIntelligence: null, ...overrides,
});

describe('Sniper Target Analysis', () => {
  test('approves a fresh verified digit-2 entry for the two-tick Over 3 contract', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.02, digit: 2, epoch: 1000 }, 1000).approved).toBe(true);
  });

  test('rejects digits other than the configured entry trigger 2', () => {
    const result = analyzeSniperTarget(market({ lastDigit: 7 }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000);
    expect(result.approved).toBe(false);
    expect(result.reason).toMatch(/entry trigger/i);
  });

  test('rejects stale ticks and unverified markets', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.02, digit: 2, epoch: 990 }, 1000).approved).toBe(false);
    expect(analyzeSniperTarget(market({ contractSupported: false }), { quote: 100.02, digit: 2, epoch: 1000 }, 1000).approved).toBe(false);
  });

  test('rejects a market without verified two-tick contract support', () => {
    expect(analyzeSniperTarget(market({ contractCheckComplete: false }), { quote: 100.02, digit: 2, epoch: 1000 }, 1000).approved).toBe(false);
  });
});
