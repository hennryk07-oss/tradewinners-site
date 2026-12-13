import { runBackgroundIntelligence } from './background-intelligence-coordinator';
import type { TickSample } from '../engine';

const samples: TickSample[] = Array.from({ length: 160 }, (_, index) => ({
    digit: index % 10,
    epoch: 1_700_000_000 + index,
    quote: 100 + index / 1000,
}));

describe('shared background intelligence coordinator', () => {
    it('runs shared analysis without authorizing or blocking a trade', () => {
        const result = runBackgroundIntelligence(samples, {
            strategyId: 'hybrid-under-7',
            connected: true,
            portfolioReady: true,
            liveTick: true,
        });

        expect(result.backgroundDigitAnalysis.processedSamples).toBeGreaterThan(0);
        expect(result.metrics.dataIntegrity).toBe(1);
        expect(result.edge.tradeAuthorization).toBe(false);
        expect(result.marketRegime.sampleSize).toBe(120);
        expect(result.marketRegime.label).toBe('STABLE / OBSERVE');
        expect(result.edge.status).toBe('AWAITING_LIVE_PROPOSAL');
        expect(result.paritySniperAnalysis).toBeUndefined();
    });

    it('adds Diamond parity diagnostics only for the parity strategy', () => {
        const result = runBackgroundIntelligence(samples, {
            strategyId: 'parity',
            connected: true,
            portfolioReady: true,
            liveTick: true,
            diamondParity: true,
        });

        expect(result.paritySniperAnalysis).toBeDefined();
        expect(result.paritySniperAnalysis?.latestDigit).toBe(9);
        expect(result.edge.tradeAuthorization).toBe(false);
        expect(result.marketRegime.sampleSize).toBe(120);
    });
});
