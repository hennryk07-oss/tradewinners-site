import {
    analyzeDigitCandidates,
    isSmartTraderGreenEntryDigit,
    analyzeSmartTrader,
    buildSmartTraderProposal,
    hasReachedProfitTarget,
    validateSmartTraderProposal,
    wilsonLowerBound,
    type SmartTraderTick,
} from './smart-trader-engine';

describe('Smart Trader contract guards', () => {
    it('allows only green Over 3 entry digits 4–9 and ignores black digits 0–3', () => {
        for (const digit of [4, 5, 6, 7, 8, 9]) expect(isSmartTraderGreenEntryDigit(digit)).toBe(true);
        for (const digit of [0, 1, 2, 3]) expect(isSmartTraderGreenEntryDigit(digit)).toBe(false);
        expect(isSmartTraderGreenEntryDigit(-1)).toBe(false);
        expect(isSmartTraderGreenEntryDigit(10)).toBe(false);
        expect(isSmartTraderGreenEntryDigit(4.5)).toBe(false);
    });
    it('stops only when net session profit reaches the configured fixed-currency target', () => {
        expect(hasReachedProfitTarget(0.99, 1)).toBe(false);
        expect(hasReachedProfitTarget(1, 1)).toBe(true);
        expect(hasReachedProfitTarget(1.25, 1)).toBe(true);
        expect(hasReachedProfitTarget(-1, 1)).toBe(false);
        expect(hasReachedProfitTarget(10, 0)).toBe(false);
    });

    const base = {
        symbol: 'R_100',
        contractType: 'CALL',
        currency: 'USD',
        stake: 1,
        duration: 1,
        durationUnit: 't' as const,
    };

    it('preserves the manually selected contract type in the proposal', () => {
        const request = buildSmartTraderProposal({ ...base, contractType: 'PUT' });
        expect(request.contract_type).toBe('PUT');
        expect(request.underlying_symbol).toBe('R_100');
        expect(request.amount).toBe(1);
        expect(request.subscribe).toBe(1);
    });

    it('builds the fixed Smart Trader Over 3 two-tick proposal exactly', () => {
        const request = buildSmartTraderProposal({
            symbol: '1HZ50V',
            contractType: 'DIGITOVER',
            currency: 'USD',
            stake: 0.35,
            duration: 2,
            durationUnit: 't',
            barrier: '3',
        });
        expect(request).toMatchObject({
            proposal: 1,
            contract_type: 'DIGITOVER',
            barrier: '3',
            underlying_symbol: '1HZ50V',
            duration: 2,
            duration_unit: 't',
            amount: 0.35,
            basis: 'stake',
            subscribe: 1,
        });
    });

    it('requires a valid digit prediction for digit contracts', () => {
        expect(() => buildSmartTraderProposal({ ...base, contractType: 'DIGITOVER' })).toThrow(/prediction digit/);
        expect(buildSmartTraderProposal({ ...base, contractType: 'DIGITOVER', barrier: '7' }).barrier).toBe('7');
    });

    it('requires valid barriers for touch and ends-outside contracts', () => {
        expect(() => buildSmartTraderProposal({ ...base, contractType: 'ONETOUCH' })).toThrow(/price barrier/);
        expect(buildSmartTraderProposal({ ...base, contractType: 'ONETOUCH', barrier: '100.5' }).barrier).toBe('100.5');
        expect(() => buildSmartTraderProposal({ ...base, contractType: 'EXPIRYMISS', barrier: '102', barrier2: '101' })).toThrow(/lower barrier/);
        expect(buildSmartTraderProposal({ ...base, contractType: 'EXPIRYMISS', barrier: '101', barrier2: '102' }).barrier2).toBe('102');
    });

    it('rejects a proposal for a different contract type or market', () => {
        const proposal = {
            id: 'proposal-1', contract_type: 'PUT', underlying_symbol: 'R_100',
            ask_price: 1, payout: 1.9, spot_time: 1000, valid_to: 1010,
        };
        expect(validateSmartTraderProposal(proposal, base, 1001).valid).toBe(false);
        expect(validateSmartTraderProposal({ ...proposal, contract_type: 'CALL', underlying_symbol: 'R_50' }, base, 1001).valid).toBe(false);
        expect(validateSmartTraderProposal({ ...proposal, contract_type: 'CALL' }, base, 1001).valid).toBe(true);
    });

    it('stands aside for insufficient history and unmodelled contract types', () => {
        const shortHistory: SmartTraderTick[] = Array.from({ length: 50 }, (_, i) => ({ quote: 100 + i, digit: i % 10, epoch: i }));
        expect(analyzeSmartTrader(shortHistory, base, 1.9).decision).toBe('NO_TRADE');
        const history: SmartTraderTick[] = Array.from({ length: 240 }, (_, i) => ({ quote: 100 + i, digit: i % 10, epoch: i }));
        expect(analyzeSmartTrader(history, { ...base, contractType: 'MULTUP', multiplier: 10 }, 1.9).decision).toBe('NO_TRADE');
        expect(analyzeSmartTrader(history, { ...base, contractType: 'HIGHER', barrier: '100' }, 1.9).decision).toBe('NO_TRADE');
    });

    it('ranks digit barriers for the selected contract using out-of-sample ticks', () => {
        const history: SmartTraderTick[] = Array.from({ length: 300 }, (_, i) => ({ quote: 100 + i, digit: i % 10, epoch: i }));
        const over = analyzeDigitCandidates(history, 'DIGITOVER', 1);
        expect(over.best?.barrier).toBe('0');
        expect(over.best?.estimatedProbability).toBeGreaterThan(0.85);
        expect(over.best?.samples).toBeGreaterThanOrEqual(40);
        const under = analyzeDigitCandidates(history, 'DIGITUNDER', 1);
        expect(under.best?.barrier).toBe('9');
        const match = analyzeDigitCandidates(history, 'DIGITMATCH', 1);
        expect(match.candidates).toHaveLength(10);
        expect(match.best?.estimatedProbability).toBeCloseTo(0.1, 1);
        expect(match.best?.trainingProbability).toBeCloseTo(0.1, 1);
        expect(match.best?.recentProbability).toBeCloseTo(0.1, 1);
        expect(match.best?.stability).toBeGreaterThan(0.99);
        expect(match.best?.stability).toBeLessThanOrEqual(1);
        expect(match.trainingSamples).toBeGreaterThan(40);
        expect(match.testSamples).toBeGreaterThan(40);
    });

    it('aligns scanner outcomes to the selected expiry duration', () => {
        const history: SmartTraderTick[] = Array.from({ length: 300 }, (_, i) => ({ quote: 100 + i, digit: i % 10, epoch: i }));
        const oneTick = analyzeDigitCandidates(history, 'DIGITMATCH', 1);
        const fiveTicks = analyzeDigitCandidates(history, 'DIGITMATCH', 5);
        expect(oneTick.horizon).toBe(1);
        expect(fiveTicks.horizon).toBe(5);
        expect(fiveTicks.testSamples).toBeLessThan(oneTick.testSamples);
        expect(analyzeDigitCandidates(history, 'DIGITMATCH', 250).best).toBeNull();
    });

    it('does not rank unsupported contract types or insufficient tick history', () => {
        const history: SmartTraderTick[] = Array.from({ length: 300 }, (_, i) => ({ quote: 100 + i, digit: i % 10, epoch: i }));
        expect(analyzeDigitCandidates(history.slice(0, 100), 'DIGITMATCH').best).toBeNull();
        expect(analyzeDigitCandidates(history, 'CALL').best).toBeNull();
    });

    it('computes a conservative Wilson lower confidence bound', () => {
        expect(wilsonLowerBound(50, 100)).toBeGreaterThan(0.3);
        expect(wilsonLowerBound(50, 100)).toBeLessThan(0.5);
        expect(wilsonLowerBound(0, 0)).toBe(0);
    });
});
