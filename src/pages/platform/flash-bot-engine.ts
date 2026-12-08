export type FlashDigitSample = { digit: number; epoch: number; quote: number };
export type DigitMatchSignal = {
  digit: number;
  observations: number;
  hits: number;
  frequency: number;
  wilsonLowerBound: number;
  latestEpoch: number;
  historyDigits: number[];
  historyEpochs: number[];
  strategyId: 'rolling-digit-frequency-v1';
};

export const FLASH_BOT_MINIMUM_STAKE = 0.35;
export const FLASH_BOT_MAXIMUM_STAKE = 1000;
export const FLASH_BOT_MAX_TRADES = 5;
export const FLASH_BOT_HISTORY_WINDOW = 500;
export const FLASH_BOT_MINIMUM_OBSERVATIONS = 300;

/** Last decimal digit from the exact broker quote and its declared precision. */
export function extractLastDigit(quote: number | string, pipSize: number): number | null {
  const value = Number(quote);
  if (!Number.isFinite(value) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const fixed = value.toFixed(pipSize);
  const digits = fixed.replace('.', '').replace('-', '');
  const last = digits.slice(-1);
  return /^\d$/.test(last) ? Number(last) : null;
}

/** Wilson lower confidence bound for a binomial rate; this is a filter, not a promise of predictability. */
export function wilsonLowerBound(hits: number, observations: number, z = 1.96): number {
  if (!Number.isInteger(hits) || !Number.isInteger(observations) || observations <= 0 || hits < 0 || hits > observations) return 0;
  const p = hits / observations;
  const z2 = z * z;
  const denominator = 1 + z2 / observations;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / denominator);
}

/**
 * Documented candidate method: count each digit in the most recent 500 genuine ticks,
 * select the most frequent digit (ties resolve to the lowest digit), and require at
 * least 300 observations. This only proposes a candidate; execution additionally
 * requires its Wilson lower bound to exceed the live quote's break-even probability.
 * It does not assert that past frequencies predict the next tick.
 */
export function analyzeDigitMatch(samples: FlashDigitSample[]): DigitMatchSignal | null {
  const clean = samples
    .filter(sample => Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 &&
      Number.isFinite(sample.epoch) && Number.isFinite(sample.quote))
    .sort((a, b) => a.epoch - b.epoch)
    .filter((sample, index, all) => index === 0 || sample.epoch !== all[index - 1].epoch)
    .slice(-FLASH_BOT_HISTORY_WINDOW);
  if (clean.length < FLASH_BOT_MINIMUM_OBSERVATIONS) return null;
  const counts = Array.from({ length: 10 }, () => 0);
  clean.forEach(sample => { counts[sample.digit] += 1; });
  const digit = counts.reduce((best, count, index) => count > counts[best] ? index : best, 0);
  const hits = counts[digit];
  return {
    digit,
    observations: clean.length,
    hits,
    frequency: hits / clean.length,
    wilsonLowerBound: wilsonLowerBound(hits, clean.length),
    latestEpoch: clean[clean.length - 1].epoch,
    historyDigits: clean.map(sample => sample.digit),
    historyEpochs: clean.map(sample => sample.epoch),
    strategyId: 'rolling-digit-frequency-v1',
  };
}

export function isDigitMatchQuoteEligible(input: {
  signal: DigitMatchSignal;
  quoteId: string;
  contractType: string;
  barrier: number | string;
  askPrice: number;
  payout: number;
  spotEpoch: number;
  latestTickEpoch: number;
  nowEpoch: number;
  stake: number;
}): { eligible: boolean; reason: string } {
  const { signal } = input;
  if (!input.quoteId) return { eligible: false, reason: 'Deriv did not return a proposal ID.' };
  if (input.contractType !== 'DIGITMATCH') return { eligible: false, reason: 'The quote is not a Digit Match contract.' };
  if (Number(input.barrier) !== signal.digit) return { eligible: false, reason: 'The quote barrier differs from the displayed prediction.' };
  if (!Number.isFinite(input.askPrice) || Math.abs(input.askPrice - input.stake) > 0.000001) return { eligible: false, reason: 'The quote cost does not match the fixed session stake.' };
  if (!Number.isFinite(input.payout) || input.payout <= input.askPrice) return { eligible: false, reason: 'The quote has no positive gross return.' };
  if (!Number.isFinite(input.spotEpoch) || input.spotEpoch !== signal.latestEpoch || input.spotEpoch !== input.latestTickEpoch) return { eligible: false, reason: 'The proposal is not matched to the exact latest signal tick.' };
  if (input.nowEpoch - input.spotEpoch > 2 || input.spotEpoch > input.nowEpoch + 1) return { eligible: false, reason: 'The proposal is stale.' };
  const breakEven = input.askPrice / input.payout;
  if (signal.wilsonLowerBound <= breakEven) return { eligible: false, reason: 'Historical evidence does not clear the live quote break-even threshold. Waiting for another valid signal.' };
  return { eligible: true, reason: 'Fresh Digit Match quote passed fixed-stake, exact-tick and evidence checks.' };
}

export function canStartFlashSession(stake: number, balance: number | null, currency: string): { valid: boolean; reason: string } {
  if (!Number.isFinite(stake) || stake < FLASH_BOT_MINIMUM_STAKE) return { valid: false, reason: 'Stake must be at least 0.35.' };
  if (stake > FLASH_BOT_MAXIMUM_STAKE) return { valid: false, reason: 'Stake cannot exceed 1,000.' };
  if (Math.round(stake * 100) !== stake * 100) return { valid: false, reason: 'Stake may have no more than two decimal places.' };
  if (!balance || !Number.isFinite(balance) || balance < stake) return { valid: false, reason: 'The connected account balance is insufficient.' };
  if (!/^[A-Z]{3}$/.test(currency)) return { valid: false, reason: 'The connected account currency is invalid.' };
  return { valid: true, reason: 'Stake and account balance are valid.' };
}
