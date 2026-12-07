export type SniperDirection = 'RISE' | 'FALL';

export type SniperIndicatorSnapshot = {
  direction: SniperDirection;
  rsi: number;
  macdHistogram: number;
  balanceOfPower: number;
  votes: number;
  source: 'deriv-live-multi-factor';
  emaFast: number;
  emaSlow: number;
  momentum: number;
  volatility: number;
};

const MIN_TICKS = 60;
const WINDOW = 100;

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
  return 100 - 100 / (1 + gains / losses);
};

const calculateBalanceOfPower = (prices: readonly number[]): number => {
  const bars: Array<{ open: number; high: number; low: number; close: number }> = [];
  for (let index = Math.max(0, prices.length - 100); index + 4 < prices.length; index += 5) {
    const slice = prices.slice(index, index + 5);
    bars.push({ open: slice[0], high: Math.max(...slice), low: Math.min(...slice), close: slice[4] });
  }
  const recent = bars.slice(-6);
  if (!recent.length) return 0;
  return recent.reduce((sum, bar) => sum + (bar.high === bar.low ? 0 : (bar.close - bar.open) / (bar.high - bar.low)), 0) / recent.length;
};

/**
 * Conservative direction confirmation using only prices received from Deriv.
 * It deliberately returns null unless a sufficiently long live/history sample
 * produces agreement across trend, momentum and tick-derived pressure.
 */
export function analyzeSniperMarket(prices: readonly number[]): SniperIndicatorSnapshot | null {
  if (prices.length < MIN_TICKS || prices.some(price => !Number.isFinite(price) || price <= 0)) return null;
  const window = prices.slice(-WINDOW);
  const fastSeries = ema(window, 9);
  const slowSeries = ema(window, 21);
  const macdFast = ema(window, 12);
  const macdSlow = ema(window, 26);
  const macdLine = macdFast.map((value, index) => value - macdSlow[index]);
  const macdSignal = ema(macdLine, 9);
  const macdHistogram = macdLine[macdLine.length - 1] - macdSignal[macdSignal.length - 1];
  const rsi = calculateRsi(window);
  const balanceOfPower = calculateBalanceOfPower(window);
  const emaFast = fastSeries[fastSeries.length - 1];
  const emaSlow = slowSeries[slowSeries.length - 1];
  const momentumStart = window[window.length - 21];
  const momentum = (window[window.length - 1] - momentumStart) / momentumStart;
  const returns = window.slice(1).map((price, index) => (price - window[index]) / window[index]);
  const meanReturn = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const volatility = Math.sqrt(returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / returns.length);

  const votes = [
    emaFast > emaSlow ? 1 : emaFast < emaSlow ? -1 : 0,
    rsi >= 52 ? 1 : rsi <= 48 ? -1 : 0,
    macdHistogram > 0 ? 1 : macdHistogram < 0 ? -1 : 0,
    balanceOfPower > 0.08 ? 1 : balanceOfPower < -0.08 ? -1 : 0,
    momentum > 0.00005 ? 1 : momentum < -0.00005 ? -1 : 0,
  ];
  const bullish = votes.filter(value => value > 0).length;
  const bearish = votes.filter(value => value < 0).length;
  const direction: SniperDirection | null = bullish >= 4 ? 'RISE' : bearish >= 4 ? 'FALL' : null;

  // Avoid chasing disorderly price bursts; this is a risk filter, not a prediction.
  if (!direction || volatility > 0.003) return null;
  if (direction === 'RISE' && !(emaFast > emaSlow && rsi >= 52 && momentum > 0)) return null;
  if (direction === 'FALL' && !(emaFast < emaSlow && rsi <= 48 && momentum < 0)) return null;

  return {
    direction,
    rsi,
    macdHistogram,
    balanceOfPower,
    votes: Math.max(bullish, bearish),
    source: 'deriv-live-multi-factor',
    emaFast,
    emaSlow,
    momentum,
    volatility,
  };
}

/** No short-history or flat-market guess: only a confirmed multi-factor signal is returned. */
export function chooseInitialSniperDirection(prices: readonly number[]): SniperDirection | null {
  return analyzeSniperMarket(prices.slice(-WINDOW))?.direction ?? null;
}

/** Kept for compatibility with older callers; settlement never authorizes a direction by itself. */
export function nextSniperDirectionAfterSettlement(current: SniperDirection, _profit: number): SniperDirection {
  return current;
}
