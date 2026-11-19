import { evaluateStrategyEvidence } from './strategy-signal-evidence';

const makeSamples = (count: number, quoteAt: (index: number) => number) =>
    Array.from({ length: count }, (_, index) => ({
        digit: index % 10,
        epoch: index + 1,
        quote: quoteAt(index),
    }));

describe('Deriv contract settlement semantics in historical evidence', () => {
    it('includes the entry spot in the Asian average', () => {
        const samples = makeSamples(210, index => index === 167 ? Number.NaN : index === 168 ? 10 : index === 169 ? 0 : 5);
        const result = evaluateStrategyEvidence({
            strategyId: 'asian', contractType: 'ASIANU', samples,
            durationTicks: 2, breakEvenProbability: 0.5,
        });
        expect(result.observations.test).toBeGreaterThan(0);
        // The [10, 0, 5] path has an inclusive average of 5, so its final
        // 5 is not an Up win. The following [0, 5, 5] path is one strict win.
        // Excluding the entry spot would incorrectly add another win.
        expect(result.wins.test).toBe(1);
    });

    it('does not count equality with the Asian average as a win for either direction', () => {
        const samples = makeSamples(210, index => index === 167 ? Number.NaN : index === 168 ? 10 : index === 169 ? 0 : 5);
        const result = evaluateStrategyEvidence({
            strategyId: 'asian', contractType: 'ASIAND', samples,
            durationTicks: 2, breakEvenProbability: 0.5,
        });
        expect(result.observations.test).toBeGreaterThan(0);
        expect(result.wins.test).toBe(0);
    });

    it('uses In/Out barriers as offsets from entry spot', () => {
        const samples = makeSamples(210, index => 100 + index);
        const result = evaluateStrategyEvidence({
            strategyId: 'in-out', contractType: 'EXPIRYRANGE', samples,
            durationTicks: 1, breakEvenProbability: 0.5,
            lowerBarrier: -2, upperBarrier: 2,
        });
        expect(result.observations.test).toBeGreaterThan(0);
        expect(result.wins.test).toBe(result.observations.test);
    });

    it('keeps a complete contract path within its chronological partition', () => {
        const samples = makeSamples(200, index => 100 + index * 0.01);
        const result = evaluateStrategyEvidence({
            strategyId: 'parity', contractType: 'DIGITEVEN', samples,
            durationTicks: 5, breakEvenProbability: 0.5,
        });
        expect(result.observations.training).toBe(115);
        expect(result.observations.validation).toBe(35);
        expect(result.observations.test).toBe(35);
    });
});
