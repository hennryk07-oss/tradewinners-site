export type OddContractTarget = {
  contractType: 'DIGITODD';
  target: 'ODD';
  observations: number;
  oddHits: number;
  oddRate: number;
  lowerBound: number;
  windowsSupported: number;
};

function wilsonLowerBound(hits: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96;
  const p = hits / observations;
  const z2 = z * z;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / (1 + z2 / observations));
}

const WINDOWS = [50, 100, 200] as const;

/**
 * Hidden Sniper Target Analysis for Deriv DIGITODD.
 * It checks rolling 50/100/200-tick parity windows and stands aside unless
 * every window has an odd frequency above 50% with a Wilson lower bound
 * above 50%. This historical filter cannot predict independent future ticks
 * or guarantee an edge. Null means do not enter.
 */
export function analyzeOddContractTarget(history: number[]): OddContractTarget | null {
  const clean = history
    .filter(value => Number.isInteger(value) && value >= 0 && value <= 9)
    .slice(-2000);
  if (clean.length < 200) return null;

  let widestObservations = 0;
  let widestOddHits = 0;
  let windowsSupported = 0;

  for (const windowSize of WINDOWS) {
    const window = clean.slice(-windowSize);
    if (window.length !== windowSize) continue;
    const oddHits = window.reduce((total, digit) => total + (digit % 2 === 1 ? 1 : 0), 0);
    const lowerBound = wilsonLowerBound(oddHits, window.length);
    if (oddHits / window.length > 0.5 && lowerBound > 0.5) windowsSupported += 1;
    if (windowSize === 200) {
      widestObservations = window.length;
      widestOddHits = oddHits;
    }
  }

  const lowerBound = wilsonLowerBound(widestOddHits, widestObservations);
  const oddRate = widestObservations ? widestOddHits / widestObservations : 0;
  if (windowsSupported !== 3 || widestObservations !== 200 || lowerBound <= 0.5) return null;

  return {
    contractType: 'DIGITODD',
    target: 'ODD',
    observations: widestObservations,
    oddHits: widestOddHits,
    oddRate,
    lowerBound,
    windowsSupported,
  };
}
