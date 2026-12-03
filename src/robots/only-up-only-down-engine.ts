export type Over3Contract = {
  contract_type: 'DIGITOVER';
  barrier: 3;
  market: string;
  stake: number;
  duration: number;
  duration_unit: 't';
};

export type DigitTick = {
  symbol: string;
  quote: number;
  epoch: number;
  pipSize: number;
};

export type DigitObservation = {
  tick: DigitTick;
  digit: number;
  repetitionCount: number;
  parityFlips: number;
  targetMatched: boolean;
};

const MAX_TICKS = 120;

export const OVER3_OBSERVERS = [
  'Digit-Picker Algorithms Engine',
  'Repetition Patterns Engine',
  'Digit Processor Engine',
  'Data Analysis Engine',
  'Live Feed Engine',
  'Background Fetching Engine',
  'Digit Recognition Engine',
  'Sniper Target Engine',
] as const;

/** Event-driven observers. No timers, polling, prediction, or execution vetoes. */
export class Over3DigitEngines {
  private ticks: DigitObservation[] = [];
  private lastEpoch = new Map<string, number>();

  process(raw: {
    symbol?: unknown;
    quote?: unknown;
    epoch?: unknown;
    pip_size?: unknown;
  }): DigitObservation | null {
    const symbol = String(raw.symbol || '').trim();
    const quote = Number(raw.quote);
    const epoch = Number(raw.epoch);
    const pipSize = Number(raw.pip_size);

    if (
      !symbol ||
      !Number.isFinite(quote) ||
      !Number.isFinite(epoch) ||
      epoch <= 0 ||
      !Number.isInteger(pipSize) ||
      pipSize < 0 ||
      pipSize > 10
    ) {
      return null;
    }

    if (epoch <= (this.lastEpoch.get(symbol) || 0)) return null;
    this.lastEpoch.set(symbol, epoch);

    const scaled = Math.round(quote * 10 ** pipSize);
    const digit = Math.abs(scaled) % 10;
    const prior = this.ticks
      .filter((item) => item.tick.symbol === symbol)
      .slice(-MAX_TICKS);

    const previous = prior[prior.length - 1];
    const repetitionCount =
      previous && previous.digit === digit ? previous.repetitionCount + 1 : 1;
    const parityFlips = prior.reduce(
      (count, item, index) =>
        index > 0 && item.digit % 2 !== prior[index - 1].digit % 2
          ? count + 1
          : count,
      0,
    );

    const observation: DigitObservation = {
      tick: { symbol, quote, epoch, pipSize },
      digit,
      repetitionCount,
      parityFlips,
      targetMatched: digit === 0 || digit === 2,
    };

    this.ticks.push(observation);
    if (this.ticks.length > MAX_TICKS * 20) {
      this.ticks = this.ticks.slice(-MAX_TICKS * 10);
    }
    return observation;
  }

  snapshot(symbol?: string): DigitObservation[] {
    return this.ticks
      .filter((item) => !symbol || item.tick.symbol === symbol)
      .slice(-MAX_TICKS);
  }
}

/** Pure contract builder; only one Over 3 contract is ever created. */
export function createOver3Contract(input: {
  market: string;
  stake: number;
  duration: number;
}): Over3Contract {
  const market = String(input.market || '').trim();
  const stake = Number(input.stake);
  const duration = Number(input.duration);

  if (!/^[A-Z0-9_]{2,30}$/.test(market)) {
    throw new Error('A valid volatility market is required.');
  }
  if (!Number.isFinite(stake) || stake <= 0) {
    throw new Error('Stake must be greater than zero.');
  }
  if (!Number.isInteger(duration) || duration < 1 || duration > 7) {
    throw new Error('Only 1–7 tick contracts can be executed.');
  }

  return {
    contract_type: 'DIGITOVER',
    barrier: 3,
    market,
    stake,
    duration,
    duration_unit: 't',
  };
}


/**
 * Entry pacing gate driven only by incoming live ticks.
 * After settlement, require a neutral digit (not 0 or 2) before re-arming.
 * After a loss, suppress the losing trigger digit until the opposite trigger appears.
 */
export class Over3EntryGate {
  private needsNeutralTick = false;
  private blockedLossDigit: number | null = null;

  afterSettlement(triggerDigit: number, profit: number): void {
    this.needsNeutralTick = true;
    this.blockedLossDigit = profit < 0 && (triggerDigit === 0 || triggerDigit === 2)
      ? triggerDigit
      : null;
  }

  shouldEnter(digit: number): boolean {
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) return false;

    if (this.needsNeutralTick) {
      if (digit !== 0 && digit !== 2) this.needsNeutralTick = false;
      return false;
    }

    if (digit !== 0 && digit !== 2) return false;

    if (this.blockedLossDigit !== null) {
      if (digit === this.blockedLossDigit) return false;
      this.blockedLossDigit = null;
    }

    return true;
  }
}
