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

    it('uses a completed candle before background indicator warm-up finishes', () => {
        const result = analyzeCandlestickIntelligence(trend('up').slice(0, 10));
        expect(result.ready).toBe(true);
        expect(result.direction).toBe('CALL');
        expect(result.aligned).toBe(true);
        expect(result.macdHistogram).toBeNull();
        expect(result.rsi).toBeNull();
        expect(result.balanceOfPower).toBeNull();
    });

    it('updates direction from the latest rolling five-tick window instead of waiting for the next fixed batch', () => {
        const samples: TickSample[] = [100, 101, 102, 103, 104, 99].map((quote, index) => ({
            quote, epoch: index + 1, digit: index % 10,
        }));
        const result = analyzeCandlestickIntelligence(samples);
        expect(result.ready).toBe(true);
        expect(result.direction).toBe('PUT');
        expect(result.candle).toMatchObject({ open: 101, close: 99 });
    });

    it('continues calculating all three indicators in the background', () => {
        const result = analyzeCandlestickIntelligence(trend('up'));
        expect(result.macdHistogram).not.toBeNull();
        expect(result.rsi).not.toBeNull();
        expect(result.balanceOfPower).not.toBeNull();
    });
});
