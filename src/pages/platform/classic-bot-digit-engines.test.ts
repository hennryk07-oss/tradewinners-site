import { ClassicBotDigitEngines } from './classic-bot-digit-engines';

describe('Classic Bot background digit engines', () => {
  it('recognizes and selects only a fresh digit-2 tick', () => {
    const engines = new ClassicBotDigitEngines();
    expect(engines.processTick(123.42, 2, 1_800_000_001)).toMatchObject({
      digit: 2, triggerReady: true, fresh: true,
    });
    expect(engines.processTick(123.43, 2, 1_800_000_002)).toMatchObject({
      digit: 3, triggerReady: false, fresh: true,
    });
  });

  it('does not reuse a duplicate tick epoch', () => {
    const engines = new ClassicBotDigitEngines();
    engines.processTick(123.42, 2, 1_800_000_001);
    expect(engines.processTick(123.42, 2, 1_800_000_001)).toMatchObject({
      digit: 2, triggerReady: false, fresh: false,
    });
  });

  it('resets fetching and detection state when the market changes', () => {
    const engines = new ClassicBotDigitEngines();
    engines.processTick(123.42, 2, 1_800_000_001);
    engines.reset();
    expect(engines.processTick(123.42, 2, 1_800_000_001)).toMatchObject({
      digit: 2, triggerReady: true, fresh: true,
    });
  });
});
