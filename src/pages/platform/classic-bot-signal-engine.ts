export type OddDigitSignal = {
  digit: 1 | 3 | 5 | 7 | 9;
  observations: number;
  hits: number;
  estimatedRate: number;
  lowerBound: number;
  windowsSupported: number;
};

/** Wilson lower confidence bound for a binomial hit rate. */
function wilsonLowerBound(hits: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96;
  const p = hits / observations;
  const z2 = z * z;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / (1 + z2 / observations));
}

const ODD_DIGITS = [1, 3, 5, 7, 9] as const;
const WINDOWS = [50, 100, 200] as const;

/**
 * On every fresh live tick, compare conditional outcomes in the latest
 * 50/100/200 tick windows. A candidate must be supported in at least two
 * windows, and its confidence test is calculated only from the 200-tick
 * window (not by double-counting overlapping windows).
 *
 * This is a conservative statistical filter, not a guarantee that future
 * Deriv ticks are predictable. Null means stand aside for this tick.
 */
export function predictOddDigit(history: number[]): OddDigitSignal | null {
  const clean = history
    .filter(value => Number.isInteger(value) && value >= 0 && value <= 9)
    .slice(-2000);
  if (clean.length < 120) return null;

  const context = clean[clean.length - 1];
  const perDigit = new Map<number, { observations: number; hits: number; windows: number }>(
    ODD_DIGITS.map(digit => [digit, { observations: 0, hits: 0, windows: 0 }])
  );

  for (const windowSize of WINDOWS) {
    const window = clean.slice(-windowSize);
    if (window.length < windowSize) continue;
    let observations = 0;
    const hits = new Map<number, number>(ODD_DIGITS.map(digit => [digit, 0]));
    for (let index = 0; index < window.length - 1; index += 1) {
      if (window[index] !== context) continue;
      observations += 1;
      const next = window[index + 1];
      if (hits.has(next)) hits.set(next, (hits.get(next) || 0) + 1);
    }
    if (observations < 5) continue;

    for (const digit of ODD_DIGITS) {
      const count = hits.get(digit) || 0;
      if (count >= 2 && wilsonLowerBound(count, observations) > 0.10) {
        const totals = perDigit.get(digit)!;
        totals.windows += 1;
        // Use only the widest window for confidence to avoid counting the
        // same overlapping transitions multiple times.
        if (windowSize === 200) {
          totals.observations = observations;
          totals.hits = count;
        }
      }
    }
  }

  const candidates = ODD_DIGITS.map(digit => {
    const totals = perDigit.get(digit)!;
    return {
      digit,
      observations: totals.observations,
      hits: totals.hits,
      windowsSupported: totals.windows,
      estimatedRate: totals.observations ? totals.hits / totals.observations : 0,
      lowerBound: wilsonLowerBound(totals.hits, totals.observations),
    };
  }).filter(candidate =>
    candidate.windowsSupported >= 2 &&
    candidate.observations >= 20 &&
    candidate.hits >= 4 &&
    candidate.lowerBound > 0.10
  );

  candidates.sort((a, b) =>
    b.lowerBound - a.lowerBound ||
    b.windowsSupported - a.windowsSupported ||
    b.hits - a.hits ||
    a.digit - b.digit
  );
  return candidates[0] || null;
}
