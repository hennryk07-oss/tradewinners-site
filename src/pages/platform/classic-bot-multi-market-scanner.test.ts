import { ClassicBotMultiMarketScanner, CLASSIC_BOT_MARKETS } from './classic-bot-multi-market-scanner';

describe('Classic Bot multi-market background scanner', () => {
  it('subscribes the scanner model to all 13 supported volatility indices', () => {
    expect(CLASSIC_BOT_MARKETS).toHaveLength(13);
    expect(CLASSIC_BOT_MARKETS).toContain('R_10');
    expect(CLASSIC_BOT_MARKETS).toContain('1HZ100V');
  });

  it('keeps precision, history and digit-1 trigger state independent per market', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    scanner.seed('R_10', [{ digit: 0, epoch: 100 }], 2);
    scanner.seed('1HZ10V', [{ digit: 3, epoch: 100 }], 2);

    const r10 = scanner.processTick('R_10', 123.41, undefined, 101);
    const hz10 = scanner.processTick('1HZ10V', 456.41, undefined, 101);

    expect(r10?.digit).toBe(1);
    expect(r10?.triggerReady).toBe(true);
    expect(hz10?.digit).toBe(1);
    expect(hz10?.triggerReady).toBe(true);
    expect(scanner.snapshot('R_10').epoch).toBe(101);
    expect(scanner.snapshot('1HZ10V').epoch).toBe(101);
  });

  it('rejects duplicate or out-of-order ticks for the same market', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    scanner.seed('R_25', [{ digit: 1, epoch: 200 }], 2);
    expect(scanner.processTick('R_25', 1.01, undefined, 200)).toBeNull();
    expect(scanner.processTick('R_25', 1.01, undefined, 199)).toBeNull();
    expect(scanner.processTick('R_25', 1.01, undefined, 201)?.triggerReady).toBe(true);
  });

  it('does not let a delayed history response overwrite a newer live tick', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    expect(scanner.processTick('R_50', 12.41, 2, 300)?.triggerReady).toBe(true);
    scanner.seed('R_50', [{ digit: 7, epoch: 250 }], 2);
    expect(scanner.snapshot('R_50')).toEqual({ digit: 1, epoch: 300, pipSize: 2 });
    expect(scanner.processTick('R_50', 12.41, undefined, 301)?.triggerReady).toBe(true);
  });
});
