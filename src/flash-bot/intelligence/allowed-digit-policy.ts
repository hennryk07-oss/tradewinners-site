/**
 * SEVEN 7 FLASH BOT's single authoritative Digit Match target policy.
 * Tick observations may contain any genuine digit 0–9; executable targets may
 * only be 2–9. Keep this policy imported by every selection/proposal/buy gate.
 */
export const FLASH_BOT_ALLOWED_DIGITS = [2, 3, 4, 5, 6, 7, 8, 9] as const;
export const FLASH_BOT_PROHIBITED_DIGITS = [0, 1] as const;
export type FlashBotAllowedDigit = (typeof FLASH_BOT_ALLOWED_DIGITS)[number];

export function isAllowedDigit(digit: unknown): digit is FlashBotAllowedDigit {
    return Number.isInteger(digit) && FLASH_BOT_ALLOWED_DIGITS.includes(digit as FlashBotAllowedDigit);
}

export function assertAllowedDigit(digit: unknown): asserts digit is FlashBotAllowedDigit {
    if (!isAllowedDigit(digit)) {
        throw new Error('SEVEN 7 FLASH BOT rejected the target: only digits 2 through 9 are permitted.');
    }
}
