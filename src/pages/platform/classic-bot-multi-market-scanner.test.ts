import { ClassicBotMultiMarketScanner, CLASSIC_BOT_MARKETS } from './classic-bot-multi-market-scanner';

const seededHistory = () => Array.from({ length: 100 }, (_, index) => ({
  digit: [3, 4, 5, 6, 7, 8, 9][index % 7], epoch: 100 + index,
}));

describe('Classic Bot multi-market background scanner', () => {
  it('subscribes the scanner model to all 13 supported volatility indices', () => {
    expect(CLASSIC_BOT_MARKETS).toHaveLength(13);
    expect(CLASSIC_BOT_MARKETS).toContain('R_10');
    expect(CLASSIC_BOT_MARKETS).toContain('1HZ100V');
    expect(CLASSIC_BOT_MARKETS).not.toContain('1HZ15V');
    expect(CLASSIC_BOT_MARKETS).not.toContain('1HZ30V');
    expect(CLASSIC_BOT_MARKETS).not.toContain('1HZ90V');
  });

  it('keeps precision, history and trigger state independent per market', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    scanner.seed('R_10', seededHistory(), 2);
    scanner.seed('1HZ10V', seededHistory(), 2);
    const r10 = scanner.processTick('R_10', 123.45, undefined, 200);
    const hz10 = scanner.processTick('1HZ10V', 456.45, undefined, 200);
    expect(r10?.digit).toBe(5);
    expect(r10?.triggerReady).toBe(false);
    expect(hz10?.digit).toBe(5);
    expect(hz10?.triggerReady).toBe(false);
    expect(scanner.snapshot('R_10').epoch).toBe(200);
    expect(scanner.snapshot('1HZ10V').epoch).toBe(200);
  });

  it('rejects duplicate or out-of-order ticks and accepts only a fresh digit-1 trigger', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    scanner.seed('R_25', seededHistory(), 2);
    expect(scanner.processTick('R_25', 1.05, undefined, 198)).toBeNull();
    expect(scanner.processTick('R_25', 1.05, undefined, 197)).toBeNull();
    expect(scanner.processTick('R_25', 1.09, undefined, 201)?.triggerReady).toBe(false);
    expect(scanner.processTick('R_25', 1.01, undefined, 202)?.triggerReady).toBe(true);
  });

  it('exposes recent tick digits for loss-recovery direction selection', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    scanner.seed('R_75', seededHistory(), 2);
    expect(scanner.recentDigits('R_75', 5)).toEqual(seededHistory().slice(-5).map(item => item.digit));
  });

  it('does not let a delayed history response overwrite a newer live tick', () => {
    const scanner = new ClassicBotMultiMarketScanner();
    expect(scanner.processTick('R_50', 12.41, 2, 300)?.triggerReady).toBe(false);
    scanner.seed('R_50', [{ digit: 7, epoch: 250 }], 2);
    expect(scanner.snapshot('R_50')).toMatchObject({ digit: 1, epoch: 300, pipSize: 2 });
    expect(scanner.processTick('R_50', 12.41, undefined, 301)?.triggerReady).toBe(false);
    expect(scanner.snapshot('R_50')).toMatchObject({ digit: 1, epoch: 301, pipSize: 2 });
  });
});
