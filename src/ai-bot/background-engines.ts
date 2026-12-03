import {
  AI_BOT_TICK_WINDOW,
  extractAiBotDigit,
  summarizeAiBotDigits,
  type DigitSample,
} from './green-digit-engine';
import { AI_BOT_TRIGGER_DIGITS, analyzeAiBotPatterns } from './execution-engines';

/**
 * Background-only, event-driven services. They run once for each fresh Deriv
 * tick; none of these services polls, loops, predicts a future digit, or delays
 * the fixed 0–1 live-tick entry trigger.
 */
export const AI_BOT_BACKGROUND_ENGINES = [
  'Timing Engine',
  'Sniper Analysis Engine',
  'Fetching Digit Engine',
  'Digit-Selection Engine',
  'Digit-Picker Algorithms Engine',
  'Background Fetching Engine',
  'Digit Processing Engine',
  'Digit Recognition Engine',
  'Digit Picker Engine',
  'Repetition Detection Engine',
  'AI Prediction Engine',
  'Sniper Target Analysis Engine',
  'Sniper Execution Engine',
  'Bulk Execution Engine',
  'Patterns Engine',
  'Python Execution Engine',
  'Python Analysis Engine',
  'Market Detection Engine',
  'Metrics Engine',
  'Intelligent Recovery Engine',
  'Even/Odd Recovery Picker Engine',
] as const;

export function runAiBotBackgroundEngines(input: {
  quote: number;
  pipSize: number;
  epoch: number;
  previousSamples: readonly DigitSample[];
}) {
  // Fetching Digit / Digit Processing: consume only the tick already pushed
  // by the live Deriv WebSocket; never request historical backfill.
  const digit = extractAiBotDigit(input.quote, input.pipSize);
  if (digit === null) return null;

  // Timing Engine: epoch freshness is checked by the WebSocket event handler.
  // Digit Recognition / Sniper Analysis: bounded frequency summary only.
  const samples = [...input.previousSamples, { digit, epoch: input.epoch }]
    .slice(-AI_BOT_TICK_WINDOW);
  const summary = summarizeAiBotDigits(samples);

  // Repetition Detection is observational; it never blocks an entry.
  let repeatedTail = 1;
  for (let index = samples.length - 2; index >= 0; index -= 1) {
    if (samples[index].digit !== digit) break;
    repeatedTail += 1;
  }

  // Digit Selection / Picker / Sniper Target classify the current live digit.
  // Frequency and pattern summaries are descriptive only; the fixed 0–1
  // trigger is the sole entry rule and needs no historical warm-up.
  return {
    digit,
    samples,
    summary,
    repeatedTail,
    patterns: analyzeAiBotPatterns(samples),
    greenEntry: AI_BOT_TRIGGER_DIGITS.includes(digit as 0|1),
  };
}
