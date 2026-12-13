/** Smart Trader's fixed Digit Over 3 entry colour map: green 4–9, black 0–3. */
export function isSmartTraderGreenDigit(digit: number): boolean {
    return Number.isInteger(digit) && digit >= 4 && digit <= 9;
}

/** Only a fresh transition onto a green digit can arm a new Smart Trader entry. */
export function isSmartTraderGreenEntryTouch(digit: number, previousDigit: number | null): boolean {
    return isSmartTraderGreenDigit(digit) &&
        (previousDigit === null || !isSmartTraderGreenDigit(previousDigit));
}

/** Hybrid AI uses digits 8 and 9 only as the live entry confirmation for Under 7. */
export function isHybridUnder7EntryDigit(digit: number): boolean {
    return Number.isInteger(digit) && (digit === 8 || digit === 9);
}
