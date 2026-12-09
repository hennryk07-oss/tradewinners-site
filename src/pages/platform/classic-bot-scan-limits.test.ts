import { CLASSIC_BOT_MAX_SCAN_TICKS, CLASSIC_BOT_SCAN_WINDOW_MS, isClassicBotScanLimitReached } from './classic-bot-scan-limits';

describe('Classic Bot bounded scan limits', () => {
  it('stops a scan at the fixed time limit', () => {
    expect(isClassicBotScanLimitReached({ elapsedMs: CLASSIC_BOT_SCAN_WINDOW_MS, processedTicks: 0 })).toBe(true);
    expect(isClassicBotScanLimitReached({ elapsedMs: CLASSIC_BOT_SCAN_WINDOW_MS - 1, processedTicks: 1 })).toBe(false);
  });

  it('stops a scan at the fixed live-tick limit', () => {
    expect(isClassicBotScanLimitReached({ elapsedMs: 1_000, processedTicks: CLASSIC_BOT_MAX_SCAN_TICKS + 1 })).toBe(true);
    expect(isClassicBotScanLimitReached({ elapsedMs: 1_000, processedTicks: CLASSIC_BOT_MAX_SCAN_TICKS })).toBe(false);
  });
});
