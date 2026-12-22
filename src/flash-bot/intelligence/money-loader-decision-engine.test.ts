import { selectMoneyLoaderDecision } from './money-loader-decision-engine';
import type { TickSample } from '../engine';

function makeSamples(evenCount: number, total = 60, now = 1_900_000_000): TickSample[] {
    return Array.from({ length: total }, (_, index) => ({
        epoch: now - total + index + 1,
        quote: 100 + index / 100,
        digit: index < evenCount ? (index % 2 === 0 ? 2 : 4) : (index % 2 === 0 ? 1 : 3),
    }));
}

describe('Money Loader background decision selector', () => {
    it('selects the strongest fresh verified market without relaxing strict majority', () => {
        const now = 1_900_000_000;
        const result = selectMoneyLoaderDecision([
            { symbol: 'R_10', samples: makeSamples(34, 60, now), availableContracts: ['DIGITEVEN', 'DIGITODD'], connection: 'SUBSCRIBED' },
            { symbol: 'R_100', samples: makeSamples(43, 60, now), availableContracts: ['DIGITEVEN', 'DIGITODD'], connection: 'SUBSCRIBED' },
        ], now);
        expect(result.reason).toBe('SELECTED');
        expect(result.selected?.symbol).toBe('R_100');
        expect(result.selected?.contractType).toBe('DIGITEVEN');
        expect(result.eligibleCount).toBe(2);
    });

    it('stands aside on a 50/50 tie and does not invent a direction', () => {
        const now = 1_900_000_000;
        const result = selectMoneyLoaderDecision([
            { symbol: 'R_50', samples: makeSamples(30, 60, now), availableContracts: ['DIGITEVEN', 'DIGITODD'], connection: 'SUBSCRIBED' },
        ], now);
        expect(result.selected).toBeNull();
        expect(result.reason).toBe('NO_STRICT_MAJORITY');
    });

    it('ignores stale markets and contracts Deriv has not verified', () => {
        const now = 1_900_000_000;
        const result = selectMoneyLoaderDecision([
            { symbol: 'R_25', samples: makeSamples(42, 60, now - 10), availableContracts: ['DIGITEVEN', 'DIGITODD'], connection: 'SUBSCRIBED' },
            { symbol: 'R_75', samples: makeSamples(42, 60, now), availableContracts: ['DIGITODD'], connection: 'SUBSCRIBED' },
        ], now);
        expect(result.selected).toBeNull();
        expect(result.reason).toBe('NO_VERIFIED_CONTRACT');
    });

    it('does not select markets with fewer than thirty observations', () => {
        const now = 1_900_000_000;
        const result = selectMoneyLoaderDecision([
            { symbol: '1HZ100V', samples: makeSamples(24, 29, now), availableContracts: ['DIGITEVEN', 'DIGITODD'], connection: 'SUBSCRIBED' },
        ], now);
        expect(result.selected).toBeNull();
        expect(result.reason).toBe('NO_FRESH_MARKET');
    });
});
