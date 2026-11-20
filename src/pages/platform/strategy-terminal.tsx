import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import type { NewStrategyId } from '@/flash-bot/intelligence/strategy-engine-core';
import { DigitComboBotSession } from '@/flash-bot/intelligence/digit-combination-bot-session';
import type { DigitComboStrategyId } from '@/flash-bot/intelligence/digit-combination-engine';
type TerminalStrategyId = NewStrategyId | DigitComboStrategyId;
import '@/flash-bot/flash-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';

const legacyEngines: Record<NewStrategyId, { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }> = {
    parity: { number: '02', name: 'Even / Odd Intelligence', subtitle: 'Digit parity analysis', contracts: 'DIGITEVEN · DIGITODD', duration: '1 tick', detail: 'Compares both parity proposals against rolling strategy evidence. The engine stands aside when evidence or quote checks fail.' },
    'rise-fall': { number: '03', name: 'Rise / Fall', subtitle: 'Completed candle direction', contracts: 'CALL · PUT', duration: '1 tick', detail: 'A completed five-tick candle selects direction. MACD, RSI and Balance of Power are informational background indicators.' },
    asian: { number: '04', name: 'Asian Up / Down', subtitle: 'Five-tick Asian contracts', contracts: 'ASIANU · ASIAND', duration: '5 ticks', detail: 'Uses five-tick Asian contracts with separate evidence checks and strict streamed-quote validation.' },
    'in-out': { number: '05', name: 'In / Out Range', subtitle: 'Range and no-touch contracts', contracts: 'EXPIRYRANGE · EXPIRYMISS', duration: '5 ticks', detail: 'Requires explicit ascending lower and upper barrier offsets before scanning or requesting a proposal.' },
};

const digitComboEngines: Record<DigitComboStrategyId, { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }> = {
    'over2-under7': { number: '02', name: 'Over 2 / Under 7 Pro', subtitle: 'Two-sided digit strategy', contracts: 'DIGITOVER 2 · DIGITUNDER 7', duration: '1 tick', detail: 'Evaluates both exact digit contracts against an untouched historical holdout and fresh streamed Deriv proposals.' },
    'over5-under5': { number: '03', name: 'Over 5 / Under 5 Automated Pro', subtitle: 'Balanced digit barrier strategy', contracts: 'DIGITOVER 5 · DIGITUNDER 5', duration: '1 tick', detail: 'Evaluates Over 5 and Under 5 independently; equality with barrier 5 is not a win for either contract.' },
    'over3-under8': { number: '04', name: 'Over 3 / Under 8 Automated Scalper', subtitle: 'One-tick digit strategy', contracts: 'DIGITOVER 3 · DIGITUNDER 8', duration: '1 tick', detail: 'Requires Deriv contract availability, fresh quotes and conservative holdout evidence before a demo entry.' },
    'even-under7': { number: '06', name: 'Even / Under 7 AI Bot', subtitle: 'Parity and digit strategy', contracts: 'DIGITEVEN · DIGITUNDER 7', duration: '1 tick', detail: 'Compares parity and digit-under legs separately and selects only a leg that clears the proposal break-even gate.' },
    'odd-over1': { number: '07', name: 'Odd / Over 1 AI Bot', subtitle: 'Parity and digit strategy', contracts: 'DIGITODD · DIGITOVER 1', duration: '1 tick', detail: 'Compares parity and digit-over legs separately and requires a fresh, contract-matched streamed proposal.' },
};
const engines: Record<TerminalStrategyId, { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }> = {
    ...digitComboEngines,
    ...Object.fromEntries(Object.entries(legacyEngines).map(([key, value]) => [key, value])) as Record<NewStrategyId, { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }>,
};

const initialSnapshot: StrategyBotSnapshot = {
    active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD',
    phase: 'OFFLINE', sampleCount: 0, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
    completedTrades: 0, consecutiveLosses: 0, dailyNet: 0, lastReason: 'Connect a Deriv demo account to begin.', history: [],
};

