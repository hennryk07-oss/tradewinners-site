import { STRATEGY_REGISTRY, StrategyAdapterRegistry } from './strategy-registry';

describe('SEVEN 7 strategy adapter registry', () => {
    it('lists all fifteen registered strategies with bounded default risk', () => {
        expect(Object.keys(STRATEGY_REGISTRY)).toHaveLength(15);
        expect(Object.keys(STRATEGY_REGISTRY)).toEqual(expect.arrayContaining(['differs9', 'over2-under7', 'over5-under5', 'over3-under8', 'even-under7', 'odd-over1']));
        expect(STRATEGY_REGISTRY['rise-fall']).toMatchObject({ name: 'Quantum AI Volatility Bot', contractTypes: ['CALL', 'PUT'], defaultDurationTicks: 5, minimumStake: 0.35, status: 'available', maxOpenContracts: 1 });
        expect(STRATEGY_REGISTRY.parity).toMatchObject({
            name: 'Hybrid AI Even / Odd Sniper',
            contractTypes: ['DIGITEVEN', 'DIGITODD'],
            defaultDurationTicks: 1,
            minimumStake: 0.35,
            status: 'available',
            maxOpenContracts: 1,
        });
        expect(STRATEGY_REGISTRY['over2-under7']).toMatchObject({
            contractTypes: ['DIGITOVER', 'DIGITUNDER'],
            defaultDurationTicks: 2,
        });
        Object.entries(STRATEGY_REGISTRY).forEach(([id, strategy]) => {
            expect(strategy.maxOpenContracts).toBe(id === 'over2' ? 2 : 1);
            if (id === 'over2') {
                expect(strategy.maxConsecutiveLosses).toBeUndefined();
                expect(strategy.maxDailyLoss).toBeUndefined();
            } else if (id === 'differs9') {
                expect(strategy.maxConsecutiveLosses).toBe(2);
                expect(strategy.maxDailyLoss).toBe(20);
            } else {
                expect(strategy.maxConsecutiveLosses).toBe(3);
                expect(strategy.maxDailyLoss).toBe(5);
            }
        });
    });

    it('does not allow strategies without a tested adapter to submit proposals', () => {
        const registry = new StrategyAdapterRegistry();
        expect(registry.isExecutable('parity')).toBe(false);
        expect(() => registry.buildProposal('parity', {
            symbol: 'R_100', contractType: 'DIGITEVEN', stake: 0.35, currency: 'USD', durationTicks: 1,
        })).toThrow(/not enabled/);
    });

    it('rejects unsupported contract types and invalid stakes', () => {
        const registry = new StrategyAdapterRegistry();
        registry.register({
            strategyId: 'parity',
            supportedContractTypes: ['DIGITEVEN'],
            buildProposal: input => ({ proposal: 1, ...input }),
        });
        expect(() => registry.buildProposal('parity', {
            symbol: 'R_100', contractType: 'DIGITODD', stake: 0.35, currency: 'USD', durationTicks: 1,
        })).toThrow(/not supported/);
        expect(() => registry.buildProposal('parity', {
            symbol: 'R_100', contractType: 'DIGITEVEN', stake: 0.001, currency: 'USD', durationTicks: 1,
        })).toThrow(/minimum/);
    });

    it('only registers contract types assigned to the strategy', () => {
        const registry = new StrategyAdapterRegistry();
        expect(() => registry.register({
            strategyId: 'parity',
            supportedContractTypes: ['CALL'],
            buildProposal: () => ({}),
        })).toThrow(/not allowed/);
    });
});
