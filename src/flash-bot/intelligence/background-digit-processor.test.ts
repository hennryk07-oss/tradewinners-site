import { runBackgroundDigitProcessor } from './background-digit-processor';

describe('background digit processor', () => {
    it('runs digit recognition validation, picker ranking, repetition and even/odd analysis without a UI dependency', () => {
        const samples = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index / 100,
            epoch: 1000 + index,
            digit: index % 4 < 2 ? 2 : 7,
        }));
        const result = runBackgroundDigitProcessor(samples);
        expect(result.processedSamples).toBe(120);
        expect(result.digitRecognition.integrity).toBe(1);
        expect(result.digitPickerRanking).toHaveLength(10);
        expect(result.repetitionPatterns.longestRun).toBe(2);
        expect(result.evenOddEngine.evenCount).toBe(60);
        expect(result.evenOddEngine.oddCount).toBe(60);
        expect(result.evenOddEngine.latestParity).toBe('ODD');
    });

    it('deduplicates timestamps and discards invalid digit samples', () => {
        const samples = [
            { quote: 1.01, epoch: 1, digit: 1 },
            { quote: 1.02, epoch: 1, digit: 2 },
            { quote: 1.03, epoch: 2, digit: 10 },
        ];
        const result = runBackgroundDigitProcessor(samples);
        expect(result.processedSamples).toBe(1);
        expect(result.discardedSamples).toBe(2);
        expect(result.latestDigit).toBe(2);
    });

    it('returns safe empty metrics before the first market tick', () => {
        const result = runBackgroundDigitProcessor([]);
        expect(result.processedSamples).toBe(0);
        expect(result.latestDigit).toBeNull();
        expect(result.evenOddEngine.latestParity).toBeNull();
        expect(result.evenOddEngine.evenRate).toBe(0);
    });
});
