import { evaluateSmartTraderBackgroundLayers } from './smart-trader-background-layers';
import type { DurationEvidence } from './analytics';
import type { TickSample } from '../engine';

const evidenceFor = (digit: 3 | 4 | 5 | 6 | 7 | 8 | 9): Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence> => {
  const evidence = {} as Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence>;
  ([3, 4, 5, 6, 7, 8, 9] as const).forEach(candidate => {
    evidence[candidate] = {
      duration: 1,
      trainObservations: 80,
      validationObservations: 30,
      testObservations: 30,
      testWins: 22,
      trainWinRate: 0.7,
      validationWinRate: 0.7,
      testWinRate: 22 / 30,
      lowerBound: candidate === digit ? 0.61 : 0.4,
      validated: candidate === digit,
    };
  });
  return evidence;
};

const samples: TickSample[] = Array.from({ length: 120 }, (_, index) => ({
  quote: 100 + index / 100,
  epoch: 1_700_000_000 + index,
  digit: index === 119 ? 4 : index % 10,
}));

const baseInput = () => ({
  symbol: 'R_100',
  connection: 'SUBSCRIBED' as const,
  contractSupported: true,
  contractCheckComplete: true,
  samples,
  latestLiveTickAt: 10_000,
  latestLiveDigit: 4,
  evidence: evidenceFor(4),
  regime: 'NEUTRAL' as const,
  selectedDigit: 4,
  contractType: 'DIGITOVER' as const,
  barrier: 3 as const,
  durationTicks: 1 as const,
  nowMs: 11_000,
});

describe('Smart Trader 13 background layers', () => {
  it('keeps market consensus separate from downstream risk and broker lifecycle', () => {
    const layers = evaluateSmartTraderBackgroundLayers(baseInput());
    expect(layers).toHaveLength(13);
    expect(layers.find(item => item.id === 9)?.status).toBe('READY');
    expect(layers.find(item => item.id === 10)?.status).toBe('WAITING');
    expect(layers.find(item => item.id === 11)?.status).toBe('WAITING');
    expect(layers.find(item => item.id === 12)?.status).toBe('WAITING');
    expect(layers.find(item => item.id === 13)?.status).toBe('WAITING');
  });

  it('blocks a strategy configuration that is not Digit Over 3 for one tick', () => {
    const layers = evaluateSmartTraderBackgroundLayers({ ...baseInput(), durationTicks: 2 as 1 });
    expect(layers.find(item => item.id === 8)?.status).toBe('BLOCKED');
    expect(layers.find(item => item.id === 9)?.status).toBe('WAITING');
  });

  it('does not allow candidate digits outside 3 through 9', () => {
    const layers = evaluateSmartTraderBackgroundLayers({ ...baseInput(), selectedDigit: 2, latestLiveDigit: 2 });
    expect(layers.find(item => item.id === 7)?.status).toBe('WAITING');
    expect(layers.find(item => item.id === 9)?.status).toBe('WAITING');
  });
});
