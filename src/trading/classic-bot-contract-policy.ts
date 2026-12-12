export const CLASSIC_BOT_CONTRACT_TYPE = 'DIGITDIFF' as const;
export const CLASSIC_BOT_BARRIER = 1 as const;
export const CLASSIC_BOT_ENTRY_DIGITS = [1, 4, 7] as const;
export const CLASSIC_BOT_WINNING_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
export const CLASSIC_BOT_LOSING_DIGITS = [9] as const;
export const CLASSIC_BOT_RECOVERY_BARRIER = 8 as const;
export type ClassicBotContractType = 'DIGITDIFF' | 'DIGITUNDER' | 'DIGITOVER';
export const CLASSIC_BOT_MARKETS = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V',
  '1HZ75V', '1HZ90V', '1HZ100V',
] as const;

export function isClassicBotContractAllowed(contractType: unknown, barrier: unknown): boolean {
  const value = typeof barrier === 'number' ? barrier : Number(barrier);
  return (contractType === CLASSIC_BOT_CONTRACT_TYPE && (CLASSIC_BOT_ENTRY_DIGITS as readonly number[]).includes(value)) ||
    (contractType === 'DIGITUNDER' && value === 8) || (contractType === 'DIGITOVER' && value === 2);
}

export function isClassicBotMarket(symbol: unknown): symbol is typeof CLASSIC_BOT_MARKETS[number] {
  return typeof symbol === 'string' && (CLASSIC_BOT_MARKETS as readonly string[]).includes(symbol);
}
