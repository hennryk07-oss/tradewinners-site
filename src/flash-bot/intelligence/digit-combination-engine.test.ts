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
        expect(DIGIT_COMBO_LEGS['over2-under7'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITUNDER', '7']]);
        expect(DIGIT_COMBO_LEGS['over5-under5'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITOVER', '5'], ['DIGITUNDER', '5']]);
        expect(DIGIT_COMBO_LEGS['over3-under8'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITOVER', '3'], ['DIGITUNDER', '8']]);
        expect(DIGIT_COMBO_LEGS['even-under7'].map(x => x.contractType)).toEqual(['DIGITEVEN', 'DIGITUNDER']);
        expect(DIGIT_COMBO_LEGS['odd-over1'].map(x => [x.contractType, x.barrier])).toEqual([['DIGITODD', undefined], ['DIGITOVER', '1']]);
    });

    it.each([8, 9])('accepts a fresh digit %i as the Under 7 entry trigger and validates a two-tick streamed quote', digit => {
        const requests = buildDigitComboProposalRequests('over2-under7', { symbol: 'R_100', stake: 0.35, currency: 'USD', duration: 2 });
        const underRequest = requests.find(item => item.contract_type === 'DIGITUNDER');
        const under = DIGIT_COMBO_LEGS['over2-under7'][0];
        const result = evaluateDigitComboStrategy('over2-under7', [{ digit, quote: 100 + digit / 100, epoch: now }], {
            DIGITUNDER: { ...proposal(under), duration: 2 },
        }, {
            symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, duration: 2, triggeredContractType: 'DIGITUNDER',
        });
        expect(requests).toHaveLength(1);
        expect(underRequest).toMatchObject({ contract_type: 'DIGITUNDER', barrier: '7', duration: 2, duration_unit: 't' });
        expect(result.candidate?.leg).toMatchObject({ contractType: 'DIGITUNDER', barrier: '7' });
        expect(result.candidate?.holdoutObservations).toBe(0);
        expect(result.reason).toMatch(/live cursor trigger/i);
    });

    it('rejects a cursor-triggered Under 7 evaluation unless the latest sample is digit 8 or 9', () => {
        const under = DIGIT_COMBO_LEGS['over2-under7'][0];
        const result = evaluateDigitComboStrategy('over2-under7', [{ digit: 7, quote: 100.07, epoch: now }], {
            DIGITUNDER: { ...proposal(under), duration: 2 },
        }, {
            symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, duration: 2, triggeredContractType: 'DIGITUNDER',
        });
        expect(result.candidate).toBeNull();
        expect(result.reason).toMatch(/digit 8 or 9/i);
    });

    it('builds only the fixed two-tick Under 7 proposal for Hybrid AI', () => {
        const requests = buildDigitComboProposalRequests('over2-under7', { symbol: 'R_100', stake: 0.35, currency: 'USD', duration: 2 });
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({ contract_type: 'DIGITUNDER', barrier: '7', duration: 2, duration_unit: 't' });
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
            DIGITUNDER: { ...proposal(leg), spot_time: now - 10 },
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(result.candidate).toBeNull();
        expect(result.rejected[0].reason).toMatch(/stale/);
    });

    it('keeps Hybrid AI restricted to its single Under 7 leg outside cursor-triggered entries', () => {
        const leg = DIGIT_COMBO_LEGS['over2-under7'][0];
        const result = evaluateDigitComboStrategy('over2-under7', samples(6), {
            DIGITUNDER: proposal(leg),
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(result.candidate?.leg.label).toBe('Under 7');
        expect(result.candidate?.holdoutObservations).toBe(40);
        expect(result.requests).toHaveLength(1);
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
});
