import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { evaluateRobotBotEntry } from '@/robot-bot/engine';
import './robot-bot-dashboard.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type Stage = 'idle' | 'proposal' | 'buy' | 'settle';
type TradeRow = { id: string; digit: number; stake: number; profit: number; status: string; time: string };

export default function RobotBotDashboard() {
    const [mode, setMode] = useState<'demo' | 'real'>('demo');
    const [market, setMarket] = useState('R_100');
    const [stake, setStake] = useState('1');
    const [stopLoss, setStopLoss] = useState('10');
    const [takeProfit, setTakeProfit] = useState('10');
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [connected, setConnected] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [running, setRunning] = useState(false);
    const [balance, setBalance] = useState<number | null>(null);
    const [lastDigit, setLastDigit] = useState<number | null>(null);
    const [profit, setProfit] = useState(0);
    const [trades, setTrades] = useState<TradeRow[]>([]);
    const [status, setStatus] = useState('Connect your Deriv Demo account to begin.');
    const [error, setError] = useState('');
    const [manualReview, setManualReview] = useState(() => sessionStorage.getItem('seven7_robot_manual_review') === '1');

    const wsRef = useRef<WebSocket | null>(null);
    const tokenRef = useRef('');
    const accountRef = useRef<DerivAccount | null>(null);
    const stageRef = useRef<Stage>('idle');
    const runningRef = useRef(false);
    const lastTriggerEpochRef = useRef<number | null>(null);
    const pendingRef = useRef<{ epoch: number; digit: number; ask: number; proposalId: string; contractId?: number; boughtAt?: number } | null>(null);
    const balanceRef = useRef<number | null>(null);
    const profitRef = useRef(0);
    const settingsRef = useRef({ market, stake, stopLoss, takeProfit, mode });
    const timerRef = useRef<number | null>(null);
    settingsRef.current = { market, stake, stopLoss, takeProfit, mode };

    const clearTimer = () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = null;
    };
    const send = (payload: Record<string, unknown>) => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Deriv connection is not open.');
        ws.send(JSON.stringify(payload));
    };
    const stop = (message: string, review = false) => {
        runningRef.current = false;
        setRunning(false);
        if (stageRef.current === 'idle') setStatus(message);
        else setStatus(message + ' Current trade will be reconciled before another entry.');
        if (review) { sessionStorage.setItem('seven7_robot_manual_review', '1'); setManualReview(true); }
    };

    const connect = useCallback(async () => {
        setError('');
        setConnecting(true);
        try {
            let auth = getAuthInfo();
            if (!auth?.access_token) {
                sessionStorage.setItem('seven7_strategy_return_to', '/robot-bot');
                await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
                return;
            }
            if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
                if (!auth.refresh_token) throw new Error('Deriv session expired. Reauthorize your account.');
                auth = await refreshAccessToken(auth.refresh_token, APP_ID);
            }
            const scopes = String(auth.scope || '').split(/[ ,]+/).filter(Boolean);
            if (scopes.length && !scopes.includes('trade')) throw new Error('Deriv Trade permission is required.');
            tokenRef.current = auth.access_token;
            const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
            const selected = accounts.find(item => item.account_type === mode);
            if (!selected) throw new Error('No authorized ' + mode.toUpperCase() + ' account was found.');
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, selected.account_id);
            wsRef.current?.close();
            const ws = new WebSocket(url);
            wsRef.current = ws;
            accountRef.current = selected;
            profitRef.current = Number(sessionStorage.getItem('seven7_robot_profit_' + selected.account_id) || 0);
            setProfit(Number.isFinite(profitRef.current) ? profitRef.current : 0);
            ws.onopen = () => {
                if (wsRef.current !== ws) return;
                setAccount(selected);
                send({ authorize: auth.access_token, req_id: 1 });
                send({ balance: 1, subscribe: 1, req_id: 2 });
                send({ ticks: settingsRef.current.market, subscribe: 1, req_id: 3 });
                setConnected(true);
                setConnecting(false);
                setStatus('Connected to Deriv ' + selected.account_type.toUpperCase() + ' · waiting for digit 9.');
            };
            ws.onmessage = event => {
                if (wsRef.current !== ws) return;
                let message: any;
                try { message = JSON.parse(String(event.data)); } catch { return; }
                if (message.error) {
                    const reason = message.error.message || 'Deriv request failed.';
                    if (stageRef.current !== 'idle') {
                        clearTimer();
                        stageRef.current = 'idle';
                        pendingRef.current = null;
                        stop('Execution interrupted: ' + reason, true);
                    } else setError(reason);
                    return;
                }
                if (message.msg_type === 'balance') {
                    const value = Number(message.balance?.balance);
                    if (Number.isFinite(value)) { balanceRef.current = value; setBalance(value); }
                }
                if (message.msg_type === 'tick') {
                    const tick = message.tick || {};
                    if (tick.symbol !== settingsRef.current.market) return;
                    const quote = Number(tick.quote);
                    const pip = Number(tick.pip_size);
                    const epoch = Number(tick.epoch);
                    if (!Number.isFinite(quote) || !Number.isInteger(pip) || pip < 0 || pip > 10 || !Number.isInteger(epoch)) return;
                    if (Date.now() - epoch * 1000 > 5000 || epoch * 1000 > Date.now() + 1000) return;
                    const digits = quote.toFixed(pip).replace('.', '').replace(/[^0-9]/g, '');
                    const digit = Number(digits.slice(-1));
                    setLastDigit(digit);
                    if (runningRef.current && stageRef.current === 'idle' && epoch !== lastTriggerEpochRef.current) {
                        const gate = evaluateRobotBotEntry({ tick: { digit, epoch }, now: Date.now(), stake: Number(settingsRef.current.stake), alreadyBuying: stageRef.current !== 'idle' });
                        if (gate.action === 'REQUEST_PROPOSAL') {
                            lastTriggerEpochRef.current = epoch;
                            requestQuote(epoch, digit);
                        }
                    }
                }
                if (message.msg_type === 'proposal' && stageRef.current === 'proposal' && pendingRef.current) {
                    clearTimer();
                    const proposal = message.proposal || {};
                    const echo = message.echo_req || {};
                    const p = pendingRef.current;
                    const now = Date.now();
                    const ask = Number(proposal.ask_price);
                    const payout = Number(proposal.payout);
                    const exactContract = echo.contract_type === 'DIGITUNDER' && String(echo.barrier ?? proposal.barrier) === '8' &&
                        Number(echo.duration) === 1 && echo.duration_unit === 't' &&
                        (echo.underlying_symbol || settingsRef.current.market) === settingsRef.current.market;
                    const gate = evaluateRobotBotEntry({
                        tick: { digit: p.digit, epoch: p.epoch }, now, stake: Number(settingsRef.current.stake),
                        proposal: { id: String(proposal.id || ''), askPrice: ask, payout, receivedAt: now }
                    });
                    if (!proposal.id || !exactContract || gate.action !== 'BUY') {
                        stageRef.current = 'idle'; pendingRef.current = null;
                        setStatus('Quote rejected or expired · no purchase was sent.');
                        return;
                    }
                    if (!runningRef.current) {
                        stageRef.current = 'idle'; pendingRef.current = null;
                        setStatus('Stopped before purchase · no BUY was sent.');
                        return;
                    }
                    p.ask = ask;
                    p.proposalId = String(proposal.id);
                    stageRef.current = 'buy';
                    setStatus('Digit 9 confirmed · verified Under 8 quote · purchasing one contract…');
                    try { send({ buy: proposal.id, price: ask, req_id: 5 }); }
                    catch { stop('BUY response uncertain. Check Deriv contract history.', true); }
                }
                if (message.msg_type === 'buy' && stageRef.current === 'buy' && pendingRef.current) {
                    const contractId = Number(message.buy?.contract_id);
                    if (!Number.isFinite(contractId) || contractId <= 0) {
                        stop('No confirmed contract ID returned. Check Deriv history.', true);
                        return;
                    }
                    pendingRef.current.contractId = contractId;
                    pendingRef.current.boughtAt = Number(message.buy?.purchase_time) || Math.floor(Date.now() / 1000);
                    stageRef.current = 'settle';
                    setStatus('Under 8 contract purchased · waiting for settlement…');
                    send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1, req_id: 6 });
                    timerRef.current = window.setTimeout(() => {
                        if (stageRef.current === 'settle') stop('Settlement not confirmed. Check Deriv history before restarting.', true);
                    }, 30000);
                }
                if (message.msg_type === 'proposal_open_contract' && stageRef.current === 'settle' && pendingRef.current?.contractId) {
                    const contract = message.proposal_open_contract;
                    if (!contract?.is_sold) return;
                    clearTimer();
                    const pnl = Number(contract.profit);
                    if (!Number.isFinite(pnl)) { stop('Invalid settlement response. Check Deriv history.', true); return; }
                    const pending = pendingRef.current;
                    const selected = accountRef.current;
                    const settled = new Date().toISOString();
                    profitRef.current += pnl;
                    if (selected) sessionStorage.setItem('seven7_robot_profit_' + selected.account_id, String(profitRef.current));
                    setProfit(profitRef.current);
                    setTrades(rows => [{
                        id: String(contract.contract_id), digit: pending.digit,
                        stake: Number(contract.buy_price || pending.ask), profit: pnl,
                        status: contract.status || (pnl >= 0 ? 'won' : 'lost'), time: settled
                    }, ...rows].slice(0, 20));
                    stageRef.current = 'idle';
                    pendingRef.current = null;
                    const sl = Number(settingsRef.current.stopLoss);
                    const tp = Number(settingsRef.current.takeProfit);
                    if (profitRef.current <= -sl) stop('Session stop-loss reached · Robot Bot stopped.');
                    else if (profitRef.current >= tp) stop('Session take-profit reached · Robot Bot stopped.');
                    else if (runningRef.current) setStatus((pnl >= 0 ? 'Trade settled · ' : 'Loss recorded · ') + 'waiting for the next fresh digit 9.');
                    if (selected && tokenRef.current) {
                        void fetch('/api/trading/trades', {
                            method: 'POST',
                            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokenRef.current },
                            body: JSON.stringify({
                                account_id: selected.account_id, account_type: selected.account_type,
                                strategy_id: 'robot-under-8', contract_id: String(contract.contract_id),
                                contract_type: 'DIGITUNDER', barrier: 8, symbol: settingsRef.current.market,
                                stake: Number(contract.buy_price || pending.ask), payout: Number(contract.payout || 0),
                                profit: pnl, status: contract.status || 'sold',
                                opened_at: new Date((pending.boughtAt || Date.now() / 1000) * 1000).toISOString(),
                                settled_at: settled
                            })
                        }).catch(() => undefined);
                    }
                }
            };
            ws.onerror = () => {
                if (wsRef.current !== ws) return;
                setConnected(false);
                if (stageRef.current !== 'idle') stop('Connection lost during execution. Check Deriv history.', true);
                else setStatus('Deriv connection error · reconnect before starting.');
            };
            ws.onclose = () => {
                if (wsRef.current !== ws) return;
                setConnected(false); setConnecting(false);
                if (stageRef.current !== 'idle') stop('Connection closed during execution. Check Deriv history.', true);
                else { runningRef.current = false; setRunning(false); setStatus('Deriv disconnected · reconnect to continue.'); }
            };
        } catch (err) {
            setConnecting(false);
            setError(err instanceof Error ? err.message : 'Could not connect to Deriv.');
        }
    }, [mode]);

    const requestQuote = (epoch: number, digit: number) => {
        const selected = accountRef.current;
        const amount = Number(settingsRef.current.stake);
        if (!selected || !Number.isFinite(amount) || amount <= 0 || balanceRef.current === null || amount > balanceRef.current) {
            setStatus('Valid stake and synchronized account balance are required. No purchase sent.');
            return;
        }
        stageRef.current = 'proposal';
        pendingRef.current = { epoch, digit, ask: 0, proposalId: '' };
        setStatus('Digit 9 detected · requesting a fresh one-tick Under 8 quote…');
        try {
            send({
                proposal: 1, amount, basis: 'stake', contract_type: 'DIGITUNDER', barrier: 8,
                currency: selected.currency || 'USD', duration: 1, duration_unit: 't',
                underlying_symbol: settingsRef.current.market, req_id: 4
            });
        } catch {
            stageRef.current = 'idle'; pendingRef.current = null;
            setStatus('Quote request failed · no purchase sent.');
            return;
        }
        clearTimer();
        timerRef.current = window.setTimeout(() => {
            if (stageRef.current === 'proposal') {
                stageRef.current = 'idle'; pendingRef.current = null;
                setStatus('Quote timed out · no BUY was sent.');
            }
        }, 5000);
    };

    useEffect(() => {
        void connect();
        return () => {
            runningRef.current = false;
            clearTimer();
            wsRef.current?.close();
            wsRef.current = null;
        };
    }, []);

    useEffect(() => {
        const ws = wsRef.current;
        if (ws?.readyState === WebSocket.OPEN) {
            try { send({ forget_all: 'ticks' }); send({ ticks: market, subscribe: 1, req_id: 7 }); } catch { /* reconnect if socket closes */ }
        }
    }, [market]);

    const start = () => {
        if (!connected || !account || wsRef.current?.readyState !== WebSocket.OPEN) {
            setError('Connect Deriv before starting the Robot Bot.'); return;
        }
        if (manualReview) { setError('Manual trade-history review is required before restarting.'); return; }
        const amount = Number(stake), sl = Number(stopLoss), tp = Number(takeProfit);
        if (![amount, sl, tp].every(Number.isFinite) || amount <= 0 || sl <= 0 || tp <= 0) {
            setError('Enter a valid stake, stop-loss and take-profit.'); return;
        }
        if (amount > (balanceRef.current ?? 0)) { setError('Stake exceeds the synchronized account balance.'); return; }
        if (mode === 'real' && !window.confirm('REAL ACCOUNT WARNING\\n\\nRobot Bot will buy one-tick DIGITUNDER barrier 8 contracts after a fresh digit 9 trigger. Losses are possible. Continue?')) return;
        lastTriggerEpochRef.current = null;
        runningRef.current = true;
        setRunning(true);
        setError('');
        setStatus('ARMED · waiting for exact last digit 9 · Under 8 only.');
    };
    const stopBot = () => stop('Emergency stop · no new entries will be triggered.');
    const resetReview = () => {
        if (stageRef.current !== 'idle') return;
        sessionStorage.removeItem('seven7_robot_manual_review');
        setManualReview(false); setStatus('Review acknowledged · reconnect or start when ready.');
    };

    return <main className="robot-bot">
        <header className="robot-bot__header">
            <Link to="/" className="robot-bot__brand"><span>7</span><b>SEVEN 7</b><small>ROBOT BOT</small></Link>
            <div className={'robot-bot__connection ' + (connected ? 'is-live' : '')}><i />{connected ? 'DERIV CONNECTED' : connecting ? 'CONNECTING' : 'DISCONNECTED'}</div>
        </header>
        <section className="robot-bot__hero">
            <div className="robot-bot__hero-copy"><small>INDEPENDENT AUTOMATED WORKSPACE</small><h1>ROBOT <em>BOT</em></h1><p>Precision entry · one contract · one tick · disciplined execution</p><div className="robot-bot__strategy"><span>TRIGGER</span><b>9</b><span>→</span><strong>UNDER 8</strong><small>ONE TICK ONLY</small></div></div>
            <img src="/seven7-robot-bot-card.svg" alt="SEVEN 7 silver and blue trading robot" />
        </section>
        <section className="robot-bot__panel">
            <div className="robot-bot__section-title"><div><small>TRADE CONFIGURATION</small><h2>Robot controls</h2></div><b>{running ? 'BOT ARMED' : 'BOT STOPPED'}</b></div>
            <div className="robot-bot__fields">
                <label>ACCOUNT<select value={mode} onChange={e => { stop('Account mode changed · reconnect before trading.'); setMode(e.target.value as 'demo'|'real'); setConnected(false); accountRef.current = null; wsRef.current?.close(); }}><option value="demo">DEMO ACCOUNT</option><option value="real">REAL ACCOUNT</option></select></label>
                <label>VOLATILITY MARKET<select value={market} onChange={e => setMarket(e.target.value)}>{MARKETS.map(item => <option key={item}>{item}</option>)}</select></label>
                <label>STAKE PER TRADE<input type="number" min="0.35" step="0.01" value={stake} onChange={e => setStake(e.target.value)} /></label>
                <label>SESSION STOP-LOSS<input type="number" min="0.01" step="0.01" value={stopLoss} onChange={e => setStopLoss(e.target.value)} /></label>
                <label>SESSION TAKE-PROFIT<input type="number" min="0.01" step="0.01" value={takeProfit} onChange={e => setTakeProfit(e.target.value)} /></label>
            </div>
            <div className="robot-bot__actions"><button className="robot-bot__start" onClick={start} disabled={!connected || running || connecting}>START ROBOT</button><button className="robot-bot__stop" onClick={stopBot} disabled={!running}>EMERGENCY STOP</button><button className="robot-bot__reconnect" onClick={() => void connect()} disabled={connecting}>RECONNECT</button></div>
            {error && <p className="robot-bot__error" role="alert">{error}</p>}
            {manualReview && <div className="robot-bot__review" role="alert">A trade response was interrupted. Check Deriv contract history before clearing this safety lock.<button onClick={resetReview}>I HAVE REVIEWED DERIV HISTORY</button></div>}
            <p className="robot-bot__status"><i className={running ? 'is-running' : ''} />{status}</p>
            <div className="robot-bot__account"><span>Account: {account?.account_id || 'Not connected'} · Balance: {balance === null ? '—' : balance.toFixed(2) + ' ' + (account?.currency || '')}</span><span>Live digit: <b>{lastDigit === null ? '—' : lastDigit}</b></span></div>
        </section>
        <section className="robot-bot__stats">
            <div><small>SESSION PROFIT</small><strong className={profit >= 0 ? 'positive' : 'negative'}>{profit.toFixed(2)} {account?.currency || 'USD'}</strong></div>
            <div><small>SETTLED TRADES</small><strong>{trades.length}</strong></div>
            <div><small>ACTIVE CONTRACT</small><strong>{stageRef.current === 'settle' ? '1' : '0'}</strong></div>
        </section>
        <section className="robot-bot__history"><div className="robot-bot__section-title"><div><small>REAL DERIV SETTLEMENTS</small><h2>Trade history</h2></div><b>{trades.length} RECENT</b></div>
            {trades.length === 0 ? <p>No settled Robot Bot trades yet.</p> : trades.map(row => <div className="robot-bot__trade" key={row.id}><span><b>{row.status.toUpperCase()}</b><small>Entry digit {row.digit} · {row.id}</small></span><span>{row.stake.toFixed(2)} {account?.currency || 'USD'}</span><strong className={row.profit >= 0 ? 'positive' : 'negative'}>{row.profit >= 0 ? '+' : ''}{row.profit.toFixed(2)}</strong></div>)}
        </section>
        <p className="robot-bot__disclaimer">Robot Bot trades DIGITUNDER barrier 8 only after a fresh final digit 9. A trigger is not a prediction or a guarantee. Deriv may reject quotes or purchases, and trading can result in loss. Start in Demo first.</p>
    </main>;
}
