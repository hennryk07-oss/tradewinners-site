import { STRATEGY_REGISTRY, type StrategyId } from './strategy-registry';

export type ContractAvailability = {
    contractType: string;
    available: boolean;
    minDurationTicks: number | null;
    maxDurationTicks: number | null;
    reason: string;
};

function availableList(response: unknown): unknown[] {
    if (!response || typeof response !== 'object') return [];
    const root = response as Record<string, unknown>;
    const nested = root.contracts_for;
    if (nested && typeof nested === 'object') {
        const available = (nested as Record<string, unknown>).available;
        return Array.isArray(available) ? available : [];
    }
    return Array.isArray(root.available) ? root.available : [];
}

/** Deriv reports duration limits as strings such as "1t", "5t", or "1m". */
export function parseTickDuration(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(/^(\d+)\s*t$/i);
    if (!match) return null;
    const ticks = Number(match[1]);
    return Number.isSafeInteger(ticks) && ticks >= 1 ? ticks : null;
}

/**
 * Fail-closed contract availability gate. A contract is eligible only when
 * Deriv's contracts_for response explicitly lists it and provides tick-based
 * duration limits covering the requested duration.
 */
export function checkStrategyContractAvailability(
    response: unknown,
    strategyId: StrategyId,
    durationTicks: number,
): ContractAvailability[] {
    const definition = STRATEGY_REGISTRY[strategyId];
    const contracts = availableList(response);
    return definition.contractTypes.map(contractType => {
        const match = contracts.find(item => !!item && typeof item === 'object' &&
            (item as Record<string, unknown>).contract_type === contractType) as Record<string, unknown> | undefined;
        if (!match) {
            return { contractType, available: false, minDurationTicks: null, maxDurationTicks: null, reason: 'Deriv did not list this contract for the selected market.' };
        }
        const minDurationTicks = parseTickDuration(match.min_contract_duration);
        const maxDurationTicks = parseTickDuration(match.max_contract_duration);
        if (minDurationTicks === null || maxDurationTicks === null) {
            return { contractType, available: false, minDurationTicks, maxDurationTicks, reason: 'Deriv did not provide valid tick-based duration limits; skipping this contract.' };
        }
        if (!Number.isInteger(durationTicks) || durationTicks < minDurationTicks || durationTicks > maxDurationTicks) {
            return { contractType, available: false, minDurationTicks, maxDurationTicks, reason: 'Requested tick duration is outside Deriv’s published contract limits.' };
        }
        return { contractType, available: true, minDurationTicks, maxDurationTicks, reason: 'Contract and requested tick duration are confirmed by Deriv.' };
    });
}

export function isStrategyMarketEligible(
    response: unknown,
    strategyId: StrategyId,
    contractType: string,
    durationTicks: number,
): boolean {
    if (!STRATEGY_REGISTRY[strategyId].contractTypes.includes(contractType)) return false;
    return checkStrategyContractAvailability(response, strategyId, durationTicks)
        .some(item => item.contractType === contractType && item.available);
}
