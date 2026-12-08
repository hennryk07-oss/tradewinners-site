import {
    analyzeDigitMetrics,
    analyzeRepetitionPatterns,
    buildDigitMatchProposalRequests,
    decimalPlacesFromPipStep,
    evaluateDigitMatchCandidates,
    processDigitSamples,
    recognizeLastDigit,
} from './digit-match-engine';
import type { DigitMatchProposal } from './digit-match-engine';
import { FLASH_BOT_ALLOWED_DIGITS, isAllowedDigit } from './allowed-digit-policy';

const now = 1_800_000_000;
const makeProposal = (digit: number): DigitMatchProposal => ({
    id: 'stream-' + digit, streamed: true, contract_type: 'DIGITMATCH',
    underlying_symbol: 'R_100', barrier: String(digit), ask_price: 0.35,
    payout: 0.70, spot_time: now, valid_to: now + 30,
});
const constantSamples = (digit: number) => Array.from({ length: 240 }, (_, index) => ({
    digit, quote: 100 + index / 100, epoch: now - 240 + index,
}));

describe('Digit Match analysis engine', () => {
    it('recognizes final digits using the market pip precision', () => {
        expect(decimalPlacesFromPipStep(0.01)).toBe(2);
        expect(decimalPlacesFromPipStep(0.001)).toBe(3);
        expect(recognizeLastDigit(123.47, 0.01)).toBe(7);
        expect(recognizeLastDigit(123.456, 0.001)).toBe(6);
    });

    it('rejects invalid precision and quotes', () => {
        expect(() => decimalPlacesFromPipStep(0)).toThrow();
        expect(() => recognizeLastDigit(Number.NaN, 0.01)).toThrow();
    });

    it('cleans and orders samples without duplicate epochs', () => {
        const result = processDigitSamples([
            { digit: 2, epoch: 2 }, { digit: 4, epoch: 1 }, { digit: 11, epoch: 3 },
            { digit: 9, epoch: 2 }, { digit: 1, epoch: Number.NaN },
        ]);
        expect(result.map(x => [x.epoch, x.digit])).toEqual([[1, 4], [2, 9]]);
    });

    it('measures repeated runs, pairs and triples', () => {
        const samples = [1, 2, 1, 2, 1, 2, 2, 2].map((digit, epoch) => ({ digit, epoch }));
        const result = analyzeRepetitionPatterns(samples);
        expect(result.latestRun).toBe(3);
        expect(result.longestRun).toBe(3);
        expect(result.repeatedPairs).toBeGreaterThan(0);
        expect(result.repeatedTriples).toBeGreaterThan(0);
    });

    it('calculates observed frequencies for all genuine digits without making them executable targets', () => {
        const metrics = analyzeDigitMetrics([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit, epoch) => ({ digit, epoch })));
        expect(metrics.counts).toEqual(Array(10).fill(1));
        expect(metrics.entropy).toBeCloseTo(1, 8);
    });

    it('builds exactly eight one-tick Digit Match proposals for allowed digits only', () => {
        const requests = buildDigitMatchProposalRequests({ symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(requests).toHaveLength(8);
        expect(requests.map(x => x.contract_type)).toEqual(Array(10).fill('DIGITMATCH'));
        expect(requests.map(x => x.barrier)).toEqual(['2', '3', '4', '5', '6', '7', '8', '9']);
        expect(requests.every(x => isAllowedDigit(Number(x.barrier)))).toBe(true);
        expect(requests.every(x => x.duration === 1 && x.duration_unit === 't' && x.subscribe === 1)).toBe(true);
    });

    it('allows exactly 2–9 and rejects 0 and 1 at the central policy', () => {
        expect(FLASH_BOT_ALLOWED_DIGITS).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
        for (const digit of FLASH_BOT_ALLOWED_DIGITS) expect(isAllowedDigit(digit)).toBe(true);
        expect(isAllowedDigit(0)).toBe(false);
        expect(isAllowedDigit(1)).toBe(false);
        expect(isAllowedDigit(2.5)).toBe(false);
        expect(isAllowedDigit('2')).toBe(false);
    });

    it('selects an allowed digit only when historical training and untouched holdout clear break-even', () => {
        const samples = constantSamples(4);
        const proposals = Object.fromEntries(FLASH_BOT_ALLOWED_DIGITS.map(digit => [digit, makeProposal(digit)]));
        const result = evaluateDigitMatchCandidates({
            samples, proposals, symbol: 'R_100', stake: 0.35, currency: 'USD',
            availableContracts: ['DIGITMATCH'], connected: true, portfolioReady: true,
            riskAllowed: true, minimumSamples: 200, nowEpoch: now,
        });
        expect(result.candidate?.digit).toBe(4);
        expect(result.candidates.every(candidate => isAllowedDigit(candidate.digit))).toBe(true);
        expect(result.candidate?.holdoutObservations).toBe(47);
        expect(result.layers).toHaveLength(18);
        expect(result.reason).toMatch(/not a guarantee/);
    });

    it('stands aside when the proposal is stale or the evidence does not clear break-even', () => {
        const samples = constantSamples(4);
        const proposals = Object.fromEntries(Array.from({ length: 10 }, (_, digit) => [digit, makeProposal(digit)]));
        proposals[4] = { ...makeProposal(4), spot_time: now - 10 };
        const result = evaluateDigitMatchCandidates({
            samples, proposals, symbol: 'R_100', stake: 0.35, currency: 'USD',
            availableContracts: ['DIGITMATCH'], connected: true, portfolioReady: true,
            riskAllowed: true, minimumSamples: 200, nowEpoch: now,
        });
        expect(result.candidate).toBeNull();
        expect(result.rejected.some(x => x.digit === 4 && /stale/.test(x.reason))).toBe(true);
    });

    it('does not trade while account, portfolio or risk checks are blocked', () => {
        const result = evaluateDigitMatchCandidates({
            samples: constantSamples(4), proposals: {}, symbol: 'R_100', stake: 0.35, currency: 'USD',
            availableContracts: ['DIGITMATCH'], connected: true, portfolioReady: false,
            riskAllowed: true, nowEpoch: now,
        });
        expect(result.candidate).toBeNull();
        expect(result.layers).toHaveLength(18);
    });
});
