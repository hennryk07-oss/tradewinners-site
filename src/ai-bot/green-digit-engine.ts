/**
 * AI BOT's bounded green-digit entry rules.
 *
 * The rolling window is descriptive only: the three most frequent digits are
 * marked green; the other seven are red. It is not a prediction or a guarantee.
 */
export const AI_BOT_TICK_WINDOW = 120;
export const AI_BOT_GREEN_DIGIT_COUNT = 3;

export type DigitSample = { digit: number; epoch: number };

export function extractAiBotDigit(quote: number, pipSize: number): number | null {
  if (!Number.isFinite(quote) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const formatted = quote.toFixed(pipSize);
  const match = formatted.match(/(\\d)$/);
  return match ? Number(match[1]) : null;
}

export function summarizeAiBotDigits(samples: readonly DigitSample[]) {
  const window = samples.slice(-AI_BOT_TICK_WINDOW);
  const counts = Array.from({ length: 10 }, (_, digit) => ({
    digit,
    count: window.reduce((total, sample) => total + (sample.digit === digit ? 1 : 0), 0),
  }));
  const ranked = [...counts].sort((a, b) => b.count - a.count || a.digit - b.digit);
  const green = ranked.slice(0, AI_BOT_GREEN_DIGIT_COUNT).map(item => item.digit);
  return {
    sampleCount: window.length,
    counts,
    green,
    red: counts.filter(item => !green.includes(item.digit)).map(item => item.digit),
    ready: window.length === AI_BOT_TICK_WINDOW,
  };
}

export function isAiBotGreenEntry(digit: number, greenDigits: readonly number[], excluded: readonly number[] = []) {
  return Number.isInteger(digit) && greenDigits.includes(digit) && !excluded.includes(digit);
}
