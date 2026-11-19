import { analyzeMarketRegime, evaluateMarketRegimeEntryGate, RegimeTick } from '../market-regime-intelligence.service';

const makeTicks = (quotes: number[]): RegimeTick[] => quotes.map((quote, index) => ({ quote, digit: Number(quote.toFixed(2).replace('.', '').slice(-1)), epoch: index }));

describe('analyzeMarketRegime', () => {
    it('requires a minimum sample before classifying', () => {
        expect(analyzeMarketRegime(makeTicks([100, 100.1, 100.2])).label).toBe('INSUFFICIENT DATA');
    });
    it('returns a descriptive state for a sufficiently large sample', () => {
        const quotes = Array.from({ length: 120 }, (_, index) => 100 + Math.sin(index / 3) * 0.2 + index * 0.0001);
        const result = analyzeMarketRegime(makeTicks(quotes));
        expect(result.sampleSize).toBe(120);
        expect(['STABLE / OBSERVE', 'CAUTION', 'STAND ASIDE']).toContain(result.label);
        expect(result.reasons.length).toBeGreaterThan(0);
    });
});

describe('evaluateMarketRegimeEntryGate', () => {
    it('allows only a fully sampled stable/observe market through the regime gate', () => {
        const ticks: RegimeTick[] = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index * 0.0001 + Math.sin(index / 4) * 0.001,
            digit: index % 10,
            epoch: index,
        }));
        const result = evaluateMarketRegimeEntryGate(ticks);
        expect(result.metrics.label).toBe('STABLE / OBSERVE');
        expect(result.allowed).toBe(true);
    });

    it('blocks insufficient and unstable market samples', () => {
        const insufficient = evaluateMarketRegimeEntryGate([]);
        expect(insufficient.allowed).toBe(false);
        expect(insufficient.metrics.label).toBe('INSUFFICIENT DATA');

        const stalled: RegimeTick[] = Array.from({ length: 120 }, (_, index) => ({
            quote: 100,
            digit: index % 10,
            epoch: index,
        }));
        const unstable = evaluateMarketRegimeEntryGate(stalled);
        expect(unstable.allowed).toBe(false);
        expect(unstable.metrics.label).toBe('STAND ASIDE');
    });
});
