export type SniperDirection = 'RISE' | 'FALL';

/** Pick the initial side from a bounded recent price window. Flat or invalid data is not a signal. */
export function chooseInitialSniperDirection(prices: readonly number[]): SniperDirection | null {
  if (prices.length < 2 || prices.some(price => !Number.isFinite(price))) return null;
  const first = prices[0];
  const last = prices[prices.length - 1];
  if (last === first) return null;
  return last > first ? 'RISE' : 'FALL';
}

/** A losing settlement flips the next direction; a win or scratch keeps it unchanged. */
export function nextSniperDirectionAfterSettlement(current: SniperDirection, profit: number): SniperDirection {
  if (!Number.isFinite(profit) || profit >= 0) return current;
  return current === 'RISE' ? 'FALL' : 'RISE';
}
