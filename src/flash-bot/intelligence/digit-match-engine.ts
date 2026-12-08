import type { TickSample } from '../engine';
import { FLASH_BOT_ALLOWED_DIGITS, isAllowedDigit, type FlashBotAllowedDigit } from './allowed-digit-policy';
import { evaluateBackgroundLayers, type BackgroundLayerInput, type BackgroundLayerResult } from './background-analysis-layers';

export type DigitMatchProposal = {
    id: string;
    contract_type: string;
    underlying_symbol: string;
    barrier: string | number;
    ask_price: number | string;
    payout: number | string;
    spot_time: number | string;
    valid_to: number | string;
    streamed: boolean;
};
export type DigitMatchCandidate = {
    digit: number;
    proposalId: string;
    symbol: string;
    stake: number;
    payout: number;
    breakEvenProbability: number;
    holdoutWins: number;
    holdoutObservations: number;
    holdoutRate: number;
    wilsonLowerBound: number;
    conservativeExpectedNet: number;
};
export type DigitMatchEvaluation = {
    candidate: DigitMatchCandidate | null;
    candidates: DigitMatchCandidate[];
    rejected: Array<{ digit: number; reason: string }>;
    layers: BackgroundLayerResult[];
    reason: string;
};

export type DigitMatchEngineInput = {
    samples: TickSample[];
    proposals: Partial<Record<Digit, DigitMatchProposal>>;
    symbol: string;
    stake: number;
    currency: string;
    availableContracts: string[];
    connected: boolean;
    portfolioReady: boolean;
    riskAllowed: boolean;
    minimumSamples?: number;
    nowEpoch?: number;
};

export type Digit = FlashBotAllowedDigit;
const DIGITS: readonly Digit[] = FLASH_BOT_ALLOWED_DIGITS;
const MINIMUM_SAMPLES = 200;

/** Quote precision is derived from the market's pip step, not hard-coded. */
export function decimalPlacesFromPipStep(step: number): number {
    if (!Number.isFinite(step) || step <= 0) throw new Error('A valid market pip step is required.');
    const [coefficient, exponentText] = step.toString().toLowerCase().split('e');
    const decimals = (coefficient.split('.')[1] || '').length - (exponentText ? Number(exponentText) : 0);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) throw new Error('Unsupported market quote precision.');
    return decimals;
}

/** Deterministic last-digit recognition using the market's actual decimal precision. */
export function recognizeLastDigit(quote: number, pipStep: number): Digit {
    if (!Number.isFinite(quote)) throw new Error('A finite market quote is required.');
    const decimals = decimalPlacesFromPipStep(pipStep);
    const normalized = Number(quote).toFixed(decimals);
    const digit = Number(normalized.replace('.', '').slice(-1));
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) throw new Error('Could not recognize the final quote digit.');
    return digit as Digit;
}

/** Normalize, validate, sort and deduplicate ticks before any analysis. */
export function processDigitSamples(samples: TickSample[], maximum = 2000): TickSample[] {
    if (!Number.isInteger(maximum) || maximum < 1) throw new Error('Sample window must be a positive integer.');
    const byEpoch = new Map<number, TickSample>();
    samples.forEach(sample => {
        if (Number.isFinite(sample.epoch) && Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 &&
            (sample.quote === undefined || Number.isFinite(sample.quote))) {
            byEpoch.set(sample.epoch, { ...sample });
        }
    });
    return [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch).slice(-maximum);
}

