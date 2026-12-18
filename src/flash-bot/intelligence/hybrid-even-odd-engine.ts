import type { TickSample } from '../engine';

export type HybridParityContract = 'DIGITEVEN' | 'DIGITODD';

export type HybridParitySideEvidence = {
    contractType: HybridParityContract;
    training: { observations: number; wins: number };
    validation: { observations: number; wins: number };
    test: { observations: number; wins: number; winRate: number; lowerConfidenceBound: number };
    breakEvenProbability: number;
    conservativeExpectedNet: number;
    eligible: boolean;
    reason: string;
};

export type HybridEvenOddDecision = {
    selectedContract: HybridParityContract | null;
    sides: HybridParitySideEvidence[];
    regimeStable: boolean;
    sampleCount: number;
    reason: string;
};

type HybridParityQuote = {
    id?: string; streamed?: boolean; ask_price?: number | string; payout?: number | string;
    spot_time?: number | string; valid_to?: number | string; contract_type?: string; underlying_symbol?: string;
};

type Options = {
    symbol: string;
    stake: number;
    durationTicks?: number;
    nowEpoch?: number;
};

const MINIMUM_SAMPLES = 100;
const MAX_TICK_AGE_SECONDS = 5;
const MIN_TRAINING = 35;
const MIN_VALIDATION = 15;
const MIN_TEST = 20;

function wilsonLowerBound(wins: number, count: number): number {
    if (count <= 0) return 0;
    const z = 1.96;
    const p = wins / count;
    const z2 = z * z;
    const denominator = 1 + z2 / count;
    const centre = p + z2 / (2 * count);
    const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * count)) / count);
    return Math.max(0, (centre - margin) / denominator);
}

function quoteIsUsable(
    quote: HybridParityQuote | undefined,
    contractType: HybridParityContract,
    options: Options,
    now: number,
    signalEpoch: number,
): boolean {
    if (!quote || quote.streamed !== true || !quote.id ||
        quote.contract_type !== contractType ||
        quote.underlying_symbol !== options.symbol) return false;
    const cost = Number(quote.ask_price);
    const payout = Number(quote.payout);
    const spotTime = Number(quote.spot_time);
    const validTo = quote.valid_to === undefined ? null : Number(quote.valid_to);
    return Number.isFinite(cost) && Math.abs(cost - options.stake) <= 0.000001 &&
        Number.isFinite(payout) && payout > cost &&
        Number.isFinite(spotTime) && spotTime <= now + 2 && now - spotTime <= MAX_TICK_AGE_SECONDS &&
        Number.isFinite(signalEpoch) && Math.abs(spotTime - signalEpoch) <= 2 &&
        (validTo === null || (Number.isFinite(validTo) && validTo > now));
}

function evaluateSide(
    contractType: HybridParityContract,
    samples: TickSample[],
    quote: HybridParityQuote,
    options: Options,
): HybridParitySideEvidence {
    const cost = Number(quote.ask_price);
    const payout = Number(quote.payout);
    const breakEvenProbability = cost / payout;
    const trainEnd = Math.floor(samples.length * 0.6);
    const validationEnd = Math.floor(samples.length * 0.8);
    const partitions = {
        training: { observations: 0, wins: 0 },
        validation: { observations: 0, wins: 0 },
        test: { observations: 0, wins: 0 },
    };
    for (let index = 0; index + 1 < samples.length; index++) {
        const end = samples[index + 1];
        const start = samples[index];
        if (!Number.isInteger(start.digit) || !Number.isInteger(end.digit) ||
            end.digit < 0 || end.digit > 9) continue;
        const partition = index < trainEnd - 1 ? 'training'
            : index < validationEnd - 1 ? 'validation' : 'test';
        const won = contractType === 'DIGITEVEN' ? end.digit % 2 === 0 : end.digit % 2 === 1;
        partitions[partition].observations++;
        if (won) partitions[partition].wins++;
    }
    const test = partitions.test;
    const winRate = test.observations ? test.wins / test.observations : 0;
    const lowerConfidenceBound = wilsonLowerBound(test.wins, test.observations);
    const validationRate = partitions.validation.observations
        ? partitions.validation.wins / partitions.validation.observations : 0;
    const enoughData = partitions.training.observations >= MIN_TRAINING &&
        partitions.validation.observations >= MIN_VALIDATION &&
        test.observations >= MIN_TEST;
    const conservativeExpectedNet = lowerConfidenceBound * payout - cost;
    const eligible = enoughData && lowerConfidenceBound > breakEvenProbability &&
        winRate >= validationRate - 0.15 && conservativeExpectedNet > 0;
    let reason = 'Independent holdout evidence does not establish a positive payout-adjusted edge.';
    if (!enoughData) reason = 'Insufficient independent training, validation, or test observations.';
    else if (eligible) reason = 'Parity side passed the independent chronological holdout and payout-adjusted edge gates.';
    return {
        contractType,
        training: partitions.training,
        validation: partitions.validation,
        test: { ...test, winRate, lowerConfidenceBound },
        breakEvenProbability,
        conservativeExpectedNet,
        eligible,
        reason,
    };
}

