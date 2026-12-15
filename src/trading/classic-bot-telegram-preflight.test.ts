import { buildClassicBotTelegramPreflight } from './classic-bot-telegram-preflight';

describe('Classic Bot Telegram preflight mapping', () => {
  const valid = {
    accountId: 'DEMO-TEST',
    accountType: 'demo',
    currency: 'USD',
    stake: 1,
    market: '1HZ25V',
  };

  it('confirms the website base strategy and safety settings without executing', () => {
    const result = buildClassicBotTelegramPreflight(valid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain('Digit Over 2 (DIGITOVER), barrier 2');
      expect(result.text).toContain('rotating final digits 1 → 4 → 7');
      expect(result.text).toContain('advance after every 2 confirmed wins');
      expect(result.text).toContain('at least 30 fresh live tick observations');
      expect(result.text).toContain('Contract duration: 2 ticks');
      expect(result.text).toContain('Martingale: OFF');
      expect(result.text).toContain('does not read live market ticks');
      expect(result.text).toContain('No trade was placed.');
    }
  });

  it.each([
    { ...valid, accountType: 'real' },
    { ...valid, currency: 'EUR' },
    { ...valid, stake: 0.34 },
    { ...valid, stake: 30.01 },
    { ...valid, market: 'INVALID' },
  ])('fails closed for invalid account or settings', (input) => {
    const result = buildClassicBotTelegramPreflight(input);
    expect(result.ok).toBe(false);
  });
});
