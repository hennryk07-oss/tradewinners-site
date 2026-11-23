import type { TickSample } from '../engine';
import { analyzeDigitMetrics, processDigitSamples } from './digit-match-engine';

export type BackgroundDigitProcessorSnapshot = {
    processedSamples: number;
    discardedSamples: number;
    latestDigit: number | null;
    digitRecognition: {
        validSamples: number;
        integrity: number;
    };
    digitPickerRanking: Array<{ digit: number; observedRate: number; recentRate: number; score: number }>;
    repetitionPatterns: {
        longestRun: number;
        latestRun: number;
        repeatedPairs: number;
        repeatedTriples: number;
    };
    evenOddEngine: {
        evenCount: number;
        oddCount: number;
        evenRate: number;
        oddRate: number;
        latestParity: 'EVEN' | 'ODD' | null;
        currentParityRun: number;
        evenToOddTransitions: number;
        oddToEvenTransitions: number;
    };
    normalizedEntropy: number;
};

/**
 * Background-only digit intelligence. The scanner has already extracted each
 * final digit using the market's Deriv-provided quote precision. This processor
 * validates and normalizes that stream, then calculates descriptive history
 * metrics. Rankings describe observed samples; they are not next-tick forecasts
 * and are never used as an execution or risk override.
 */
export function runBackgroundDigitProcessor(rawSamples: TickSample[]): BackgroundDigitProcessorSnapshot {
    const samples = processDigitSamples(rawSamples, 1200);
    const metrics = analyzeDigitMetrics(samples);
    const recent = samples.slice(-50);
    const recentCounts = Array(10).fill(0) as number[];
    recent.forEach(sample => { recentCounts[sample.digit]++; });
    const recentTotal = recent.length || 1;
    const total = samples.length || 1;
    const digitPickerRanking = metrics.counts.map((count, digit) => {
        const observedRate = count / total;
        const recentRate = recentCounts[digit] / recentTotal;
        return { digit, observedRate, recentRate, score: observedRate * 0.7 + recentRate * 0.3 };
    }).sort((a, b) => b.score - a.score || a.digit - b.digit);

    let evenCount = 0, oddCount = 0, evenToOddTransitions = 0, oddToEvenTransitions = 0;
    let currentParityRun = 0;
    let previousParity: 'EVEN' | 'ODD' | null = null;
    samples.forEach(sample => {
        const parity = sample.digit % 2 === 0 ? 'EVEN' : 'ODD';
        if (parity === 'EVEN') evenCount++;
        else oddCount++;
        if (previousParity === parity) currentParityRun++;
        else {
            currentParityRun = 1;
            if (previousParity === 'EVEN' && parity === 'ODD') evenToOddTransitions++;
            if (previousParity === 'ODD' && parity === 'EVEN') oddToEvenTransitions++;
        }
        previousParity = parity;
    });

    const latestDigit = samples.length ? samples[samples.length - 1].digit : null;
    const validSamples = samples.length;
    return {
        processedSamples: samples.length,
        discardedSamples: Math.max(0, rawSamples.length - validSamples),
        latestDigit,
        digitRecognition: {
            validSamples,
            integrity: rawSamples.length ? validSamples / rawSamples.length : 0,
        },
        digitPickerRanking,
        repetitionPatterns: metrics.repetitions,
        evenOddEngine: {
            evenCount,
            oddCount,
            evenRate: samples.length ? evenCount / samples.length : 0,
            oddRate: samples.length ? oddCount / samples.length : 0,
            latestParity: latestDigit === null ? null : latestDigit % 2 === 0 ? 'EVEN' : 'ODD',
            currentParityRun: samples.length ? currentParityRun : 0,
            evenToOddTransitions,
            oddToEvenTransitions,
        },
        normalizedEntropy: metrics.entropy,
    };
}
