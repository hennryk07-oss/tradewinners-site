import type { TickSample } from '../engine';
import type { StrategyId } from './strategy-registry';

export type StrategyContractType = 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITDIFF' | 'CALL' | 'PUT' | 'ASIANU' | 'ASIAND' | 'EXPIRYRANGE' | 'EXPIRYMISS';
export type StrategyRegime = 'STABLE' | 'CHANGING' | 'INSUFFICIENT';
export type StrategyEvidence = {
    strategyId: StrategyId;
    contractType: StrategyContractType;
    durationTicks: number;
    observations: { training: number; validation: number; test: number };
    wins: { training: number; validation: number; test: number };
    testWinRate: number;
    lowerConfidenceBound: number;
    breakEvenProbability: number;
    regime: StrategyRegime;
    eligibleForProposal: boolean;
    reason: string;
};

export type StrategyEvidenceInput = {
    strategyId: StrategyId;
    contractType: StrategyContractType;
    samples: TickSample[];
    durationTicks: number;
    breakEvenProbability: number;
    lowerBarrier?: number;
    upperBarrier?: number;
    digitBarrier?: number;
};

function wilsonLowerBound(wins: number, count: number): number {
    if (count <= 0) return 0;
    const z = 1.96, p = wins / count, z2 = z * z;
    const denominator = 1 + z2 / count;
    const centre = p + z2 / (2 * count);
    const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * count)) / count);
    return Math.max(0, (centre - margin) / denominator);
}

