import type { TickSample } from '../engine';
import { runBackgroundDigitProcessor } from './background-digit-processor';
import { runBackgroundAIPrediction, type BackgroundAIPredictionSnapshot } from './background-ai-prediction-engine';

export const MONEY_LOADER_MINIMUM_SAMPLES = 60;
export const MONEY_LOADER_SAMPLE_WINDOW = 120;
export const MONEY_LOADER_MINIMUM_SIGNAL_RATE = 0.5;

export type MoneyLoaderParitySignal = {
    contractType: 'DIGITEVEN' | 'DIGITODD';
    sampleCount: number;
    evenRate: number;
    oddRate: number;
    observedRate: number;
    walkForwardObservations: number;
    walkForwardHitRate: number | null;
    score: number;
    latestEpoch: number;
    repetitionRun: number;
    aiPrediction: BackgroundAIPredictionSnapshot;
    reason: string;
};

/**
 * Scores one market using a bounded, chronological window. Historical parity
 * frequency is only a screening statistic; a prior-only walk-forward check,
 * fresh tick, digit integrity and repetition check must also pass.
 */
export function evaluateMoneyLoaderParitySignal(
    rawSamples: TickSample[],
    nowEpoch = Math.floor(Date.now() / 1000),
): MoneyLoaderParitySignal | null {
    const samples = rawSamples
        .filter(sample => Number.isFinite(sample.quote) && Number.isFinite(sample.epoch) &&
            Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9)
        .slice(-MONEY_LOADER_SAMPLE_WINDOW);
    if (samples.length < MONEY_LOADER_MINIMUM_SAMPLES) return null;

    const latest = samples[samples.length - 1];
    const age = nowEpoch - latest.epoch;
    if (age < -2 || age > 2) return null;

    const digitAnalysis = runBackgroundDigitProcessor(samples, {
        maxSamples: MONEY_LOADER_SAMPLE_WINDOW,
        windowSize: MONEY_LOADER_SAMPLE_WINDOW,
        recentWindowSize: 50,
    });
    if (digitAnalysis.digitRecognition.integrity < 0.98 || digitAnalysis.repetitionPatterns.latestRun > 4) return null;

    const evenRate = digitAnalysis.evenOddEngine.evenRate;
    const oddRate = digitAnalysis.evenOddEngine.oddRate;
    const contractType = evenRate > MONEY_LOADER_MINIMUM_SIGNAL_RATE
        ? 'DIGITEVEN'
        : oddRate > MONEY_LOADER_MINIMUM_SIGNAL_RATE
            ? 'DIGITODD'
            : null;
    if (!contractType) return null;

    // Each forecast uses only the previous 30 accepted observations; the next
    // tick is held out for scoring. Balanced prior windows are not guessed.
    let walkForwardObservations = 0;
    let walkForwardHits = 0;
    for (let index = 30; index < samples.length; index += 1) {
        const prior = samples.slice(index - 30, index);
        const priorEven = prior.filter(sample => sample.digit % 2 === 0).length / prior.length;
        const forecast = priorEven > 0.5 ? 'EVEN' : priorEven < 0.5 ? 'ODD' : null;
        if (!forecast) continue;
        walkForwardObservations += 1;
        if ((samples[index].digit % 2 === 0 ? 'EVEN' : 'ODD') === forecast) walkForwardHits += 1;
    }
    const walkForwardHitRate = walkForwardObservations ? walkForwardHits / walkForwardObservations : null;
    if (walkForwardObservations < 20 || walkForwardHitRate === null || walkForwardHitRate <= 0.5) return null;

    const observedRate = contractType === 'DIGITEVEN' ? evenRate : oddRate;
    const score = (observedRate + walkForwardHitRate) / 2;
    if (score <= 0.5) return null;

    return {
        contractType,
        sampleCount: samples.length,
        evenRate,
        oddRate,
        observedRate,
        walkForwardObservations,
        walkForwardHitRate,
        score,
        latestEpoch: latest.epoch,
        repetitionRun: digitAnalysis.repetitionPatterns.latestRun,
        aiPrediction: runBackgroundAIPrediction(samples, MONEY_LOADER_SAMPLE_WINDOW),
        reason: 'Parity frequency is above 50% and the prior-only walk-forward check is above 50%; Deriv quote and account risk checks are still required.',
    };
}

export type MoneyLoaderMarketInput = {
    symbol: string;
    connection: string;
    availableContracts: string[];
    samples: TickSample[];
};

export type RankedMoneyLoaderMarket = { symbol: string; signal: MoneyLoaderParitySignal };

export function selectStrongestMoneyLoaderSignal(
    candidates: RankedMoneyLoaderMarket[],
    requiredParity?: 'DIGITEVEN' | 'DIGITODD' | null,
): RankedMoneyLoaderMarket | null {
    const eligible = candidates.filter(item => !requiredParity || item.signal.contractType === requiredParity);
    eligible.sort((a, b) =>
        b.signal.score - a.signal.score ||
        b.signal.latestEpoch - a.signal.latestEpoch ||
        a.symbol.localeCompare(b.symbol));
    return eligible[0] ?? null;
}

export function selectStrongestMoneyLoaderMarket(
    markets: MoneyLoaderMarketInput[],
    nowEpoch = Math.floor(Date.now() / 1000),
    requiredParity?: 'DIGITEVEN' | 'DIGITODD' | null,
): RankedMoneyLoaderMarket | null {
    const eligible = markets.flatMap(market => {
        if (market.connection !== 'SUBSCRIBED' ||
            !market.availableContracts.includes('DIGITEVEN') ||
            !market.availableContracts.includes('DIGITODD')) return [];
        const signal = evaluateMoneyLoaderParitySignal(market.samples, nowEpoch);
        return signal ? [{ symbol: market.symbol, signal }] : [];
    });
    return selectStrongestMoneyLoaderSignal(eligible, requiredParity);
}
