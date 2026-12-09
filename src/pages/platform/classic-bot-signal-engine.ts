export type MatchDigit = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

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

/** Classic Bot Match restriction: only target digits 2 through 9 are eligible. */
export function isMatchDigit(digit: number | null | undefined): digit is MatchDigit {
  return typeof digit === 'number' && Number.isInteger(digit) && digit >= 2 && digit <= 9;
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
 * One-step conditional digit model.
 * It studies which eligible digit followed the current live-digit context in
 * historical ticks. Only 2–9 are included in the model; 0 and 1 are ignored.
 * A candidate must have at least four observations and a 95% Wilson lower
 * bound above the 12.5% baseline for eight eligible digits. This is a transparent heuristic,
 * not a guarantee that future ticks are predictable.
 */
export function predictMatchDigit(history: number[]): MatchDigitPrediction | null {
  if (!history.length || !isMatchDigit(history[history.length - 1])) return null;
  const clean = history.filter(isMatchDigit).slice(-2000);
  if (clean.length < 120) return null;
  const context = clean[clean.length - 1];
  if (!isMatchDigit(context)) return null;

  let observations = 0;
  const hits = new Map<number, number>([2, 3, 4, 5, 6, 7, 8, 9].map(digit => [digit, 0] as [number, number]));
  for (let index = 0; index < history.length - 1; index += 1) {
    if (history[index] !== context || !isMatchDigit(history[index + 1])) continue;
    observations += 1;
    const next = history[index + 1];
    hits.set(next, (hits.get(next) || 0) + 1);
  }
  if (observations < 20) return null;

  const candidates = [2, 3, 4, 5, 6, 7, 8, 9].map(digit => {
    const count = hits.get(digit) || 0;
    return {
      digit: digit as MatchDigit,
      observations,
      hits: count,
      estimatedRate: count / observations,
      lowerBound: wilsonLowerBound(count, observations),
    };
  }).filter(candidate => candidate.lowerBound > 0.125 && candidate.hits >= 4);

  candidates.sort((a, b) => b.lowerBound - a.lowerBound || b.hits - a.hits || a.digit - b.digit);
  const selected = candidates[0];
  return selected ? {
    contractType: 'DIGITMATCH',
    target: selected.digit,
    contextDigit: context,
    observations: selected.observations,
    hits: selected.hits,
    estimatedRate: selected.estimatedRate,
    lowerBound: selected.lowerBound,
  } : null;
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

/** Final 2–9 restriction and duplicate-tick protection immediately before BUY. */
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
