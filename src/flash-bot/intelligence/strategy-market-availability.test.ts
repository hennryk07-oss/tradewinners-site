import { checkStrategyContractAvailability, isStrategyMarketEligible, parseTickDuration } from './strategy-market-availability';

describe('SEVEN 7 Deriv market contract availability gates', () => {
    it('parses only explicit tick-based durations', () => {
        expect(parseTickDuration('1t')).toBe(1);
        expect(parseTickDuration(' 5T ')).toBe(5);
        expect(parseTickDuration('1m')).toBeNull();
        expect(parseTickDuration(5)).toBeNull();
        expect(parseTickDuration('0t')).toBeNull();
    });

    it('requires Deriv to list the exact contract and duration range', () => {
        const response = { contracts_for: { available: [
            { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'DIGITODD', min_contract_duration: '2t', max_contract_duration: '5t' },
        ] } };
        expect(isStrategyMarketEligible(response, 'parity', 'DIGITEVEN', 1)).toBe(true);
        expect(isStrategyMarketEligible(response, 'parity', 'DIGITODD', 1)).toBe(false);
        expect(isStrategyMarketEligible(response, 'parity', 'CALL', 1)).toBe(false);
    });

    it('fails closed when limits are absent, malformed, or outside the requested duration', () => {
        const response = { contracts_for: { available: [
            { contract_type: 'CALL', min_contract_duration: '1m', max_contract_duration: '1d' },
            { contract_type: 'PUT', min_contract_duration: '1t' },
        ] } };
        const results = checkStrategyContractAvailability(response, 'rise-fall', 1);
        expect(results.every(item => !item.available)).toBe(true);
    });

    it('checks each contract type independently for In / Out', () => {
        const response = { available: [
            { contract_type: 'EXPIRYRANGE', min_contract_duration: '5t', max_contract_duration: '20t' },
        ] };
        const results = checkStrategyContractAvailability(response, 'in-out', 5);
        expect(results.find(item => item.contractType === 'EXPIRYRANGE')?.available).toBe(true);
        expect(results.find(item => item.contractType === 'EXPIRYMISS')?.available).toBe(false);
    });

    it('does not mark unsupported strategies or unknown responses as eligible', () => {
        expect(isStrategyMarketEligible(null, 'asian', 'ASIANU', 5)).toBe(false);
        expect(isStrategyMarketEligible({ available: [] }, 'asian', 'CALL', 5)).toBe(false);
    });
});
