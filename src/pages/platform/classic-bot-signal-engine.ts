export type MatchDigit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type MatchDigitPrediction = {
  contractType: 'DIGITMATCH';
  target: MatchDigit;
  contextDigit: MatchDigit;
  observations: number;
  hits: number;
  estimatedRate: number;
  lowerBound: number;
};

export type MatchExecutionSignal = {
  digit: MatchDigit;
  epoch: number;
  contractType: 'DIGITMATCH';
  target: MatchDigit;
  analysis: MatchDigitPrediction;
};

/** Prefer Deriv's authoritative pip_size; fall back only to the cached market-history precision. */
export function resolveTickPipSize(tickPipSize: unknown, historyPipSize: number | null): number | null {
  const live = Number(tickPipSize);
  if (tickPipSize !== undefined && tickPipSize !== null && Number.isInteger(live) && live >= 0 && live <= 10) return live;
  return Number.isInteger(historyPipSize) && historyPipSize !== null && historyPipSize >= 0 && historyPipSize <= 10
    ? historyPipSize
    : null;
}

/** Live Tick Fetching -> Last Digit Recognition. */
export function recognizeLastDigit(quote: number, pipSize: number): number | null {
  if (!Number.isFinite(quote) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const digit = Number(quote.toFixed(pipSize).replace('.', '').slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
}

/** Every last digit from 0 through 9 is a valid Digit Match barrier. */
export function isMatchDigit(digit: number | null | undefined): digit is MatchDigit {
  return typeof digit === 'number' && Number.isInteger(digit) && digit >= 0 && digit <= 9;
}

function wilsonLowerBound(hits: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96;
  const p = hits / observations;
  const z2 = z * z;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / (1 + z2 / observations));
}

/**
 * Event-driven all-digit ranking model.
 * For the latest live digit, count the historical next digit after the same
 * context across the complete 0–9 stream. Once there are enough examples,
 * select the most frequently observed successor. This is a transparent
 * historical heuristic, not a claim that random future digits are predictable.
 */
export function predictMatchDigit(history: number[]): MatchDigitPrediction | null {
  if (history.length < 60 || !isMatchDigit(history[history.length - 1])) return null;
  const context = history[history.length - 1] as MatchDigit;
  const counts = Array.from({ length: 10 }, () => 0);
  let observations = 0;
  for (let index = 0; index < history.length - 1; index += 1) {
    if (history[index] !== context || !isMatchDigit(history[index + 1])) continue;
    counts[history[index + 1]] += 1;
    observations += 1;
  }
  if (observations < 8) return null;
  const ranked: Array<{ target: MatchDigit; hits: number; estimatedRate: number; lowerBound: number }> = counts.map((hits, target) => ({
    target: target as MatchDigit,
    hits,
    estimatedRate: hits / observations,
    lowerBound: wilsonLowerBound(hits, observations),
  })).sort((a, b) => b.hits - a.hits || b.lowerBound - a.lowerBound || a.target - b.target);
  const selected = ranked[0];
  if (!selected || selected.hits === 0) return null;
  return {
    contractType: 'DIGITMATCH',
    target: selected.target,
    contextDigit: context,
    observations,
    hits: selected.hits,
    estimatedRate: selected.estimatedRate,
    lowerBound: selected.lowerBound,
  };
}

/** Create a target-digit signal from a fresh eligible live tick. */
export function createMatchExecutionSignal(
  digit: number,
  epoch: number,
  history: number[],
): MatchExecutionSignal | null {
  if (!isMatchDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  const analysis = predictMatchDigit(history);
  if (!analysis || !isMatchDigit(analysis.target)) return null;
  return { digit, epoch, contractType: 'DIGITMATCH', target: analysis.target, analysis };
}

/** Final 0–9 barrier validation and duplicate-tick protection immediately before BUY. */
export function canExecuteMatchPurchase(input: {
  signal: MatchExecutionSignal;
  latestDigit: number | null;
  latestEpoch: number | null;
  lastExecutedEpoch: number | null;
}): boolean {
  const { signal, latestDigit, latestEpoch, lastExecutedEpoch } = input;
  return signal.contractType === 'DIGITMATCH'
    && isMatchDigit(signal.digit)
    && isMatchDigit(signal.target)
    && latestDigit === signal.digit
    && latestEpoch === signal.epoch
    && lastExecutedEpoch !== signal.epoch;
}

/** Validate the live Digit Match quote for the exact AI-selected barrier. */
export function validateMatchProposal(input: {
  proposalId: unknown;
  target: number;
  barrier: number;
  contractType: string;
  symbol: string;
  expectedSymbol: string;
  signalDigit: number;
  latestDigit: number | null;
  latestEpoch: number | null;
  signalEpoch: number;
  responseAgeMs: number;
  ask: number;
  minStake: number;
  maxStake: number;
  payout: number;
  balance: number | null;
}): boolean {
  return !!input.proposalId
    && isMatchDigit(input.target)
    && input.barrier === input.target
    && isMatchDigit(input.signalDigit)
    && input.latestDigit === input.signalDigit
    && input.contractType === 'DIGITMATCH'
    && input.symbol === input.expectedSymbol
    && Number.isFinite(input.ask)
    && input.ask >= input.minStake
    && input.ask <= input.maxStake + 0.000001
    && Number.isFinite(input.payout)
    && input.payout > input.ask
    && input.responseAgeMs >= 0
    && input.responseAgeMs <= 1500
    && input.latestEpoch === input.signalEpoch
    && (input.balance === null || input.ask <= input.balance);
}

/** Accept only a real Deriv Digit Match buy for the exact eligible target. */
export function isValidMatchBuyConfirmation(input: {
  contractId: number;
  target: number;
  signalDigit: number;
  contractType: string | undefined;
  hasProposal: boolean;
}): boolean {
  return Number.isSafeInteger(input.contractId)
    && input.contractId > 0
    && isMatchDigit(input.target)
    && isMatchDigit(input.signalDigit)
    && input.contractType === 'DIGITMATCH'
    && input.hasProposal;
}
