import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { analyzeEntryScanner } from '@/services/entry-scanner.service';
import { RegimeTick } from '@/services/market-regime-intelligence.service';
import './entry-scanner.scss';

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
type Connection = 'DISCONNECTED' | 'CONNECTING' | 'LIVE' | 'ERROR';

const EntryScanner = () => {
    const [market, setMarket] = useState('R_100');
    const [status, setStatus] = useState<Connection>('DISCONNECTED');
    const [ticks, setTicks] = useState<RegimeTick[]>([]);
    const [error, setError] = useState('');
    const [lastTick, setLastTick] = useState<number | null>(null);
    const socketRef = useRef<WebSocket | null>(null);
    const snapshot = useMemo(() => analyzeEntryScanner(ticks), [ticks]);

    const stop = () => {
        const socket = socketRef.current;
        socketRef.current = null;
        if (socket) {
            socket.onclose = null;
            socket.close();
        }
        setStatus('DISCONNECTED');
    };

    const connect = () => {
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

    const stateClass = snapshot.state === 'STAND ASIDE' ? 'stand-aside' : snapshot.state === 'CAUTION' ? 'caution' : snapshot.state === 'OBSERVE ONLY' ? 'observe' : 'waiting';

    return <main className='seven-entry'>
        <header><Link to='/tools'>← SEVEN 7 Tools</Link><Link to='/'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link><span>ENTRY SCANNER</span></header>
        <section className='seven-entry__hero'>
            <small>SEVEN 7 · OVER 3–9 MARKET SCANNER</small>
            <h1>Entry <em>Scanner</em></h1>
            <p>Monitor the permitted digit range and current market conditions. The scanner filters the analysis universe to digits 3–9 and uses Market Regime Intelligence to highlight caution. It does not predict the next digit or execute trades.</p>
        </section>
        <section className='seven-entry__panel'>
            <div className='seven-entry__controls'>
                <label>DERIV MARKET<select value={market} onChange={event => { setMarket(event.target.value); stop(); setTicks([]); setLastTick(null); }} disabled={status === 'LIVE' || status === 'CONNECTING'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                {status === 'LIVE' || status === 'CONNECTING' ? <button onClick={stop}>Stop scanner</button> : <button className='primary' onClick={connect}>Connect live market</button>}
                <button onClick={() => { setTicks([]); setLastTick(null); }}>Reset sample</button>
            </div>
            {error && <p className='seven-entry__error'>{error}</p>}
            <div className='seven-entry__state'>
                <small>SCANNER STATUS · DESCRIPTIVE ONLY</small>
                <strong className={stateClass}>{snapshot.state}</strong>
                <span>{status === 'LIVE' ? 'LIVE DERIV TICKS' : status}</span>
            </div>
            <div className='seven-entry__stats'>
                <article><small>TICKS IN WINDOW</small><b>{snapshot.sampleSize} / 120</b></article>
                <article><small>3–9 HISTORICAL SHARE</small><b>{(snapshot.eligibleShare * 100).toFixed(1)}%</b></article>
                <article><small>3–9 DIGITS OBSERVED</small><b>{snapshot.eligibleCount}</b></article>
                <article><small>REGIME CLASSIFICATION</small><b>{snapshot.regimeLabel}</b></article>
            </div>
            <div className='seven-entry__digits'><h2>Permitted digit distribution</h2><p>Only digits 3, 4, 5, 6, 7, 8 and 9 are included in this strategy view.</p>
                <div className='seven-entry__bars'>{snapshot.digitCounts.map((count, index) => {
                    const digit = index + 3;
                    const maximum = Math.max(1, ...snapshot.digitCounts);
                    return <div key={digit}><b>{count}</b><i><span style={{ height: Math.max(3, count / maximum * 100) + '%' }} /></i><small>{digit}</small></div>;
                })}</div>
            </div>
            <div className='seven-entry__reasons'><h2>Market condition checks</h2>{snapshot.reasons.map((reason, index) => <p key={index}>• {reason}</p>)}</div>
            <p className='seven-entry__timestamp'>Last tick: {lastTick ? new Date(lastTick * 1000).toLocaleTimeString() : 'Waiting for data'} · Rolling sample of up to 120 ticks.</p>
        </section>
        <section className='seven-entry__guard'>
            <b>NO ENTRY SIGNAL · NO AUTOMATIC EXECUTION</b>
            <p>A higher historical 3–9 share does not establish that the next digit will be 3–9. “Observe only” means no configured regime warning was triggered; it is not permission to trade. This scanner sends no proposal or buy request and does not modify the bot, stake, loss limits or recovery behaviour.</p>
        </section>
        <footer>SEVEN 7 · ENTRY SCANNER · MONITORING ONLY</footer>
    </main>;
};

export default EntryScanner;
