import { StrategyAdapterRegistry, strategyAdapters, type StrategyAdapter, type StrategyId } from './strategy-registry';

export type DerivProposalInput = {
    symbol: string;
    contractType: string;
    stake: number;
    currency: string;
    durationTicks: number;
    barrier?: string | number;
    barrier2?: string | number;
};

function assertMarketAndCurrency(input: DerivProposalInput): void {
    if (!input.symbol || !/^[A-Z0-9_]+$/.test(input.symbol)) {
        throw new Error('A valid Deriv underlying symbol is required.');
    }
    if (!input.currency || !/^[A-Z]{3}$/.test(input.currency)) {
        throw new Error('A valid three-letter account currency is required.');
    }
}

function numericBarrier(value: string | number | undefined, label: string): number {
    if (value === undefined || value === '') throw new Error(label + ' is required for In / Out contracts.');
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error(label + ' must be a finite number.');
    return parsed;
}

/**
 * Builds new-API streaming proposal requests only. It deliberately does not
 * buy contracts: a caller must validate the returned proposal and pass its
 * streaming proposal ID through the authenticated buy flow.
 */
export function buildDerivProposal(input: DerivProposalInput): Record<string, unknown> {
    assertMarketAndCurrency(input);

    const request: Record<string, unknown> = {
        proposal: 1,
        amount: input.stake,
        basis: 'stake',
        contract_type: input.contractType,
        currency: input.currency,
        duration: input.durationTicks,
        duration_unit: 't',
        underlying_symbol: input.symbol,
        subscribe: 1,
    };

    if (input.contractType === 'DIGITOVER') request.barrier = '2';
    if (input.contractType === 'DIGITMATCH') {
        const digit = Number(input.barrier);
        if (!Number.isInteger(digit) || digit < 0 || digit > 9) throw new Error('Digit Matches requires a digit barrier from 0 through 9.');
        request.barrier = String(digit);
    }
    if (input.contractType === 'DIGITUNDER') request.barrier = '8';

    if (input.contractType === 'EXPIRYRANGE' || input.contractType === 'EXPIRYMISS') {
        const lower = numericBarrier(input.barrier, 'Lower barrier');
        const upper = numericBarrier(input.barrier2, 'Upper barrier');
        if (lower >= upper) throw new Error('In / Out barriers must be in ascending order.');
        request.barrier = String(input.barrier);
        request.barrier2 = String(input.barrier2);
    }

    return request;
}

const STRATEGY_ADAPTERS: StrategyAdapter[] = [
    {
        strategyId: 'flash-combo',
        supportedContractTypes: ['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'],
        buildProposal: buildDerivProposal,
    },
    {
        strategyId: 'over2',
        supportedContractTypes: ['DIGITMATCH'],
        buildProposal: buildDerivProposal,
    },
    {
        strategyId: 'parity',
        supportedContractTypes: ['DIGITEVEN', 'DIGITODD'],
        buildProposal: buildDerivProposal,
    },
    {
        strategyId: 'rise-fall',
        supportedContractTypes: ['CALL', 'PUT'],
        buildProposal: buildDerivProposal,
    },
    {
        strategyId: 'asian',
        supportedContractTypes: ['ASIANU', 'ASIAND'],
        buildProposal: buildDerivProposal,
    },
    {
        strategyId: 'in-out',
        supportedContractTypes: ['EXPIRYRANGE', 'EXPIRYMISS'],
        buildProposal: buildDerivProposal,
    },
];

export function registerDerivStrategyAdapters(
    registry: StrategyAdapterRegistry = strategyAdapters,
): void {
    STRATEGY_ADAPTERS.forEach(adapter => registry.register(adapter));
}

export function createDerivStrategyAdapter(strategyId: StrategyId): StrategyAdapter {
    const adapter = STRATEGY_ADAPTERS.find(item => item.strategyId === strategyId);
    if (!adapter) throw new Error('No Deriv proposal adapter exists for this strategy.');
    return adapter;
}
