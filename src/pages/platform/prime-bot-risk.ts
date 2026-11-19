export type PrimeBotRiskState = {
    day: string;
    dailyNet: number;
    consecutiveLosses: number;
    halted: boolean;
};

export type PrimeBotRiskLimits = {
    maxDailyLoss: number;
    maxConsecutiveLosses: number;
};

export const DEFAULT_PRIME_BOT_RISK_LIMITS: PrimeBotRiskLimits = {
    maxDailyLoss: 5,
    maxConsecutiveLosses: 3,
};

const emptyState = (day: string): PrimeBotRiskState => ({
    day, dailyNet: 0, consecutiveLosses: 0, halted: false,
});
const haltedState = (day: string): PrimeBotRiskState => ({ ...emptyState(day), halted: true });

export function primeBotRiskKey(accountId: string): string {
    return `seven7:prime-risk:${encodeURIComponent(accountId)}`;
}

export function loadPrimeBotRisk(
    storage: Pick<Storage, 'getItem' | 'setItem'>,
    accountId: string,
    day = new Date().toISOString().slice(0, 10),
): PrimeBotRiskState {
    const key = primeBotRiskKey(accountId);
    try {
        const raw = storage.getItem(key);
        if (!raw) return emptyState(day);
        const parsed = JSON.parse(raw) as Partial<PrimeBotRiskState>;
        if (parsed.day !== day) return emptyState(day);
        if (!Number.isFinite(parsed.dailyNet) || !Number.isInteger(parsed.consecutiveLosses) || (parsed.consecutiveLosses ?? -1) < 0) return haltedState(day);
        return { day, dailyNet: Number(parsed.dailyNet), consecutiveLosses: Number(parsed.consecutiveLosses), halted: parsed.halted === true };
    } catch {
        return haltedState(day);
    }
}

export function recordPrimeBotSettlement(
    state: PrimeBotRiskState,
    profit: number,
    day = new Date().toISOString().slice(0, 10),
): PrimeBotRiskState {
    const current = state.day === day ? state : emptyState(day);
    if (!Number.isFinite(profit)) return { ...current, halted: true };
    return {
        day,
        dailyNet: Number((current.dailyNet + profit).toFixed(2)),
        consecutiveLosses: profit < 0 ? current.consecutiveLosses + 1 : profit > 0 ? 0 : current.consecutiveLosses,
        halted: current.halted,
    };
}

export function canPrimeBotTrade(
    state: PrimeBotRiskState,
    stake: number,
    limits: PrimeBotRiskLimits = DEFAULT_PRIME_BOT_RISK_LIMITS,
): { allowed: boolean; reason: string } {
    if (state.halted) return { allowed: false, reason: 'Risk state is halted. Stop and review the account before restarting.' };
    if (!Number.isFinite(stake) || stake <= 0) return { allowed: false, reason: 'Stake must be positive.' };
    if (state.consecutiveLosses >= limits.maxConsecutiveLosses) return { allowed: false, reason: `Paused after ${limits.maxConsecutiveLosses} consecutive losses. Review before restarting.` };
    if (state.dailyNet <= -Math.abs(limits.maxDailyLoss)) return { allowed: false, reason: 'Daily loss limit reached. Trading is paused until the next UTC day.' };
    return { allowed: true, reason: 'Risk limits clear.' };
}

export function persistPrimeBotRisk(
    storage: Pick<Storage, 'setItem'>,
    accountId: string,
    state: PrimeBotRiskState,
): boolean {
    try {
        storage.setItem(primeBotRiskKey(accountId), JSON.stringify(state));
        return true;
    } catch {
        return false;
    }
}
