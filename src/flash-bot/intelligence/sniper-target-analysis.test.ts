import { analyzeSniperTarget } from './sniper-target-analysis';
import type { MarketSnapshot } from './market-scanner';

const market = (overrides: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  symbol: 'R_75', label: 'Volatility 75', connection: 'SUBSCRIBED', latestQuote: 100.02,
  lastDigit: 7, latestEpoch: 1000, score: 75, regime: 'FAVOURABLE',
  evidence: null, underEvidence: null, selected: true, sampleCount: 1, historicalCount: 0,
  historyStatus: 'PENDING', historyError: null, contractSupported: true, underRecoverySupported: true,
  contractCheckComplete: true, digitIntelligence: null, backgroundLayers: null, ...overrides,
});

describe('Sniper Target Analysis', () => {
  test('approves a fresh live digit 0–6 as the Under 7 recovery trigger', () => {
    expect(analyzeSniperTarget(market({ lastDigit: 5 }), { quote: 100.05, digit: 5, epoch: 1000 }, 1000, 'DIGITUNDER', 7).approved).toBe(true);
  });

  test('rejects an Under 7 recovery trigger outside digits 0–6', () => {
    expect(analyzeSniperTarget(market({ lastDigit: 8 }), { quote: 100.08, digit: 8, epoch: 1000 }, 1000, 'DIGITUNDER', 7).approved).toBe(false);
  });

  test('approves a fresh verified candidate digit 3–9 while keeping Over 3 barrier separate', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(true);
  });

  test('rejects candidate digits 0–2 and mismatched latest digits', () => {
    for (const digit of [0, 1, 2]) {
      expect(analyzeSniperTarget(market({ lastDigit: digit }), { quote: 100.0 + digit / 100, digit, epoch: 1000 }, 1000).approved).toBe(false);
    }
    expect(analyzeSniperTarget(market({ lastDigit: 8 }), { quote: 100.07, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
  });

  test('rejects stale ticks and unverified markets', () => {
    expect(analyzeSniperTarget(market(), { quote: 100.02, digit: 7, epoch: 990 }, 1000).approved).toBe(false);
    expect(analyzeSniperTarget(market({ contractSupported: false }), { quote: 100.02, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
  });

  test('rejects a market without verified two-tick contract support', () => {
    expect(analyzeSniperTarget(market({ contractCheckComplete: false }), { quote: 100.02, digit: 7, epoch: 1000 }, 1000).approved).toBe(false);
  });
});