/** Repetition diagnostics: same-digit runs, repeated pairs and repeated 3-digit motifs. */
export function analyzeRepetitionPatterns(samples: TickSample[]): {
    longestRun: number; latestRun: number; repeatedPairs: number; repeatedTriples: number;
} {
    const digits = samples.map(sample => sample.digit);
    let longestRun = 0, latestRun = 0, run = 0, previous = -1;
    digits.forEach(digit => { run = digit === previous ? run + 1 : 1; longestRun = Math.max(longestRun, run); previous = digit; });
    for (let i = digits.length - 1; i >= 0 && digits[i] === digits[digits.length - 1]; i--) latestRun++;
    const pairs = new Map<string, number>(), triples = new Map<string, number>();
    for (let i = 0; i + 1 < digits.length; i++) { const key = digits.slice(i, i + 2).join(''); pairs.set(key, (pairs.get(key) || 0) + 1); }
    for (let i = 0; i + 2 < digits.length; i++) { const key = digits.slice(i, i + 3).join(''); triples.set(key, (triples.get(key) || 0) + 1); }
    return {
        longestRun,
        latestRun,
        repeatedPairs: [...pairs.values()].filter(count => count > 1).length,
        repeatedTriples: [...triples.values()].filter(count => count > 1).length,
    };
}

export function analyzeDigitMetrics(samples: TickSample[]) {
    const counts = Array(10).fill(0) as number[];
    samples.forEach(sample => { if (sample.digit >= 0 && sample.digit <= 9) counts[sample.digit]++; });
    const total = samples.length || 1;
    const frequencies = counts.map(count => count / total);
    const entropy = -frequencies.reduce((sum, value) => sum + (value > 0 ? value * Math.log(value) : 0), 0) / Math.log(10);
    return {
        counts,
        frequencies,
        entropy,
        sampleCount: samples.length,
        latestDigit: samples.length ? samples[samples.length - 1].digit : null,
        repetitions: analyzeRepetitionPatterns(samples),
    };
}

function wilsonLowerBound(wins: number, count: number): number {
    if (count <= 0) return 0;
    const z = 1.96, p = wins / count, z2 = z * z;
    const centre = p + z2 / (2 * count);
    const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * count)) / count);
    return Math.max(0, (centre - margin) / (1 + z2 / count));
}

