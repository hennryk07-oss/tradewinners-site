import React, { useEffect, useMemo, useRef, useState } from 'react';
import './seven-bot.scss';

type TickRow = { symbol: string; display: string; quote: number; digit: number; epoch: number };
type Market = { symbol: string; display_name: string; market: string; submarket: string };

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
const WS_URL = APP_ID ? `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(APP_ID)}` : '';

function lastDigit(quote: number, pipSize: number) {
    const decimals = Math.max(0, Math.min(10, pipSize));
    const fixed = quote.toFixed(decimals);
    return Number(fixed.replace('.', '').slice(-1));
}

const SevenBot = () => {
    const socketRef = useRef<WebSocket | null>(null);
    const [connected, setConnected] = useState(false);
    const [markets, setMarkets] = useState<Market[]>([]);
    const [ticks, setTicks] = useState<Record<string, TickRow>>({});
    const [history, setHistory] = useState<TickRow[]>([]);
    const [status, setStatus] = useState('Waiting for market connection');
    const [running, setRunning] = useState(false);
    const [stake, setStake] = useState('0.35');
    const [duration, setDuration] = useState('1');
    const [accountMode, setAccountMode] = useState<'demo' | 'real'>('demo');
    const [connectedAccount, setConnectedAccount] = useState(false);
    const [showWelcome, setShowWelcome] = useState(false);

    useEffect(() => {
        if (!WS_URL) {
            setStatus('Deriv App ID is not configured');
            return;
        }
        const ws = new WebSocket(WS_URL);
        socketRef.current = ws;
        ws.onopen = () => {
            setConnected(true);
            setStatus('Connected to Deriv live market feed');
            ws.send(JSON.stringify({ active_symbols: 'brief', product_type: 'basic' }));
        };
        ws.onmessage = event => {
            const data = JSON.parse(event.data);
            if (data.error) {
                setStatus(data.error.message || 'Market feed error');
                return;
            }
            if (data.msg_type === 'active_symbols') {
                const found: Market[] = (data.active_symbols || []).filter((item: Market) =>
                    /volatility/i.test(item.display_name) && item.market === 'synthetic_index'
                );
                setMarkets(found);
                found.forEach(item => ws.send(JSON.stringify({ ticks: item.symbol, subscribe: 1 })));
            }
            if (data.msg_type === 'tick' && data.tick) {
                const t = data.tick;
                const row: TickRow = {
                    symbol: t.symbol,
                    display: t.symbol,
                    quote: Number(t.quote),
                    digit: lastDigit(Number(t.quote), Number(t.pip_size)),
                    epoch: Number(t.epoch),
                };
                setTicks(previous => ({ ...previous, [t.symbol]: row }));
                setHistory(previous => [row, ...previous].slice(0, 100));
            }
        };
        ws.onerror = () => setStatus('Market connection error. Retrying requires refresh.');
        ws.onclose = () => {
            setConnected(false);
            setStatus('Market feed disconnected');
        };
        return () => {
            ws.close();
            socketRef.current = null;
        };
    }, []);

    const rows = useMemo(() => Object.values(ticks).sort((a, b) => a.display.localeCompare(b.display)), [ticks]);
    const recent = history.slice(0, 12);
    const signals = useMemo(() => {
        const bySymbol = new Map<string, TickRow[]>();
        history.forEach(t => bySymbol.set(t.symbol, [...(bySymbol.get(t.symbol) || []), t]));
        return [...bySymbol.entries()].map(([symbol, items]) => ({
            symbol,
            display: items[0]?.display || symbol,
            digit: items[0]?.digit,
            triggered: items.length > 1 && [1, 2].includes(items[1].digit) && items[0].digit >= 3,
            seen: items.length,
        })).filter(x => x.triggered);
    }, [history]);

    const connectDeriv = () => {
        if (!APP_ID) {
            setStatus('Missing Deriv App ID. Add it in Cloudflare build settings.');
            return;
        }
        const url = new URL('https://oauth.deriv.com/oauth2/authorize');
        url.searchParams.set('app_id', APP_ID);
        url.searchParams.set('l', 'EN');
        url.searchParams.set('brand', 'deriv');
        url.searchParams.set('redirect_uri', window.location.origin);
        window.location.assign(url.toString());
    };

    useEffect(() => {
        // App.tsx completes Deriv OAuth and writes active_loginid only after
        // account authorization succeeds. Do not treat the callback URL alone as success.
        const checkAccount = () => {
            const loginId = window.localStorage.getItem('active_loginid');
            if (loginId && !connectedAccount) {
                setConnectedAccount(true);
                setShowWelcome(true);
                window.setTimeout(() => setShowWelcome(false), 4500);
            }
        };
        checkAccount();
        const timer = window.setInterval(checkAccount, 1000);
        return () => window.clearInterval(timer);
    }, [connectedAccount]);

    return (
        <main className='seven-shell'>
            <header className='seven-header'>
                <div className='seven-brand'><span className='seven-mark'>7</span><div><b>SEVEN BOT</b><small>DERIV INTELLIGENT TRADING TERMINAL</small></div></div>
                <div className='seven-head-right'><span className={connected ? 'seven-live' : 'seven-offline'} />{connected ? 'LIVE MARKET DATA' : 'CONNECTING'}<button className='seven-connect' onClick={connectDeriv}>Connect to Deriv</button></div>
            </header>
            {showWelcome && <div className='seven-welcome'>Welcome to SEVEN BOT</div>}
            <section className='seven-intro'>
                <div><p className='seven-eyebrow'>AUTOMATED MARKET INTELLIGENCE</p><h1>Trade with <em>precision.</em></h1><p className='seven-muted'>Live volatility-index monitoring and Digit Over 2 signal analysis.</p></div>
                <div className='seven-status'><span className={connected ? 'seven-live' : 'seven-offline'} />{status}</div>
            </section>
            <section className='seven-stats'>
                <article><small>MARKETS FOUND</small><strong>{markets.length || '—'}</strong><span>Volatility indices</span></article>
                <article><small>LIVE FEEDS</small><strong>{rows.length}</strong><span>Receiving ticks</span></article>
                <article><small>QUALIFIED SIGNALS</small><strong>{signals.length}</strong><span>Recent pattern matches</span></article>
                <article><small>ACCOUNT</small><strong>{connectedAccount ? 'LINKED' : 'NOT LINKED'}</strong><span>{accountMode.toUpperCase()} mode selected</span></article>
            </section>
            <section className='seven-grid'>
                <div className='seven-panel seven-control'>
                    <div className='seven-panel-title'><div><small>BOT CONTROL</small><h2>Trading session</h2></div><span className={running ? 'seven-pill-active' : 'seven-pill-idle'}>{running ? 'RUNNING' : 'STOPPED'}</span></div>
                    <div className='seven-mode'><button className={accountMode === 'demo' ? 'selected' : ''} onClick={() => setAccountMode('demo')}>Demo account</button><button className={accountMode === 'real' ? 'selected' : ''} onClick={() => setAccountMode('real')}>Real account</button></div>
                    <label>Stake amount (USD)<input value={stake} onChange={e => setStake(e.target.value)} inputMode='decimal' /></label>
                    <label>Contract duration (ticks)<select value={duration} onChange={e => setDuration(e.target.value)}><option value='1'>1 tick</option><option value='2'>2 ticks</option><option value='3'>3 ticks</option></select></label>
                    <div className='seven-strategy'><span>ACTIVE STRATEGY</span><b>Digit Over 2</b><p>Watch for a previous last digit of 1 or 2, then identify the next qualifying digit from 3–9.</p></div>
                    <button className='seven-start' onClick={() => { setRunning(false); setStatus('Signal monitoring only — order execution is not enabled yet.'); }}>Start monitoring</button>
                    <button className='seven-stop' onClick={() => { setRunning(false); setStatus('Monitoring stopped by user.'); }}>Stop</button>
                    <p className='seven-note'>Order execution is intentionally disabled until account authorization, contract pricing, and risk limits are verified. Selecting Real does not place real trades.</p>
                </div>
                <div className='seven-panel seven-market'>
                    <div className='seven-panel-title'><div><small>LIVE DERIV STREAM</small><h2>Volatility scanner</h2></div><span className='seven-count'>{rows.length} streams</span></div>
                    <div className='seven-table-wrap'><table><thead><tr><th>INDEX</th><th>LIVE QUOTE</th><th>LAST DIGIT</th><th>FEED</th></tr></thead><tbody>
                        {rows.map(row => <tr key={row.symbol}><td>{row.display}</td><td>{row.quote}</td><td><b className={row.digit > 2 ? 'digit-good' : 'digit-neutral'}>{row.digit}</b></td><td><span className='seven-live' /> LIVE</td></tr>)}
                        {!rows.length && <tr><td colSpan={4} className='seven-empty'>Waiting for live market ticks…</td></tr>}
                    </tbody></table></div>
                </div>
            </section>
            <section className='seven-bottom'>
                <div className='seven-panel'><div className='seven-panel-title'><div><small>BACKGROUND ANALYSIS</small><h2>Signal engines</h2></div><span className='seven-pill-active'>MONITORING</span></div><div className='seven-engines'>{['Digit-Picker Algorithms Engine','Repetition Patterns Engine','Digit Processor Engine','Digit Recognition Engine','Sniper Timing Engine'].map(name => <div key={name}><span className='seven-engine-dot' />{name}<small>READY</small></div>)}</div></div>
                <div className='seven-panel'><div className='seven-panel-title'><div><small>RECENT ACTIVITY</small><h2>Tick history</h2></div></div><div className='seven-history'>{recent.map((t, i) => <div key={t.symbol + t.epoch + i}><span>{t.display}</span><b className={t.digit > 2 ? 'digit-good' : 'digit-neutral'}>{t.digit}</b><time>{new Date(t.epoch * 1000).toLocaleTimeString()}</time></div>)}{!recent.length && <p className='seven-empty'>Tick history will appear when feeds arrive.</p>}</div></div>
            </section>
            <footer className='seven-footer'>SEVEN BOT · Market data is live. Signals are analytical observations, not predictions or guarantees. Trading carries risk.</footer>
        </main>
    );
};

export default SevenBot;
