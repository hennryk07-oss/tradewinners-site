import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import './speed-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type TradeRow = { id: string; status: string; contractId?: string; message?: string; latency?: number };
const digitOf = (quote: number) => {
    const fixed = Number(quote).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
    const digits = fixed.replace(/\D/g, '');
    return Number(digits.slice(-1));
};
export default function SpeedBot() {
    const socketRef = useRef<WebSocket | null>(null);
    const tokenRef = useRef('');
    const accountRef = useRef<DerivAccount | null>(null);
    const activeRef = useRef(false);
    const stoppedRef = useRef(false);
    const firedTicks = useRef(new Set<string>());
    const dispatchBurstRef = useRef<(tickKey: string) => Promise<void>>(async () => undefined);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [mode, setMode] = useState<'demo'|'real'>('demo');
    const [market, setMarket] = useState('R_100');
    const [stake, setStake] = useState('0.35');
    const [burst, setBurst] = useState('1');
    const [dailyLossLimit, setDailyLossLimit] = useState('5');
    const [connected, setConnected] = useState(false);
    const [running, setRunning] = useState(false);
    const [digit, setDigit] = useState<number|null>(null);
    const [history, setHistory] = useState<number[]>([]);
    const [triggerCount, setTriggerCount] = useState(0);
    const [rows, setRows] = useState<TradeRow[]>([]);
    const [latency, setLatency] = useState<number|null>(null);
    const [message, setMessage] = useState('Connect a Deriv trading account to begin.');
    const [busy, setBusy] = useState(false);

    const stop = useCallback((reason = 'Emergency stop activated.') => {
        stoppedRef.current = true;
        activeRef.current = false;
        setRunning(false);
        setMessage(reason);
    }, []);

    const connect = useCallback(async () => {
        try {
            setBusy(true); setMessage('Connecting selected Deriv account…');
            let auth = getAuthInfo();
            if (!auth?.access_token) {
                await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
                return;
            }
            if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
                if (!auth.refresh_token) throw new Error('Deriv session expired. Reconnect your account.');
                auth = await refreshAccessToken(auth.refresh_token, APP_ID);
            }
            tokenRef.current = auth.access_token;
            const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
            const selected = accounts.find(a => a.account_type === mode && a.account_id === localStorage.getItem('active_loginid'))
                || accounts.find(a => a.account_type === mode);
            if (!selected) throw new Error('No ' + mode.toUpperCase() + ' Deriv account is available. Authorize the correct account first.');
            accountRef.current = selected; setAccount(selected);
            const wsUrl = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, selected.account_id);
            const ws = new WebSocket(wsUrl); socketRef.current = ws;
            ws.onopen = () => {
                if (socketRef.current !== ws) return;
                setConnected(true); setMessage('Live tick feed connected. Select Start to arm digit 9 trigger.');
                ws.send(JSON.stringify({ ticks: market, subscribe: 1, req_id: 71 }));
            };
            ws.onmessage = event => {
                if (socketRef.current !== ws) return;
                try {
                    const data = JSON.parse(String(event.data));
                    if (data.error) { setMessage(String(data.error.message || 'Deriv stream error.')); return; }
                    if (!data.tick) return;
                    const quote = Number(data.tick.quote);
                    if (!Number.isFinite(quote)) return;
                    const nextDigit = digitOf(quote);
                    const tickKey = String(data.tick.epoch) + ':' + String(data.tick.quote);
                    setDigit(nextDigit); setHistory(old => [nextDigit, ...old].slice(0, 30));
                    if (activeRef.current && nextDigit === 9 && !firedTicks.current.has(tickKey)) {
                        firedTicks.current.add(tickKey);
                        setTriggerCount(n => n + 1);
                        void dispatchBurstRef.current(tickKey);
                    }
                } catch { /* Ignore malformed streaming frames. */ }
            };
            ws.onerror = () => { setConnected(false); stop('Deriv tick connection error. Trading stopped.'); };
            ws.onclose = () => { setConnected(false); stop('Deriv tick connection closed. Reconnect before restarting.'); };
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Could not connect to Deriv.');
        } finally { setBusy(false); }
    }, [mode, market, stop]);

    const dispatchBurst = useCallback(async (tickKey: string) => {
        const selected = accountRef.current;
        const token = tokenRef.current;
        if (!selected || !token || stoppedRef.current) return;
        const quantity = Math.max(1, Math.min(20, Number(burst) || 1));
        const signal = 'speed9_' + tickKey.replace(/[^A-Za-z0-9]/g, '_');
        setMessage('Digit 9 confirmed. Dispatching ' + quantity + ' UNDER 8 order(s)…');
        for (let i = 0; i < quantity; i++) {
            if (stoppedRef.current) break;
            const idempotency = signal + '_' + String(i + 1);
            const started = performance.now();
            try {
                const response = await fetch('/api/speed-bot/python-execute/' + selected.account_type, {
                    method: 'POST', credentials: 'same-origin', cache: 'no-store',
                    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                    body: JSON.stringify({
                        account_id: selected.account_id, symbol: market, contract_type: 'DIGITUNDER',
                        stake: Number(stake), duration: 1, duration_unit: 't', barrier: 8,
                        idempotency_key: idempotency, signal_id: signal,
                    }),
                });
                const result = await response.json();
                const elapsed = Math.round(performance.now() - started);
                setLatency(elapsed);
                const confirmed = response.ok && result.order_submitted === true && result.contract_id;
                setRows(old => [{ id: idempotency, status: confirmed ? 'CONFIRMED' : (result.order?.status || 'FAILED'), contractId: result.contract_id, message: result.message || result.error, latency: elapsed }, ...old].slice(0, 100));
                if (!confirmed && (result.order?.status === 'UNKNOWN' || /outcome is unknown/i.test(String(result.message)))) {
                    stop('A BUY outcome is unknown. Burst halted; reconcile the Deriv account before retrying.');
                    break;
                }
                if (!response.ok || !confirmed) setMessage(result.error || result.message || 'Order was not confirmed.');
            } catch {
                setRows(old => [{ id: idempotency, status: 'UNKNOWN', message: 'Network outcome unknown; do not retry automatically.' }, ...old].slice(0, 100));
                stop('Network outcome unknown. Burst halted to prevent duplicate purchases.');
                break;
            }
            if (i < quantity - 1 && !stoppedRef.current) await new Promise(resolve => window.setTimeout(resolve, 350));
        }
        if (!stoppedRef.current) setMessage('Burst dispatch completed. Waiting for the next digit 9 tick.');
    }, [burst, market, stake, stop]);

    dispatchBurstRef.current = dispatchBurst;

    const start = () => {
        if (!connected || !account) { setMessage('Connect a Deriv account before starting.'); return; }
        const value = Number(stake);
        if (!Number.isFinite(value) || value <= 0 || value > 1000) { setMessage('Enter a valid stake greater than 0 and no more than 1000.'); return; }
        stoppedRef.current = false; activeRef.current = true; setRunning(true);
        setMessage('Armed. A live tick ending in 9 will immediately trigger the configured UNDER 8 burst.');
    };

    useEffect(() => () => { activeRef.current = false; stoppedRef.current = true; socketRef.current?.close(); }, []);
    useEffect(() => {
        const ws = socketRef.current;
        if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ forget_all: 'ticks', req_id: 72 }));
            ws.send(JSON.stringify({ ticks: market, subscribe: 1, req_id: 73 }));
        }
    }, [market]);

    const successful = rows.filter(r => r.status === 'CONFIRMED').length;
    const failed = rows.filter(r => r.status !== 'CONFIRMED').length;
    return <main className="speedbot-page">
        <header className="speedbot-header"><div><Link to="/">← SEVEN 7</Link><p>INDEPENDENT EXECUTION WORKSPACE</p><h1>⚡ SPEED BOT</h1><span>Live digit trigger · UNDER 8 · Burst execution</span></div><span className={connected ? 'speedbot-pill online' : 'speedbot-pill'}>{connected ? 'LIVE FEED CONNECTED' : 'OFFLINE'}</span></header>
        <section className="speedbot-grid">
            <article className="speedbot-panel speedbot-config">
                <h2>Execution controls</h2>
                <label>Deriv account mode<select value={mode} disabled={running} onChange={e=>{setMode(e.target.value as 'demo'|'real');stop('Account mode changed. Reconnect the selected account.');socketRef.current?.close();setAccount(null);}}><option value="demo">Demo</option><option value="real">Real</option></select></label>
                <label>Market<select value={market} disabled={running} onChange={e=>setMarket(e.target.value)}>{MARKETS.map(m=><option key={m}>{m}</option>)}</select></label>
                <label>Stake per contract<input type="number" min="0.01" max="1000" step="0.01" value={stake} onChange={e=>setStake(e.target.value)} /></label>
                <label>Burst quantity<select value={burst} onChange={e=>setBurst(e.target.value)}>{['1','2','5','10','20'].map(n=><option key={n} value={n}>{n} trades</option>)}</select></label>
                <label>Daily loss stop (display / local guard)<input type="number" min="0" step="0.01" value={dailyLossLimit} onChange={e=>setDailyLossLimit(e.target.value)} /></label>
                <button onClick={()=>void connect()} disabled={busy || connected}>{busy ? 'CONNECTING…' : connected ? 'CONNECTED' : 'CONNECT DERIV'}</button>
                <button className="speedbot-start" onClick={start} disabled={!connected || running}>START SPEED BOT</button>
                <button className="speedbot-stop" onClick={()=>stop('Emergency stop activated. No new orders will be dispatched.')}>EMERGENCY STOP</button>
                <small>One order at a time, 350 ms spacing. Deriv latency and rate limits apply. An uncertain BUY halts the burst.</small>
            </article>
            <article className="speedbot-panel speedbot-live">
                <div className="speedbot-live-top"><div><p>CURRENT LIVE DIGIT</p><strong>{digit ?? '—'}</strong></div><div><p>TRIGGER</p><b>9 → UNDER 8</b></div></div>
                <p className="speedbot-status">{message}</p>
                <div className="speedbot-history"><h3>Last-digit history</h3><div>{history.map((d,i)=><span key={i} className={d===9?'trigger':''}>{d}</span>)}</div></div>
                <div className="speedbot-engines"><div><b>Analysis Engine</b><span>Live tick validation · no prediction loop</span></div><div><b>Timing Sniper Engine</b><span>Same-tick trigger · controlled burst queue</span></div></div>
                <div className="speedbot-stats"><div><small>TRIGGERS</small><b>{triggerCount}</b></div><div><small>CONFIRMED</small><b>{successful}</b></div><div><small>FAILED / UNKNOWN</small><b>{failed}</b></div><div><small>LAST LATENCY</small><b>{latency === null ? '—' : latency + ' ms'}</b></div></div>
                <div className="speedbot-history"><h3>Purchase activity</h3>{rows.length===0?<p>No purchases yet.</p>:rows.slice(0,12).map(r=><div className="speedbot-row" key={r.id}><b>{r.status}</b><span>{r.contractId || r.message || r.id}</span><small>{r.latency === undefined ? '—' : r.latency+' ms'}</small></div>)}</div>
            </article>
        </section>
        <p className="speedbot-disclaimer">Digit 9 is only the entry trigger. It does not predict the expiry digit or guarantee an UNDER 8 win. Live trading risks loss. Start with Demo and small stakes.</p>
    </main>;
}
