import { buildDerivProposal, registerDerivStrategyAdapters } from './deriv-strategy-adapters';
import { StrategyAdapterRegistry } from './strategy-registry';

describe('SEVEN 7 Deriv streaming proposal adapters', () => {
    it('builds new-API streaming proposals for parity contracts', () => {
        expect(buildDerivProposal({
            symbol: 'R_100', contractType: 'DIGITEVEN', stake: 0.35, currency: 'USD', durationTicks: 1,
        })).toEqual({
            proposal: 1, amount: 0.35, basis: 'stake', contract_type: 'DIGITEVEN',
            currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol: 'R_100', subscribe: 1,
        });
    });

    it('builds Rise/Fall and Asian proposals without digit barriers', () => {
        for (const contractType of ['CALL', 'PUT', 'ASIANU', 'ASIAND']) {
            const proposal = buildDerivProposal({
                symbol: 'R_50', contractType, stake: 0.5, currency: 'USD', durationTicks: 5,
            });
            expect(proposal.contract_type).toBe(contractType);
            expect(proposal.duration).toBe(5);
            expect(proposal).not.toHaveProperty('barrier');
            expect(proposal).not.toHaveProperty('barrier2');
        }
    });

    it('passes validated dynamic Over and Under barriers to Deriv', () => {
        expect(buildDerivProposal({ symbol: 'R_100', contractType: 'DIGITOVER', stake: 0.35, currency: 'USD', durationTicks: 1, barrier: 6 }).barrier).toBe('6');
        expect(buildDerivProposal({ symbol: 'R_100', contractType: 'DIGITUNDER', stake: 0.35, currency: 'USD', durationTicks: 1, barrier: 3 }).barrier).toBe('3');
        expect(buildDerivProposal({ symbol: 'R_100', contractType: 'DIGITOVER', stake: 0.35, currency: 'USD', durationTicks: 1 }).barrier).toBe('2');
        expect(() => buildDerivProposal({ symbol: 'R_100', contractType: 'DIGITOVER', stake: 0.35, currency: 'USD', durationTicks: 1, barrier: 9 })).toThrow(/0 through 8/);
        expect(() => buildDerivProposal({ symbol: 'R_100', contractType: 'DIGITUNDER', stake: 0.35, currency: 'USD', durationTicks: 1, barrier: 0 })).toThrow(/1 through 9/);
    });

    it('requires ordered explicit barriers for both In/Out contracts', () => {
        expect(() => buildDerivProposal({
            symbol: 'R_100', contractType: 'EXPIRYRANGE', stake: 0.35, currency: 'USD', durationTicks: 5,
        })).toThrow(/required/);
        expect(() => buildDerivProposal({
            symbol: 'R_100', contractType: 'EXPIRYMISS', stake: 0.35, currency: 'USD', durationTicks: 5,
            barrier: 5, barrier2: 2,
        })).toThrow(/ascending/);
        const proposal = buildDerivProposal({
            symbol: 'R_100', contractType: 'EXPIRYRANGE', stake: 0.35, currency: 'USD', durationTicks: 5,
            barrier: '-0.5', barrier2: '+0.5',
        });
        expect(proposal.barrier).toBe('-0.5');
        expect(proposal.barrier2).toBe('+0.5');
    });

    it('registers all five adapters but does not submit or buy a contract', () => {
        const registry = new StrategyAdapterRegistry();
        registerDerivStrategyAdapters(registry);
        for (const id of ['over2', 'parity', 'rise-fall', 'asian', 'in-out'] as const) {
            expect(registry.isExecutable(id)).toBe(true);
        }
        const request = registry.buildProposal('in-out', {
            symbol: 'R_100', contractType: 'EXPIRYMISS', stake: 0.35, currency: 'USD',
            durationTicks: 5, barrier: '-0.5', barrier2: '+0.5',
        });
        expect(request).toMatchObject({ proposal: 1, subscribe: 1, contract_type: 'EXPIRYMISS' });
        expect(request).not.toHaveProperty('buy');
    });

    it('rejects malformed market and currency inputs', () => {
        expect(() => buildDerivProposal({
            symbol: '', contractType: 'CALL', stake: 0.35, currency: 'USD', durationTicks: 1,
        })).toThrow(/symbol/);
        expect(() => buildDerivProposal({
            symbol: 'R_100', contractType: 'CALL', stake: 0.35, currency: 'US', durationTicks: 1,
        })).toThrow(/currency/);
    });
});
