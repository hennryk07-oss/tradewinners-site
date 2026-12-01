import { isSniperEntryDigit } from './sniper-engine';

describe('SEVEN 7 direct Sniper entry gate', () => {
    it.each([3, 4, 5, 6])('accepts actual trigger digit %i', digit => {
        expect(isSniperEntryDigit(digit)).toBe(true);
    });

    it.each([0, 1, 2, 7, 8, 9, -1, 3.5, Number.NaN])('rejects non-trigger value %s', digit => {
        expect(isSniperEntryDigit(digit)).toBe(false);
    });
});
