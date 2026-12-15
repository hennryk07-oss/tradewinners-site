import { describe, expect, it } from 'vitest';
import { evaluateSmartTraderDigitCandidates, smartTraderWilsonLowerBound } from './candidate-selection';

const ticks = (count = 240) => Array.from({ length: count }, (_, index) => ({
    digit: index % 10,
    epoch: 1_700_000_000 + index,
}));

describe('Smart Trader autonomous candidate-selection layer', () => {
    it('evaluates candidates 3–9 without requiring a live entry digit 2', () => {
        const result = evaluateSmartTraderDigitCandidates(ticks(), 2);
        expect(result.status).toBe('ranked');
        expect(new Set(result.candidates.map(candidate => candidate.candidateDigit))).toEqual(new Set([3, 4, 5, 6, 7, 8, 9]));
        expect(result.candidates.some(candidate => candidate.contractType === 'DIGITMATCH' && candidate.barrier === 3)).toBe(true);
    });

    it('maps candidate digits to correct exact, Over and Under barriers', () => {
        const result = evaluateSmartTraderDigitCandidates(ticks(), 1);
        expect(result.candidates).toContainEqual(expect.objectContaining({
            candidateDigit: 5, contractType: 'DIGITMATCH', barrier: 5,
        }));
        expect(result.candidates).toContainEqual(expect.objectContaining({
            candidateDigit: 5, contractType: 'DIGITOVER', barrier: 4,
        }));
        expect(result.candidates).toContainEqual(expect.objectContaining({
            candidateDigit: 5, contractType: 'DIGITUNDER', barrier: 6,
        }));
        expect(result.candidates.some(candidate => candidate.candidateDigit === 9 && candidate.contractType === 'DIGITUNDER')).toBe(false);
    });

    it('uses expiry-aligned outcomes and exposes repetition diagnostics without using them as a score boost', () => {
        const sample = ticks().map((tick, index) => ({ ...tick, digit: index < 100 ? 7 : tick.digit }));
        const result = evaluateSmartTraderDigitCandidates(sample, 3);
        const seven = result.candidates.find(candidate => candidate.candidateDigit === 7 && candidate.contractType === 'DIGITMATCH');
        expect(seven).toBeDefined();
        expect(seven?.repetition.candidateOccurrencesInRecentWindow).toBeGreaterThan(0);
        expect(seven?.repetition.longestRecentRun).toBeGreaterThan(1);
        expect(result.reason).toContain('not a live signal');
    });

    it('fails closed on insufficient, invalid, duplicate or out-of-order ticks', () => {
        expect(evaluateSmartTraderDigitCandidates(ticks(199), 1).status).toBe('no_qualifying_setup');
        expect(evaluateSmartTraderDigitCandidates(ticks(), 0).status).toBe('no_qualifying_setup');
        const duplicate = ticks();
        duplicate[50] = { ...duplicate[50], epoch: duplicate[49].epoch };
        expect(evaluateSmartTraderDigitCandidates(duplicate, 1).reason).toContain('strictly increasing');
        const invalid = ticks();
        invalid[80] = { ...invalid[80], digit: 10 };
        expect(evaluateSmartTraderDigitCandidates(invalid, 1).reason).toContain('Invalid tick');
    });

    it('returns a conservative Wilson lower confidence bound', () => {
        expect(smartTraderWilsonLowerBound(0, 0)).toBe(0);
        expect(smartTraderWilsonLowerBound(50, 100)).toBeLessThan(0.5);
        expect(smartTraderWilsonLowerBound(100, 100)).toBeGreaterThan(0.9);
    });
});
