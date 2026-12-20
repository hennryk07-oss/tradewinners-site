/**
 * Smart Trader and Lite Bot's narrow Deriv contract adapter.
 *
 * Strategy discovery, digit selection, repetition analysis, statistical
 * validation and timing live in the independently layered Smart Trader
 * background modules. This file contains only proposal serialization and
 * broker-response integrity checks required by the preserved execution path.
 */
export type SmartTraderExecutionIdentity = {
    accountType: 'demo' | 'real';
    accountId: string;
    symbol: string;
    epoch: number;
    digit: number;
    quote: number;
    contractType: string;
    barrier?: string | number;
    duration: number;
    durationUnit: string;
};

/**
 * Deterministic keys make a retry/reconnect for the same frozen tick resolve
 * to the same broker intent instead of creating a fresh idempotency identity.
 */
export function buildSmartTraderExecutionKeys(input: SmartTraderExecutionIdentity): {
    signalId: string;
    idempotencyKey: string;
} {
    const primaryOver = input.contractType === 'DIGITOVER' &&
        (String(input.barrier) === '2' ? input.digit === 3 : String(input.barrier) === '3' && input.digit >= 3 && input.digit <= 9);
    const recoveryUnder = input.contractType === 'DIGITUNDER' &&
        String(input.barrier) === '7' && input.digit === 8;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(input.accountId) ||
        !/^[A-Z0-9_]{2,30}$/.test(input.symbol) ||
        !Number.isSafeInteger(input.epoch) || input.epoch <= 0 ||
        !Number.isInteger(input.digit) || !Number.isFinite(input.quote) || input.quote <= 0 ||
        !(primaryOver || recoveryUnder) || input.duration !== 1 || input.durationUnit !== 't' ||
        (input.accountType !== 'demo' && input.accountType !== 'real')) {
        throw new Error('Execution identity requires digit 3 for Over 2, a 3–9 candidate for Over 3, or digit 8 for Under 7, with a one-tick contract.');
    }
    const barrier = String(input.barrier);
    const quoteKey = input.quote.toString().replace(/[^A-Za-z0-9_-]/g, '_');
    const identity = [
        input.accountType, input.accountId, input.symbol, input.epoch,
        input.digit, quoteKey, input.contractType, barrier, input.duration, input.durationUnit,
    ].join('_');
    const signalId = 'st_signal_' + identity;
    const idempotencyKey = 'st_buy_' + identity;
    if (signalId.length > 128 || idempotencyKey.length > 128) {
        throw new Error('Smart Trader execution identity exceeds the allowed length.');
    }
    return { signalId, idempotencyKey };
}

export type SmartTraderTick = { quote: number; digit: number; epoch: number };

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
    entryDigit?: number;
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

export function buildSmartTraderProposal(options: SmartTraderOptions): Record<string, unknown> {
    if (!options.symbol || !options.currency || !options.contractType) throw new Error('Market, currency and contract type are required.');
    if (!DERIV_PROPOSAL_CONTRACT_TYPES.includes(options.contractType as typeof DERIV_PROPOSAL_CONTRACT_TYPES[number])) {
        throw new Error('This contract type is not in Deriv’s current proposal schema.');
    }
    if (!Number.isFinite(options.stake) || options.stake <= 0) throw new Error('Stake must be greater than zero.');
    if (!Number.isInteger(options.duration) || options.duration < 1) throw new Error('Duration must be a positive whole number.');

    const request: Record<string, unknown> = {
        proposal: 1, amount: options.stake, basis: 'stake',
        contract_type: options.contractType, currency: options.currency,
        duration: options.duration, duration_unit: options.durationUnit,
        underlying_symbol: options.symbol, subscribe: 1,
    };
    if (DIGIT_TYPES.has(options.contractType)) {
        if (!/^[0-9]$/.test(options.barrier ?? '')) throw new Error('This digit contract requires a prediction digit from 0 to 9.');
        request.barrier = options.barrier;
    }
    if (options.contractType === 'HIGHER' || options.contractType === 'LOWER') {
        if (!options.barrier || !Number.isFinite(Number(options.barrier))) throw new Error('This barrier contract requires a valid barrier.');
        request.barrier = options.barrier;
    }
    if (['EXPIRYRANGE', 'EXPIRYRANGEE', 'EXPIRYMISS', 'EXPIRYMISSE', 'RANGE'].includes(options.contractType)) {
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

export function validateSmartTraderProposal(
    proposal: Record<string, unknown>,
    options: SmartTraderOptions,
    nowEpoch = Math.floor(Date.now() / 1000),
): { valid: boolean; reason: string } {
    if (typeof proposal.id !== 'string' || proposal.id.trim().length === 0) return { valid: false, reason: 'Deriv proposal ID is missing.' };
    if (proposal.contract_type !== options.contractType) return { valid: false, reason: 'Proposal contract type does not match the configured contract.' };
    if (proposal.underlying_symbol !== options.symbol) return { valid: false, reason: 'Proposal market does not match the selected market.' };
    if (options.barrier !== undefined && options.barrier !== '' &&
        proposal.barrier !== undefined && String(proposal.barrier) !== String(options.barrier)) {
        return { valid: false, reason: 'Proposal barrier does not match the configured contract barrier.' };
    }
    if (proposal.duration !== undefined && Number(proposal.duration) !== options.duration) {
        return { valid: false, reason: 'Proposal duration does not match the configured duration.' };
    }
    if (proposal.duration_unit !== undefined && proposal.duration_unit !== options.durationUnit) {
        return { valid: false, reason: 'Proposal duration unit does not match the configured duration unit.' };
    }
    const askPrice = Number(proposal.ask_price);
    if (!Number.isFinite(askPrice) || askPrice <= 0 || !Number.isFinite(options.stake) ||
        options.stake <= 0 || Math.abs(askPrice - options.stake) > 0.000001) {
        return { valid: false, reason: 'Proposal stake is invalid or does not match the configured stake.' };
    }
    const payout = Number(proposal.payout);
    if (!Number.isFinite(payout) || payout <= askPrice) return { valid: false, reason: 'Proposal payout is invalid or not above the stake.' };
    const spotTime = Number(proposal.spot_time);
    const validTo = proposal.valid_to === undefined || proposal.valid_to === null ? null : Number(proposal.valid_to);
    if (!Number.isFinite(nowEpoch) || !Number.isFinite(spotTime) ||
        spotTime > nowEpoch + 2 || nowEpoch - spotTime > 5) {
        return { valid: false, reason: 'Proposal market timestamp is stale or invalid.' };
    }
    if (validTo !== null && (!Number.isFinite(validTo) || validTo <= nowEpoch)) {
        return { valid: false, reason: 'Proposal expiry is invalid or has passed.' };
    }
    return { valid: true, reason: 'Fresh streaming proposal validated.' };
}

/** True only when a positive fixed-currency session target has been reached. */
export function hasReachedProfitTarget(sessionProfit: number, targetAmount: number): boolean {
    return Number.isFinite(sessionProfit) && Number.isFinite(targetAmount) &&
        targetAmount > 0 && sessionProfit >= targetAmount;
}
