import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { analyzeMarketRegime, RegimeTick } from '@/services/market-regime-intelligence.service';
import './market-regime-intelligence.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = [
    { value: 'R_10', label: 'Volatility 10 Index' },
    { value: 'R_25', label: 'Volatility 25 Index' },
    { value: 'R_50', label: 'Volatility 50 Index' },
    { value: 'R_75', label: 'Volatility 75 Index' },
    { value: 'R_100', label: 'Volatility 100 Index' },
    { value: '1HZ10V', label: 'Volatility 10 (1s) Index' },
    { value: '1HZ25V', label: 'Volatility 25 (1s) Index' },
    { value: '1HZ50V', label: 'Volatility 50 (1s) Index' },
    { value: '1HZ75V', label: 'Volatility 75 (1s) Index' },
    { value: '1HZ100V', label: 'Volatility 100 (1s) Index' },
];
type TickMessage = { msg_type?: string; tick?: { quote?: number; epoch?: number; pip_size?: number }; error?: { message?: string } };

const MarketRegimeIntelligence = () => {
    const [market, setMarket] = useState('R_100');
    const [status, setStatus] = useState<'DISCONNECTED' | 'CONNECTING' | 'LIVE' | 'ERROR'>('DISCONNECTED');
    const [ticks, setTicks] = useState<RegimeTick[]>([]);
    const [error, setError] = useState('');
    const [lastTick, setLastTick] = useState<number | null>(null);
    const socketRef = useRef<WebSocket | null>(null);
    const metrics = useMemo(() => analyzeMarketRegime(ticks), [ticks]);

    const stop = () => {
        const socket = socketRef.current;
        socketRef.current = null;
        if (socket) {
            socket.onclose = null;
            socket.close();
        }
        setStatus('DISCONNECTED');
    };
    const start = () => {
        stop();
        setTicks([]);
        setLastTick(null);
        setError('');
        setStatus('CONNECTING');
        try {
            const socket = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=' + encodeURIComponent(APP_ID));
            socketRef.current = socket;
            socket.onopen = () => {
                if (socketRef.current === socket) socket.send(JSON.stringify({ ticks: market, subscribe: 1 }));
            };
            socket.onmessage = event => {
                if (socketRef.current !== socket) return;
                let message: TickMessage;
                try { message = JSON.parse(String(event.data)) as TickMessage; } catch { return; }
                if (message.error) {
                    setError(message.error.message || 'Deriv rejected the market-data subscription.');
                    setStatus('ERROR');
                    socketRef.current = null;
                    socket.onclose = null;
                    socket.close();
                    return;
                }
                if (message.msg_type === 'tick' && typeof message.tick?.quote === 'number') {
                    const quote = message.tick.quote;
                    const pip = Math.max(0, Math.min(10, message.tick.pip_size ?? 2));
                    const digit = Number(quote.toFixed(pip).replace('.', '').slice(-1));
                    const epoch = message.tick.epoch ?? Date.now() / 1000;
                    setTicks(current => [...current, { quote, digit, epoch }].slice(-120));
                    setLastTick(epoch);
                    setStatus('LIVE');
                }
            };
            socket.onerror = () => {
                if (socketRef.current === socket) {
                    setError('Market-data connection failed. Check your connection and retry.');
                    setStatus('ERROR');
                    socketRef.current = null;
                    socket.onclose = null;
                    socket.close();
                }
            };
            socket.onclose = () => {
                if (socketRef.current === socket) {
                    socketRef.current = null;
                    setStatus('DISCONNECTED');
                }
            };
        } catch {
            setError('Unable to open the Deriv market-data connection.');
            setStatus('ERROR');
        }
    };
    useEffect(() => () => {
        if (socketRef.current) {
            socketRef.current.onclose = null;
            socketRef.current.close();
            socketRef.current = null;
        }
    }, []);

    const labelClass = metrics.label === 'STAND ASIDE' ? 'stand-aside' : metrics.label === 'CAUTION' ? 'caution' : metrics.label === 'STABLE / OBSERVE' ? 'stable' : 'waiting';
    return <main className='seven-regime'>
        <header><Link to='/tools'>← SEVEN 7 Tools</Link><Link to='/'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link><span>MARKET INTELLIGENCE</span></header>
        <section className='seven-regime__hero'>
            <small>SEVEN 7 · LIVE MARKET MONITOR</small>
            <h1>Market Regime <em>Intelligence</em></h1>
            <p>Monitor recent market behaviour and identify unstable conditions. This first release is analysis-only: it never places orders or authorizes a bot trade.</p>
        </section>
        <section className='seven-regime__panel'>
            <div className='seven-regime__controls'>
                <label>DERIV MARKET<select value={market} onChange={event => { setMarket(event.target.value); stop(); setTicks([]); }} disabled={status === 'LIVE' || status === 'CONNECTING'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                {status === 'LIVE' || status === 'CONNECTING' ? <button onClick={stop}>Stop monitor</button> : <button className='primary' onClick={start}>Connect live market</button>}
                <button onClick={() => { setTicks([]); setLastTick(null); }}>Reset sample</button>
            </div>
            {error && <p className='seven-regime__error'>{error}</p>}
            <div className='seven-regime__decision'>
                <small>CURRENT MARKET STATE · HEURISTIC</small>
                <strong className={labelClass}>{metrics.label}</strong>
                <span>{status === 'LIVE' ? 'LIVE MARKET DATA' : status === 'CONNECTING' ? 'CONNECTING TO DERIV' : status}</span>
            </div>
            <div className='seven-regime__stats'>
                <article><small>TICKS IN WINDOW</small><b>{metrics.sampleSize} / 120</b></article>
                <article><small>VOLATILITY (BPS)</small><b>{metrics.volatility.toFixed(3)}</b></article>
                <article><small>DIRECTIONAL EFFICIENCY</small><b>{(metrics.directionalEfficiency * 100).toFixed(1)}%</b></article>
                <article><small>DIGIT ENTROPY</small><b>{(metrics.digitEntropy * 100).toFixed(1)}%</b></article>
                <article><small>BURSTINESS</small><b>{metrics.burstiness.toFixed(2)}</b></article>
                <article><small>REPEATED DIGITS</small><b>{(metrics.repeatedDigitRate * 100).toFixed(1)}%</b></article>
            </div>
            <div className='seven-regime__reasons'><h2>Why this classification?</h2>{metrics.reasons.map((reason, index) => <p key={index}>• {reason}</p>)}</div>
            <p className='seven-regime__timestamp'>Last tick: {lastTick ? new Date(lastTick * 1000).toLocaleTimeString() : 'Waiting for data'} · Rolling window of up to 120 ticks.</p>
        </section>
        <section className='seven-regime__guard'>
            <b>MONITORING MODE · NO AUTOMATIC EXECUTION</b>
            <p>“Stable / Observe” only means the configured instability checks were not triggered. It is not a prediction, a profitable-entry recommendation or permission to trade. The bot remains unchanged and this module does not send proposals or buy contracts.</p>
        </section>
        <footer>SEVEN 7 · MARKET REGIME INTELLIGENCE · ANALYSIS ONLY</footer>
    </main>;
};
export default MarketRegimeIntelligence;
