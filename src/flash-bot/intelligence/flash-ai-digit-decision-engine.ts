import type { TickSample } from '../engine';

export type FlashEntryDirection = 'OVER' | 'UNDER';
export type FlashDigitCandidate = {
    digit: number;
    observations: number;
    wins: number;
    hitRate: number;
    lowerBound: number;
};
export type FlashDigitDecision = {
    status: 'WARMING_UP' | 'NO_QUALIFYING_DIGIT' | 'WAITING_FOR_SELECTED_DIGIT' | 'ENTRY_CONFIRMED';
    selectedDigit: number | null;
    latestDigit: number | null;
    sampleCount: number;
    candidates: FlashDigitCandidate[];
    reason: string;
};

const MINIMUM_SAMPLES = 60;
const MINIMUM_OBSERVATIONS_PER_DIGIT = 6;

function wilsonLowerBound(wins: number, observations: number): number {
    if (!observations) return 0;
    const z = 1.96;
    const rate = wins / observations;
    const z2 = z * z;
    const denominator = 1 + z2 / observations;
    const centre = rate + z2 / (2 * observations);
    const margin = z * Math.sqrt((rate * (1 - rate) + z2 / (4 * observations)) / observations);
    return Math.max(0, (centre - margin) / denominator);
}

function contractWins(digit: number, direction: FlashEntryDirection, barrier: number): boolean {
    return direction === 'UNDER' ? digit < barrier : digit > barrier;
}

/**
 * Flash AI's private entry-digit selector.
 *
 * It scores candidate trigger digits 3–9 using only prior chronological
 * observations of the configured one-tick contract outcome. The newest tick
 * is excluded from scoring and is used only to confirm the selected candidate.
 * This is a ranking/entry filter, not a forecast or a guarantee of an edge;
 * live proposal payout and the strategy's separate risk checks remain required.
 */
export function selectFlashEntryDigit(
    rawSamples: TickSample[],
    direction: FlashEntryDirection = 'UNDER',
    barrier = 8,
): FlashDigitDecision {
    const samples = rawSamples
        .filter(sample => Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 && Number.isFinite(sample.epoch))
        .slice()
        .sort((a, b) => a.epoch - b.epoch);
    const latestDigit = samples.length ? samples[samples.length - 1].digit : null;
    if (samples.length < MINIMUM_SAMPLES) {
        return {
            status: 'WARMING_UP', selectedDigit: null, latestDigit, sampleCount: samples.length, candidates: [],
            reason: `Flash AI is collecting a bounded live-digit sample (${samples.length}/${MINIMUM_SAMPLES}); no entry digit is fixed.`,
        };
    }
    if (!Number.isInteger(barrier) || barrier < 0 || barrier > 9 ||
        (direction === 'UNDER' && barrier < 1) || (direction === 'OVER' && barrier > 8)) {
        return {
            status: 'NO_QUALIFYING_DIGIT', selectedDigit: null, latestDigit, sampleCount: samples.length, candidates: [],
            reason: 'The selected Flash contract barrier is invalid; no entry digit can be selected.',
        };
    }

    // The newest tick is deliberately withheld from candidate scoring.
    const history = samples.slice(0, -1);
    const candidates: FlashDigitCandidate[] = [];
    for (let candidate = 3; candidate <= 9; candidate++) {
        let observations = 0;
        let wins = 0;
        for (let index = 0; index < history.length - 1; index++) {
            if (history[index].digit !== candidate) continue;
            observations++;
            if (contractWins(history[index + 1].digit, direction, barrier)) wins++;
        }
        if (observations < MINIMUM_OBSERVATIONS_PER_DIGIT) continue;
        candidates.push({
            digit: candidate,
            observations,
            wins,
            hitRate: wins / observations,
            lowerBound: wilsonLowerBound(wins, observations),
        });
    }
    candidates.sort((a, b) =>
        b.lowerBound - a.lowerBound ||
        b.hitRate - a.hitRate ||
        b.observations - a.observations ||
        a.digit - b.digit,
    );
    const selectedDigit = candidates[0]?.digit ?? null;
    if (selectedDigit === null) {
        return {
            status: 'NO_QUALIFYING_DIGIT', selectedDigit: null, latestDigit, sampleCount: samples.length, candidates,
            reason: 'No digit from 3–9 has enough independent forward observations yet; Flash AI stands aside.',
        };
    }
    const confirmed = latestDigit === selectedDigit;
    return {
        status: confirmed ? 'ENTRY_CONFIRMED' : 'WAITING_FOR_SELECTED_DIGIT',
        selectedDigit,
        latestDigit,
        sampleCount: samples.length,
        candidates,
        reason: confirmed
            ? `Background decision engine selected digit ${selectedDigit}; the fresh live tick confirms that candidate. The live proposal and risk checks must still pass.`
            : `Background decision engine selected digit ${selectedDigit}; waiting for that fresh live digit. Current digit: ${latestDigit}.`,
    };
}
