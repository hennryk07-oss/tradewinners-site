import type { TickSample } from '../engine';
import type { DurationEvidence, MarketRegime } from './analytics';

export type SmartTraderLayerStatus = 'READY' | 'WAITING' | 'BLOCKED' | 'OBSERVATIONAL';
export type SmartTraderLayer = {
  id: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;
  name: string;
  status: SmartTraderLayerStatus;
  detail: string;
};

export type SmartTraderLayerInput = {
  symbol: string;
  connection: 'DISCOVERING' | 'VERIFYING' | 'SUBSCRIBED' | 'UNAVAILABLE' | 'OFFLINE';
  contractSupported: boolean;
  contractCheckComplete: boolean;
  samples: TickSample[];
  latestLiveTickAt: number | null;
  latestLiveDigit: number | null;
  evidence: Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence> | null;
  regime: MarketRegime;
  selectedDigit: number | null;
  contractType: 'DIGITOVER';
  barrier: 2 | 3;
  durationTicks: number;
  riskAuthorized?: boolean;
  proposalValidated?: boolean;
  brokerAcknowledged?: boolean;
  settlementVerified?: boolean;
  learningUpdated?: boolean;
  nowMs?: number;
};

const layer = (id: SmartTraderLayer['id'], name: string, status: SmartTraderLayerStatus, detail: string): SmartTraderLayer =>
  ({ id, name, status, detail });

/**
 * Thirteen isolated Smart Trader background layers.
 * Layers 1–9 evaluate the market-side decision path. Layers 10–13 are
 * lifecycle hand-offs and remain WAITING until their authoritative backend
 * events are supplied. This module never submits or authorizes a BUY.
 */
