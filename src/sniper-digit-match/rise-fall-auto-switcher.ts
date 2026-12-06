export type SniperDirection = 'RISE' | 'FALL';

export type SniperIndicatorSnapshot = {
  direction: SniperDirection;
  rsi: number;
  macdHistogram: number;
  balanceOfPower: number;
  votes: number;
  source: 'indicators' | 'bounded-momentum-fallback';
};

const ema = (values: readonly number[], period: number): number[] => {
  if (!values.length) return [];
  const alpha = 2 / (period + 1);
  const result = [values[0]];
  for (let index = 1; index < values.length; index += 1) {
    result.push(values[index] * alpha + result[index - 1] * (1 - alpha));
  }
  return result;
};

const calculateRsi = (prices: readonly number[], period = 14): number => {
  let gains = 0;
  let losses = 0;
  for (let index = prices.length - period; index < prices.length; index += 1) {
    const change = prices[index] - prices[index - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }
  if (losses === 0) return gains === 0 ? 50 : 100;
  const relativeStrength = (gains / period) / (losses / period);
  return 100 - 100 / (1 + relativeStrength);
};

/** Build simple five-tick bars and calculate Balance of Power from each bar's open/high/low/close. */
const calculateBalanceOfPower = (prices: readonly number[]): number => {
  const bars: Array<{ open: number; high: number; low: number; close: number }> = [];
  for (let index = Math.max(0, prices.length - 100); index + 4 < prices.length; index += 5) {
    const slice = prices.slice(index, index + 5);
    bars.push({ open: slice[0], high: Math.max(...slice), low: Math.min(...slice), close: slice[slice.length - 1] });
  }
  const recent = bars.slice(-6);
  if (!recent.length) return 0;
  const values = recent.map(bar => bar.high === bar.low ? 0 : (bar.close - bar.open) / (bar.high - bar.low));
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

/**
 * Bounded indicator analysis over at most 100 recent ticks.
 * MACD(12,26,9), RSI(14), and tick-derived five-tick Balance of Power vote together.
 * If there is no two-indicator majority, recent 20-tick momentum is the deterministic fallback.
 */
export function analyzeSniperMarket(prices: readonly number[]): SniperIndicatorSnapshot | null {
  if (prices.length < 35 || prices.some(price => !Number.isFinite(price))) return null;
  const window = prices.slice(-100);
  const fast = ema(window, 12);
  const slow = ema(window, 26);
  const macdLine = fast.map((value, index) => value - slow[index]);
  const signal = ema(macdLine, 9);
  const macdHistogram = macdLine[macdLine.length - 1] - signal[signal.length - 1];
  const rsi = calculateRsi(window);
  const balanceOfPower = calculateBalanceOfPower(window);

  const votes = [
    rsi >= 52 ? 1 : rsi <= 48 ? -1 : 0,
    macdHistogram > 0 ? 1 : macdHistogram < 0 ? -1 : 0,
    balanceOfPower > 0.05 ? 1 : balanceOfPower < -0.05 ? -1 : 0,
  ];
  const bullish = votes.filter(value => value > 0).length;
  const bearish = votes.filter(value => value < 0).length;
  const hasMajority = bullish >= 2 || bearish >= 2;
  const momentumStart = window[Math.max(0, window.length - 20)];
  const momentumEnd = window[window.length - 1];
  const fallbackDirection: SniperDirection | null = momentumEnd > momentumStart
    ? 'RISE'
    : momentumEnd < momentumStart ? 'FALL' : null;

  const direction: SniperDirection | null = hasMajority
    ? (bullish > bearish ? 'RISE' : 'FALL')
    : fallbackDirection;
  if (!direction) return null;

  return {
    direction,
    rsi,
    macdHistogram,
    balanceOfPower,
    votes: bullish + bearish,
    source: hasMajority ? 'indicators' : 'bounded-momentum-fallback',
  };
}

/**
 * Choose an initial direction without waiting for the full indicator window.
 * Use the three-indicator vote when available, otherwise use the latest
 * non-flat movement in the available recent prices. If all observed prices
 * are identical, use a stable RISE tie-break so the bot does not scan forever.
 */
export function chooseInitialSniperDirection(prices: readonly number[]): SniperDirection | null {
  const valid = prices.filter(Number.isFinite).slice(-100);
  if (valid.length < 2) return null;
  const indicatorDirection = analyzeSniperMarket(valid)?.direction;
  if (indicatorDirection) return indicatorDirection;

  const momentumStart = valid[Math.max(0, valid.length - 20)];
  const momentumEnd = valid[valid.length - 1];
  if (momentumEnd > momentumStart) return 'RISE';
  if (momentumEnd < momentumStart) return 'FALL';

  for (let index = valid.length - 1; index > 0; index -= 1) {
    if (valid[index] > valid[index - 1]) return 'RISE';
    if (valid[index] < valid[index - 1]) return 'FALL';
  }
  return 'RISE';
}

/** A losing settlement flips the next direction; a win or scratch keeps it unchanged. */
export function nextSniperDirectionAfterSettlement(current: SniperDirection, profit: number): SniperDirection {
  if (!Number.isFinite(profit) || profit >= 0) return current;
  return current === 'RISE' ? 'FALL' : 'RISE';
}