/** Evaluate exact one-tick Digit Match outcomes on an untouched chronological holdout. */
export function evaluateDigitMatchCandidates(input: DigitMatchEngineInput): DigitMatchEvaluation {
    const minimum = input.minimumSamples ?? MINIMUM_SAMPLES;
    const samples = processDigitSamples(input.samples);
    const layers = evaluateBackgroundLayers({
        connected: input.connected,
        portfolioReady: input.portfolioReady,
        selectedMarket: input.symbol || null,
        availableContracts: input.availableContracts,
        requiredContracts: ['DIGITMATCH'],
        latestEpoch: samples.length ? samples[samples.length - 1].epoch : null,
        samples,
        minimumSamples: minimum,
        proposalFresh: false,
        proposalEdgeCleared: false,
        riskAllowed: input.riskAllowed,
        nowEpoch: input.nowEpoch,
    } satisfies BackgroundLayerInput);
    const rejected: DigitMatchEvaluation['rejected'] = [];
    const candidates: DigitMatchCandidate[] = [];
    const requiredLayers = layers.filter(layer => [1, 2, 3, 4, 5, 7, 8, 9, 16, 18].includes(layer.id));
    const blocked = requiredLayers.some(layer => layer.status !== 'READY');
    if (!input.connected || !input.portfolioReady || !input.riskAllowed || !input.availableContracts.includes('DIGITMATCH')) {
        return { candidate: null, candidates, rejected: DIGITS.map(digit => ({ digit, reason: 'Connection, portfolio, contract availability or risk checks are not ready.' })), layers, reason: 'Safety checks are not ready; no trade.' };
    }
    if (blocked || samples.length < minimum) {
        return { candidate: null, candidates, rejected: DIGITS.map(digit => ({ digit, reason: 'Required background evidence is incomplete.' })), layers, reason: 'Collecting a bounded evidence window; no trade until all required checks pass.' };
    }
    const split = Math.floor(samples.length * 0.8);
    const holdout = samples.slice(split);
    const training = samples.slice(0, split);
    const now = input.nowEpoch ?? Math.floor(Date.now() / 1000);
    for (const digit of DIGITS) {
        // Defense in depth: candidate generation must never include 0 or 1.
        if (!isAllowedDigit(digit)) { rejected.push({ digit, reason: 'Digit is prohibited by the SEVEN 7 FLASH BOT policy.' }); continue; }
        const proposal = input.proposals[digit];
        if (!proposal) { rejected.push({ digit, reason: 'No fresh Digit Match proposal for this digit.' }); continue; }
        const cost = Number(proposal.ask_price), payout = Number(proposal.payout);
        const spotTime = Number(proposal.spot_time), validTo = Number(proposal.valid_to);
        const valid = proposal.id && proposal.streamed === true && proposal.contract_type === 'DIGITMATCH' &&
            proposal.underlying_symbol === input.symbol && Number(proposal.barrier) === digit &&
            Number.isFinite(cost) && Math.abs(cost - input.stake) <= 0.000001 &&
            Number.isFinite(payout) && payout > cost && Number.isFinite(spotTime) &&
            spotTime <= now + 2 && now - spotTime <= 5 && Number.isFinite(validTo) && validTo > now;
        if (!valid) { rejected.push({ digit, reason: 'Proposal is stale or does not match the exact market, digit, contract and fixed stake.' }); continue; }
        let wins = 0, observations = 0;
        for (let index = 0; index + 1 < training.length; index++) {
            observations++;
            if (training[index + 1].digit === digit) wins++;
        }
        // Holdout is never used to choose the digit or tune thresholds; it is the independent final check.
        let holdoutWins = 0, holdoutObservations = 0;
        for (let index = 0; index + 1 < holdout.length; index++) {
            holdoutObservations++;
            if (holdout[index + 1].digit === digit) holdoutWins++;
        }
        if (observations < 100 || holdoutObservations < 20) {
            rejected.push({ digit, reason: 'Not enough training and untouched holdout observations.' }); continue;
        }
        const trainingRate = (wins + 1) / (observations + 10);
        const lower = wilsonLowerBound(holdoutWins, holdoutObservations);
        const breakEven = cost / payout;
        const expectedNet = lower * payout - cost;
        if (trainingRate <= breakEven || lower <= breakEven || expectedNet <= 0) {
            rejected.push({ digit, reason: 'Independent holdout evidence did not clear the proposal break-even threshold.' }); continue;
        }
        candidates.push({
            digit, proposalId: proposal.id, symbol: input.symbol, stake: cost, payout,
            breakEvenProbability: breakEven, holdoutWins, holdoutObservations,
            holdoutRate: holdoutWins / holdoutObservations, wilsonLowerBound: lower,
            conservativeExpectedNet: expectedNet,
        });
    }
    candidates.sort((a, b) => b.conservativeExpectedNet - a.conservativeExpectedNet);
    const candidate = candidates[0] ?? null;
    return {
        candidate, candidates, rejected, layers,
        reason: candidate
            ? 'A Digit Match candidate cleared the independent holdout, fresh proposal and risk gates. This is not a guarantee of profit.'
            : 'No digit cleared all evidence and payout checks. Stand aside rather than buy blindly.',
    };
}

export function buildDigitMatchProposalRequests(input: { symbol: string; stake: number; currency: string }): Record<string, unknown>[] {
    if (!/^[A-Z0-9_]+$/.test(input.symbol)) throw new Error('A valid Deriv market symbol is required.');
    if (!Number.isFinite(input.stake) || input.stake <= 0) throw new Error('A positive fixed stake is required.');
    if (!/^[A-Z]{3}$/.test(input.currency)) throw new Error('A valid account currency is required.');
    return DIGITS.filter(isAllowedDigit).map(digit => ({
        proposal: 1, amount: input.stake, basis: 'stake', contract_type: 'DIGITMATCH',
        currency: input.currency, duration: 1, duration_unit: 't',
        underlying_symbol: input.symbol, barrier: String(digit), subscribe: 1,
    }));
}