function mean(values: number[]): number {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function regimeFor(strategyId: StrategyId, samples: TickSample[]): StrategyRegime {
    if (samples.length < 100) return 'INSUFFICIENT';
    if (strategyId === 'parity' || strategyId === 'flash-combo') {
        const counts = (window: TickSample[]) => {
            const matching = strategyId === 'parity'
                ? window.filter(item => item.digit % 2 === 0).length
                : window.filter(item => item.digit > 2).length;
            return matching / window.length;
        };
        const drift = Math.abs(counts(samples.slice(-50)) - counts(samples.slice(-100, -50)));
        return drift > 0.20 ? 'CHANGING' : 'STABLE';
    }
    const returns: number[] = [];
    for (let i = 1; i < samples.length; i++) {
        const previous = Number(samples[i - 1].quote), current = Number(samples[i].quote);
        if (Number.isFinite(previous) && Number.isFinite(current) && previous !== 0) {
            returns.push(Math.abs((current - previous) / previous));
        }
    }
    if (returns.length < 80) return 'INSUFFICIENT';
    const baseline = mean(returns.slice(0, -40));
    const recent = mean(returns.slice(-40));
    const ratio = baseline > 0 ? recent / baseline : (recent === 0 ? 1 : Number.POSITIVE_INFINITY);
    return ratio > 3 || ratio < 0.2 ? 'CHANGING' : 'STABLE';
}

function outcome(input: StrategyEvidenceInput, index: number): boolean | null {
    const { contractType, samples, durationTicks, lowerBarrier, upperBarrier } = input;
    const start = samples[index];
    const end = samples[index + durationTicks];
    if (!start || !end) return null;
    const digitBarrier = Number.isInteger(input.digitBarrier) ? input.digitBarrier! :
        input.strategyId === 'flash-combo' ? (contractType === 'DIGITOVER' ? 2 : 8) : Number.NaN;
    if (contractType === 'DIGITOVER') return Number.isInteger(digitBarrier) && end.digit > digitBarrier;
    if (contractType === 'DIGITUNDER') return Number.isInteger(digitBarrier) && end.digit < digitBarrier;
    if (contractType === 'DIGITEVEN') return end.digit % 2 === 0;
    if (contractType === 'DIGITODD') return end.digit % 2 === 1;
    if (contractType === 'DIGITDIFF') return end.digit !== (Number.isInteger(input.digitBarrier) ? input.digitBarrier : 9);

    const startQuote = Number(start.quote), endQuote = Number(end.quote);
    if (!Number.isFinite(startQuote) || !Number.isFinite(endQuote)) return null;
    if (contractType === 'CALL') return endQuote > startQuote;
    if (contractType === 'PUT') return endQuote < startQuote;

    if (contractType === 'ASIANU' || contractType === 'ASIAND') {
        // Deriv's Asian average includes both the entry spot and the final tick.
        const path = samples.slice(index, index + durationTicks + 1).map(item => Number(item.quote));
        if (path.length !== durationTicks + 1 || path.some(value => !Number.isFinite(value))) return null;
        const average = mean(path);
        // Equality is a loss for both Asian directions: Up requires strictly above,
        // Down requires strictly below the inclusive average.
        return contractType === 'ASIANU' ? endQuote > average : endQuote < average;
    }

    if (contractType === 'EXPIRYRANGE' || contractType === 'EXPIRYMISS') {
        if (!Number.isFinite(lowerBarrier) || !Number.isFinite(upperBarrier) || lowerBarrier! >= upperBarrier!) return null;
        // Deriv's In/Out barriers are offsets from entry spot, not absolute prices.
        // Ends Between is strict: equality with either barrier is outside.
        const exitOffset = endQuote - startQuote;
        const inside = exitOffset > lowerBarrier! && exitOffset < upperBarrier!;
        return contractType === 'EXPIRYRANGE' ? inside : !inside;
    }
    return null;
}

/**
 * Historical evidence gate, not a predictor. It evaluates contract-specific
 * outcomes on chronological, non-overlapping train/validation/test partitions.
 * It never sends a proposal or places a trade.
 */
export function evaluateStrategyEvidence(input: StrategyEvidenceInput): StrategyEvidence {
    const empty = { training: 0, validation: 0, test: 0 };
    const wins = { ...empty };
    const observations = { ...empty };
    const validContract = (
        input.strategyId === 'flash-combo' && ['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'].includes(input.contractType) ||
        input.strategyId === 'over2' && ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'].includes(input.contractType) ||
        input.strategyId === 'parity' && ['DIGITEVEN', 'DIGITODD'].includes(input.contractType) ||
        input.strategyId === 'differs9' && input.contractType === 'DIGITDIFF' && input.digitBarrier === 9 ||
        input.strategyId === 'rise-fall' && ['CALL', 'PUT'].includes(input.contractType) ||
        input.strategyId === 'asian' && ['ASIANU', 'ASIAND'].includes(input.contractType) ||
        input.strategyId === 'in-out' && ['EXPIRYRANGE', 'EXPIRYMISS'].includes(input.contractType)
    );
    const regime = regimeFor(input.strategyId, input.samples);
    const base: StrategyEvidence = {
        strategyId: input.strategyId, contractType: input.contractType, durationTicks: input.durationTicks,
        observations, wins, testWinRate: 0, lowerConfidenceBound: 0,
        breakEvenProbability: input.breakEvenProbability, regime, eligibleForProposal: false,
        reason: 'Insufficient independent evidence; stand aside.',
    };
    if (!validContract || !Number.isInteger(input.durationTicks) || input.durationTicks < 1) {
        return { ...base, reason: 'Contract type or duration is not valid for this strategy.' };
    }
    if (!Number.isFinite(input.breakEvenProbability) || input.breakEvenProbability <= 0 || input.breakEvenProbability >= 1) {
        return { ...base, reason: 'A valid proposal-derived break-even probability is required.' };
    }
    if (input.strategyId === 'over2' && (input.contractType === 'DIGITOVER' || input.contractType === 'DIGITUNDER') && (!Number.isInteger(input.digitBarrier) || input.digitBarrier! < 0 || input.digitBarrier! > 9 ||
        (input.contractType === 'DIGITOVER' && input.digitBarrier! > 8) || (input.contractType === 'DIGITUNDER' && input.digitBarrier! < 1))) {
        return { ...base, reason: 'A valid Over/Under digit barrier is required.' };
    }
    if (input.strategyId === 'in-out' && (
        !Number.isFinite(input.lowerBarrier) || !Number.isFinite(input.upperBarrier) ||
        input.lowerBarrier! >= input.upperBarrier!
    )) return { ...base, reason: 'Explicit ascending In/Out barriers are required.' };
    if (input.samples.length < 100) return { ...base, reason: 'At least 100 historical ticks are required.' };

    const trainEnd = Math.floor(input.samples.length * 0.6);
    const validationEnd = Math.floor(input.samples.length * 0.8);
    // Keep every contract's full entry-to-expiry path inside one chronological
    // partition. Do not let a training entry settle using validation/test ticks.
    for (let i = 0; i + input.durationTicks < input.samples.length; i++) {
        const partition = i < trainEnd ? 'training' : i < validationEnd ? 'validation' : 'test';
        const partitionEnd = partition === 'training' ? trainEnd : partition === 'validation' ? validationEnd : input.samples.length;
        if (i + input.durationTicks >= partitionEnd) continue;
        const won = outcome(input, i);
        if (won === null) continue;
        observations[partition]++;
        if (won) wins[partition]++;
    }
    const testWinRate = observations.test ? wins.test / observations.test : 0;
    const lowerConfidenceBound = wilsonLowerBound(wins.test, observations.test);
    const enoughEvidence = observations.training >= 35 && observations.validation >= 15 && observations.test >= 20;
    const eligibleForProposal = enoughEvidence && regime === 'STABLE' &&
        lowerConfidenceBound > input.breakEvenProbability &&
        testWinRate >= (observations.validation ? wins.validation / observations.validation : 1) - 0.15;
    let reason = 'Historical holdout does not establish a conservative edge above proposal break-even; stand aside.';
    if (regime === 'CHANGING') reason = 'Market regime is changing; pause this strategy.';
    else if (regime === 'INSUFFICIENT') reason = 'Insufficient stable market observations; stand aside.';
    else if (!enoughEvidence) reason = 'Insufficient training, validation, or untouched test observations.';
    else if (eligibleForProposal) reason = 'Historical evidence gate passed; proposal and risk checks are still required. This is not a prediction or guarantee.';
    return {
        ...base, observations, wins, testWinRate, lowerConfidenceBound, regime, eligibleForProposal, reason,
    };
}
