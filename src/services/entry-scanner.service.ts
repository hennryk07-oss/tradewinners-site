import { analyzeMarketRegime, RegimeTick } from './market-regime-intelligence.service';

export type EntryScannerState = 'COLLECTING DATA' | 'CAUTION' | 'STAND ASIDE' | 'OBSERVE ONLY';

export type EntryScannerSnapshot = {
    state: EntryScannerState;
    sampleSize: number;
    eligibleCount: number;
    eligibleShare: number;
    digitCounts: number[];
    regimeLabel: string;
    reasons: string[];
};

/**
 * Descriptive scanner for the configured Over 3–9 universe.
 * It does not estimate next-tick probability or produce an executable signal.
 */
export const analyzeEntryScanner = (ticks: RegimeTick[]): EntryScannerSnapshot => {
    const sample = ticks.slice(-120);
    const regime = analyzeMarketRegime(sample);
    const digitCounts = Array.from({ length: 7 }, (_, index) =>
        sample.filter(tick => tick.digit === index + 3).length
    );
    const eligibleCount = digitCounts.reduce((total, count) => total + count, 0);
    const state: EntryScannerState = regime.label === 'INSUFFICIENT DATA'
        ? 'COLLECTING DATA'
        : regime.label === 'STAND ASIDE'
            ? 'STAND ASIDE'
            : regime.label === 'CAUTION'
                ? 'CAUTION'
                : 'OBSERVE ONLY';

    return {
        state,
        sampleSize: sample.length,
        eligibleCount,
        eligibleShare: sample.length ? eligibleCount / sample.length : 0,
        digitCounts,
        regimeLabel: regime.label,
        reasons: regime.reasons,
    };
};
