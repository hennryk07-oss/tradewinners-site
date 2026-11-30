import { evaluateHybridAIBackground } from './hybrid-ai-engine';
import type { TickSample } from '../engine';

const samplesAt = (now: number, count = 120): TickSample[] =>
    Array.from({ length: count }, (_, index) => ({
        quote: 100 + index * 0.00001 + Math.sin(index / 8) * 0.0002,
        digit: index % 10,
        epoch: now - count + index,
    }));

describe('Hybrid AI background coordinator', () => {
    it('confirms a fresh selected-digit sniper observation only after clean history is ready', () => {
        const now = 1_800_000_000;
        const samples = samplesAt(now);
        samples[samples.length - 1] = { ...samples[samples.length - 1], digit: 2, epoch: now };
        const result = evaluateHybridAIBackground(samples, {
            connected: true, portfolioReady: true, liveTick: true, selectedDigit: 2, nowEpoch: now,
        });
        expect(result.timing.status).toBe('READY');
        expect(result.sniper.entryReady).toBe(true);
        expect(result.digitSelection.topCandidates.length).toBe(3);
        expect(result.prediction.disclaimer).toContain('not a reliable prediction');
    });

    it('never lets stale or historical-only samples trigger the Sniper engine', () => {
        const now = 1_800_000_000;
        const stale = evaluateHybridAIBackground(samplesAt(now - 30), {
            connected: true, portfolioReady: true, liveTick: true, selectedDigit: 9, nowEpoch: now,
        });
        const historicalOnly = evaluateHybridAIBackground(samplesAt(now), {
            connected: true, portfolioReady: true, liveTick: false, selectedDigit: 9, nowEpoch: now,
        });
        expect(stale.sniper.entryReady).toBe(false);
        expect(historicalOnly.sniper.entryReady).toBe(false);
    });

    it('waits when the account portfolio has not been verified', () => {
        const now = 1_800_000_000;
        const samples = samplesAt(now);
        samples[samples.length - 1] = { ...samples[samples.length - 1], digit: 4, epoch: now };
        const result = evaluateHybridAIBackground(samples, {
            connected: true, portfolioReady: false, liveTick: true, selectedDigit: 4, nowEpoch: now,
        });
        expect(result.sniper.entryReady).toBe(false);
        expect(result.sniper.reason).toContain('account');
    });
});
