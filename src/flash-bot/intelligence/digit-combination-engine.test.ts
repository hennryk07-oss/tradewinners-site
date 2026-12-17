import { buildDigitComboProposalRequests, DIGIT_COMBO_LEGS, evaluateDigitComboStrategy } from './digit-combination-engine';
import type { DigitComboProposal } from './digit-combination-engine';

const now = 1_800_000_000;
const proposal = (leg: { contractType: string; barrier?: string }): DigitComboProposal => ({
    id: 'fresh-stream', streamed: true, contract_type: leg.contractType, underlying_symbol: 'R_100',
    ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30,
    duration: 1,
    ...(leg.barrier !== undefined ? { barrier: leg.barrier } : {}),
});
const samples = (digit: number) => Array.from({ length: 200 }, (_, index) => ({
    digit, quote: 100 + index / 100, epoch: index + 1,
}));

describe('SEVEN 7 digit-combination engines', () => {
    it('maps each requested bot to exact Deriv digit contracts and barriers', () => {
        expect(DIGIT_COMBO_LEGS['over2-under7'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITOVER', '1'], ['DIGITUNDER', '7']]);
        expect(DIGIT_COMBO_LEGS['over5-under5'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITOVER', '5'], ['DIGITUNDER', '5']]);
        expect(DIGIT_COMBO_LEGS['over3-under8'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITOVER', '3'], ['DIGITUNDER', '8']]);
        expect(DIGIT_COMBO_LEGS['even-under7'].map(x => x.contractType)).toEqual(['DIGITEVEN', 'DIGITUNDER']);
        expect(DIGIT_COMBO_LEGS['odd-over1'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITODD', undefined], ['DIGITOVER', '1']]);
    });

    it('accepts only digit 0 for the Hybrid Over 1 entry with a two-tick streamed quote', () => {
        const over = DIGIT_COMBO_LEGS['over2-under7'][0];
        const result = evaluateDigitComboStrategy('over2-under7', [{ digit: 0, quote: 100, epoch: now }], {
            DIGITOVER: { ...proposal(over), barrier: '1', duration: 2 },
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, duration: 2, triggeredContractType: 'DIGITOVER' });
        expect(result.candidate?.leg).toMatchObject({ contractType: 'DIGITOVER', barrier: '1' });
        expect(result.requests).toHaveLength(2);
    });

    it('accepts only digit 8 for the Hybrid Under 7 recovery entry', () => {
        const under = DIGIT_COMBO_LEGS['over2-under7'][1];
        const result = evaluateDigitComboStrategy('over2-under7', [{ digit: 8, quote: 100.08, epoch: now }], {
            DIGITUNDER: { ...proposal(under), duration: 2 },
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, duration: 2, triggeredContractType: 'DIGITUNDER' });
        expect(result.candidate?.leg).toMatchObject({ contractType: 'DIGITUNDER', barrier: '7' });
    });

    it('rejects a Hybrid trigger when the latest digit does not match its active contract', () => {
        const over = DIGIT_COMBO_LEGS['over2-under7'][0];
        const result = evaluateDigitComboStrategy('over2-under7', [{ digit: 2, quote: 100.02, epoch: now }], {
            DIGITOVER: { ...proposal(over), duration: 2 },
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, duration: 2, triggeredContractType: 'DIGITOVER' });
        expect(result.candidate).toBeNull();
        expect(result.reason).toMatch(/entry digit 0/i);
    });

    it('builds both independent two-tick Hybrid contract proposals', () => {
        const requests = buildDigitComboProposalRequests('over2-under7', { symbol: 'R_100', stake: 0.35, currency: 'USD', duration: 2 });
        expect(requests).toHaveLength(2);
        expect(requests).toMatchObject([
            { contract_type: 'DIGITOVER', barrier: '1', duration: 2, duration_unit: 't' },
            { contract_type: 'DIGITUNDER', barrier: '7', duration: 2, duration_unit: 't' },
        ]);
    });
    it('builds one-tick fixed-stake proposals for both alternatives', () => {
        const requests = buildDigitComboProposalRequests('over5-under5', { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(requests).toHaveLength(2);
        expect(requests.map(x => x.contract_type)).toEqual(['DIGITOVER', 'DIGITUNDER']);
        expect(requests.every(x => x.duration === 1 && x.duration_unit === 't' && x.amount === 0.35)).toBe(true);
        expect(requests.map(x => x.barrier)).toEqual(['5', '5']);
    });

    it('does not propose a candidate with insufficient evidence', () => {
        const result = evaluateDigitComboStrategy('over2-under7', samples(9).slice(0, 99), {}, {
            symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now,
        });
        expect(result.candidate).toBeNull();
        expect(result.reason).toMatch(/Insufficient history/);
    });

    it('rejects a stale or mismatched proposal', () => {
        const leg = DIGIT_COMBO_LEGS['over2-under7'][0];
        const result = evaluateDigitComboStrategy('over2-under7', samples(9), {
            DIGITOVER: { ...proposal(leg), spot_time: now - 10 },
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(result.candidate).toBeNull();
        expect(result.rejected[0].reason).toMatch(/stale/);
    });

    it('keeps both Hybrid contracts independently defined outside cursor-triggered entries', () => {
        const over = DIGIT_COMBO_LEGS['over2-under7'][0];
        const under = DIGIT_COMBO_LEGS['over2-under7'][1];
        const result = evaluateDigitComboStrategy('over2-under7', samples(6), {
            DIGITOVER: { ...proposal(over), duration: 2 },
            DIGITUNDER: { ...proposal(under), duration: 2 },
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, duration: 2 });
        expect(result.requests).toHaveLength(2);
        expect(result.candidate).not.toBeNull();
    });

    it('never treats the barrier digit as a win', () => {
        const over = DIGIT_COMBO_LEGS['over5-under5'][0];
        const under = DIGIT_COMBO_LEGS['over5-under5'][1];
        const overResult = evaluateDigitComboStrategy('over5-under5', samples(5), {
            DIGITOVER: proposal(over), DIGITUNDER: proposal(under),
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(overResult.candidate).toBeNull();
        expect(overResult.rejected.every(x => x.reason.includes('confidence bound'))).toBe(true);
    });
    it('registers the Hybrid EVEN/ODD engine as two independent one-tick parity legs', () => {
        const requests = buildDigitComboProposalRequests('even-odd', { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(DIGIT_COMBO_LEGS['even-odd'].map(leg => leg.contractType)).toEqual(['DIGITEVEN', 'DIGITODD']);
        expect(requests).toHaveLength(2);
        expect(requests).toMatchObject([
            { contract_type: 'DIGITEVEN', duration: 1, duration_unit: 't' },
            { contract_type: 'DIGITODD', duration: 1, duration_unit: 't' },
        ]);
        expect(requests.every(request => !('barrier' in request))).toBe(true);
    });

    it('selects only the parity leg whose untouched holdout clears its quote break-even', () => {
        const data = Array.from({ length: 200 }, (_, index) => ({
            digit: index < 160 ? index % 10 : 2,
            quote: 100 + index / 100,
            epoch: index + 1,
        }));
        const result = evaluateDigitComboStrategy('even-odd', data, {
            DIGITEVEN: proposal(DIGIT_COMBO_LEGS['even-odd'][0]),
            DIGITODD: proposal(DIGIT_COMBO_LEGS['even-odd'][1]),
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(result.candidate?.leg.contractType).toBe('DIGITEVEN');
        expect(result.candidate?.holdoutObservations).toBe(40);
        expect(result.candidate?.wilsonLowerBound).toBeGreaterThan(result.candidate!.breakEvenProbability);
        expect(result.requests).toHaveLength(2);
    });

    it('stands aside when neither parity has a conservative positive edge', () => {
        const data = Array.from({ length: 200 }, (_, index) => ({
            digit: index % 2,
            quote: 100 + index / 100,
            epoch: index + 1,
        }));
        const result = evaluateDigitComboStrategy('even-odd', data, {
            DIGITEVEN: proposal(DIGIT_COMBO_LEGS['even-odd'][0]),
            DIGITODD: proposal(DIGIT_COMBO_LEGS['even-odd'][1]),
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(result.candidate).toBeNull();
        expect(result.reason).toMatch(/stand aside/i);
        expect(result.rejected).toHaveLength(2);
    });

});
