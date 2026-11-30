import type { TickSample } from '../engine';

export type BackgroundAIPredictionSnapshot = {
    status: 'READY' | 'WARMING_UP';
    model: 'BAYESIAN_PARITY_BASELINE';
    sampleCount: number;
    windowSize: number;
    evenProbability: number | null;
    oddProbability: number | null;
    confidence: 'LOW' | 'MODERATE' | 'HIGH';
    interpretation: string;
    tradeAuthorization: false;
};

/**
 * Background-only, Laplace-smoothed parity baseline. This measures the recent
 * sample; it is not a claim that independent Deriv digits are predictable.
 * It never authorizes an order or overrides proposal, freshness, or risk gates.
 */
export function runBackgroundAIPrediction(samples: TickSample[], windowSize = 120): BackgroundAIPredictionSnapshot {
    const valid = samples.filter(sample =>
        Number.isFinite(sample.epoch) && Number.isFinite(sample.quote) &&
        Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9
    ).slice(-windowSize);
    if (valid.length < 30) {
        return {
            status: 'WARMING_UP', model: 'BAYESIAN_PARITY_BASELINE',
            sampleCount: valid.length, windowSize,
            evenProbability: null, oddProbability: null, confidence: 'LOW',
            interpretation: 'Collecting a recent sample. No forecast or trade signal is available.',
            tradeAuthorization: false,
        };
    }
    const even = valid.filter(sample => sample.digit % 2 === 0).length;
    const odd = valid.length - even;
    // Beta(1,1) prior: a smoothed descriptive estimate, not an edge claim.
    const denominator = valid.length + 2;
    const evenProbability = (even + 1) / denominator;
    const oddProbability = (odd + 1) / denominator;
    const confidence = valid.length >= 100 ? 'MODERATE' : 'LOW';
    return {
        status: 'READY', model: 'BAYESIAN_PARITY_BASELINE',
        sampleCount: valid.length, windowSize,
        evenProbability, oddProbability, confidence,
        interpretation: 'Recent-sample parity frequencies only. A balanced random market can change on the next tick; this estimate cannot select or authorize a contract.',
        tradeAuthorization: false,
    };
}
