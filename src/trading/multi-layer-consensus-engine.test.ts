import { createBotConsensusProfile, evaluateLayerConsensus, type ConsensusRequest } from './multi-layer-consensus-engine';

const evidence = (category: 'data' | 'digit_intelligence' | 'volatility' | 'strategy' | 'risk', approved = true) => ({
  layerId: category,
  category,
  snapshotId: 'tick-100',
  approved,
  reason: approved ? 'checks_passed' : 'checks_failed',
  observedAtMs: 1000,
});

const base = (): ConsensusRequest => ({
  botId: 'smart-trader',
  symbol: 'R_100',
  snapshotId: 'tick-100',
  nowMs: 1100,
  maxEvidenceAgeMs: 500,
  minimumApprovingCategories: 5,
  requiredCategories: ['data', 'digit_intelligence', 'volatility', 'strategy', 'risk'],
  candidates: [{
    digit: 7,
    contractType: 'DIGITOVER',
    barrier: '6',
    score: 0.8,
    evidence: [
      evidence('data'), evidence('digit_intelligence'), evidence('volatility'),
      evidence('strategy'), evidence('risk'),
    ],
  }],
  riskPaused: false,
  demoAccountConfirmed: true,
  proposalFresh: true,
  proposalSnapshotId: 'tick-100',
  duplicateIntent: false,
});

describe('SEVEN 7 layered consensus engine', () => {
  it('approves a candidate only when all required fresh layers agree', () => {
    const result = evaluateLayerConsensus(base());
    expect(result.authorized).toBe(true);
    expect(result.selected?.digit).toBe(7);
  });

  it.each([0, 1, 2, 10])('rejects ineligible digit %s', digit => {
    const request = base();
    request.candidates[0].digit = digit;
    const result = evaluateLayerConsensus(request);
    expect(result.authorized).toBe(false);
  });

  it('rejects if any required layer does not approve', () => {
    const request = base();
    request.candidates[0].evidence[4].approved = false;
    expect(evaluateLayerConsensus(request).authorized).toBe(false);
  });

  it('hard veto overrides positive votes', () => {
    const request = base();
    request.candidates[0].evidence[4].hardVeto = true;
    expect(evaluateLayerConsensus(request).authorized).toBe(false);
  });

  it('rejects stale evidence and mismatched snapshots', () => {
    const stale = base();
    stale.candidates[0].evidence[0].observedAtMs = 0;
    expect(evaluateLayerConsensus(stale).authorized).toBe(false);
    const mismatch = base();
    mismatch.proposalSnapshotId = 'tick-99';
    expect(evaluateLayerConsensus(mismatch).authorized).toBe(false);
  });

  it('rejects when risk is paused, account is not confirmed Demo, or intent is duplicate', () => {
    for (const key of ['riskPaused', 'duplicateIntent'] as const) {
      const request = base();
      request[key] = true;
      expect(evaluateLayerConsensus(request).authorized).toBe(false);
    }
    const live = base();
    live.demoAccountConfirmed = false;
    expect(evaluateLayerConsensus(live).authorized).toBe(false);
  });

  it('creates isolated bot profiles with the allowed digit range', () => {
    const first = createBotConsensusProfile('smart-trader');
    const second = createBotConsensusProfile('diamond');
    expect(first.botId).not.toBe(second.botId);
    expect(first.eligibleDigits).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(first.requiresDemo).toBe(true);
  });
});
