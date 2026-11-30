import { runBackgroundAIPrediction } from './background-ai-prediction-engine';

describe('background AI parity baseline', () => {
    it('reports smoothed recent parity frequencies without authorizing trades', () => {
        const samples = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index / 100,
            epoch: 1_700_000_000 + index,
            digit: index % 4 === 0 ? 1 : 2,
        }));
        const result = runBackgroundAIPrediction(samples);
        expect(result.status).toBe('READY');
        expect(result.model).toBe('BAYESIAN_PARITY_BASELINE');
        expect(result.evenProbability).toBeGreaterThan(result.oddProbability!);
        expect(result.tradeAuthorization).toBe(false);
    });

    it('does not publish a probability estimate before 30 valid samples', () => {
        const result = runBackgroundAIPrediction(Array.from({ length: 12 }, (_, index) => ({
            quote: 100 + index / 100,
            epoch: 1_700_000_000 + index,
            digit: index % 10,
        })));
        expect(result.status).toBe('WARMING_UP');
        expect(result.evenProbability).toBeNull();
        expect(result.tradeAuthorization).toBe(false);
    });
});
