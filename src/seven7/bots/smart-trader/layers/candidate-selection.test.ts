import { describe, expect, it } from 'vitest';
import { selectDigitCandidate, type CandidateEvaluation } from './candidate-selection';

const policy = { minimumSamples: 100, minimumStability: 0.8, minimumEdge: 0.02 };
const candidate = (candidateDigit: number, patch: Partial<CandidateEvaluation> = {}): CandidateEvaluation => ({
  candidateDigit,
  contractType: 'DIGITMATCH',
  samples: 250,
  estimatedProbability: 0.2,
  lowerConfidenceBound: 0.18,
  breakEvenProbability: 0.1,
  expectedNet: 0.1,
  stability: 0.9,
  fresh: true,
  regimeStable: true,
  ...patch,
});

describe('Smart Trader candidate selection layer', () => {
  it('considers only candidate digits 3 through 9', () => {
    const result = selectDigitCandidate([candidate(2), candidate(3)], policy);
    expect(result.status).toBe('QUALIFIED');
    expect(result.selected?.candidateDigit).toBe(3);
    expect(result.rejected[0]?.reason).toContain('3 through 9');
  });

  it('selects the strongest qualified candidate without using a fixed entry digit', () => {
    const result = selectDigitCandidate([
      candidate(3, { lowerConfidenceBound: 0.14 }),
      candidate(7, { lowerConfidenceBound: 0.22 }),
      candidate(9, { lowerConfidenceBound: 0.19 }),
    ], policy);
    expect(result.selected?.candidateDigit).toBe(7);
  });

  it('returns no qualifying setup rather than forcing a weak candidate', () => {
    const result = selectDigitCandidate([
      candidate(4, { lowerConfidenceBound: 0.11 }),
      candidate(8, { regimeStable: false }),
    ], policy);
    expect(result.status).toBe('NO_QUALIFYING_SETUP');
    expect(result.selected).toBeNull();
  });

  it('rejects stale and insufficient-sample evaluations', () => {
    const result = selectDigitCandidate([
      candidate(5, { fresh: false }),
      candidate(6, { samples: 20 }),
    ], policy);
    expect(result.status).toBe('NO_QUALIFYING_SETUP');
    expect(result.rejected).toHaveLength(2);
  });
});
