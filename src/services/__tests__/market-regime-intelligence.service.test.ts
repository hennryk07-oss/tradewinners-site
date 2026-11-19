import { analyzeMarketRegime, RegimeTick } from '../market-regime-intelligence.service';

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
