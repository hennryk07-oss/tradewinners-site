import { evaluateTelegramStrategy } from './telegram-strategy-adapters';

const tick = (digit: number, epoch = 1000) => ({ digit, epoch, quote: 123.45 });

describe('Telegram strategy adapters', () => {
  const safe = { hasOpenContract: false };

  test('Hybrid AI only produces illustrative evaluations two-tick Over 2 after a fresh digit 1 or 0', () => {
    for (const digit of [1, 0]) {
      expect(evaluateTelegramStrategy('hybrid-ai', tick(digit), 1000, safe)).toMatchObject({
        status: 'illustrative_evaluation', contractType: 'DIGITOVER', barrier: 2, duration: 2, triggerDigit: digit,
      });
    }
    expect(evaluateTelegramStrategy('hybrid-ai', tick(8), 1000, safe).status).toBe('wait');
  });

  test('Flash AI only signals Over 2 after digit 1 or 0', () => {
    for (const digit of [1, 0]) {
      expect(evaluateTelegramStrategy('flash-ai', tick(digit), 1000, safe)).toMatchObject({
        status: 'illustrative_evaluation', contractType: 'DIGITOVER', barrier: 2, triggerDigit: digit,
      });
    }
    expect(evaluateTelegramStrategy('flash-ai', tick(8), 1000, safe).status).toBe('wait');
  });

  test('Classic Bot signals Over 2 only on its current rotating entry digit', () => {
    for (const entryDigit of [1, 4, 7] as const) {
      expect(evaluateTelegramStrategy('classic-bot', tick(entryDigit), 1000, {
        ...safe, classicEntryDigit: entryDigit,
      })).toMatchObject({
        status: 'illustrative_evaluation', contractType: 'DIGITOVER', barrier: 2, triggerDigit: entryDigit,
      });
    }
    expect(evaluateTelegramStrategy('classic-bot', tick(3), 1000, {
      ...safe, classicEntryDigit: 1,
    }).status).toBe('wait');
    expect(evaluateTelegramStrategy('classic-bot', tick(2), 1000, {
      ...safe, classicEntryDigit: 1,
    }).status).toBe('wait');
  });

  test('never produces evaluations on stale, duplicate, invalid, or open-contract ticks', () => {
    expect(evaluateTelegramStrategy('hybrid-ai', tick(1, 990), 1000, safe).status).toBe('wait');
    expect(evaluateTelegramStrategy('hybrid-ai', tick(0), 1000, { ...safe, lastExecutedEpoch: 1000 }).status).toBe('wait');
    expect(evaluateTelegramStrategy('hybrid-ai', tick(1), 1000, { hasOpenContract: true }).status).toBe('wait');
    expect(evaluateTelegramStrategy('hybrid-ai', { ...tick(1), digit: 10 }, 1000, safe).status).toBe('wait');
  });

  test('Spin Bot stays manual and unknown bot engines fail closed', () => {
    expect(evaluateTelegramStrategy('spin-bot', tick(9), 1000, safe).status).toBe('manual_only');
    expect(evaluateTelegramStrategy('diamond', tick(9), 1000, safe).status).toBe('not_implemented');
    expect(evaluateTelegramStrategy('ai-bot', tick(9), 1000, safe).status).toBe('not_implemented');
    expect(evaluateTelegramStrategy('smart-trader', tick(9), 1000, safe).status).toBe('not_implemented');
    expect(evaluateTelegramStrategy('speed-bot', tick(9), 1000, safe).status).toBe('not_implemented');
  });
});
