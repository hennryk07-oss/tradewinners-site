import type { TickSample } from '../engine';
import { runBackgroundDigitProcessor } from './background-digit-processor';

export type MoneyLoaderDecisionCandidate = {
    symbol: string;
    samples: TickSample[];
    availableContracts: string[];
    connection: string;
};

export type MoneyLoaderDecision = {
    symbol: string;
    contractType: 'DIGITEVEN' | 'DIGITODD';
    score: number;
    selectedRate: number;
    sampleCount: number;
    latestEpoch: number;
    latestDigit: number;
    repetitionRun: number;
    recognitionIntegrity: number;
};

export type MoneyLoaderDecisionResult = {
    selected: MoneyLoaderDecision | null;
    eligibleCount: number;
    reason: 'SELECTED' | 'NO_FRESH_MARKET' | 'NO_STRICT_MAJORITY' | 'NO_VERIFIED_CONTRACT';
};

/**
 * Private Money Loader selector. Each market is evaluated independently from
 * real Deriv ticks. Recognition, frequency ranking and repetition metrics feed
 * a comparative score; they are descriptive filters, never a claim of certainty.
 * Only a fresh market with at least 30 observations and a strict parity majority
 * can be selected. The caller still owns quote, portfolio, risk and BUY checks.
 */
export function selectMoneyLoaderDecision(
    candidates: MoneyLoaderDecisionCandidate[],
    nowEpoch = Math.floor(Date.now() / 1000),
): MoneyLoaderDecisionResult {
    const scored: MoneyLoaderDecision[] = [];
    let freshCount = 0;
    let majorityCount = 0;
    for (const candidate of candidates) {
        if (candidate.connection !== 'SUBSCRIBED') continue;
        const samples = candidate.samples
            .filter(sample => Number.isFinite(sample.epoch) && Number.isInteger(sample.digit) &&
                sample.digit >= 0 && sample.digit <= 9 && Number.isFinite(sample.quote))
            .slice(-60);
        if (samples.length < 30) continue;
        const latest = samples[samples.length - 1];
        const age = nowEpoch - latest.epoch;
        if (age < -2 || age > 2) continue;
        freshCount++;
        const analysis = runBackgroundDigitProcessor(samples, {
            maxSamples: 60,
            windowSize: 60,
            recentWindowSize: 30,
            targetCount: 2,
        });
        const integrity = analysis.digitRecognition.integrity;
        if (integrity < 0.98) continue;
        const evenCount = samples.reduce((count, sample) => count + (sample.digit % 2 === 0 ? 1 : 0), 0);
        const evenRate = evenCount / samples.length;
        if (evenRate === 0.5) continue;
        const contractType = evenRate > 0.5 ? 'DIGITEVEN' : 'DIGITODD';
        majorityCount++;
        if (!candidate.availableContracts.includes(contractType)) continue;
        const selectedRate = contractType === 'DIGITEVEN' ? evenRate : 1 - evenRate;
        const recent = samples.slice(-30);
        const previous = samples.slice(-60, -30);
        const parityShare = (window: TickSample[]) => window.length
            ? window.filter(sample => (sample.digit % 2 === 0) === (contractType === 'DIGITEVEN')).length / window.length
            : selectedRate;
        const recentRate = parityShare(recent);
        const previousRate = parityShare(previous);
        const stability = Math.max(0, 1 - Math.abs(recentRate - previousRate));
        const pickerScores = analysis.digitPickerRanking
            .filter(item => (item.digit % 2 === 0) === (contractType === 'DIGITEVEN'))
            .slice(0, 5)
            .reduce((sum, item) => sum + item.score, 0);
        const pickerSupport = Math.min(1, pickerScores);
        const dominance = Math.max(0, Math.min(1, (selectedRate - 0.5) * 2));
        const repetitionPenalty = Math.min(15, Math.max(0, analysis.repetitionPatterns.latestRun - 2) * 3 +
            Math.max(0, analysis.repetitionPatterns.longestRun - 5));
        const score = dominance * 60 + stability * 20 + integrity * 10 +
            pickerSupport * 10 - repetitionPenalty;
        scored.push({
            symbol: candidate.symbol,
            contractType,
            score,
            selectedRate,
            sampleCount: samples.length,
            latestEpoch: latest.epoch,
            latestDigit: latest.digit,
            repetitionRun: analysis.repetitionPatterns.latestRun,
            recognitionIntegrity: integrity,
        });
    }
    scored.sort((a, b) => b.score - a.score || b.latestEpoch - a.latestEpoch ||
        b.sampleCount - a.sampleCount || a.symbol.localeCompare(b.symbol));
    return {
        selected: scored[0] ?? null,
        eligibleCount: scored.length,
        reason: scored.length ? 'SELECTED' : freshCount === 0 ? 'NO_FRESH_MARKET' :
            majorityCount === 0 ? 'NO_STRICT_MAJORITY' : 'NO_VERIFIED_CONTRACT',
    };
}
