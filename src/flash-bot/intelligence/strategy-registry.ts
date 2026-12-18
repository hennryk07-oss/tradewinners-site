export type StrategyId = 'flash-combo' | 'over2' | 'parity' | 'differs9' | 'rise-fall' | 'asian' | 'in-out' | 'over2-under7' | 'over5-under5' | 'over3-under8' | 'even-under7' | 'odd-over1' | 'diffx' | 'apex' | 'lite';
export type StrategyStatus = 'available' | 'integration-required';

export type StrategyDefinition = {
    id: StrategyId;
    name: string;
    contractTypes: readonly string[];
    status: StrategyStatus;
    defaultDurationTicks: number;
    minimumStake: number;
    maxConsecutiveLosses?: number;
    maxDailyLoss?: number;
    maxOpenContracts: number;
};

/**
 * One source of truth for strategy metadata and conservative default risk limits.
 * A strategy is not executable merely because its contract type is listed here:
 * it must also have a registered, tested execution adapter.
 */
export const STRATEGY_REGISTRY: Readonly<Record<StrategyId, StrategyDefinition>> = {
    'flash-combo': {
        id: 'flash-combo', name: 'Flash AI Multi-Contract',
        contractTypes: ['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'], status: 'available',
        defaultDurationTicks: 1, minimumStake: 0.01, maxConsecutiveLosses: 3, maxDailyLoss: 5, maxOpenContracts: 1,
    },
    over2: {
        id: 'over2',
        name: 'Flash AI Over / Under',
        contractTypes: ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'],
        status: 'available',
        defaultDurationTicks: 1,
        minimumStake: 0.01,
        maxOpenContracts: 2,
    },
    parity: {
        id: 'parity',
        name: 'Hybrid AI Even / Odd Sniper',
        contractTypes: ['DIGITEVEN', 'DIGITODD'],
        status: 'available',
        defaultDurationTicks: 1,
        minimumStake: 0.35,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    differs9: {
        id: 'differs9',
        name: 'Diamond Differs 9',
        contractTypes: ['DIGITDIFF'],
        status: 'available',
        defaultDurationTicks: 1,
        minimumStake: 0.01,
        maxConsecutiveLosses: 2,
        maxDailyLoss: 20,
        maxOpenContracts: 1,
    },
    'rise-fall': {
        id: 'rise-fall',
        name: 'Quantum AI Volatility Bot',
        contractTypes: ['CALL', 'PUT'],
        status: 'available',
        defaultDurationTicks: 5,
        minimumStake: 0.35,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    asian: {
        id: 'asian',
        name: 'Asian Up / Asian Down',
        contractTypes: ['ASIANU', 'ASIAND'],
        status: 'integration-required',
        defaultDurationTicks: 5,
        minimumStake: 0.01,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    'in-out': {
        id: 'in-out',
        name: 'In / Out',
        contractTypes: ['EXPIRYRANGE', 'EXPIRYMISS'],
        status: 'integration-required',
        defaultDurationTicks: 5,
        minimumStake: 0.01,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    'over2-under7': {
        id: 'over2-under7',
        name: 'Hybrid AI legacy Over 1 / Under 7 compatibility',
        contractTypes: ['DIGITOVER', 'DIGITUNDER'],
        status: 'integration-required',
        defaultDurationTicks: 2,
        minimumStake: 0.35,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    'over5-under5': {
        id: 'over5-under5',
        name: 'Over 5 / Under 5 Automated Pro',
        contractTypes: ["DIGITOVER","DIGITUNDER"],
        status: 'integration-required',
        defaultDurationTicks: 1,
        minimumStake: 0.01,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    'over3-under8': {
        id: 'over3-under8',
        name: 'Over 3 / Under 8 Automated Scalper',
        contractTypes: ["DIGITOVER","DIGITUNDER"],
        status: 'integration-required',
        defaultDurationTicks: 1,
        minimumStake: 0.01,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    'even-under7': {
        id: 'even-under7',
        name: 'Even / Under 7 AI',
        contractTypes: ["DIGITEVEN","DIGITUNDER"],
        status: 'integration-required',
        defaultDurationTicks: 1,
        minimumStake: 0.01,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    'odd-over1': {
        id: 'odd-over1',
        name: 'Odd / Over 1 AI',
        contractTypes: ["DIGITODD","DIGITOVER"],
        status: 'integration-required',
        defaultDurationTicks: 1,
        minimumStake: 0.01,
        maxConsecutiveLosses: 3,
        maxDailyLoss: 5,
        maxOpenContracts: 1,
    },
    diffx: { id: 'diffx', name: 'Diffx Bot', contractTypes: ['DIGITDIFF'], status: 'available', defaultDurationTicks: 1, minimumStake: 0.35, maxConsecutiveLosses: 3, maxDailyLoss: 5, maxOpenContracts: 1 },
    apex: { id: 'apex', name: 'Apex Bot', contractTypes: ['DIGITOVER'], status: 'available', defaultDurationTicks: 1, minimumStake: 0.35, maxConsecutiveLosses: 3, maxDailyLoss: 5, maxOpenContracts: 1 },
    lite: { id: 'lite', name: 'Lite Bot', contractTypes: ['DIGITUNDER'], status: 'available', defaultDurationTicks: 1, minimumStake: 0.35, maxConsecutiveLosses: 3, maxDailyLoss: 5, maxOpenContracts: 1 },
};

export type StrategyAdapter = {
    strategyId: StrategyId;
    supportedContractTypes: readonly string[];
    buildProposal: (input: {
        symbol: string;
        contractType: string;
        stake: number;
        currency: string;
        durationTicks: number;
        barrier?: string | number;
        barrier2?: string | number;
    }) => Record<string, unknown>;
};

export class StrategyAdapterRegistry {
    private readonly adapters = new Map<StrategyId, StrategyAdapter>();

    register(adapter: StrategyAdapter): void {
        const definition = STRATEGY_REGISTRY[adapter.strategyId];
        if (!definition) throw new Error('Unknown strategy.');
        if (!adapter.supportedContractTypes.length ||
            adapter.supportedContractTypes.some(type => !definition.contractTypes.includes(type))) {
            throw new Error('Adapter declares a contract type that is not allowed for this strategy.');
        }
        this.adapters.set(adapter.strategyId, adapter);
    }

    isExecutable(strategyId: StrategyId): boolean {
        return this.adapters.has(strategyId);
    }

    buildProposal(strategyId: StrategyId, input: Parameters<StrategyAdapter['buildProposal']>[0]): Record<string, unknown> {
        const adapter = this.adapters.get(strategyId);
        if (!adapter) throw new Error(`Strategy "${strategyId}" is not enabled: its contract-specific adapter has not passed integration and demo tests.`);
        if (!adapter.supportedContractTypes.includes(input.contractType)) {
            throw new Error('Requested contract type is not supported by the registered strategy adapter.');
        }
        if (!Number.isFinite(input.stake) || input.stake < STRATEGY_REGISTRY[strategyId].minimumStake) {
            throw new Error('Stake is below the configured minimum or is invalid.');
        }
        if (!Number.isInteger(input.durationTicks) || input.durationTicks < 1) {
            throw new Error('Duration must be a positive whole number of ticks.');
        }
        return adapter.buildProposal(input);
    }
}

export const strategyAdapters = new StrategyAdapterRegistry();
