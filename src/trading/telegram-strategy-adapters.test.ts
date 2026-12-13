import { evaluateTelegramStrategy } from './telegram-strategy-adapters';

const tick = (digit: number, epoch = 1000) => ({ digit, epoch, quote: 123.45 });

describe('Telegram strategy adapters', () => {
  const safe = { hasOpenContract: false };

  test('Hybrid AI signals two-tick Under 7 after a fresh digit 8 or 9', () => {
    for (const digit of [8, 9]) {
      expect(evaluateTelegramStrategy('hybrid-ai', tick(digit), 1000, safe)).toMatchObject({
        status: 'signal', contractType: 'DIGITUNDER', barrier: 7, duration: 2, triggerDigit: digit,
      });
    }
    for (const digit of [0, 1, 2, 3, 4, 5, 6, 7]) {
      expect(evaluateTelegramStrategy('hybrid-ai', tick(digit), 1000, safe).status).toBe('wait');
    }
  });

  test('Flash AI only signals Over 2 after digit 1 or 0', () => {
    for (const digit of [1, 0]) {
      expect(evaluateTelegramStrategy('flash-ai', tick(digit), 1000, safe)).toMatchObject({
        status: 'signal', contractType: 'DIGITOVER', barrier: 2, triggerDigit: digit,
      });
    }
    expect(evaluateTelegramStrategy('flash-ai', tick(8), 1000, safe).status).toBe('wait');
  });

  test('Classic Bot uses its confirmed Over 2 entry range', () => {
    expect(evaluateTelegramStrategy('classic-bot', tick(3), 1000, safe)).toMatchObject({
      status: 'signal', contractType: 'DIGITOVER', barrier: 2,
    });
    expect(evaluateTelegramStrategy('classic-bot', tick(2), 1000, safe).status).toBe('wait');
  });

  test('never signals on stale, duplicate, invalid, or open-contract ticks', () => {
    expect(evaluateTelegramStrategy('hybrid-ai', tick(8, 990), 1000, safe).status).toBe('wait');
    expect(evaluateTelegramStrategy('hybrid-ai', tick(8), 1000, { ...safe, lastExecutedEpoch: 1000 }).status).toBe('wait');
    expect(evaluateTelegramStrategy('hybrid-ai', tick(8), 1000, { hasOpenContract: true }).status).toBe('wait');
    expect(evaluateTelegramStrategy('hybrid-ai', { ...tick(8), digit: 10 }, 1000, safe).status).toBe('wait');
  });

  test('Spin Bot stays manual and unknown bot engines fail closed', () => {
    expect(evaluateTelegramStrategy('spin-bot', tick(9), 1000, safe).status).toBe('manual_only');
    expect(evaluateTelegramStrategy('diamond', tick(9), 1000, safe).status).toBe('not_implemented');
    expect(evaluateTelegramStrategy('ai-bot', tick(9), 1000, safe).status).toBe('not_implemented');
    expect(evaluateTelegramStrategy('smart-trader', tick(9), 1000, safe).status).toBe('not_implemented');
    expect(evaluateTelegramStrategy('speed-bot', tick(9), 1000, safe).status).toBe('not_implemented');
  });
});