/**
 * Dedicated Hybrid AI EVEN/ODD decision engine.
 *
 * It compares both parity contracts using chronological, non-overlapping
 * one-tick outcomes and untouched test observations. It is deliberately
 * conservative: both streamed quotes must be fresh and matched, the recent
 * parity distribution must be stable, and the Wilson lower bound must exceed
 * the quote-derived break-even probability. It never sends proposals or buys.
 */
export function evaluateHybridEvenOddEngine(
    rawSamples: TickSample[],
    proposals: Partial<Record<HybridParityContract, HybridParityQuote>>,
    options: Options,
): HybridEvenOddDecision {
    const now = options.nowEpoch ?? Math.floor(Date.now() / 1000);
    const durationTicks = options.durationTicks ?? 1;
    const samples = rawSamples
        .filter(sample => Number.isFinite(sample.epoch) && Number.isFinite(sample.quote) &&
            Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9)
        .sort((a, b) => a.epoch - b.epoch);
    const empty: HybridEvenOddDecision = {
        selectedContract: null, sides: [], regimeStable: false,
        sampleCount: samples.length, reason: 'Hybrid AI is collecting clean live market evidence.',
    };
    if (durationTicks !== 1) return { ...empty, reason: 'Hybrid AI is locked to one-tick parity contracts.' };
    if (!Number.isFinite(options.stake) || options.stake < 0.35) {
        return { ...empty, reason: 'Hybrid AI requires a valid stake of at least 0.35.' };
    }
    if (samples.length < MINIMUM_SAMPLES) {
        return { ...empty, reason: 'Hybrid AI needs at least 100 clean chronological ticks before evaluating parity.' };
    }
    const latest = samples[samples.length - 1];
    const age = now - latest.epoch;
    if (age < -2 || age > MAX_TICK_AGE_SECONDS) {
        return { ...empty, reason: 'Hybrid AI is waiting for a fresh live Deriv tick.' };
    }
    if (!quoteIsUsable(proposals.DIGITEVEN, 'DIGITEVEN', options, now, latest.epoch) ||
        !quoteIsUsable(proposals.DIGITODD, 'DIGITODD', options, now, latest.epoch)) {
        return { ...empty, reason: 'Hybrid AI requires fresh, streamed, stake-matched EVEN and ODD quotes before comparing the two sides.' };
    }
    const previousWindow = samples.slice(-100, -50);
    const recentWindow = samples.slice(-50);
    const evenRate = (window: TickSample[]) => window.filter(item => item.digit % 2 === 0).length / window.length;
    const drift = Math.abs(evenRate(recentWindow) - evenRate(previousWindow));
    const regimeStable = drift <= 0.20;
    const sides = [
        evaluateSide('DIGITEVEN', samples, proposals.DIGITEVEN!, options),
        evaluateSide('DIGITODD', samples, proposals.DIGITODD!, options),
    ];
    if (!regimeStable) {
        return { selectedContract: null, sides, regimeStable, sampleCount: samples.length,
            reason: 'Hybrid AI detected a changing parity distribution; no trade will be placed.' };
    }
    const eligible = sides.filter(side => side.eligible)
        .sort((a, b) => b.conservativeExpectedNet - a.conservativeExpectedNet);
    if (!eligible.length) {
        return { selectedContract: null, sides, regimeStable, sampleCount: samples.length,
            reason: 'Neither EVEN nor ODD passed the independent holdout and proposal break-even gates; standing aside.' };
    }
    return {
        selectedContract: eligible[0].contractType,
        sides,
        regimeStable,
        sampleCount: samples.length,
        reason: 'Hybrid AI selected ' + eligible[0].contractType + ' using independent holdout evidence and its fresh Deriv quote; final execution risk checks remain mandatory.',
    };
}
