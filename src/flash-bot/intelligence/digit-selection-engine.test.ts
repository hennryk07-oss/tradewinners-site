import { FLASH_BOT_ALLOWED_DIGITS, FLASH_BOT_PROHIBITED_DIGITS, isAllowedDigit } from './allowed-digit-policy';
import { runDigitSelectionEngine } from './digit-selection-engine';
import { authorizeFlashBotDigitPurchase } from './intelligent-digit-selection-engine';

describe('SEVEN 7 FLASH BOT digit selection restriction', () => {
    it('defines only digits 2 through 9 as executable targets', () => {
        expect(FLASH_BOT_ALLOWED_DIGITS).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
        expect(FLASH_BOT_PROHIBITED_DIGITS).toEqual([0, 1]);
        for (const digit of FLASH_BOT_ALLOWED_DIGITS) expect(isAllowedDigit(digit)).toBe(true);
        for (const digit of FLASH_BOT_PROHIBITED_DIGITS) expect(isAllowedDigit(digit)).toBe(false);
    });

    it('blocks prohibited values at the final purchase authorization helper', () => {
        expect(authorizeFlashBotDigitPurchase(2).allowed).toBe(true);
        expect(authorizeFlashBotDigitPurchase(9).allowed).toBe(true);
        expect(authorizeFlashBotDigitPurchase(0).allowed).toBe(false);
        expect(authorizeFlashBotDigitPurchase(1).allowed).toBe(false);
        expect(authorizeFlashBotDigitPurchase(10).allowed).toBe(false);
        expect(authorizeFlashBotDigitPurchase(2.2).allowed).toBe(false);
        expect(authorizeFlashBotDigitPurchase('2').allowed).toBe(false);
    });

    it('ranks only allowed targets while retaining all genuine tick observations', () => {
        const samples = Array.from({ length: 100 }, (_, index) => ({
            digit: index % 10, quote: 100 + index / 100, epoch: 1_800_000_000 + index,
        }));
        const result = runDigitSelectionEngine(samples);
        expect(result.sampleCount).toBe(100);
        expect(result.candidates.map(item => item.digit).sort()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
        expect(result.candidates.every(item => isAllowedDigit(item.digit))).toBe(true);
        expect(result.selectedDigit).toBeNull();
    });

    it('does not select or authorize a digit merely because it ranks first', () => {
        const samples = Array.from({ length: 100 }, (_, index) => ({
            digit: 2, quote: 100 + index / 100, epoch: 1_800_000_000 + index,
        }));
        const result = runDigitSelectionEngine(samples);
        expect(result.candidates[0].digit).toBe(2);
        expect(result.selectedDigit).toBeNull();
        expect(result.explanation).toMatch(/not an execution signal/i);
    });
});
