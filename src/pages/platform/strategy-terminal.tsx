import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import type { NewStrategyId } from '@/flash-bot/intelligence/strategy-engine-core';
import './strategy-terminal.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';

const engines = {
    parity: { number: '02', name: 'Parity Intelligence', subtitle: 'Even / Odd', contracts: 'DIGITEVEN · DIGITODD', duration: '1 tick', detail: 'Independent digit-parity outcomes with chronological holdout evidence.' },
    'rise-fall': { number: '03', name: 'Rise / Fall', subtitle: 'Price direction', contracts: 'CALL · PUT', duration: '1 tick', detail: 'Independent entry-to-expiry price-direction evidence for CALL and PUT.' },
    asian: { number: '04', name: 'Asian Up / Down', subtitle: 'Five-tick average context', contracts: 'ASIANU · ASIAND', duration: 'Exactly 5 ticks', detail: 'Five-tick average-price evaluation including the entry spot.' },
    'in-out': { number: '05', name: 'In / Out', subtitle: 'Ends Between / Ends Outside', contracts: 'EXPIRYRANGE · EXPIRYMISS', duration: '5 ticks', detail: 'Expiry displacement evaluated against explicit ascending barrier offsets.' },
} as const;

const initialSnapshot: StrategyBotSnapshot = {
    active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD',
    phase: 'OFFLINE', sampleCount: 0, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
    completedTrades: 0, consecutiveLosses: 0, dailyNet: 0, lastReason: 'Connect a Deriv demo account to begin.', history: [],
};

