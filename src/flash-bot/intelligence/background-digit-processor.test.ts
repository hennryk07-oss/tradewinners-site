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
        expect(result.targetSelection.status).toBe('OBSERVATIONAL');
        expect(result.targetSelection.selectedTargets).toHaveLength(2);
        expect(result.targetSelection.walkForward.observations).toBeGreaterThan(0);
        expect(result.repetitionPatterns.longestRun).toBe(2);
        expect(result.evenOddEngine.evenCount).toBe(60);
        expect(result.evenOddEngine.oddCount).toBe(60);
        expect(result.evenOddEngine.latestParity).toBe('ODD');
    });

    it('deduplicates exact tick frames while retaining distinct quotes with the same epoch', () => {
        const samples = [
            { quote: 1.01, epoch: 1, digit: 1 },
            { quote: 1.02, epoch: 1, digit: 2 },
            { quote: 1.01, epoch: 1, digit: 1 },
            { quote: 1.03, epoch: 2, digit: 10 },
        ];
        const result = runBackgroundDigitProcessor(samples);
        expect(result.processedSamples).toBe(2);
        expect(result.discardedSamples).toBe(2);
        expect(result.latestDigit).toBe(2);
    });

    it('evaluates target selection with strict prior-tick-only walk-forward evidence', () => {
        const samples = Array.from({ length: 90 }, (_, index) => ({
            quote: 100 + index / 100,
            epoch: 2000 + index,
            digit: 4,
        }));
        const result = runBackgroundDigitProcessor(samples);
        expect(result.targetSelection.selectedTargets[0].digit).toBe(4);
        expect(result.targetSelection.selectedTargets[0].forward.observations).toBeGreaterThan(0);
        expect(result.targetSelection.selectedTargets[0].forward.hitRate).toBe(1);
        expect(result.targetSelection.walkForward.hitRate).toBe(1);
        expect(result.targetSelection.interpretation).toContain('not forecasts');
    });

    it('returns safe empty metrics before the first market tick', () => {
        const result = runBackgroundDigitProcessor([]);
        expect(result.processedSamples).toBe(0);
        expect(result.latestDigit).toBeNull();
        expect(result.targetSelection.status).toBe('WARMING_UP');
        expect(result.targetSelection.walkForward.hitRate).toBeNull();
        expect(result.evenOddEngine.latestParity).toBeNull();
        expect(result.evenOddEngine.evenRate).toBe(0);
    });
});
