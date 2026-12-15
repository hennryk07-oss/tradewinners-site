/**
 * SEVEN 7 Smart Trader contract discovery and execution guards.
 *
 * Contract availability is always sourced from Deriv's contracts_for response.
 * The API's current proposal schema is intentionally allow-listed here so a
 * newly introduced contract can never be bought with guessed parameters.
 */
export type SmartTraderTick = { quote: number; digit: number; epoch: number };

/** Smart Trader dynamically evaluates live entry candidates 3–9; 0–2 are ineligible. */
export function isSmartTraderGreenEntryDigit(digit: number): boolean {
    return Number.isInteger(digit) && digit >= 3 && digit <= 9;
}

export type DerivContractAvailability = {
    contract_type: string;
    contract_category?: string;
    barriers?: number;
    min_contract_duration?: string;
    max_contract_duration?: string;
    expiry_type?: string;
    market?: string;
    submarket?: string;
    underlying_symbol?: string;
};

export type SmartTraderOptions = {
    symbol: string;
    contractType: string;
    currency: string;
    stake: number;
    duration: number;
    durationUnit: 't' | 's' | 'm' | 'h' | 'd';
    barrier?: string;
    barrier2?: string;
    multiplier?: number;
    cancellation?: string;
    growthRate?: number;
    selectedTick?: number;
    takeProfit?: number;
    stopLoss?: number;
};

export type SmartTraderSignal = {
    decision: 'TRADE' | 'NO_TRADE';
    contractType: string;
    barrier?: string;
    estimatedProbability: number | null;
    lowerConfidenceBound: number | null;
    breakEvenProbability: number | null;
    expectedNet: number | null;
    samples: number;
    reason: string;
};

export const DERIV_PROPOSAL_CONTRACT_TYPES = [
    'HIGHER', 'LOWER', 'MULTUP', 'MULTDOWN', 'UPORDOWN', 'EXPIRYRANGE',
    'ONETOUCH', 'CALLE', 'ASIAND', 'EXPIRYRANGEE', 'DIGITDIFF',
    'DIGITMATCH', 'DIGITOVER', 'PUTE', 'DIGITUNDER', 'NOTOUCH', 'CALL',
    'RANGE', 'DIGITODD', 'PUT', 'ASIANU', 'EXPIRYMISSE', 'EXPIRYMISS',
    'DIGITEVEN', 'TICKHIGH', 'TICKLOW', 'RESETCALL', 'RESETPUT',
    'RUNHIGH', 'RUNLOW', 'ACCU', 'VANILLALONGCALL', 'VANILLALONGPUT',
    'TURBOSLONG', 'TURBOSSHORT',
] as const;

const DIGIT_TYPES = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']);
const EVEN_ODD_TYPES = new Set(['DIGITEVEN', 'DIGITODD']);
const UP_TYPES = new Set(['CALL']);
const DOWN_TYPES = new Set(['PUT']);

