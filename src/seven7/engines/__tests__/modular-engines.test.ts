import { DigitProcessor, pickDigitCandidates, processTick, recognizeLastDigit } from '../market/digit-engines';
import { SniperTimingEngine } from '../analysis/sniper-engine';
import { StrictDemoRiskEngine } from '../risk/strict-demo-risk-engine';
import { SmartTraderOver3DecisionEngine } from '../decision/smart-trader-over3-decision';
import { ExecutionGate } from '../execution/execution-gate';
import { evaluateOver3Predictions } from '../analysis/predictive-evidence-engine';
import type { ContractQuote, PredictiveEvidence, Tick } from '../contracts';

const now = 1_800_000_000_000;
const tick: Tick = { symbol: 'R_100', quote: '123.45', epoch: 1_800_000_000, sequence: 10, digit: 5, receivedAtMs: now };
const evidence: PredictiveEvidence = { sampleSize: 1000, outOfSample: true, estimatedWinProbability: 0.7, lowerConfidenceBound: 0.62, evaluatedAt: now - 1000, expiresAt: now + 5000, methodology: 'walk-forward-holdout-v1' };
const quote: ContractQuote = { proposalId: 'proposal-1', contractType: 'DIGITOVER', barrier: 3, askPrice: 0.5, payout: 0.9, currency: 'USD', validUntil: now + 4000, symbol: 'R_100', durationTicks: 1 };
const risk = { accountMode: 'demo' as const, accountId: 'VRTC123', balance: 100, sessionNet: 0, openContracts: 0, requestedStake: 0.5, now, evidenceLowerBound: evidence.lowerConfidenceBound };

describe('SEVEN 7 isolated modular engines', () => {
  test('recognizes final digit using quote precision', () => {
    expect(recognizeLastDigit('123.45', 0.01)).toBe(5);
  });
  test('rejects stale and mismatched ticks', () => {
    expect(() => processTick({ ...tick, receivedAtMs: now - 5000 }, 0.01, now)).toThrow(/Stale/);
    expect(() => processTick({ ...tick, digit: 4 }, 0.01, now)).toThrow(/does not match/);
  });
  test('digit processor rejects duplicate sequence and returns bounded frequencies', () => {
    const processor = new DigitProcessor(20);
    processor.ingest(tick);
    expect(() => processor.ingest(tick)).toThrow(/out-of-order/);
    expect(processor.snapshot()).toHaveLength(1);
  });
  test('candidate picker does not produce candidates before minimum observations', () => {
    expect(pickDigitCandidates({ symbol: 'R_100', count: 5, lastDigit: 5, frequencies: [1,0,0,0,0,4,0,0,0,0], observedAt: now, valid: true })).toEqual([]);
  });
  test('Over 3 evidence requires fresh out-of-sample predictions and sufficient sample size', () => {
    const observations = Array.from({ length: 500 }, (_, index) => ({ predictedWinProbability: 0.7, predictedAt: now - 1000, trainingCutoffAt: now - 2000, outcomeAt: now - 500, actualDigit: index < 350 ? 5 : 2, modelVersion: 'model-v1' }));
    const result = evaluateOver3Predictions(observations, now);
    expect(result?.sampleSize).toBe(500);
    expect(result?.outOfSample).toBe(true);
    expect(result?.lowerConfidenceBound).toBeGreaterThan(0.5);
    expect(evaluateOver3Predictions(observations.map(item => ({ ...item, trainingCutoffAt: now })), now)).toBeNull();
  });
  test('sniper evaluates a fresh tick once and rejects duplicate tick', () => {
    const sniper = new SniperTimingEngine();
    expect(sniper.evaluate(tick, evidence, now).eligible).toBe(true);
    expect(sniper.evaluate(tick, evidence, now).eligible).toBe(false);
  });
  test('sniper expires stale ticks rather than waiting indefinitely', () => {
    const sniper = new SniperTimingEngine();
    expect(sniper.evaluate({ ...tick, receivedAtMs: now - 3000 }, evidence, now).eligible).toBe(false);
  });
  test('risk engine rejects real account and variable stake', () => {
    const engine = new StrictDemoRiskEngine();
    expect(engine.authorize({ ...risk, accountMode: 'real' }, quote, evidence.expiresAt).approved).toBe(false);
    expect(engine.authorize({ ...risk, requestedStake: 0.25 }, quote, evidence.expiresAt).approved).toBe(false);
  });
  test('risk engine rejects negative conservative expectancy', () => {
    const engine = new StrictDemoRiskEngine();
    expect(engine.authorize({ ...risk, evidenceLowerBound: 0.4 }, quote, evidence.expiresAt).approved).toBe(false);
  });
  test('Smart Trader creates Over 3 intent without a trigger-digit condition', () => {
    const engine = new SmartTraderOver3DecisionEngine();
    const result = engine.decide({ tick, evidence, quote, risk, proposalId: 'proposal-1', now });
    expect(result.status).toBe('ready');
    expect(result.value?.barrier).toBe(3);
    expect(result.value?.contractType).toBe('DIGITOVER');
    expect(result.value?.durationTicks).toBe(1);
    expect(result.value?.accountMode).toBe('demo');
  });
  test('execution gate blocks expired and duplicate intents', () => {
    const engine = new SmartTraderOver3DecisionEngine();
    const result = engine.decide({ tick, evidence, quote, risk, proposalId: 'proposal-1', now });
    const intent = result.value!;
    const gate = new ExecutionGate();
    expect(gate.authorize({ ...intent, expiresAt: now - 1 }, now).approved).toBe(false);
    expect(gate.authorize(intent, now).approved).toBe(true);
    gate.markInFlight(intent.idempotencyKey);
    expect(gate.authorize(intent, now).approved).toBe(false);
    gate.markSettled(intent.idempotencyKey);
    expect(gate.authorize(intent, now).approved).toBe(false);
  });
});
