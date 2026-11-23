import type { TickSample } from '../engine';
import type { StrategyEngineEvaluation, StrategyQuote } from './strategy-engine-core';
import type { StrategyContractType } from './strategy-signal-evidence';

export type ParityLayerStatus = 'PASS' | 'WARN' | 'BLOCK';
export type ParityAnalysisLayer = {
  id: number;
  name: string;
  status: ParityLayerStatus;
  detail: string;
  blocking: boolean;
};
export type ParityAnalysisReport = {
  layers: ParityAnalysisLayer[];
  passed: number;
  warnings: number;
  blocked: number;
  ready: boolean;
};

const parity = (digit: number): number => digit % 2;

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Eighteen independent diagnostics for the Even/Odd strategy.
 * These are evidence and execution-safety checks, not a way to predict random
 * digits. Advisory layers never manufacture a trade signal. The existing
 * strategy evidence, fresh Deriv proposal validation and risk controls remain
 * mandatory before a BUY can be sent.
 */
export function analyzeParityLayers(
  samples: TickSample[],
  proposals: Partial<Record<StrategyContractType, StrategyQuote>>,
  evaluation: StrategyEngineEvaluation,
): ParityAnalysisReport {
  const valid = samples.filter(sample =>
    Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 &&
    Number.isFinite(sample.epoch) && Number.isFinite(sample.quote) && Number(sample.quote) > 0
  );
  const recent = valid.slice(-300);
  const epochsOrdered = samples.every((sample, index) => index === 0 || sample.epoch >= samples[index - 1].epoch);
  const unique = new Set(samples.map(sample => `${sample.epoch}:${sample.quote}`)).size;
  const evenRate = recent.length ? recent.filter(sample => parity(sample.digit) === 0).length / recent.length : 0;
  const prior = valid.slice(-300, -150);
  const current = valid.slice(-150);
  const priorEven = prior.length ? prior.filter(sample => parity(sample.digit) === 0).length / prior.length : 0;
  const currentEven = current.length ? current.filter(sample => parity(sample.digit) === 0).length / current.length : 0;
  const drift = Math.abs(priorEven - currentEven);

  const transitions: number[] = [];
  for (let i = 1; i < recent.length; i++) transitions.push(parity(recent[i].digit) === parity(recent[i - 1].digit) ? 1 : 0);
  const sameParityRate = transitions.length ? transitions.reduce((sum, value) => sum + value, 0) / transitions.length : 0;
  let longestRun = 0, run = 0, previous = -1;
  for (const sample of recent) {
    const value = parity(sample.digit);
    run = value === previous ? run + 1 : 1;
    previous = value;
    longestRun = Math.max(longestRun, run);
  }
  const returns = recent.slice(1).map((sample, index) => {
    const previousQuote = Number(recent[index].quote);
    return previousQuote > 0 ? Math.abs((Number(sample.quote) - previousQuote) / previousQuote) : NaN;
  }).filter(Number.isFinite);
  const baselineVol = median(returns.slice(0, Math.max(0, returns.length - 40)));
  const recentVol = median(returns.slice(-40));
  const volatilityRatio = baselineVol > 0 ? recentVol / baselineVol : (recentVol === 0 ? 1 : Infinity);

  const trainEnd = Math.floor(samples.length * 0.6);
  const validationEnd = Math.floor(samples.length * 0.8);
  const trainingObs = Math.max(0, trainEnd - 1);
  const validationObs = Math.max(0, validationEnd - trainEnd - 1);
  const testObs = Math.max(0, samples.length - validationEnd - 1);
  const proposalCount = Object.keys(proposals).filter(key => Boolean(proposals[key as StrategyContractType]?.id)).length;
  const quoteValidationCount = evaluation.rejected.filter(item =>
    item.reason !== 'Waiting for a fresh Deriv proposal.'
  ).length;
  const add = (id: number, name: string, pass: boolean, detail: string, blocking = false, warning = false) => {
    layers.push({ id, name, status: pass ? 'PASS' : warning ? 'WARN' : 'BLOCK', detail, blocking: !pass && blocking });
  };
  const layers: ParityAnalysisLayer[] = [];

  add(1, 'Tick data integrity', valid.length === samples.length, `${valid.length}/${samples.length} samples have valid digits, quotes and timestamps.`, true);
  add(2, 'Minimum history', samples.length >= 100, `${samples.length} ticks available; 100 required for initial parity analysis.`, true);
  add(3, 'Chronological order', epochsOrdered, 'Tick timestamps must never move backwards.', true);
  add(4, 'Duplicate tick control', samples.length > 0 && unique / samples.length >= 0.95, `${unique} unique tick keys across ${samples.length} samples.`, true);
  add(5, 'Quote integrity', valid.length === samples.length && valid.every(sample => Number(sample.quote) > 0), 'Every analyzed quote must be finite and positive.', true);
  add(6, 'Both outcome classes', recent.some(sample => parity(sample.digit) === 0) && recent.some(sample => parity(sample.digit) === 1), 'Recent history must contain both even and odd observations.', false, true);
  add(7, 'Training coverage', trainingObs >= 35, `${trainingObs} chronological training observations; 35 target.`, false, true);
  add(8, 'Validation coverage', validationObs >= 15, `${validationObs} validation observations; 15 target.`, false, true);
  add(9, 'Untouched test coverage', testObs >= 20, `${testObs} holdout observations; 20 target.`, false, true);
  add(10, 'Parity distribution monitor', recent.length >= 100 && evenRate >= 0.30 && evenRate <= 0.70, `Recent even share: ${(evenRate * 100).toFixed(1)}%; distribution is monitored, not forecast.`, false, true);
  add(11, 'Distribution drift', prior.length >= 100 && current.length >= 100 && drift <= 0.20, `Even-share shift between windows: ${(drift * 100).toFixed(1)} percentage points.`, false, true);
  add(12, 'Transition dependence', transitions.length >= 50 && sameParityRate >= 0.30 && sameParityRate <= 0.70, `Same-parity transition rate: ${(sameParityRate * 100).toFixed(1)}%.`, false, true);
  add(13, 'Streak concentration', recent.length >= 100 && longestRun <= 12, `Longest recent same-parity run: ${longestRun} ticks; streaks are not treated as predictive.`, false, true);
  add(14, 'Volatility stability', returns.length >= 40 && volatilityRatio >= 0.2 && volatilityRatio <= 3.5, `Recent-to-baseline median absolute return ratio: ${Number.isFinite(volatilityRatio) ? volatilityRatio.toFixed(2) : 'unavailable'}.`, false, true);
  add(15, 'Fresh market sample', recent.length >= 100 && recent[recent.length - 1]?.epoch >= Math.floor(Date.now() / 1000) - 120, 'Latest analyzed tick must be no more than 120 seconds old.', true);
  add(16, 'Strategy evidence gate', evaluation.candidate !== null || evaluation.reason.includes('evidence') || evaluation.reason.includes('holdout'), evaluation.candidate ? 'Historical holdout evidence accepted by the strategy evaluator.' : evaluation.reason, false, true);
  add(17, 'Deriv proposal checks', proposalCount > 0 && quoteValidationCount > 0, `${proposalCount} parity proposal(s) received; strategy evaluator rejected or checked ${quoteValidationCount} quote(s).`, false, true);
  add(18, 'Risk-adjusted execution candidate', evaluation.candidate !== null, evaluation.candidate ? 'A strategy candidate passed evidence and proposal checks; downstream risk and account guards still apply.' : 'No approved Even/Odd candidate. Stand aside; never force an entry.', false, true);

  const blocked = layers.filter(layer => layer.status === 'BLOCK').length;
  return {
    layers,
    passed: layers.filter(layer => layer.status === 'PASS').length,
    warnings: layers.filter(layer => layer.status === 'WARN').length,
    blocked,
    ready: blocked === 0 && evaluation.candidate !== null,
  };
}
