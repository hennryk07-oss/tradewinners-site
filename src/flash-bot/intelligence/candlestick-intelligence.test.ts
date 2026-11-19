import { analyzeCandlestickIntelligence } from './candlestick-intelligence';
import type { TickSample } from '../engine';

const trend = (direction: 'up' | 'down'): TickSample[] => Array.from({ length: 200 }, (_, index) => {
    const quote = direction === 'up' ? 100 + index * 0.1 : 120 - index * 0.1;
    return { digit: index % 10, epoch: index, quote };
});

describe('candlestick intelligence', () => {
    it('selects CALL when rising candles and all background indicators align', () => {
        const result = analyzeCandlestickIntelligence(trend('up'));
        expect(result.ready).toBe(true);
        expect(result.direction).toBe('CALL');
        expect(result.aligned).toBe(true);
        expect(result.macdHistogram).toBeGreaterThan(0);
        expect(result.rsi).toBeGreaterThan(50);
        expect(result.balanceOfPower).toBeGreaterThan(0);
    });

    it('selects PUT when falling candles and all background indicators align', () => {
        const result = analyzeCandlestickIntelligence(trend('down'));
        expect(result.ready).toBe(true);
        expect(result.direction).toBe('PUT');
        expect(result.aligned).toBe(true);
        expect(result.macdHistogram).toBeLessThan(0);
        expect(result.rsi).toBeLessThan(50);
        expect(result.balanceOfPower).toBeLessThan(0);
    });

    it('stands aside until the indicator warm-up is complete', () => {
        const result = analyzeCandlestickIntelligence(trend('up').slice(0, 100));
        expect(result.ready).toBe(false);
        expect(result.direction).toBe('NEUTRAL');
        expect(result.aligned).toBe(false);
    });
});
