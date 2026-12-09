/** Hard limits prevent the Classic Bot from scanning indefinitely. */
export const CLASSIC_BOT_SCAN_WINDOW_MS = 30_000;
export const CLASSIC_BOT_MAX_SCAN_TICKS = 40;

export function isClassicBotScanLimitReached(input: { elapsedMs: number; processedTicks: number }): boolean {
  return input.elapsedMs >= CLASSIC_BOT_SCAN_WINDOW_MS
    || input.processedTicks >= CLASSIC_BOT_MAX_SCAN_TICKS;
}
