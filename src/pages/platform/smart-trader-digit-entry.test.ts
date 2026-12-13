import { isHybridUnder7EntryDigit, isSmartTraderGreenDigit, isSmartTraderGreenEntryTouch } from './smart-trader-digit-entry';

describe('Smart Trader Over 3 green-digit entry', () => {
    it.each([0, 1, 2, 3])('ignores black losing digit %s', digit => {
        expect(isSmartTraderGreenDigit(digit)).toBe(false);
        expect(isSmartTraderGreenEntryTouch(digit, null)).toBe(false);
    });

    it.each([4, 5, 6, 7, 8, 9])('recognizes green winning digit %s', digit => {
        expect(isSmartTraderGreenDigit(digit)).toBe(true);
        expect(isSmartTraderGreenEntryTouch(digit, 3)).toBe(true);
    });

    it('does not retrigger while the live cursor remains in the green set', () => {
        expect(isSmartTraderGreenEntryTouch(8, 7)).toBe(false);
    });

    it('triggers again after the cursor returns to black and touches green', () => {
        expect(isSmartTraderGreenEntryTouch(9, 2)).toBe(true);
    });
});


describe('Hybrid AI Under 7 entry digits', () => {
    it.each([8, 9])('accepts live entry digit %s', digit => {
        expect(isHybridUnder7EntryDigit(digit)).toBe(true);
    });

    it.each([0, 1, 2, 3, 4, 5, 6, 7])('does not use digit %s as a Hybrid entry trigger', digit => {
        expect(isHybridUnder7EntryDigit(digit)).toBe(false);
    });
});
