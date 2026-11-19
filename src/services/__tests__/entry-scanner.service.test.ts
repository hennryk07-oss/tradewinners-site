import { analyzeEntryScanner } from '../entry-scanner.service';
import { RegimeTick } from '../market-regime-intelligence.service';

describe('analyzeEntryScanner', () => {
    it('requires a full descriptive sample before showing an observation state', () => {
        const ticks: RegimeTick[] = Array.from({ length: 20 }, (_, index) => ({
            quote: 100 + index / 100,
            digit: index % 10,
            epoch: index,
        }));
        const result = analyzeEntryScanner(ticks);
        expect(result.state).toBe('COLLECTING DATA');
        expect(result.sampleSize).toBe(20);
    });

    it('counts only digits 3 through 9 as eligible for the configured strategy universe', () => {
        const ticks: RegimeTick[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit, index) => ({
            quote: 100 + index / 100,
            digit,
            epoch: index,
        }));
        const result = analyzeEntryScanner(ticks);
        expect(result.eligibleCount).toBe(7);
        expect(result.digitCounts).toHaveLength(7);
        expect(result.eligibleShare).toBe(0.7);
    });

    it('never returns an executable trade signal', () => {
        const result = analyzeEntryScanner([]);
        expect(['COLLECTING DATA', 'CAUTION', 'STAND ASIDE', 'OBSERVE ONLY']).toContain(result.state);
        expect(result.state).not.toBe('READY TO TRADE');
    });
});
