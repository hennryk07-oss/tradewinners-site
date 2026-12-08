import { isAllowedDigit, type FlashBotAllowedDigit } from './allowed-digit-policy';

export type FlashBotTradeOutcome = {
    contractId: string;
    signalId: string;
    digit: number;
    profit: number;
    settledAt: number;
    entryTickEpoch: number;
    result: 'WIN' | 'LOSS';
};

export type FlashBotSessionState = {
    status: 'IDLE' | 'RUNNING' | 'STOPPED' | 'COMPLETED';
    sessionId: string | null;
    tradeLimit: number;
    completedTrades: number;
    wins: number;
    losses: number;
    realizedProfit: number;
    lastEntryTickEpoch: number | null;
    lastSettlementEpoch: number | null;
    lastSignalId: string | null;
    settledContractIds: string[];
    history: FlashBotTradeOutcome[];
};

export const createFlashBotSessionState = (): FlashBotSessionState => ({
    status: 'IDLE', sessionId: null, tradeLimit: 5, completedTrades: 0,
    wins: 0, losses: 0, realizedProfit: 0, lastEntryTickEpoch: null,
    lastSettlementEpoch: null, lastSignalId: null, settledContractIds: [], history: [],
});

/** Start always creates a clean session; prior settled results remain in history. */
export function startFlashBotSession(
    previous: FlashBotSessionState,
    tradeLimit: number,
    sessionId: string,
): FlashBotSessionState {
    if (!Number.isInteger(tradeLimit) || tradeLimit < 1 || tradeLimit > 5) {
        throw new Error('Flash Bot session limit must be between 1 and 5 completed trades.');
    }
    if (!sessionId.trim() || sessionId === previous.sessionId) {
        throw new Error('A new, unique session ID is required when Start is pressed.');
    }
    return {
        ...createFlashBotSessionState(),
        status: 'RUNNING',
        sessionId,
        tradeLimit,
        history: [...previous.history],
    };
}

/** Final authorization gate: Digit Match only, 2–9 only, fresh tick/signal only. */
export function authorizeFlashBotMatchEntry(
    state: FlashBotSessionState,
    input: { contractType: string; digit: unknown; signalId: string; tickEpoch: number; hasOpenContract: boolean },
): { allowed: boolean; reason: string; digit?: FlashBotAllowedDigit } {
    if (state.status !== 'RUNNING') return { allowed: false, reason: 'Session is not running.' };
    if (state.completedTrades >= state.tradeLimit) return { allowed: false, reason: 'Session trade limit has been reached.' };
    if (input.contractType !== 'DIGITMATCH') return { allowed: false, reason: 'Flash Bot accepts Digit Match contracts only.' };
    if (!isAllowedDigit(input.digit)) return { allowed: false, reason: 'Blocked: only target digits 2 through 9 are permitted.' };
    if (input.hasOpenContract) return { allowed: false, reason: 'An existing contract is still open.' };
    if (!input.signalId.trim() || input.signalId === state.lastSignalId) return { allowed: false, reason: 'A new independent signal is required; duplicate signals are blocked.' };
    if (!Number.isFinite(input.tickEpoch) ||
        (state.lastEntryTickEpoch !== null && input.tickEpoch <= state.lastEntryTickEpoch) ||
        (state.lastSettlementEpoch !== null && input.tickEpoch <= state.lastSettlementEpoch)) {
        return { allowed: false, reason: 'Wait for a genuinely new tick after the previous contract settles; consecutive execution is blocked.' };
    }
    return { allowed: true, reason: 'Fresh Digit Match signal passed the session gate.', digit: input.digit };
}

/** Apply a genuine settlement once. Session auto-stops at its configured 1–5 limit. */
export function settleFlashBotTrade(
    state: FlashBotSessionState,
    outcome: FlashBotTradeOutcome,
): FlashBotSessionState {
    if (state.status !== 'RUNNING') throw new Error('Cannot settle a trade into a session that is not running.');
    if (state.settledContractIds.includes(outcome.contractId)) return state;
    if (!isAllowedDigit(outcome.digit)) throw new Error('Settlement target violates the allowed digit policy.');
    if (!Number.isFinite(outcome.profit) || !Number.isFinite(outcome.settledAt) || !Number.isFinite(outcome.entryTickEpoch)) {
        throw new Error('Settlement values must be finite.');
    }
    if (state.completedTrades >= state.tradeLimit) return state;
    const completedTrades = state.completedTrades + 1;
    return {
        ...state,
        status: completedTrades >= state.tradeLimit ? 'COMPLETED' : 'RUNNING',
        completedTrades,
        wins: state.wins + (outcome.result === 'WIN' ? 1 : 0),
        losses: state.losses + (outcome.result === 'LOSS' ? 1 : 0),
        realizedProfit: Number((state.realizedProfit + outcome.profit).toFixed(2)),
        lastEntryTickEpoch: outcome.entryTickEpoch,
        lastSettlementEpoch: outcome.settledAt,
        lastSignalId: outcome.signalId,
        settledContractIds: [...state.settledContractIds, outcome.contractId],
        history: [...state.history, outcome],
    };
}

/** Stop blocks new entries; callers must continue monitoring an already-open contract. */
export function stopFlashBotSession(state: FlashBotSessionState): FlashBotSessionState {
    if (state.status !== 'RUNNING') return state;
    return { ...state, status: 'STOPPED' };
}
