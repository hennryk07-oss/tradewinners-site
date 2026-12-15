export const CLASSIC_BOT_TELEGRAM_STAKE_MIN = 0.35;
export const CLASSIC_BOT_TELEGRAM_STAKE_MAX = 30;
export const CLASSIC_BOT_TELEGRAM_ENTRY_DIGITS = [1, 4, 7] as const;
export const CLASSIC_BOT_TELEGRAM_MARKETS = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V',
  '1HZ75V', '1HZ90V', '1HZ100V',
] as const;

export type ClassicBotTelegramPreflightInput = {
  accountId: string;
  accountType: string;
  currency: string;
  stake: number;
  market: string;
};

export function buildClassicBotTelegramPreflight(input: ClassicBotTelegramPreflightInput):
  | { ok: true; text: string }
  | { ok: false; message: string } {
  if (!input.accountId || input.accountType !== 'demo' || input.currency !== 'USD') {
    return { ok: false, message: 'Classic Bot Telegram preflight requires a linked USD DEMO account. No trade was placed.' };
  }
  if (!Number.isFinite(input.stake) || input.stake < CLASSIC_BOT_TELEGRAM_STAKE_MIN || input.stake > CLASSIC_BOT_TELEGRAM_STAKE_MAX) {
    return { ok: false, message: 'Classic Bot stake must be between $0.35 and $30.00 USD. Set /stake, then run /preflight again. No trade was placed.' };
  }
  if (!(CLASSIC_BOT_TELEGRAM_MARKETS as readonly string[]).includes(input.market)) {
    return { ok: false, message: 'Classic Bot market is not supported. Set /market to one of the listed volatility indices, then run /preflight again. No trade was placed.' };
  }
  return {
    ok: true,
    text: `DEMO Classic Bot configuration preflight passed.
Website strategy: Digit Over 2 (DIGITOVER), barrier 2
Base entry trigger: rotating final digits 1 → 4 → 7
Rotation rule: advance after every 2 confirmed wins on the current entry digit
Warm-up: at least 30 fresh live tick observations on the market
Contract duration: 2 ticks
Recovery: one immediate post-loss attempt on the same market; select Under 8 or Over 2 from the latest observed digits (up to 80); a recovery loss stops automatic recovery
Session safeguards: maximum 10 settled trades, +$5 target, maximum loss 3× base stake, stop after 2 consecutive losses
Martingale: OFF
Account: ${input.accountId} (DEMO, USD)
Market: ${input.market}
Stake: ${input.stake.toFixed(2)} USD

This validates the saved settings and the website-to-Telegram strategy mapping only. It does not read live market ticks, request a quote, buy a contract, or start automated trading. No trade was placed.`,
  };
}
