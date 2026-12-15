/**
 * Smart Trader replacement candidate-selection layer.
 *
 * This module is intentionally pure: it ranks expiry-aligned historical
 * candidates 3–9 and exposes repetition diagnostics. It cannot authorize,
 * request a proposal, or submit a Deriv BUY.
 */

export type SmartTraderLayerTick = {
    digit: number;
    epoch: number;
};

export type DigitContractFamily = 'DIGITMATCH' | 'DIGITOVER' | 'DIGITUNDER';

export type SmartTraderDigitCandidate = {
    candidateDigit: 3 | 4 | 5 | 6 | 7 | 8 | 9;
    contractType: DigitContractFamily;
    barrier: number;
    estimatedProbability: number;
    lowerConfidenceBound: number;
    trainingProbability: number;
    recentProbability: number;
    stability: number;
    samples: number;
    repetition: {
        candidateOccurrencesInRecentWindow: number;
        adjacentRepeatRate: number;
        longestRecentRun: number;
    };
};

export type SmartTraderCandidateScan = {
    status: 'ranked' | 'no_qualifying_setup';
    candidates: SmartTraderDigitCandidate[];
    best: SmartTraderDigitCandidate | null;
    durationTicks: number;
    trainingSamples: number;
    testSamples: number;
    reason: string;
};

const MIN_TICKS = 200;
const MIN_SPLIT_SAMPLES = 40;
const CANDIDATE_DIGITS = [3, 4, 5, 6, 7, 8, 9] as const;

export function smartTraderWilsonLowerBound(wins: number, total: number, z = 1.96): number {
    if (!Number.isInteger(wins) || !Number.isInteger(total) || total <= 0 || wins < 0 || wins > total) return 0;
    const p = wins / total;
    const z2 = z * z;
    return (p + z2 / (2 * total) - z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / (1 + z2 / total);
}

function candidateContracts(digit: number): Array<{ contractType: DigitContractFamily; barrier: number }> {
    const result: Array<{ contractType: DigitContractFamily; barrier: number }> = [
        { contractType: 'DIGITMATCH', barrier: digit },
        { contractType: 'DIGITOVER', barrier: digit - 1 },
    ];
    // Deriv digit barriers are single digits; do not invent barrier 10.
    if (digit + 1 <= 9) result.push({ contractType: 'DIGITUNDER', barrier: digit + 1 });
    return result;
}

function isWinningExpiryDigit(type: DigitContractFamily, barrier: number, digit: number): boolean {
    if (type === 'DIGITMATCH') return digit === barrier;
    if (type === 'DIGITOVER') return digit > barrier;
    return digit < barrier;
}

function repetitionStats(ticks: SmartTraderLayerTick[], candidateDigit: number) {
    const recent = ticks.slice(-100);
    let adjacentRepeats = 0;
    let longestRun = 0;
    let currentRun = 0;
    for (let index = 0; index < recent.length; index += 1) {
        if (index > 0 && recent[index].digit === recent[index - 1].digit) {
            adjacentRepeats += 1;
            currentRun += 1;
        } else {
            currentRun = 1;
        }
        longestRun = Math.max(longestRun, currentRun);
    }
    return {
        candidateOccurrencesInRecentWindow: recent.filter(tick => tick.digit === candidateDigit).length,
        adjacentRepeatRate: recent.length > 1 ? adjacentRepeats / (recent.length - 1) : 0,
        longestRecentRun: longestRun,
    };
}

/**
 * Evaluates each candidate digit 3–9 against exact, Over and Under alternatives.
 * Expiry outcomes are aligned to the configured tick duration. The chronological
 * 70/30 split prevents training observations from being counted as test results.
 * Repetition statistics are diagnostics only and do not boost candidate scores.
 */
export function evaluateSmartTraderDigitCandidates(
    ticks: SmartTraderLayerTick[],
    durationTicks: number,
): SmartTraderCandidateScan {
    const empty = (reason: string, trainingSamples = 0, testSamples = 0): SmartTraderCandidateScan => ({
        status: 'no_qualifying_setup',
        candidates: [],
        best: null,
        durationTicks,
        trainingSamples,
        testSamples,
        reason,
    });

    if (!Number.isInteger(durationTicks) || durationTicks < 1 || durationTicks > 100) {
        return empty('Duration must be a whole number of ticks between 1 and 100.');
    }
    if (ticks.length < MIN_TICKS) {
        return empty(`At least ${MIN_TICKS} ordered live/history observations are required before candidate ranking.`);
    }
    for (let index = 0; index < ticks.length; index += 1) {
        const tick = ticks[index];
        if (!Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 || !Number.isFinite(tick.epoch) || tick.epoch < 0) {
            return empty('Invalid tick digit or timestamp; candidate scan rejected.');
        }
        if (index > 0 && (tick.epoch <= ticks[index - 1].epoch)) {
            return empty('Ticks must have strictly increasing timestamps; duplicate or out-of-order data was rejected.');
        }
    }

    const alignedOutcomes = ticks.slice(durationTicks);
    const split = Math.floor(alignedOutcomes.length * 0.7);
    const training = alignedOutcomes.slice(0, split);
    const test = alignedOutcomes.slice(split);
    if (training.length < MIN_SPLIT_SAMPLES || test.length < MIN_SPLIT_SAMPLES) {
        return empty('Insufficient expiry-aligned training or out-of-sample observations.', training.length, test.length);
    }

    const recent = test.slice(-Math.min(50, test.length));
    const ranked: SmartTraderDigitCandidate[] = [];
    for (const candidateDigit of CANDIDATE_DIGITS) {
        for (const contract of candidateContracts(candidateDigit)) {
            const probability = (sample: SmartTraderLayerTick[]) =>
                sample.reduce((wins, tick) => wins + Number(isWinningExpiryDigit(contract.contractType, contract.barrier, tick.digit)), 0) / sample.length;
            const wins = test.reduce((count, tick) => count + Number(isWinningExpiryDigit(contract.contractType, contract.barrier, tick.digit)), 0);
            const trainingProbability = probability(training);
            const recentProbability = probability(recent);
            ranked.push({
                candidateDigit,
                contractType: contract.contractType,
                barrier: contract.barrier,
                estimatedProbability: wins / test.length,
                lowerConfidenceBound: smartTraderWilsonLowerBound(wins, test.length),
                trainingProbability,
                recentProbability,
                stability: Math.max(0, 1 - Math.abs(recentProbability - trainingProbability)),
                samples: test.length,
                repetition: repetitionStats(ticks, candidateDigit),
            });
        }
    }

    ranked.sort((a, b) =>
        b.lowerConfidenceBound - a.lowerConfidenceBound
        || b.stability - a.stability
        || b.estimatedProbability - a.estimatedProbability
        || a.candidateDigit - b.candidateDigit
        || a.contractType.localeCompare(b.contractType),
    );

    return {
        status: ranked.length ? 'ranked' : 'no_qualifying_setup',
        candidates: ranked,
        best: ranked[0] ?? null,
        durationTicks,
        trainingSamples: training.length,
        testSamples: test.length,
        reason: 'Historical candidate ranking only. Repetition metrics are descriptive, not predictive. A ranked candidate is not a live signal or trade authorization; live proposal, payout, account and risk gates are still required.',
    };
}
