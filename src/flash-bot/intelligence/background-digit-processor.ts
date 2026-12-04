import type { TickSample } from '../engine';
import { analyzeDigitMetrics } from './digit-match-engine';

export type DigitForwardEvidence = {
    observations: number;
    hits: number;
    hitRate: number | null;
};

export type DigitTargetCandidate = {
    digit: number;
    rank: number;
    observedRate: number;
    recentRate: number;
    evidenceScore: number;
    forward: DigitForwardEvidence;
};

export type BackgroundDigitProcessorSnapshot = {
    processedSamples: number;
    discardedSamples: number;
    latestDigit: number | null;
    digitRecognition: {
        validSamples: number;
        integrity: number;
    };
    digitPickerRanking: Array<{ digit: number; observedRate: number; recentRate: number; score: number }>;
    targetSelection: {
        status: 'WARMING_UP' | 'OBSERVATIONAL';
        windowSize: number;
        targetCount: number;
        selectedTargets: DigitTargetCandidate[];
        otherCandidates: DigitTargetCandidate[];
        walkForward: { observations: number; hits: number; hitRate: number | null };
        interpretation: string;
    };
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

export type BackgroundDigitProcessorOptions = {
    maxSamples?: number;
    windowSize?: number;
    recentWindowSize?: number;
    targetCount?: number;
};

const DEFAULT_OPTIONS: Required<BackgroundDigitProcessorOptions> = {
    maxSamples: 1200,
    windowSize: 120,
    recentWindowSize: 50,
    targetCount: 2,
};

/**
 * Normalize the already-received live/history stream. Distinct quotes sharing
 * a second-granularity epoch remain distinct ticks; exact duplicate frames do not.
 * The caller supplies one symbol/account stream, so state never crosses markets.
 */
function normalizeSamples(rawSamples: TickSample[], maximum: number): TickSample[] {
    const unique = new Map<string, TickSample>();
    rawSamples.forEach(sample => {
        if (!Number.isFinite(sample.epoch) || !Number.isInteger(sample.digit) || sample.digit < 0 || sample.digit > 9 ||
            (sample.quote !== undefined && !Number.isFinite(sample.quote))) return;
        const key = `${sample.epoch}:${sample.quote === undefined ? sample.digit : sample.quote}`;
        if (!unique.has(key)) unique.set(key, { ...sample });
    });
    return [...unique.values()].sort((a, b) => a.epoch - b.epoch).slice(-maximum);
}

function rankDigits(samples: TickSample[], recentWindowSize: number) {
    const counts = Array(10).fill(0) as number[];
    const recentCounts = Array(10).fill(0) as number[];
    samples.forEach(sample => { counts[sample.digit]++; });
    samples.slice(-recentWindowSize).forEach(sample => { recentCounts[sample.digit]++; });
    const total = Math.max(1, samples.length);
    const recentTotal = Math.max(1, Math.min(recentWindowSize, samples.length));
    return counts.map((count, digit) => {
        const observedRate = count / total;
        const recentRate = recentCounts[digit] / recentTotal;
        return { digit, observedRate, recentRate, score: observedRate * 0.7 + recentRate * 0.3 };
    }).sort((a, b) => b.score - a.score || b.observedRate - a.observedRate || a.digit - b.digit);
}

/**
 * Strict chronological walk-forward evaluation of the top-N frequency rule.
 * Every decision uses only earlier ticks; the next tick is used only for scoring.
 * These are retrospective observations, not probabilities for the next tick.
 */
function evaluateWalkForward(samples: TickSample[], windowSize: number, recentWindowSize: number, targetCount: number) {
    const perDigit = Array.from({ length: 10 }, () => ({ observations: 0, hits: 0 }));
    let observations = 0, hits = 0;
    const warmup = Math.min(30, windowSize);
    for (let nextIndex = warmup; nextIndex < samples.length; nextIndex++) {
        const history = samples.slice(Math.max(0, nextIndex - windowSize), nextIndex);
        const selected = rankDigits(history, recentWindowSize).slice(0, targetCount).map(item => item.digit);
        const nextDigit = samples[nextIndex].digit;
        observations++;
        if (selected.includes(nextDigit)) hits++;
        selected.forEach(digit => {
            perDigit[digit].observations++;
            if (nextDigit === digit) perDigit[digit].hits++;
        });
    }
    return {
        perDigit,
        summary: { observations, hits, hitRate: observations ? hits / observations : null },
    };
}

/**
 * Background-only digit intelligence. It consumes validated Deriv observations,
 * ranks digits descriptively and reports chronological forward-test evidence.
 * It never predicts with certainty, authorizes a trade, or changes bot strategy.
 */
export function runBackgroundDigitProcessor(
    rawSamples: TickSample[],
    options: BackgroundDigitProcessorOptions = {},
): BackgroundDigitProcessorSnapshot {
    const config = { ...DEFAULT_OPTIONS, ...options };
    const samples = normalizeSamples(rawSamples, config.maxSamples);
    const window = samples.slice(-config.windowSize);
    const metrics = analyzeDigitMetrics(samples);
    const recent = window.slice(-config.recentWindowSize);
    const ranking = rankDigits(window, config.recentWindowSize);
    const forward = evaluateWalkForward(window, config.windowSize, config.recentWindowSize, config.targetCount);
    const evidenceMaturity = Math.min(1, window.length / Math.max(1, config.windowSize));
    const makeCandidate = (item: typeof ranking[number], index: number): DigitTargetCandidate => {
        const itemEvidence = forward.perDigit[item.digit];
        const forwardObservations = itemEvidence.observations;
        return {
            ...item,
            rank: index + 1,
            evidenceScore: Math.round(100 * evidenceMaturity * Math.min(1, forwardObservations / 30)),
            forward: {
                observations: forwardObservations,
                hits: itemEvidence.hits,
                hitRate: forwardObservations ? itemEvidence.hits / forwardObservations : null,
            },
        };
    };
    const candidates = ranking.map(makeCandidate);
    let evenCount = 0, oddCount = 0, evenToOddTransitions = 0, oddToEvenTransitions = 0;
    let currentParityRun = 0;
    let previousParity: 'EVEN' | 'ODD' | null = null;
    window.forEach(sample => {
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
    return {
        processedSamples: samples.length,
        discardedSamples: Math.max(0, rawSamples.length - samples.length),
        latestDigit,
        digitRecognition: {
            validSamples: samples.length,
            integrity: rawSamples.length ? samples.length / rawSamples.length : 0,
        },
        digitPickerRanking: ranking,
        targetSelection: {
            status: window.length >= 30 ? 'OBSERVATIONAL' : 'WARMING_UP',
            windowSize: config.windowSize,
            targetCount: config.targetCount,
            selectedTargets: candidates.slice(0, config.targetCount),
            otherCandidates: candidates.slice(config.targetCount),
            walkForward: forward.summary,
            interpretation: 'Targets are frequency-ranked candidates only. Forward hit rates are chronological historical measurements, not forecasts or guaranteed next-tick probabilities.',
        },
        repetitionPatterns: metrics.repetitions,
        evenOddEngine: {
            evenCount,
            oddCount,
            evenRate: window.length ? evenCount / window.length : 0,
            oddRate: window.length ? oddCount / window.length : 0,
            latestParity: latestDigit === null ? null : latestDigit % 2 === 0 ? 'EVEN' : 'ODD',
            currentParityRun: window.length ? currentParityRun : 0,
            evenToOddTransitions,
            oddToEvenTransitions,
        },
        normalizedEntropy: window.length ? analyzeDigitMetrics(window).entropy : 0,
    };
}