export function buildSmartTraderProposal(options: SmartTraderOptions): Record<string, unknown> {
    if (!options.symbol || !options.currency || !options.contractType) throw new Error('Market, currency and contract type are required.');
    if (!DERIV_PROPOSAL_CONTRACT_TYPES.includes(options.contractType as typeof DERIV_PROPOSAL_CONTRACT_TYPES[number])) {
        throw new Error('This contract type is not in Deriv’s current proposal schema.');
    }
    if (!Number.isFinite(options.stake) || options.stake <= 0) throw new Error('Stake must be greater than zero.');
    if (!Number.isInteger(options.duration) || options.duration < 1) throw new Error('Duration must be a positive whole number.');

    const request: Record<string, unknown> = {
        proposal: 1,
        amount: options.stake,
        basis: 'stake',
        contract_type: options.contractType,
        currency: options.currency,
        duration: options.duration,
        duration_unit: options.durationUnit,
        underlying_symbol: options.symbol,
        subscribe: 1,
    };

    if (DIGIT_TYPES.has(options.contractType)) {
        if (!/^[0-9]$/.test(options.barrier ?? '')) throw new Error('This digit contract requires a prediction digit from 0 to 9.');
        request.barrier = options.barrier;
    }
    if (options.contractType === 'HIGHER' || options.contractType === 'LOWER') {
        if (!options.barrier || !Number.isFinite(Number(options.barrier))) throw new Error('This barrier contract requires a valid barrier.');
        request.barrier = options.barrier;
    }
    if (options.contractType === 'EXPIRYRANGE' || options.contractType === 'EXPIRYRANGEE' || options.contractType === 'EXPIRYMISS' || options.contractType === 'EXPIRYMISSE' || options.contractType === 'RANGE') {
        if (!options.barrier || !options.barrier2) throw new Error('This range contract requires both barriers.');
        if (Number(options.barrier) >= Number(options.barrier2)) throw new Error('The lower barrier must be below the upper barrier.');
        request.barrier = options.barrier;
        request.barrier2 = options.barrier2;
    }
    if (options.contractType === 'ONETOUCH' || options.contractType === 'NOTOUCH') {
        if (!options.barrier || !Number.isFinite(Number(options.barrier))) throw new Error('This touch contract requires a valid price barrier.');
        request.barrier = options.barrier;
    }
    if (options.contractType === 'MULTUP' || options.contractType === 'MULTDOWN') {
        if (!Number.isFinite(options.multiplier) || (options.multiplier ?? 0) <= 0) throw new Error('A valid multiplier is required.');
        request.multiplier = options.multiplier;
        if (options.cancellation) request.cancellation = options.cancellation;
        if (options.takeProfit !== undefined || options.stopLoss !== undefined) {
            request.limit_order = {
                ...(options.takeProfit !== undefined ? { take_profit: options.takeProfit } : {}),
                ...(options.stopLoss !== undefined ? { stop_loss: options.stopLoss } : {}),
            };
        }
    }
    if (options.contractType === 'ACCU') {
        if (!Number.isFinite(options.growthRate) || (options.growthRate ?? 0) <= 0) throw new Error('A valid accumulator growth rate is required.');
        request.growth_rate = options.growthRate;
    }
    if (options.contractType === 'TICKHIGH' || options.contractType === 'TICKLOW') {
        if (!Number.isInteger(options.selectedTick) || (options.selectedTick ?? 0) < 1) throw new Error('A valid predicted tick number is required.');
        request.selected_tick = options.selectedTick;
    }
    return request;
}

