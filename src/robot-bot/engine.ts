/**
 * Independent SEVEN 7 Robot Bot strategy.
 * A fresh last digit 9 requests only a one-tick DIGITUNDER barrier 8 proposal.
 * A signal never authorizes a buy by itself: the caller must validate the fresh
 * Deriv proposal, stake, account risk limits, and duplicate/open-contract state.
 */
export const ROBOT_BOT_STRATEGY = {
    id: 'robot-under-8',
    triggerDigit: 9,
    contractType: 'DIGITUNDER',
    barrier: '8',
    duration: 1,
    durationUnit: 't',
} as const;

export type RobotBotTick = {
    digit: number;
    epoch: number;
    quote?: number;
};

export type RobotBotProposal = {
    id: string;
    askPrice: number;
    payout: number;
    receivedAt: number;
};

export type RobotBotGateInput = {
    tick: RobotBotTick;
    now: number;
    stake: number;
    proposal?: RobotBotProposal | null;
    maxQuoteAgeMs?: number;
    alreadyBuying?: boolean;
    hasOpenContract?: boolean;
};

export type RobotBotGateResult =
    | { action: 'IGNORE'; reason: string }
    | { action: 'REQUEST_PROPOSAL'; contractType: 'DIGITUNDER'; barrier: '8'; duration: 1; durationUnit: 't'; signalEpoch: number }
    | { action: 'BUY'; proposalId: string; stake: number; contractType: 'DIGITUNDER'; barrier: '8'; duration: 1; durationUnit: 't'; signalEpoch: number };

/** Validate the trigger and (when supplied) the quote before authorizing execution. */
export function evaluateRobotBotEntry(input: RobotBotGateInput): RobotBotGateResult {
    const { tick, now, stake, proposal } = input;
    if (!Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 || !Number.isFinite(tick.epoch)) {
        return { action: 'IGNORE', reason: 'Invalid live tick.' };
    }
    if (tick.digit !== ROBOT_BOT_STRATEGY.triggerDigit) {
        return { action: 'IGNORE', reason: 'Waiting for exact trigger digit 9.' };
    }
    if (!Number.isFinite(now) || now < tick.epoch * 1000 || now - tick.epoch * 1000 > 5000) {
        return { action: 'IGNORE', reason: 'Trigger tick is stale.' };
    }
    if (!Number.isFinite(stake) || stake <= 0) {
        return { action: 'IGNORE', reason: 'Stake must be greater than zero.' };
    }
    if (input.alreadyBuying || input.hasOpenContract) {
        return { action: 'IGNORE', reason: 'An execution or contract is already active.' };
    }
    if (!proposal) {
        return {
            action: 'REQUEST_PROPOSAL',
            contractType: ROBOT_BOT_STRATEGY.contractType,
            barrier: ROBOT_BOT_STRATEGY.barrier,
            duration: ROBOT_BOT_STRATEGY.duration,
            durationUnit: ROBOT_BOT_STRATEGY.durationUnit,
            signalEpoch: tick.epoch,
        };
    }
    const maxQuoteAgeMs = input.maxQuoteAgeMs ?? 5000;
    if (!proposal.id || !Number.isFinite(proposal.receivedAt) || proposal.receivedAt > now || now - proposal.receivedAt > maxQuoteAgeMs) {
        return { action: 'IGNORE', reason: 'Deriv proposal is missing or stale.' };
    }
    if (!Number.isFinite(proposal.askPrice) || proposal.askPrice <= 0 || proposal.askPrice > stake ||
        !Number.isFinite(proposal.payout) || proposal.payout <= proposal.askPrice) {
        return { action: 'IGNORE', reason: 'Deriv proposal failed stake or payout validation.' };
    }
    return {
        action: 'BUY',
        proposalId: proposal.id,
        stake,
        contractType: ROBOT_BOT_STRATEGY.contractType,
        barrier: ROBOT_BOT_STRATEGY.barrier,
        duration: ROBOT_BOT_STRATEGY.duration,
        durationUnit: ROBOT_BOT_STRATEGY.durationUnit,
        signalEpoch: tick.epoch,
    };
}
