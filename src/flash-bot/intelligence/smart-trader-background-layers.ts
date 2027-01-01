import type { TickSample } from '../engine';
import type { DurationEvidence, MarketRegime } from './analytics';

export type SmartTraderLayerStatus = 'READY' | 'WAITING' | 'BLOCKED' | 'OBSERVATIONAL';
export type SmartTraderLayer = {
  id: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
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
 * Eight background-only Smart Trader engines. This module is observational:
 * it never submits a purchase and never bypasses the Deriv proposal, Python
 * risk gate, broker acknowledgement or settlement lifecycle.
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

  let longestRun = 0, run = 0, previous = -1, repeatedPairs = 0, repeatedTriples = 0;
  for (const sample of valid) {
    run = sample.digit === previous ? run + 1 : 1;
    longestRun = Math.max(longestRun, run);
    previous = sample.digit;
  }
  for (let i = 1; i < valid.length; i++) if (valid[i].digit === valid[i - 1].digit) repeatedPairs++;
  for (let i = 2; i < valid.length; i++) {
    if (valid[i].digit === valid[i - 1].digit && valid[i].digit === valid[i - 2].digit) repeatedTriples++;
  }

  const candidateValid = candidate !== null && candidate >= 3 && candidate <= 9;
  const strategyValid = input.contractType === 'DIGITOVER' && input.barrier === 3 && input.durationTicks === 1;
  const predictionLocked = input.connection === 'SUBSCRIBED' && fresh &&
    candidateValid && input.latestLiveDigit === candidate && evidenceReady;
  const marketReady = predictionLocked && input.contractCheckComplete && input.contractSupported &&
    integrity >= 0.98 && strategyValid;

  return [
    layer(1, 'Live Tick Intelligence Engine',
      latest && fresh ? 'READY' : 'WAITING',
      latest ? (fresh ? 'Canonical Deriv feed supplied a fresh live tick.' : 'Waiting for a fresh canonical Deriv tick.') : 'Waiting for validated live and historical tick samples.'),
    layer(2, 'Digit Recognition Engine',
      integrity >= 0.98 && latest ? 'READY' : valid.length ? 'BLOCKED' : 'WAITING',
      valid.length ? `${Math.round(integrity * 100)}% of quote/digit observations passed integrity checks.` : 'Waiting for quote-precision-validated final digits.'),
    layer(3, 'Repetition Pattern Engine',
      valid.length >= 30 ? 'OBSERVATIONAL' : 'WAITING',
      valid.length >= 30 ? `Descriptive only: longest run ${longestRun}; repeated pairs ${repeatedPairs}; repeated triples ${repeatedTriples}. Patterns do not guarantee the next tick.` : 'Collecting at least 30 clean observations; patterns cannot authorize a trade.'),
    layer(4, 'Probability & Prediction Engine',
      evidenceReady ? 'READY' : 'WAITING',
      evidenceReady ? `Candidate ${candidate} passed the existing train/validation/holdout checks for one-tick Over 3.` : 'No candidate has passed the minimum out-of-sample evidence requirements.'),
    layer(5, 'Prediction Locking Engine',
      predictionLocked ? 'READY' : 'WAITING',
      predictionLocked ? `Fresh candidate ${candidate} is frozen to its market, tick timestamp and quote for this proposal cycle.` : 'Waiting for a fresh candidate and matching live tick before locking a signal.'),
    layer(6, 'Repeated-Prediction Execution Strategy',
      marketReady ? 'READY' : 'WAITING',
      marketReady ? 'One locked signal is handled at a time; another one-tick Over 3 proposal is considered only after the prior contract is reconciled.' : 'No repeat execution until the live signal, evidence, market and fixed contract checks agree.'),
    layer(7, 'Deriv Over 3 Contract & Risk Gate',
      !strategyValid ? 'BLOCKED' : input.riskAuthorized === false ? 'BLOCKED' :
        marketReady ? 'READY' : 'WAITING',
      !strategyValid ? 'Hard lock: DIGITOVER barrier 3 for exactly one tick. Under and all other contract types are rejected.' :
        input.riskAuthorized === false ? 'The authoritative account risk gate rejected this trade.' :
        marketReady ? 'Market and contract checks passed; a fresh proposal and mandatory Python account-risk authorization are still required before any BUY.' :
        'Waiting for market eligibility; the mandatory proposal and Python risk gate remain in force.'),
    layer(8, 'Settlement & Performance Recorder',
      input.settlementVerified === true && input.learningUpdated === true ? 'READY' :
        input.brokerAcknowledged === true ? 'WAITING' : 'WAITING',
      input.settlementVerified === true && input.learningUpdated === true ? 'Broker-confirmed settlement was recorded in trade history and performance totals.' :
        input.brokerAcknowledged === true ? 'Broker acknowledged the contract; waiting for authoritative settlement before updating results.' :
        'Waiting for broker-confirmed contract ID and settlement; no predicted result is recorded as a win or loss.'),
  ];
}
