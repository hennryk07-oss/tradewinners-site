import { evaluateMoneyLoaderParitySignal, selectStrongestMoneyLoaderMarket } from './money-loader-market-selector';
import type { TickSample } from '../engine';

function samplesWithParity(evenShare: number, count = 120): TickSample[] {
    const evenDigits = [2, 4, 6, 8];
    const oddDigits = [1, 3, 5, 7];
    const evenCount = Math.round(count * evenShare);
    return Array.from({ length: count }, (_, index) => {
        const isEven = index < evenCount;
        const digit = (isEven ? evenDigits : oddDigits)[index % 4];
        return { quote: 100 + (index * 10 + digit) / 100, epoch: 1000 + index, digit };
    });
}

describe('Money Loader multi-market parity selector', () => {
    it('accepts a fresh majority side only when the prior-only walk-forward check also exceeds 50%', () => {
        const signal = evaluateMoneyLoaderParitySignal(samplesWithParity(0.7), 1119);
        expect(signal?.contractType).toBe('DIGITEVEN');
        expect(signal?.observedRate).toBeGreaterThan(0.5);
        expect(signal?.walkForwardHitRate).toBeGreaterThan(0.5);
    });

    it('does not qualify an exactly balanced market', () => {
        expect(evaluateMoneyLoaderParitySignal(samplesWithParity(0.5), 1119)).toBeNull();
    });

    it('rejects stale or undersampled markets', () => {
        expect(evaluateMoneyLoaderParitySignal(samplesWithParity(0.7).slice(-30), 1119)).toBeNull();
        expect(evaluateMoneyLoaderParitySignal(samplesWithParity(0.7), 1200)).toBeNull();
    });

    it('selects the strongest eligible verified market and respects loss recovery side', () => {
        const weak = samplesWithParity(0.6);
        const strong = samplesWithParity(0.75);
        const markets = [
            { symbol: 'R_10', connection: 'SUBSCRIBED', availableContracts: ['DIGITEVEN', 'DIGITODD'], samples: weak },
            { symbol: '1HZ100V', connection: 'SUBSCRIBED', availableContracts: ['DIGITEVEN', 'DIGITODD'], samples: strong },
            { symbol: 'R_25', connection: 'UNAVAILABLE', availableContracts: ['DIGITEVEN', 'DIGITODD'], samples: strong },
        ];
        expect(selectStrongestMoneyLoaderMarket(markets, 1119)?.symbol).toBe('1HZ100V');
        expect(selectStrongestMoneyLoaderMarket(markets, 1119, 'DIGITODD')).toBeNull();
    });
});