export function evaluateSmartTraderBackgroundLayers(input: SmartTraderLayerInput): SmartTraderLayer[] {
  const now = input.nowMs ?? Date.now();
  const valid = input.samples.filter(sample =>
    Number.isFinite(sample.quote) && Number.isFinite(sample.epoch) &&
    Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9,
  );
  const latest = valid[valid.length - 1];
  const integrity = input.samples.length ? valid.length / input.samples.length : 0;
  const tickAge = input.latestLiveTickAt === null ? Infinity : now - input.latestLiveTickAt;
  const fresh = Number.isFinite(tickAge) && tickAge >= 0 && tickAge <= 2000;
  const candidate = input.selectedDigit;
  const selectedEvidence = candidate !== null && candidate >= 3 && candidate <= 9
    ? input.evidence?.[candidate as 3 | 4 | 5 | 6 | 7 | 8 | 9]
    : undefined;
  const evidenceReady = Boolean(selectedEvidence?.validated &&
    selectedEvidence.trainObservations >= 60 &&
    selectedEvidence.validationObservations >= 20 &&
    selectedEvidence.testObservations >= 20 &&
    Number.isFinite(selectedEvidence.lowerBound) && selectedEvidence.lowerBound > 0.5);
  let longestRun = 0, run = 0, previous = -1, pairs = 0, triples = 0;
  for (const sample of valid) {
    run = sample.digit === previous ? run + 1 : 1;
    longestRun = Math.max(longestRun, run);
    previous = sample.digit;
  }
  for (let i = 1; i < valid.length; i++) if (valid[i].digit === valid[i - 1].digit) pairs++;
  for (let i = 2; i < valid.length; i++) if (valid[i].digit === valid[i - 1].digit && valid[i].digit === valid[i - 2].digit) triples++;
  const strategyValid = input.contractType === 'DIGITOVER' && (input.barrier === 2 || input.barrier === 3) && input.durationTicks === 1;
  const consensusReady = input.connection === 'SUBSCRIBED' && input.contractCheckComplete &&
    input.contractSupported && fresh && candidate !== null && candidate >= 3 && candidate <= 9 &&
    input.latestLiveDigit === candidate && evidenceReady && strategyValid;

  return [
    layer(1, 'Tick ingestion adapter', latest && fresh ? 'READY' : 'WAITING', latest ? (fresh ? 'Canonical feed has a fresh live tick.' : 'Waiting for a fresh canonical live tick.') : 'Waiting for validated tick samples.'),
    layer(2, 'Digit recognition', integrity >= 0.98 && latest ? 'READY' : valid.length ? 'BLOCKED' : 'WAITING', valid.length ? `${Math.round(integrity * 100)}% valid quote/digit observations.` : 'Waiting for quote-precision-validated digits.'),
    layer(3, 'Repetition-pattern analysis', valid.length >= 30 ? 'OBSERVATIONAL' : 'WAITING', valid.length >= 30 ? `Run-length analysis: longest run ${longestRun}; repeated adjacent pairs ${pairs}; repeated triples ${triples}. Descriptive only.` : 'Collecting at least 30 observations; patterns cannot authorize trades.'),
    layer(4, 'Statistical validation', evidenceReady ? 'READY' : 'WAITING', evidenceReady ? `Candidate ${candidate} passed train/validation/holdout evidence.` : 'No candidate has passed the minimum out-of-sample evidence requirements.'),
    layer(5, 'Volatility/index analysis', input.connection === 'SUBSCRIBED' && input.contractCheckComplete && input.contractSupported ? 'READY' : 'WAITING', `${input.symbol}: feed subscription and strategy contract availability are checked independently.`),
    layer(6, 'ML/regime research', input.regime === 'INSUFFICIENT' ? 'WAITING' : 'OBSERVATIONAL', input.regime === 'INSUFFICIENT' ? 'Collecting enough samples for regime diagnostics.' : `Current descriptive regime: ${input.regime}; research output never authorizes a trade.`),
    layer(7, 'Candidate selector', candidate !== null && candidate >= 3 && candidate <= 9 && evidenceReady ? 'READY' : 'WAITING', candidate !== null && evidenceReady ? `Selected candidate digit ${candidate}; distinct from the configured Over contract barrier.` : 'Waiting for a statistically qualified candidate from digits 3–9.'),
    layer(8, 'Strategy adapter', strategyValid ? 'READY' : 'BLOCKED', strategyValid ? 'Fixed digit-over semantics verified: DIGITOVER, barrier ${input.barrier}, duration 1 tick.' : 'Strategy parameters do not match the locked Smart Trader contract.'),
    layer(9, 'Evidence consensus', consensusReady ? 'READY' : 'WAITING', consensusReady ? 'Timestamp-aligned candidate, fresh tick, evidence and contract checks agree.' : 'Consensus is incomplete; no market-side opportunity is emitted from this layer.'),
    layer(10, 'Risk and loss prevention', input.riskAuthorized === true ? 'READY' : input.riskAuthorized === false ? 'BLOCKED' : 'WAITING', input.riskAuthorized === true ? 'Authoritative account risk gate approved this entry.' : input.riskAuthorized === false ? 'Authoritative account risk gate rejected this entry.' : 'Awaiting account-scoped backend risk authorization.'),
    layer(11, 'Execution scheduler', input.brokerAcknowledged === true ? 'READY' : 'WAITING', input.brokerAcknowledged === true ? 'Broker acknowledgement received and must be reconciled by contract ID.' : 'Awaiting validated proposal, idempotent execution intent and broker acknowledgement.'),
    layer(12, 'Trade monitor and settlement', input.settlementVerified === true ? 'READY' : 'WAITING', input.settlementVerified === true ? 'Broker-confirmed settlement received.' : 'Awaiting broker-confirmed contract settlement and ledger reconciliation.'),
    layer(13, 'Learning and performance metrics', input.learningUpdated === true ? 'READY' : 'WAITING', input.learningUpdated === true ? 'Verified settlement included in performance metrics.' : 'Learning is paused until broker-confirmed settlement is available.'),
  ];
}
