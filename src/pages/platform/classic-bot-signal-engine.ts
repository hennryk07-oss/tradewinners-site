export type OddDigitSignal = {
  digit: 1 | 3 | 5 | 7 | 9;
  observations: number;
  hits: number;
  estimatedRate: number;
  lowerBound: number;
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

/**
 * One-step conditional digit model.
 * It examines what followed the most recent digit in the historical sample,
 * and only returns odd barriers whose 95% Wilson lower bound exceeds the
 * 10% uniform-digit baseline. This is a transparent heuristic, not a
 * guarantee or proof that future ticks are predictable.
 */
export function predictOddDigit(history: number[]): OddDigitSignal | null {
  const clean = history.filter(value => Number.isInteger(value) && value >= 0 && value <= 9).slice(-2000);
  if (clean.length < 120) return null;
  const context = clean[clean.length - 1];
  let observations = 0;
  const hits = new Map<number, number>([1, 3, 5, 7, 9].map(digit => [digit, 0] as [number, number]));
  for (let index = 0; index < clean.length - 1; index += 1) {
    if (clean[index] !== context) continue;
    observations += 1;
    const next = clean[index + 1];
    if (hits.has(next)) hits.set(next, (hits.get(next) || 0) + 1);
  }
  if (observations < 20) return null;
  const candidates = [1, 3, 5, 7, 9].map(digit => {
    const count = hits.get(digit) || 0;
    return {
      digit: digit as OddDigitSignal['digit'],
      observations,
      hits: count,
      estimatedRate: count / observations,
      lowerBound: wilsonLowerBound(count, observations),
    };
  }).filter(candidate => candidate.lowerBound > 0.10 && candidate.hits >= 4);
  candidates.sort((a, b) => b.lowerBound - a.lowerBound || b.hits - a.hits || a.digit - b.digit);
  return candidates[0] || null;
}