export default function StrategyTerminal() {
    const { strategyId } = useParams();
    const validId = strategyId && Object.prototype.hasOwnProperty.call(engines, strategyId)
        ? strategyId as TerminalStrategyId : null;
    const engine = validId ? engines[validId] : null;
    const socketRef = useRef<WebSocket | null>(null);
    const sessionRef = useRef<StrategyBotSession | null>(null);
    const digitComboSessionRef = useRef<DigitComboBotSession | null>(null);
    const restoringRef = useRef(false);
    const [snapshot, setSnapshot] = useState<StrategyBotSnapshot>(initialSnapshot);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [status, setStatus] = useState('OFFLINE');
    const [connecting, setConnecting] = useState(false);
    const [stake, setStake] = useState('0.35');
    const [maxDailyLoss, setMaxDailyLoss] = useState('5.00');
    const [maxLosses, setMaxLosses] = useState('3');
    const [lowerBarrier, setLowerBarrier] = useState('');
    const [upperBarrier, setUpperBarrier] = useState('');

    const connectDemo = useCallback(async (selected: DerivAccount, accessToken: string) => {
        if (!validId) return;
        sessionRef.current?.stop('Replacing the demo connection.');
        digitComboSessionRef.current?.stop('Replacing the demo connection.');
        sessionRef.current = null;
        digitComboSessionRef.current = null;
        socketRef.current?.close();
        setConnecting(true);
        setStatus('GENERATING SECURE DEMO LINK');
        try {
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, selected.account_id);
            const ws = new WebSocket(url);
            socketRef.current = ws;
            ws.onopen = () => {
                if (socketRef.current !== ws) return;
                if (Object.prototype.hasOwnProperty.call(digitComboEngines, validId)) {
                    const session = new DigitComboBotSession(validId as DigitComboStrategyId, ws, setSnapshot, selected.account_id);
                    digitComboSessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                } else {
                    const session = new StrategyBotSession(validId as NewStrategyId, ws, setSnapshot, selected.account_id);
                    sessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                }
                setAccount(selected);
                setStatus('CONNECTED · DEMO');
                setConnecting(false);
            };
            ws.onmessage = event => {
                if (socketRef.current !== ws) return;
                try { const message = JSON.parse(String(event.data)); sessionRef.current?.handleMessage(message); digitComboSessionRef.current?.handleMessage(message); } catch { /* Ignore malformed socket frames. */ }
            };
            ws.onerror = () => {
                if (socketRef.current !== ws) return;
                sessionRef.current?.setConnected(false);
                digitComboSessionRef.current?.setConnected(false);
                setStatus('CONNECTION ERROR');
                setConnecting(false);
            };
            ws.onclose = () => {
                if (socketRef.current !== ws) return;
                sessionRef.current?.setConnected(false);
                digitComboSessionRef.current?.setConnected(false);
                setStatus('DISCONNECTED');
                setConnecting(false);
            };
        } catch (error) {
            setConnecting(false);
            setStatus('CONNECTION FAILED');
            setSnapshot(old => ({ ...old, lastReason: error instanceof Error ? error.message : 'Could not create the Deriv demo connection.' }));
        }
    }, [validId]);

    const restoreSession = useCallback(async () => {
        if (restoringRef.current || !validId) return;
        restoringRef.current = true;
        try {
            const auth = getAuthInfo();
            if (!auth?.access_token) {
                setStatus('AUTHORIZE DEMO ACCOUNT');
                return;
            }
            let accounts = DerivWSAccountsService.getStoredAccounts() || [];
            try { accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token); } catch { /* Try cached demo accounts. */ }
            const selected = accounts.find(item => item.account_type === 'demo' && item.account_id === localStorage.getItem('active_loginid'))
                || accounts.find(item => item.account_type === 'demo');
            if (!selected) {
                setStatus('NO DEMO ACCOUNT FOUND');
                setSnapshot(old => ({ ...old, lastReason: 'Deriv did not return a demo account. Authorize a demo account; real accounts are not accepted by these workspaces.' }));
                return;
            }
            await connectDemo(selected, auth.access_token);
        } finally {
            restoringRef.current = false;
        }
    }, [connectDemo, validId]);

    useEffect(() => {
        void restoreSession();
        window.addEventListener('seven7-deriv-authorized', restoreSession);
        return () => {
            window.removeEventListener('seven7-deriv-authorized', restoreSession);
            sessionRef.current?.stop('Workspace closed. Any open demo contract will settle normally.');
            digitComboSessionRef.current?.stop('Workspace closed. Any open demo contract will settle normally.');
            socketRef.current?.close();
            socketRef.current = null;
        };
    }, [restoreSession]);

    const authorizeDemo = async () => {
        sessionStorage.setItem('seven7_strategy_return_to', window.location.pathname);
        setConnecting(true);
        setStatus('OPENING DERIV AUTHORIZATION');
        try {
            await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        } catch (error) {
            setConnecting(false);
            setStatus('AUTHORIZATION FAILED');
            setSnapshot(old => ({ ...old, lastReason: error instanceof Error ? error.message : 'Deriv authorization could not be started.' }));
        }
    };

    const startBot = () => {
        if (!validId || (!sessionRef.current && !digitComboSessionRef.current)) return;
        const amount = Number(stake);
        const lower = Number(lowerBarrier), upper = Number(upperBarrier);
        const config = {
            stake: amount,
            currency: snapshot.currency,
            maxDailyLoss: Number(maxDailyLoss),
            maxConsecutiveLosses: Number(maxLosses),
            ...(validId === 'in-out' ? { barriers: { lowerBarrier: lower, upperBarrier: upper } } : {}),
        };
        const result = digitComboSessionRef.current?.start('demo', config) || sessionRef.current?.start('demo', config);
        setStatus(result?.started ? 'SCANNING · DEMO ONLY' : 'START BLOCKED');
    };

    const stopBot = () => {
        sessionRef.current?.stop('Emergency STOP pressed. New purchases are blocked; an accepted buy or open contract will still be reconciled and settled.');
        digitComboSessionRef.current?.stop('Emergency STOP pressed. New purchases are blocked; an accepted buy or open contract will still be reconciled and settled.');
        setStatus('STOPPED');
    };

    if (!engine || !validId) {
        return <main className='seven-strategy-terminal'><Link to='/bots'>← Back to strategy selector</Link><h1>Strategy not found</h1></main>;
    }

    return (
        <main className="flash-app seven-app">
            <header className="seven-topbar">
                <div className="seven-brand"><img className="seven-topbar-logo" src="/seven7-logo.svg" alt="SEVEN 7" /><div><h1>SEVEN 7 BOT</h1><p>SEVEN 7 PLATFORM WORKSPACE</p></div></div>
                <nav className="seven-topbar-links" aria-label="Platform navigation"><Link to="/">Platform Home</Link><Link to="/funds">Account &amp; Funds</Link><Link to="/bots">All bots</Link></nav>
                <div className="seven-status"><i className={snapshot.connected ? 'online' : ''}/>{snapshot.connected ? 'CONNECTED' : 'OFFLINE'}</div>
            </header>
            <main className="seven-dashboard">
                <section className="seven-overview">
                    <div className="seven-overview-heading"><div><small>TRADING TERMINAL</small><h2>{engine.name}</h2><p>{engine.subtitle} · {engine.contracts}</p></div><div className="seven-mode">DEMO</div></div>
                    <div className="seven-balance"><small>DEMO ACCOUNT BALANCE</small><div><strong>{snapshot.balance === null ? '--' : snapshot.balance.toFixed(2)}</strong><b>{snapshot.currency}</b></div><span>◈</span></div>
                    <div className="seven-account">
                        <div className="seven-account-bottom"><div><small>ACTIVE LOGIN</small><b>{account?.account_id || 'Not connected'}</b></div><button onClick={authorizeDemo} disabled={connecting}>{connecting ? 'CONNECTING…' : account ? 'RECONNECT DEMO' : 'CONNECT DERIV DEMO'}</button></div>
                    </div>
                </section>
                <section className="seven-controls">
                    <div className="seven-section-heading"><div><small>CONFIGURATION</small><h3>Trading parameters</h3></div><span>FIXED STAKE · DEMO</span></div>
                    <div className="seven-fields">
                        <label>STAKE PER PURCHASE ({snapshot.currency})<input type="number" min="0.01" step="0.01" value={stake} onChange={event => setStake(event.target.value)} /></label>
                        <label>MAX DAILY LOSS ({snapshot.currency})<input type="number" min="0.01" step="0.01" value={maxDailyLoss} onChange={event => setMaxDailyLoss(event.target.value)} /></label>
                        <label>MAX CONSECUTIVE LOSSES<input type="number" min="1" max="3" step="1" value={maxLosses} onChange={event => setMaxLosses(event.target.value)} /></label>
                        {validId === 'in-out' && <><label>LOWER BARRIER OFFSET<input type="number" step="0.1" value={lowerBarrier} onChange={event => setLowerBarrier(event.target.value)} placeholder="-0.5" /></label><label>UPPER BARRIER OFFSET<input type="number" step="0.1" value={upperBarrier} onChange={event => setUpperBarrier(event.target.value)} placeholder="0.5" /></label></>}
                    </div>
                    <div className="seven-actions"><button className="seven-start" onClick={startBot} disabled={!snapshot.connected || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>▶ START BOT</button><button className="seven-stop" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>■ STOP BOT</button></div>
                </section>
                <section className="seven-live">
                    <div className="seven-section-heading"><div><small>EXECUTION MONITOR</small><h3>Live trade status</h3></div><span className={snapshot.phase === 'SCANNING' ? 'scanning' : ''}>{snapshot.phase}</span></div>
                    <div className="seven-trade-grid">
                        <div><small>SELECTED MARKET</small><b>{snapshot.selectedMarket ? 'AI-selected market' : 'Scanning markets'}</b></div>
                        <div><small>STRATEGY</small><b>{engine.contracts}</b></div>
                        <div><small>CONTRACT DURATION</small><b>{engine.duration.toUpperCase()}</b></div>
                        <div><small>MARKET DATA</small><b>{snapshot.sampleCount} ticks</b></div>
                        <div><small>ELIGIBLE MARKETS</small><b>{snapshot.eligibleMarkets}</b></div>
                        <div><small>COMPLETED TRADES</small><b>{snapshot.completedTrades}</b></div>
                        <div><small>CONSECUTIVE LOSSES</small><b>{snapshot.consecutiveLosses} / {maxLosses}</b></div>
                        <div><small>SESSION NET P/L</small><b className={snapshot.dailyNet >= 0 ? 'seven-green' : 'seven-red'}>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {snapshot.currency}</b></div>
                    </div>
                    <div className="seven-ai-scan"><div className="seven-radar"><i>✦</i></div><div><b>{engine.name.toUpperCase()} ENGINE</b><p>{engine.detail}</p><p>{snapshot.lastReason}</p></div></div>
                    
                </section>
                <section className="seven-history">
                    <div className="seven-section-heading"><div><small>RECENT ACTIVITY</small><h3>Trade results</h3></div><span>{snapshot.history.length} SETTLED</span></div>
                    {snapshot.history.length ? snapshot.history.map(item => <div className="seven-history-row" key={item.contractId}><span>{item.status.toUpperCase()} · {item.contractType} · {item.symbol === snapshot.selectedMarket ? 'AI-selected market' : 'market'}</span><b className={item.pnl >= 0 ? 'seven-green' : 'seven-red'}>{item.pnl >= 0 ? '+' : ''}{item.pnl.toFixed(2)} {snapshot.currency}</b></div>) : <p className="seven-empty">No completed trades yet.</p>}
                </section>
                <footer className="seven-footer">SEVEN 7 BOT <span>·</span> {engine.contracts} · FIXED-STAKE DEMO EXECUTION</footer>
            </main>
        </main>
    );
}
