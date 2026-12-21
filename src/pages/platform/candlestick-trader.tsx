import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DerivMarketDataClient } from '@/candlestick/deriv-market-data';
import type { Candle, CandleTimeframe, DerivActiveSymbol, MarketConnectionStatus } from '@/candlestick/types';
import './candlestick-trader.scss';

const TIMEFRAMES: Array<{ label: string; value: CandleTimeframe }> = [
    { label: '1 minute', value: 60 },
    { label: '2 minutes', value: 120 },
    { label: '5 minutes', value: 300 },
    { label: '15 minutes', value: 900 },
    { label: '30 minutes', value: 1800 },
    { label: '1 hour', value: 3600 },
];

export default function CandlestickTrader() {
    const clientRef = useRef<DerivMarketDataClient | null>(null);
    const [status, setStatus] = useState<MarketConnectionStatus>('disconnected');
    const [statusMessage, setStatusMessage] = useState('Connect to load live Deriv candles.');
    const [symbols, setSymbols] = useState<DerivActiveSymbol[]>([]);
    const [symbol, setSymbol] = useState('1HZ100V');
    const [timeframe, setTimeframe] = useState<CandleTimeframe>(60);
    const [candles, setCandles] = useState<Candle[]>([]);
    const [error, setError] = useState('');
    const [connectedOnce, setConnectedOnce] = useState(false);

    useEffect(() => () => clientRef.current?.disconnect(), []);

    const selectedMarket = useMemo(() => symbols.find(item => item.symbol === symbol), [symbols, symbol]);

    const connect = () => {
        if (clientRef.current) clientRef.current.disconnect();
        setError('');
        const client = new DerivMarketDataClient({
            onStatus: (next, message) => {
                setStatus(next);
                setStatusMessage(message || '');
            },
            onSymbols: next => {
                setSymbols(next);
                setConnectedOnce(true);
                if (!next.some(item => item.symbol === symbol) && next[0]) setSymbol(next[0].symbol);
            },
            onCandles: next => setCandles(next),
            onError: message => setError(message),
        });
        clientRef.current = client;
        client.connect();
    };

    const disconnect = () => {
        clientRef.current?.disconnect();
        clientRef.current = null;
        setCandles([]);
    };

    const loadCandles = () => {
        setError('');
        clientRef.current?.requestCandles(symbol, timeframe, 300);
    };

    return (
        <main className="candlestick-trader">
            <header className="candlestick-trader__header">
                <div>
                    <span className="candlestick-trader__eyebrow">SEVEN 7 · NEW ISOLATED MODULE</span>
                    <h1>Candlestick Pattern Trader</h1>
                    <p>Live Deriv OHLC market data · multi-timeframe foundation</p>
                </div>
                <div className={`candlestick-trader__status candlestick-trader__status--${status}`}>
                    <span />{status.toUpperCase()}
                </div>
            </header>

            <section className="candlestick-trader__connection">
                <div>
                    <strong>Deriv market-data connection</strong>
                    <p>{statusMessage}</p>
                    <small>Public market data only. No account authorization and no trades are performed in Stage 1.</small>
                </div>
                <div className="candlestick-trader__actions">
                    <button type="button" onClick={connect} disabled={status === 'connecting' || status === 'connected'}>Connect</button>
                    <button type="button" className="secondary" onClick={disconnect} disabled={status === 'disconnected'}>Disconnect</button>
                </div>
            </section>

            <section className="candlestick-trader__controls">
                <label>
                    Market
                    <select value={symbol} onChange={event => setSymbol(event.target.value)} disabled={!symbols.length}>
                        {symbols.length ? symbols.map(item => <option key={item.symbol} value={item.symbol}>{item.display_name} ({item.symbol})</option>) : <option value="1HZ100V">Waiting for Deriv markets…</option>}
                    </select>
                </label>
                <label>
                    Candle timeframe
                    <select value={timeframe} onChange={event => setTimeframe(Number(event.target.value) as CandleTimeframe)}>
                        {TIMEFRAMES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </select>
                </label>
                <button type="button" onClick={loadCandles} disabled={status !== 'connected'}>Load live candles</button>
            </section>

            {error && <div className="candlestick-trader__error" role="alert">{error}</div>}

            <section className="candlestick-trader__chart" aria-live="polite">
                <div className="candlestick-trader__chart-head">
                    <div><strong>{selectedMarket?.display_name || symbol}</strong><span>{TIMEFRAMES.find(item => item.value === timeframe)?.label} · OHLC</span></div>
                    <span>{candles.length} candles received</span>
                </div>
                {candles.length ? (
                    <div className="candlestick-trader__candle-list">
                        {candles.slice(-40).map(candle => (
                            <div className="candlestick-trader__candle" key={candle.epoch}>
                                <time>{new Date(candle.epoch * 1000).toLocaleTimeString()}</time>
                                <span className={candle.close >= candle.open ? 'up' : 'down'}>{candle.close >= candle.open ? '▲' : '▼'}</span>
                                <span>O {candle.open}</span><span>H {candle.high}</span><span>L {candle.low}</span><span>C {candle.close}</span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="candlestick-trader__empty">
                        <strong>{connectedOnce ? 'Choose a market and load its candles' : 'No market data loaded'}</strong>
                        <p>Connect to Deriv, select a market and timeframe, then load its real historical and streaming OHLC candles.</p>
                    </div>
                )}
            </section>

            <section className="candlestick-trader__next">
                <strong>Stage 1 scope</strong>
                <p>Market discovery, real OHLC history, live candle subscription and clean disconnect handling. Pattern detection, chart rendering and trading are deliberately not enabled yet.</p>
            </section>
        </main>
    );
}