export default function StrategyTerminal() {
    const { strategyId } = useParams();
    const validId = strategyId && Object.prototype.hasOwnProperty.call(engines, strategyId)
        ? strategyId as NewStrategyId : null;
    const engine = validId ? engines[validId] : null;
    const socketRef = useRef<WebSocket | null>(null);
    const sessionRef = useRef<StrategyBotSession | null>(null);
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
        socketRef.current?.close();
        setConnecting(true);
        setStatus('GENERATING SECURE DEMO LINK');
        try {
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, selected.account_id);
            const ws = new WebSocket(url);
            socketRef.current = ws;
            ws.onopen = () => {
                if (socketRef.current !== ws) return;
                const session = new StrategyBotSession(validId, ws, setSnapshot, selected.account_id);
                sessionRef.current = session;
                session.setConnected(true);
                session.requestAccountSync();
                setAccount(selected);
                setStatus('CONNECTED · DEMO');
                setConnecting(false);
            };
            ws.onmessage = event => {
                if (socketRef.current !== ws) return;
                try { sessionRef.current?.handleMessage(JSON.parse(String(event.data))); } catch { /* Ignore malformed socket frames. */ }
            };
            ws.onerror = () => {
                if (socketRef.current !== ws) return;
                sessionRef.current?.setConnected(false);
                setStatus('CONNECTION ERROR');
                setConnecting(false);
            };
            ws.onclose = () => {
                if (socketRef.current !== ws) return;
                sessionRef.current?.setConnected(false);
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
        if (!validId || !sessionRef.current) return;
        const amount = Number(stake);
        const lower = Number(lowerBarrier), upper = Number(upperBarrier);
        const result = sessionRef.current.start('demo', {
            stake: amount,
            currency: snapshot.currency,
            maxDailyLoss: Number(maxDailyLoss),
            maxConsecutiveLosses: Number(maxLosses),
            ...(validId === 'in-out' ? { barriers: { lowerBarrier: lower, upperBarrier: upper } } : {}),
        });
        setStatus(result.started ? 'SCANNING · DEMO ONLY' : 'START BLOCKED');
    };

    const stopBot = () => {
        sessionRef.current?.stop('Emergency STOP pressed. New purchases are blocked; an accepted buy or open contract will still be reconciled and settled.');
        setStatus('STOPPED');
    };

    if (!engine || !validId) {
        return <main className='seven-strategy-terminal'><Link to='/bots'>← Back to strategy selector</Link><h1>Strategy not found</h1></main>;
    }

    return (
        <main className='seven-strategy-terminal'>
            <header className='seven-strategy-terminal__header'>
                <Link to='/bots' className='seven-strategy-terminal__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link><Link to='/bots'>All strategies</Link></nav>
            </header>
            <section className='seven-strategy-terminal__intro'>
                <div className='seven-strategy-terminal__eyebrow'>SEVEN 7 · INDEPENDENT ENGINE · {engine.number}</div>
                <h1>{engine.name}</h1>
                <p>{engine.subtitle} · {engine.contracts}</p>
                <p>{engine.detail}</p>
            </section>
            <section className='seven-strategy-terminal__status' role='status'>
                <span>DEMO ACCOUNT ONLY · {status}</span>
                <h2>{snapshot.phase === 'SCANNING' ? 'Market intelligence is running.' : snapshot.phase === 'OPEN_CONTRACT' ? 'Demo contract is open.' : 'Connect and verify your Deriv demo account.'}</h2>
                <p>{snapshot.lastReason}</p>
                <div className='seven-strategy-terminal__connection'>
                    <span>{account ? 'Demo account connected' : 'No demo account connected'}</span>
                    <b>{account ? account.account_id : '—'}</b>
                    <span>Balance</span>
                    <b>{snapshot.balance === null ? '--' : snapshot.balance.toFixed(2) + ' ' + snapshot.currency}</b>
                    <button onClick={authorizeDemo} disabled={connecting}>{connecting ? 'CONNECTING…' : account ? 'RECONNECT DEMO' : 'CONNECT DERIV DEMO'}</button>
                </div>
            </section>
            <section className='seven-strategy-terminal__grid'>
                <article><small>CONTRACT DURATION</small><b>{engine.duration}</b></article>
                <article><small>MARKETS WITH VERIFIED DATA</small><b>{snapshot.eligibleMarkets}</b></article>
                <article><small>MAXIMUM OBSERVED HISTORY</small><b>{snapshot.sampleCount} ticks</b></article>
                <article><small>COMPLETED DEMO CONTRACTS</small><b>{snapshot.completedTrades}</b></article>
                <article><small>CONSECUTIVE LOSSES</small><b>{snapshot.consecutiveLosses} / {maxLosses}</b></article>
                <article><small>SESSION NET P/L</small><b>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {snapshot.currency}</b></article>
            </section>
            <section className='seven-strategy-terminal__safeguards'>
                <h2>Fixed-stake demo controls</h2>
                <div className='seven-strategy-terminal__fields'>
                    <label>STAKE ({snapshot.currency})<input type='number' min='0.35' step='0.01' value={stake} onChange={event => setStake(event.target.value)} /></label>
                    <label>MAX DAILY LOSS ({snapshot.currency})<input type='number' min='0.35' step='0.01' value={maxDailyLoss} onChange={event => setMaxDailyLoss(event.target.value)} /></label>
                    <label>MAX CONSECUTIVE LOSSES (1–3)<input type='number' min='1' max='3' step='1' value={maxLosses} onChange={event => setMaxLosses(event.target.value)} /></label>
                    {validId === 'in-out' && <>
                        <label>LOWER BARRIER OFFSET<input type='number' step='any' value={lowerBarrier} onChange={event => setLowerBarrier(event.target.value)} placeholder='Required offset' /></label>
                        <label>UPPER BARRIER OFFSET<input type='number' step='any' value={upperBarrier} onChange={event => setUpperBarrier(event.target.value)} placeholder='Required offset' /></label>
                    </>}
                </div>
                <div className='seven-strategy-terminal__actions'>
                    <button onClick={startBot} disabled={!snapshot.connected || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>START DEMO BOT</button>
                    <button onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>EMERGENCY STOP</button>
                </div>
                <p>One open contract maximum. Same stake after wins and losses. No martingale, no automatic loss chasing, no real-account purchases. The daily and consecutive-loss counters persist for this browser tab's session.</p>
            </section>
            <section className='seven-strategy-terminal__safeguards'>
                <h2>Trade activity</h2>
                {snapshot.history.length ? snapshot.history.map(item => (
                    <div className='seven-strategy-terminal__history' key={item.contractId}>
                        <span>{item.status.toUpperCase()} · {item.contractType} · contract {item.contractId}</span>
                        <b>{item.pnl >= 0 ? '+' : ''}{item.pnl.toFixed(2)} {snapshot.currency}</b>
                    </div>
                )) : <p>No settled demo contracts yet. The bot stands aside when its evidence or proposal gates fail.</p>}
            </section>
            <section className='seven-strategy-terminal__safeguards'>
                <h2>Safety and activation status</h2>
                <ul>
                    <li>Only Deriv demo accounts are accepted by this workspace.</li>
                    <li>Each market must pass active-symbol and exact strategy-contract availability checks.</li>
                    <li>At least 150 independent ticks, stable market regime, chronological holdout evidence and positive conservative expected value are required.</li>
                    <li>Every proposal must be fresh, streamed, match the selected contract, market, fixed stake and expiry, and clear balance checks.</li>
                    <li>One open contract maximum; portfolio reconciliation blocks trading when an existing contract is present.</li>
                    <li>Stopping blocks new signals but does not cancel an accepted buy or prematurely close an open contract.</li>
                </ul>
                <p>Demo execution is enabled for testing only. A successful build does not guarantee profitable trades or authorize real-money activation.</p>
            </section>
            <footer><Link to='/bots'>← Return to all five strategies</Link><span>SEVEN 7 · No guaranteed returns</span></footer>
        </main>
    );
}
