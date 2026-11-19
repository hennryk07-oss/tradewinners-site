import { evaluateStrategyEvidence } from './strategy-signal-evidence';

const samples = (count: number) => Array.from({ length: count }, (_, index) => ({
    digit: index % 2 === 0 ? 2 : 3,
    epoch: index + 1,
    quote: 100 + index * 0.01,
}));

describe('SEVEN 7 strategy-specific historical evidence', () => {
    it('fails closed on insufficient observations and invalid break-even inputs', () => {
        expect(evaluateStrategyEvidence({
            strategyId: 'parity', contractType: 'DIGITEVEN', samples: samples(99),
            durationTicks: 1, breakEvenProbability: 0.5,
        }).eligibleForProposal).toBe(false);
        expect(evaluateStrategyEvidence({
            strategyId: 'parity', contractType: 'DIGITEVEN', samples: samples(150),
            durationTicks: 1, breakEvenProbability: 1,
        }).eligibleForProposal).toBe(false);
    });

    it('rejects contract types belonging to another strategy', () => {
        const result = evaluateStrategyEvidence({
            strategyId: 'parity', contractType: 'CALL', samples: samples(200),
            durationTicks: 1, breakEvenProbability: 0.5,
        });
        expect(result.eligibleForProposal).toBe(false);
        expect(result.reason).toMatch(/not valid/);
    });

    it('requires explicit ordered barriers for In/Out', () => {
        const result = evaluateStrategyEvidence({
            strategyId: 'in-out', contractType: 'EXPIRYRANGE', samples: samples(200),
            durationTicks: 5, breakEvenProbability: 0.5,
        });
        expect(result.eligibleForProposal).toBe(false);
        expect(result.reason).toMatch(/barriers/);
    });

    it('reports a changing regime and stands aside', () => {
        const changing = Array.from({ length: 200 }, (_, index) => ({
            digit: index % 2, epoch: index + 1,
            quote: index < 160 ? 100 + index * 0.001 : 100 + index * 0.001 + (index % 2 ? 5 : -5),
        }));
        const result = evaluateStrategyEvidence({
            strategyId: 'rise-fall', contractType: 'CALL', samples: changing,
            durationTicks: 1, breakEvenProbability: 0.5,
        });
        expect(result.regime).toBe('CHANGING');
        expect(result.eligibleForProposal).toBe(false);
    });

    it('never labels an In/Out proposal eligible without actual ordered barriers', () => {
        const result = evaluateStrategyEvidence({
            strategyId: 'in-out', contractType: 'EXPIRYMISS', samples: samples(200),
            durationTicks: 5, breakEvenProbability: 0.5, lowerBarrier: 101, upperBarrier: 99,
        });
        expect(result.eligibleForProposal).toBe(false);
    });
});
