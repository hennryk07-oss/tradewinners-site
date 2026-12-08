import type { TickSample } from '../engine';

export type Candle = { open: number; high: number; low: number; close: number };
export type CandleDirection = 'CALL' | 'PUT' | 'NEUTRAL';
export type CandlestickIntelligence = {
    ready: boolean;
    direction: CandleDirection;
    candle: Candle | null;
    macdHistogram: number | null;
    rsi: number | null;
    balanceOfPower: number | null;
    aligned: boolean;
    reason: string;
};

const ema = (values: number[], period: number): number[] => {
    if (!values.length) return [];
    const alpha = 2 / (period + 1);
    return values.reduce<number[]>((result, value, index) => {
        result.push(index === 0 ? value : alpha * value + (1 - alpha) * result[index - 1]);
        return result;
    }, []);
};

const calculateRsi = (values: number[], period = 14): number | null => {
    if (values.length <= period) return null;
    let gains = 0, losses = 0;
    for (let i = values.length - period; i < values.length; i++) {
        const change = values[i] - values[i - 1];
        if (change > 0) gains += change;
        else losses -= change;
    }
    if (losses === 0) return gains > 0 ? 100 : 50;
    return 100 - 100 / (1 + gains / losses);
};

/** Builds five-tick OHLC candles and calculates background MACD, RSI and BOP. */
export function analyzeCandlestickIntelligence(samples: TickSample[]): CandlestickIntelligence {
    const prices = samples.filter(s => Number.isFinite(s.quote) && Number.isFinite(s.epoch))
        .sort((a, b) => a.epoch - b.epoch).map(s => Number(s.quote));
    const candles: Candle[] = [];
    for (let i = 0; i + 4 < prices.length; i += 5) {
        const group = prices.slice(i, i + 5);
        candles.push({ open: group[0], high: Math.max(...group), low: Math.min(...group), close: group[group.length - 1] });
    }
    if (prices.length < 5) return {
        ready: false, direction: 'NEUTRAL', candle: null,
        macdHistogram: null, rsi: null, balanceOfPower: null, aligned: false,
        reason: 'Collecting five fresh ticks for the first candle.',
    };
    // Use a rolling five-tick window for the live entry decision. Fixed batches
    // can leave the bot evaluating the same completed candle for several ticks.
    const liveWindow = prices.slice(-5);
    const last: Candle = {
        open: liveWindow[0],
        high: Math.max(...liveWindow),
        low: Math.min(...liveWindow),
        close: liveWindow[liveWindow.length - 1],
    };
    const direction: CandleDirection = last.close > last.open ? 'CALL' : last.close < last.open ? 'PUT' : 'NEUTRAL';
    // Indicators are always computed in the background when enough candles
    // exist, but they never veto the completed candle's Rise/Fall direction.
    let macdHistogram: number | null = null;
    let rsi: number | null = null;
    let balanceOfPower: number | null = null;
    if (candles.length >= 35) {
        const closes = candles.map(c => c.close);
        const fast = ema(closes, 12), slow = ema(closes, 26);
        const macdLine = fast.map((value, index) => value - slow[index]);
        const signal = ema(macdLine, 9);
        macdHistogram = macdLine[macdLine.length - 1] - signal[signal.length - 1];
        rsi = calculateRsi(closes, 14);
        const range = last.high - last.low;
        balanceOfPower = range > 0 ? (last.close - last.open) / range : 0;
    }
    const aligned = direction !== 'NEUTRAL';
    return {
        ready: true, direction, candle: last, macdHistogram, rsi, balanceOfPower, aligned,
        reason: direction === 'NEUTRAL' ? 'Latest completed candle is neutral; stand aside.'
            : 'Latest completed five-tick candle selected the contract direction; background indicators are informational.',
    };
}
