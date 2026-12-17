import { describe, expect, it } from 'vitest';
import { fetchHybridDigitSamples } from './hybrid-digit-fetch-engine';

describe('Hybrid digit fetch stage', () => {
    it('validates and orders fetched ticks before analysis', () => {
        const result = fetchHybridDigitSamples([
            { epoch: 3, quote: 100.23, digit: 3 },
            { epoch: 1, quote: 100.21, digit: 1 },
            { epoch: 2, quote: 100.22, digit: 2 },
            { epoch: 4, quote: 100.24, digit: 10 },
            { epoch: 5, quote: Number.NaN, digit: 5 },
        ]);
        expect(result.samples.map(sample => sample.epoch)).toEqual([1, 2, 3]);
        expect(result.rejected).toBe(2);
        expect(result.latestEpoch).toBe(3);
    });

    it('removes exact duplicate frames but preserves distinct same-second ticks', () => {
        const result = fetchHybridDigitSamples([
            { epoch: 10, quote: 100.21, digit: 1 },
            { epoch: 10, quote: 100.21, digit: 1 },
            { epoch: 10, quote: 100.22, digit: 2 },
        ]);
        expect(result.samples).toHaveLength(2);
        expect(result.duplicates).toBe(1);
    });

    it('keeps only the newest bounded samples', () => {
        const result = fetchHybridDigitSamples([
            { epoch: 1, quote: 1.1, digit: 1 },
            { epoch: 2, quote: 1.2, digit: 2 },
            { epoch: 3, quote: 1.3, digit: 3 },
        ], 2);
        expect(result.samples.map(sample => sample.epoch)).toEqual([2, 3]);
    });
});
