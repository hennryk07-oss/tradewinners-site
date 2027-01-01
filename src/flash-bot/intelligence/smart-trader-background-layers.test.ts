import { evaluateSmartTraderBackgroundLayers } from './smart-trader-background-layers';
import type { DurationEvidence } from './analytics';
import type { TickSample } from '../engine';

const evidenceFor = (digit: 3 | 4 | 5 | 6 | 7 | 8 | 9): Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence> => {
  const evidence = {} as Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence>;
  ([3, 4, 5, 6, 7, 8, 9] as const).forEach(candidate => {
    evidence[candidate] = {
      duration: 1, trainObservations: 80, validationObservations: 30,
      testObservations: 30, testWins: 22, trainWinRate: 0.7,
      validationWinRate: 0.7, testWinRate: 22 / 30,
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

describe('Smart Trader eight background engines', () => {
  it('keeps the eight engines hidden from the dashboard and separates market consensus from settlement', () => {
    const engines = evaluateSmartTraderBackgroundLayers(baseInput());
    expect(engines).toHaveLength(8);
    expect(engines.map(item => item.name)).toEqual([
      'Live Tick Intelligence Engine',
      'Digit Recognition Engine',
      'Repetition Pattern Engine',
      'Probability & Prediction Engine',
      'Prediction Locking Engine',
      'Repeated-Prediction Execution Strategy',
      'Deriv Over 3 Contract & Risk Gate',
      'Settlement & Performance Recorder',
    ]);
    expect(engines.find(item => item.id === 7)?.status).toBe('READY');
    expect(engines.find(item => item.id === 8)?.status).toBe('WAITING');
  });

  it('blocks anything other than one-tick Digit Over 3', () => {
    const engines = evaluateSmartTraderBackgroundLayers({ ...baseInput(), durationTicks: 2 });
    expect(engines.find(item => item.id === 7)?.status).toBe('BLOCKED');
    expect(engines.find(item => item.id === 6)?.status).toBe('WAITING');
  });

  it('does not lock a signal outside the 3–9 candidate range', () => {
    const engines = evaluateSmartTraderBackgroundLayers({ ...baseInput(), selectedDigit: 2, latestLiveDigit: 2 });
    expect(engines.find(item => item.id === 5)?.status).toBe('WAITING');
    expect(engines.find(item => item.id === 7)?.status).toBe('WAITING');
  });

  it('does not authorize execution when the authoritative risk gate rejects it', () => {
    const engines = evaluateSmartTraderBackgroundLayers({ ...baseInput(), riskAuthorized: false });
    expect(engines.find(item => item.id === 7)?.status).toBe('BLOCKED');
  });
});
