import { evaluateBackgroundLayers } from './background-analysis-layers';

describe('SEVEN 7 background intelligence stack', () => {
    it('runs all 18 diagnostic layers on a bounded 120-tick sample without exposing a dashboard counter', () => {
        const now = Math.floor(Date.now() / 1000);
        const samples = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index / 100,
            epoch: now - 119 + index,
            digit: 7,
        }));
        const layers = evaluateBackgroundLayers({
            connected: true,
            portfolioReady: true,
            selectedMarket: 'R_10',
            availableContracts: ['DIGITOVER', 'DIGITUNDER'],
            requiredContracts: ['DIGITOVER', 'DIGITUNDER'],
            latestEpoch: now,
            samples,
            minimumSamples: 100,
            proposalFresh: true,
            proposalEdgeCleared: true,
            riskAllowed: true,
            nowEpoch: now,
        });
        expect(layers).toHaveLength(18);
        expect(layers.map(layer => layer.id)).toEqual(Array.from({ length: 18 }, (_, index) => index + 1));
        expect(layers.every(layer => layer.status === 'READY')).toBe(true);
        expect(layers[7].detail).toContain('120 / 100');
    });

    it('keeps missing live data in a waiting diagnostic state instead of a permanent scanner loop', () => {
        const layers = evaluateBackgroundLayers({
            connected: false,
            portfolioReady: false,
            selectedMarket: null,
            availableContracts: [],
            requiredContracts: ['CALL', 'PUT'],
            latestEpoch: null,
            samples: [],
            minimumSamples: 5,
            proposalFresh: false,
            proposalEdgeCleared: false,
            riskAllowed: false,
            nowEpoch: 1,
        });
        expect(layers).toHaveLength(18);
        expect(layers[0].status).toBe('WAITING');
        expect(layers[7].status).toBe('WAITING');
        expect(layers[17].status).toBe('WAITING');
    });
});
