import type { TickSample } from '../engine';
import { FLASH_BOT_ALLOWED_DIGITS, type FlashBotAllowedDigit } from './allowed-digit-policy';

export type DigitSelectionCandidate = {
    digit: FlashBotAllowedDigit;
    rank: number;
    observations: number;
    fullWindowRate: number;
    recentWindowRate: number;
    walkForwardObservations: number;
    walkForwardHits: number;
    walkForwardHitRate: number | null;
    score: number;
};
export type DigitSelectionSnapshot = {
    status: 'WARMING_UP' | 'OBSERVATIONAL';
    sampleCount: number;
    windowSize: number;
    candidates: DigitSelectionCandidate[];
    selectedDigit: FlashBotAllowedDigit | null;
    explanation: string;
};

const validSamples = (samples: TickSample[]) => samples
    .filter(sample => Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 &&
        Number.isFinite(sample.epoch) && Number.isFinite(sample.quote))
    .sort((a, b) => a.epoch - b.epoch);

/**
 * Digit Selection Engine: ranks only the eight permitted targets using
 * descriptive frequency and chronological walk-forward evidence. It does not
 * claim that past frequency predicts the next independent tick.
 */
export function runDigitSelectionEngine(
    rawSamples: TickSample[],
    options: { windowSize?: number; recentWindowSize?: number; minimumSamples?: number } = {},
): DigitSelectionSnapshot {
    const windowSize = Math.max(30, Math.min(2000, Math.floor(options.windowSize ?? 200)));
    const recentWindowSize = Math.max(10, Math.min(windowSize, Math.floor(options.recentWindowSize ?? 50)));
    const minimumSamples = Math.max(30, Math.min(windowSize, Math.floor(options.minimumSamples ?? 60)));
    const samples = validSamples(rawSamples).slice(-windowSize);
    const total = samples.length;
    const recent = samples.slice(-recentWindowSize);
    const fullCounts = new Map<number, number>();
    const recentCounts = new Map<number, number>();
    for (const sample of samples) fullCounts.set(sample.digit, (fullCounts.get(sample.digit) ?? 0) + 1);
    for (const sample of recent) recentCounts.set(sample.digit, (recentCounts.get(sample.digit) ?? 0) + 1);

    const forward = new Map<number, { observations: number; hits: number }>();
    FLASH_BOT_ALLOWED_DIGITS.forEach(digit => forward.set(digit, { observations: 0, hits: 0 }));
    const warmup = Math.min(30, Math.max(10, Math.floor(windowSize / 4)));
    for (let next = warmup; next < samples.length; next++) {
        const history = samples.slice(Math.max(0, next - recentWindowSize), next);
        const counts = new Map<number, number>();
        history.forEach(item => counts.set(item.digit, (counts.get(item.digit) ?? 0) + 1));
        const ranked = [...FLASH_BOT_ALLOWED_DIGITS].sort((a, b) =>
            (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a - b);
        for (const digit of FLASH_BOT_ALLOWED_DIGITS) {
            const item = forward.get(digit)!;
            item.observations++;
            if (samples[next].digit === digit) item.hits++;
        }
        // Ranking is recorded by actual next-tick hits; no candidate is auto-authorized.
        void ranked;
    }

    const candidates = [...FLASH_BOT_ALLOWED_DIGITS].map(digit => {
        const fullRate = total ? (fullCounts.get(digit) ?? 0) / total : 0;
        const recentRate = recent.length ? (recentCounts.get(digit) ?? 0) / recent.length : 0;
        const evidence = forward.get(digit)!;
        const forwardRate = evidence.observations ? evidence.hits / evidence.observations : null;
        return {
            digit, observations: total, fullWindowRate: fullRate, recentWindowRate: recentRate,
            walkForwardObservations: evidence.observations, walkForwardHits: evidence.hits,
            walkForwardHitRate: forwardRate,
            score: fullRate * 0.35 + recentRate * 0.35 + (forwardRate ?? 0) * 0.30,
        };
    }).sort((a, b) => b.score - a.score || a.digit - b.digit)
        .map((candidate, index) => ({ ...candidate, rank: index + 1 }));

    const ready = total >= minimumSamples;
    return {
        status: ready ? 'OBSERVATIONAL' : 'WARMING_UP',
        sampleCount: total,
        windowSize,
        candidates,
        selectedDigit: null,
        explanation: ready
            ? 'Allowed-digit ranking is available for analysis only. A ranked digit is not an execution signal; the intelligent selector must also validate fresh quotes, risk and holdout evidence.'
            : 'Collecting genuine tick history. No digit has been selected for execution.',
    };
}
