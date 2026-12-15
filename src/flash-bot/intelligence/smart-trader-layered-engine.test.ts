import {
  evaluateSmartTraderLayers,
  runSmartTraderFetchLayer,
  runSmartTraderRepetitionLayer,
  runSmartTraderStatisticalLayer,
} from './smart-trader-layered-engine';

const samples = (count = 600) => Array.from({ length: count }, (_, index) => ({
  digit: 4 + (index % 6),
  epoch: 1_000 + index,
  quote: 100 + ((index % 6) / 100),
}));

describe('Smart Trader isolated analysis layers', () => {
  test('fetch adapter deduplicates epochs and requires fresh canonical-feed data', () => {
    const input = [...samples(300), { ...samples(1)[0], epoch: 1_299 }];
    const result = runSmartTraderFetchLayer(input, 1_299);
    expect(result.samples).toHaveLength(300);
    expect(result.fresh).toBe(true);
    expect(runSmartTraderFetchLayer(input, 1_303).fresh).toBe(false);
  });

  test('repetition layer reports per-digit streak and frequency without selecting a trade', () => {
    const input = [
      ...samples(196),
      ...[7, 7, 7, 7].map((digit, index) => ({ digit, epoch: 2_000 + index, quote: 100.07 })),
    ];
    const result = runSmartTraderRepetitionLayer(input, 7);
    // The final sample in samples(196) is already a 7, so the appended four 7s form a run of five.
    expect(result.longestRecentRun).toBe(5);
    expect(result.recentOccurrences).toBeGreaterThanOrEqual(4);
  });

  test('statistical layer conditions entry digit separately from Over 3 expiry barrier', () => {
    const result = runSmartTraderStatisticalLayer(samples(), 7);
    expect(result.duration).toBe(3);
    expect(result.trainObservations).toBeGreaterThan(0);
  });

  test('candidate universe is restricted to 3–9 and output never grants execution authority', () => {
    const result = evaluateSmartTraderLayers({
      symbol: 'R_100', samples: samples(), nowEpochSeconds: 1_599,
      stake: 1, payout: 1.9,
    });
    expect(result.authorization).toBe('NONE');
    expect(result.contractBarrier).toBe(3);
    expect(result.candidates.every(candidate => candidate.digit >= 3 && candidate.digit <= 9)).toBe(true);
    expect(result.disclaimer).toMatch(/not a live signal/i);
  });

  test('fails closed for stale data and insufficient history', () => {
    const stale = evaluateSmartTraderLayers({
      symbol: 'R_100', samples: samples(), nowEpochSeconds: 2_000,
      stake: 1, payout: 1.9,
    });
    expect(stale.decision).toBe('NO_QUALIFYING_SETUP');
    const short = evaluateSmartTraderLayers({
      symbol: 'R_100', samples: samples(120), nowEpochSeconds: 1_119,
      stake: 1, payout: 1.9,
    });
    expect(short.decision).toBe('NO_QUALIFYING_SETUP');
  });
});
