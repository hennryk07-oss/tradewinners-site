import { selectFlashEntryDigit } from './flash-ai-digit-decision-engine';

function samplesForOver2CandidateScores(latestDigit: number) {
    const samples: { digit: number; epoch: number; quote: number }[] = [];
    let epoch = 1;
    // Digit 3 is followed by a winning 9; every other candidate 4–9 is
    // followed by 1. The intervening 1 also ensures the 9 following digit 3
    // has a losing next observation rather than inheriting a false win.
    for (let repeat = 0; repeat < 8; repeat++) {
        samples.push({ digit: 3, epoch: epoch++, quote: 100.03 });
        samples.push({ digit: 9, epoch: epoch++, quote: 100.09 });
        samples.push({ digit: 1, epoch: epoch++, quote: 100.01 });
        for (let digit = 4; digit <= 9; digit++) {
            samples.push({ digit, epoch: epoch++, quote: 100 + digit / 100 });
            samples.push({ digit: 1, epoch: epoch++, quote: 100.01 });
        }
    }
    samples.push({ digit: latestDigit, epoch: epoch++, quote: 100 + latestDigit / 100 });
    return samples;
}

function samplesForCandidateScores(latestDigit: number) {
    const samples: { digit: number; epoch: number; quote: number }[] = [];
    let epoch = 1;
    // Digit 7 has the strongest historical one-tick Under 8 outcomes.
    for (let repeat = 0; repeat < 8; repeat++) {
        for (const digit of [3, 4, 5, 6, 7, 8, 9]) {
            samples.push({ digit, epoch: epoch++, quote: 100 + epoch / 100 });
            const nextDigit = digit === 7 ? 2 : repeat % 2 === 0 ? 9 : 8;
            samples.push({ digit: nextDigit, epoch: epoch++, quote: 100 + epoch / 100 });
        }
    }
    samples.push({ digit: latestDigit, epoch: epoch++, quote: 100 + epoch / 100 });
    return samples;
}

describe('Flash AI background digit decision engine', () => {
    it('chooses a candidate digit from 3–9 using prior forward evidence instead of a fixed trigger', () => {
        const result = selectFlashEntryDigit(samplesForCandidateScores(7), 'UNDER', 8);
        expect(result.selectedDigit).toBe(7);
        expect(result.status).toBe('ENTRY_CONFIRMED');
        expect(result.candidates[0].digit).toBe(7);
        expect(result.candidates[0].hitRate).toBe(1);
    });

    it('waits for the engine-selected digit rather than accepting a hardcoded digit', () => {
        const result = selectFlashEntryDigit(samplesForCandidateScores(9), 'UNDER', 8);
        expect(result.selectedDigit).toBe(7);
        expect(result.status).toBe('WAITING_FOR_SELECTED_DIGIT');
        expect(result.latestDigit).toBe(9);
    });

    it('does not choose an entry digit before the bounded sample is ready', () => {
        const result = selectFlashEntryDigit(samplesForCandidateScores(7).slice(0, 30), 'UNDER', 8);
        expect(result.status).toBe('WARMING_UP');
        expect(result.selectedDigit).toBeNull();
    });

    it('ranks candidates using the selected contract direction and barrier without hardcoding an entry digit', () => {
        // Digit 9 is both the strongest historical Over 2 candidate and
        // the newest live digit, so this fixture can legitimately confirm it.
        const samples = samplesForCandidateScores(9);
        const result = selectFlashEntryDigit(samples, 'OVER', 2);
        // Under this fixture, digit 9 has the strongest Over 2 forward score.
        expect(result.selectedDigit).toBe(9);
        expect(result.candidates[0].digit).toBe(9);
        expect(result.status).toBe('ENTRY_CONFIRMED');
    });

    it('supports the selected contract direction and barrier without hardcoding an entry digit', () => {
        const samples = samplesForOver2CandidateScores(3);
        const result = selectFlashEntryDigit(samples, 'OVER', 2);
        // Under this fixture, digit 9 has the strongest Over 2 forward score.
        expect(result.selectedDigit).toBe(9);
        expect(result.candidates[0].digit).toBe(9);
        expect(result.status).toBe('ENTRY_CONFIRMED');
    });

    it('stands aside when no candidate has enough forward observations', () => {
        const samples = Array.from({ length: 60 }, (_, index) => ({
            digit: index % 2 ? 1 : 2, epoch: index + 1, quote: 100 + index / 100,
        }));
        const result = selectFlashEntryDigit(samples, 'UNDER', 8);
        expect(result.status).toBe('NO_QUALIFYING_DIGIT');
        expect(result.selectedDigit).toBeNull();
    });
});
