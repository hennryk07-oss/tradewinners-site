import { evaluateHybridEvenOddEngine } from './hybrid-even-odd-engine';
import type { StrategyQuote } from './strategy-engine-core';

const now = 1_800_000_000;
const makeQuote = (contractType: string, extra: Partial<StrategyQuote> = {}): StrategyQuote => ({
    id: contractType + '-streamed',
    streamed: true,
    ask_price: 0.35,
    payout: 0.7,
    spot_time: now,
    valid_to: now + 20,
    contract_type: contractType,
    underlying_symbol: 'R_100',
    ...extra,
});

const allEvenTicks = () => Array.from({ length: 120 }, (_, index) => ({
    quote: 100 + index * 0.01,
    epoch: now - 119 + index,
    digit: 2,
}));

describe('dedicated Hybrid AI Even/Odd decision engine', () => {
    it('selects EVEN only when its untouched test edge clears the streamed quote break-even', () => {
        const result = evaluateHybridEvenOddEngine(allEvenTicks(), {
            DIGITEVEN: makeQuote('DIGITEVEN'),
            DIGITODD: makeQuote('DIGITODD'),
        }, { symbol: 'R_100', stake: 0.35, durationTicks: 1, nowEpoch: now });

        expect(result.selectedContract).toBe('DIGITEVEN');
        expect(result.regimeStable).toBe(true);
        expect(result.sides.find(side => side.contractType === 'DIGITEVEN')).toMatchObject({
            eligible: true,
            test: { observations: 24, wins: 24 },
        });
        expect(result.sides.find(side => side.contractType === 'DIGITODD')?.eligible).toBe(false);
    });

    it('stands aside when either streamed parity quote is not aligned to the latest fetched tick', () => {
        const result = evaluateHybridEvenOddEngine(allEvenTicks(), {
            DIGITEVEN: makeQuote('DIGITEVEN', { spot_time: now - 3 }),
            DIGITODD: makeQuote('DIGITODD'),
        }, { symbol: 'R_100', stake: 0.35, durationTicks: 1, nowEpoch: now });

        expect(result.selectedContract).toBeNull();
        expect(result.reason).toMatch(/fresh, streamed, stake-matched EVEN and ODD quotes/i);
    });

    it('stands aside when one of the two fresh streamed quotes is missing', () => {
        const result = evaluateHybridEvenOddEngine(allEvenTicks(), {
            DIGITEVEN: makeQuote('DIGITEVEN'),
        }, { symbol: 'R_100', stake: 0.35, nowEpoch: now });

        expect(result.selectedContract).toBeNull();
        expect(result.reason).toMatch(/EVEN and ODD quotes/i);
    });

    it('stands aside on insufficient data, stale ticks, and non-one-tick settings', () => {
        const quotes = {
            DIGITEVEN: makeQuote('DIGITEVEN'),
            DIGITODD: makeQuote('DIGITODD'),
        };
        expect(evaluateHybridEvenOddEngine(allEvenTicks().slice(0, 99), quotes, {
            symbol: 'R_100', stake: 0.35, nowEpoch: now,
        }).selectedContract).toBeNull();
        expect(evaluateHybridEvenOddEngine(allEvenTicks(), quotes, {
            symbol: 'R_100', stake: 0.35, durationTicks: 2, nowEpoch: now,
        }).reason).toMatch(/one-tick/i);
        expect(evaluateHybridEvenOddEngine(allEvenTicks().map(tick => ({ ...tick, epoch: now - 30 })), quotes, {
            symbol: 'R_100', stake: 0.35, nowEpoch: now,
        }).reason).toMatch(/fresh live Deriv tick/i);
    });

    it('stands aside when the parity distribution changes materially', () => {
        const samples = allEvenTicks().map((tick, index) => ({
            ...tick,
            digit: index < 70 ? 2 : 3,
        }));
        const result = evaluateHybridEvenOddEngine(samples, {
            DIGITEVEN: makeQuote('DIGITEVEN'),
            DIGITODD: makeQuote('DIGITODD'),
        }, { symbol: 'R_100', stake: 0.35, nowEpoch: now });
        expect(result.selectedContract).toBeNull();
        expect(result.regimeStable).toBe(false);
        expect(result.reason).toMatch(/changing parity distribution/i);
    });
});