export function wilsonLowerBound(wins: number, total: number, z = 1.96): number {
    if (!Number.isInteger(wins) || !Number.isInteger(total) || total <= 0 || wins < 0 || wins > total) return 0;
    const p = wins / total;
    const z2 = z * z;
    return (p + z2 / (2 * total) - z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / (1 + z2 / total);
}

export type DigitProbabilityCandidate = {
    barrier: string;
    estimatedProbability: number;
    lowerConfidenceBound: number;
    trainingProbability: number;
    recentProbability: number;
    stability: number;
    samples: number;
};

export type DigitScanResult = {
    contractType: string;
    candidates: DigitProbabilityCandidate[];
    best: DigitProbabilityCandidate | null;
    reason: string;
    trainingSamples: number;
    testSamples: number;
    recentSamples: number;
    horizon: number;
};

/**
 * Ranks digit barriers using chronological, horizon-aware train/test outcomes.
 * For a duration of N ticks, each entry observation is evaluated against the
 * digit N ticks later (the expiry outcome), not the entry tick itself.
 * This is a descriptive historical scanner, never a guaranteed prediction.
 */
export function analyzeDigitCandidates(
    ticks: SmartTraderTick[],
    contractType: string,
    duration = 1,
): DigitScanResult {
    const empty = (reason: string): DigitScanResult => ({
        contractType, candidates: [], best: null, reason,
        trainingSamples: 0, testSamples: 0, recentSamples: 0, horizon: duration,
    });
    const supported = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']);
    if (!supported.has(contractType)) {
        return empty('Choose DIGITOVER, DIGITUNDER, DIGITMATCH or DIGITDIFF to scan digit barriers.');
    }
    if (!Number.isInteger(duration) || duration < 1) {
        return empty('Choose a valid whole-number tick duration before scanning.');
    }
    if (ticks.length < 200) {
        return empty('At least 200 tick observations are required before the scanner can rank digit barriers.');
    }

    const split = Math.floor(ticks.length * 0.7);
    const training = Array.from({ length: Math.max(0, split - duration) }, (_, i) => ticks[i + duration]);
    const test = Array.from({ length: Math.max(0, ticks.length - split - duration) }, (_, i) => ticks[split + i + duration]);
    if (training.length < 40 || test.length < 40) {
        return empty('Not enough expiry-aligned outcomes for this duration. Collect more ticks or use a shorter tick duration.');
    }
    const recentSamples = Math.min(50, test.length);
    const recent = test.slice(-recentSamples);
    const barriers = contractType === 'DIGITOVER' ? Array.from({ length: 9 }, (_, i) => i)
        : contractType === 'DIGITUNDER' ? Array.from({ length: 9 }, (_, i) => i + 1)
        : Array.from({ length: 10 }, (_, i) => i);
    const isWin = (digit: number, barrier: number) => contractType === 'DIGITOVER' ? digit > barrier
        : contractType === 'DIGITUNDER' ? digit < barrier
        : contractType === 'DIGITMATCH' ? digit === barrier
        : digit !== barrier;
    const probability = (sample: SmartTraderTick[], barrier: number) =>
        sample.reduce((wins, tick) => wins + (isWin(tick.digit, barrier) ? 1 : 0), 0) / sample.length;

    const candidates = barriers.map(barrier => {
        const wins = test.reduce((count, tick) => count + (isWin(tick.digit, barrier) ? 1 : 0), 0);
        const trainingProbability = probability(training, barrier);
        const recentProbability = probability(recent, barrier);
        return {
            barrier: String(barrier),
            estimatedProbability: wins / test.length,
            lowerConfidenceBound: wilsonLowerBound(wins, test.length),
            trainingProbability,
            recentProbability,
            stability: Math.max(0, 1 - Math.abs(recentProbability - trainingProbability)),
            samples: test.length,
        };
    }).sort((a, b) => b.lowerConfidenceBound - a.lowerConfidenceBound
        || b.stability - a.stability
        || b.estimatedProbability - a.estimatedProbability);

    return {
        contractType,
        candidates,
        best: candidates[0] ?? null,
        trainingSamples: training.length,
        testSamples: test.length,
        recentSamples,
        horizon: duration,
        reason: 'Ranked using expiry-aligned historical outcomes: 70% chronological training window, 30% out-of-sample test window, and a recent stability check. This is historical evidence, not a prediction or guarantee; verify the live Deriv payout before trading.',
    };
}

/**
 * Conservative, empirical signal gate. Only contract families with a
 * well-defined historical outcome in this local sample model are executable.
 * Unknown/complex contracts remain selectable but are explicitly NO_TRADE
 * until a dedicated, validated analyzer is available.
 */
export function analyzeSmartTrader(
    ticks: SmartTraderTick[],
    options: SmartTraderOptions,
    payout: number,
): SmartTraderSignal {
    const base = {
        contractType: options.contractType,
        samples: ticks.length,
        estimatedProbability: null as number | null,
        lowerConfidenceBound: null as number | null,
        breakEvenProbability: null as number | null,
        expectedNet: null as number | null,
    };
    if (ticks.length < 200) return { ...base, decision: 'NO_TRADE', reason: 'Insufficient market history: at least 200 observations are required.' };
    if (!Number.isFinite(payout) || payout <= options.stake) return { ...base, decision: 'NO_TRADE', reason: 'The live proposal does not show a positive payout above the stake.' };
    if (options.durationUnit !== 't') return { ...base, decision: 'NO_TRADE', reason: 'This analyzer is validated for tick-duration contracts only.' };

    let wins = 0;
    let total = 0;
    const testStart = Math.floor(ticks.length * 0.7);
    const test = ticks.slice(testStart);
    const horizon = options.durationUnit === 't' ? options.duration : 1;

    if (DIGIT_TYPES.has(options.contractType) || EVEN_ODD_TYPES.has(options.contractType)) {
        if (options.contractType === 'DIGITOVER' && !/^[0-9]$/.test(options.barrier ?? '')) return { ...base, decision: 'NO_TRADE', reason: 'Select a digit barrier before analysis.' };
        if (options.contractType === 'DIGITUNDER' && !/^[0-9]$/.test(options.barrier ?? '')) return { ...base, decision: 'NO_TRADE', reason: 'Select a digit barrier before analysis.' };
        for (let i = 0; i + horizon < test.length; i++) {
            const digit = test[i + horizon].digit;
            const barrier = Number(options.barrier);
            const won = options.contractType === 'DIGITOVER' ? digit > barrier
                : options.contractType === 'DIGITUNDER' ? digit < barrier
                : options.contractType === 'DIGITMATCH' ? digit === barrier
                : options.contractType === 'DIGITDIFF' ? digit !== barrier
                : options.contractType === 'DIGITEVEN' ? digit % 2 === 0
                : digit % 2 === 1;
            if (won) wins++;
            total++;
        }
    } else if (UP_TYPES.has(options.contractType) || DOWN_TYPES.has(options.contractType)) {
        for (let i = testStart; i + horizon < ticks.length; i++) {
            const change = ticks[i + horizon].quote - ticks[i].quote;
            const barrier = options.contractType === 'HIGHER' || options.contractType === 'LOWER' ? Number(options.barrier) : 0;
            const won = UP_TYPES.has(options.contractType) ? change > barrier : change < -barrier;
            if (won) wins++;
            total++;
        }
    } else {
        return { ...base, decision: 'NO_TRADE', reason: 'This contract is available from Deriv, but it needs a dedicated outcome model and parameter validation before Smart Trader can execute it.' };
    }

    if (total < 40) return { ...base, decision: 'NO_TRADE', reason: 'Too few out-of-sample observations for a reliable estimate.' };
    const probability = wins / total;
    const lower = wilsonLowerBound(wins, total);
    const breakEven = options.stake / payout;
    const expectedNet = lower * payout - options.stake;
    const qualified = lower > breakEven + 0.02 && expectedNet > 0;
    return {
        ...base,
        decision: qualified ? 'TRADE' : 'NO_TRADE',
        estimatedProbability: probability,
        lowerConfidenceBound: lower,
        breakEvenProbability: breakEven,
        expectedNet,
        reason: qualified
            ? 'Out-of-sample lower confidence bound clears the proposal break-even threshold and expected net is positive.'
            : 'The conservative out-of-sample probability does not clear the proposal break-even threshold. Stand aside.',
    };
}

export function validateSmartTraderProposal(
    proposal: Record<string, unknown>,
    options: SmartTraderOptions,
    nowEpoch = Math.floor(Date.now() / 1000),
): { valid: boolean; reason: string } {
    if (!proposal.id || proposal.contract_type !== options.contractType) return { valid: false, reason: 'Proposal contract type does not match the manually selected contract.' };
    if (proposal.underlying_symbol !== options.symbol) return { valid: false, reason: 'Proposal market does not match the selected market.' };
    if (Math.abs(Number(proposal.ask_price) - options.stake) > 0.000001) return { valid: false, reason: 'Proposal stake does not match the fixed configured stake.' };
    if (!Number.isFinite(Number(proposal.payout)) || Number(proposal.payout) <= options.stake) return { valid: false, reason: 'Proposal payout is invalid or not above the stake.' };
    const spotTime = Number(proposal.spot_time);
    const validTo = proposal.valid_to === undefined || proposal.valid_to === null ? null : Number(proposal.valid_to);
    if (!Number.isFinite(spotTime) || spotTime > nowEpoch + 2 || nowEpoch - spotTime > 5) return { valid: false, reason: 'Proposal market timestamp is stale.' };
    // Some current proposal response variants omit valid_to. A fresh spot_time
    // plus a streaming proposal ID is the authoritative freshness check there.
    // If Deriv supplies valid_to, still reject it once that expiry has passed.
    if (validTo !== null && Number.isFinite(validTo) && validTo <= nowEpoch) return { valid: false, reason: 'Proposal has expired.' };
    return { valid: true, reason: 'Fresh streaming proposal validated.' };
}


/** True only when a positive fixed-currency session target has been reached. */
export function hasReachedProfitTarget(sessionProfit: number, targetAmount: number): boolean {
    return Number.isFinite(sessionProfit) && Number.isFinite(targetAmount) &&
        targetAmount > 0 && sessionProfit >= targetAmount;
}
