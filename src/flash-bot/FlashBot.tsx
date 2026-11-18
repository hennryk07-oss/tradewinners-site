import React, { useEffect, useRef, useState } from 'react';
import { handleOAuthCallback, cleanupUrl, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import './flash-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const INDICES = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];

type AuthData = { access_token: string; [key: string]: unknown };
type Contract = { profit?: number; is_sold?: boolean; status?: string };

export default function FlashBot() {
    const socket = useRef<WebSocket | null>(null);
    const tokenRef = useRef<string | null>(null);
    const [status, setStatus] = useState('Offline');
    const [engine, setEngine] = useState('IDLE');
    const [balance, setBalance] = useState('0.00');
    const [currency, setCurrency] = useState('USD');
    const [connected, setConnected] = useState(false);
    const [stake, setStake] = useState('53');
    const [runs, setRuns] = useState('10');
    const [target, setTarget] = useState('10');
    const [martingale, setMartingale] = useState('2');
    const [maxLoss, setMaxLoss] = useState('2');
    const [progress, setProgress] = useState(0);
    const [currentStake, setCurrentStake] = useState(0);
    const [profit, setProfit] = useState(0);
    const [symbol, setSymbol] = useState('Volatility 10 (1s)');
    const [contractType, setContractType] = useState('Digit Over');
    const [prediction, setPrediction] = useState('2');
    const [outcome, setOutcome] = useState('Waiting...');
    const [pl, setPl] = useState('---');
    const [activeTab, setActiveTab] = useState<'bot'|'history'>('bot');
    const [logs, setLogs] = useState<string[]>([]);

    const addLog = (line: string) => setLogs(old => [`${new Date().toLocaleTimeString()} · ${line}`, ...old].slice(0, 30));

    const connectSocket = (websocketUrl: string) => {
        socket.current?.close();
        const ws = new WebSocket(websocketUrl);
        socket.current = ws;
        ws.onopen = () => {
            setConnected(true);
            setStatus('Live Connected');
            addLog('Authenticated Deriv WebSocket connected');
            ws.send(JSON.stringify({ balance: 1, subscribe: 1 }));
            ws.send(JSON.stringify({ ticks: 'R_10', subscribe: 1 }));
        };
        ws.onmessage = event => {
            let data: any;
            try {
                data = JSON.parse(event.data);
            } catch {
                addLog('Received an unreadable response from Deriv.');
                return;
            }
            if (data.error) {
                setStatus(data.error.message || 'Connection error');
                setConnected(false);
                addLog(data.error.message || 'Deriv connection error');
                return;
            }
            if (data.msg_type === 'authorize' && data.authorize) {
                setBalance(Number(data.authorize.balance || 0).toFixed(2));
                setCurrency(data.authorize.currency || 'USD');
            }
            if (data.msg_type === 'balance' && data.balance) {
                setBalance(Number(data.balance.balance || 0).toFixed(2));
                setCurrency(data.balance.currency || currency);
            }
            if (data.msg_type === 'tick' && data.tick) {
                setSymbol(data.tick.symbol || 'Market connected');
            }
            if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract?.is_sold) {
                const c = data.proposal_open_contract as Contract;
                addLog(`Contract settled: ${c.status || 'closed'} · P/L ${Number(c.profit || 0).toFixed(2)}`);
            }
        };
        ws.onerror = () => {
            setConnected(false);
            setStatus('Connection error');
            addLog('Deriv WebSocket connection failed. Please reconnect.');
        };
        ws.onclose = () => {
            setConnected(false);
            setStatus('Disconnected');
        };
    };

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.has('code')) {
            (async () => {
                try {
                    const auth = await handleOAuthCallback(window.location.href, {
                        clientId: APP_ID,
                        redirectUri: window.location.origin,
                        scopes: 'trade',
                    }) as AuthData;
                    if (auth?.access_token) {
                        // OAuth access tokens must first be exchanged for an account-specific
                        // WebSocket OTP. Do not send the OAuth token to the legacy authorize API.
                        const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
                        if (!accounts.length) throw new Error('No Deriv trading accounts were returned.');
                        DerivWSAccountsService.storeAccounts(accounts);
                        const activeId = localStorage.getItem('active_loginid');
                        const account = (activeId && accounts.find(item => item.account_id === activeId)) || accounts[0];
                        localStorage.setItem('active_loginid', account.account_id);
                        localStorage.setItem('account_type', account.account_type);
                        setBalance(Number(account.balance || 0).toFixed(2));
                        setCurrency(account.currency || 'USD');
                        addLog(`Deriv account ${account.account_id} authorised. Requesting secure WebSocket session...`);
                        const websocketUrl = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, account.account_id);
                        connectSocket(websocketUrl);
                    }
                } catch (e) {
                    setStatus(e instanceof Error ? e.message : 'Authorization failed');
                } finally {
                    cleanupUrl(window.location.origin);
                }
            })();
        }
        return () => socket.current?.close();
    }, []);

    const connectAccount = async () => {
        try {
            // Use the same Deriv OAuth 2.0 + PKCE flow as the original app.
            // This creates and stores fresh state/code-verifier values before redirecting.
            await initiateLogin({
                clientId: APP_ID,
                redirectUri: window.location.origin,
                scopes: 'trade',
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unable to start Deriv authorization';
            setStatus(message);
            addLog(message);
        }
    };

    const start = () => {
        if (!connected || !socket.current || socket.current.readyState !== WebSocket.OPEN) {
            addLog('Connect a Deriv account before starting.');
            setStatus('Please connect your Deriv account');
            return;
        }
        // Monitoring is enabled. The supplied sample's order routine is not safe to run:
        // it randomly changes contract types and sends buy without a proposal/price workflow.
        // No live orders are sent from this initial build.
        setEngine('MONITORING');
        setCurrentStake(Number(stake) || 0);
        addLog('Market monitoring started. Automated order execution is disabled.');
    };

    const stop = () => {
        setEngine('IDLE');
        addLog('Bot monitoring stopped.');
    };

    return <main className="flash-app">
        <section className="flash-purple">
            <div className="flash-inner">
                <header className="flash-header">
                    <div className="flash-brand"><span className="flash-zap">ϟ</span><div><h1>Flash Bot</h1><p><i className={connected ? 'dot online' : 'dot'} />{status}</p></div></div>
                    <div className="flash-state"><small>STATUS</small><strong>{engine}</strong></div>
                </header>
                <div className="flash-stats">
                    <div className="glass"><small>COOLDOWN</small><b>0m 0s</b></div>
                    <div className="glass"><small>RESET</small><b>3h 17m</b></div>
                </div>
                <nav className="flash-tabs">
                    <button className={activeTab === 'bot' ? 'active' : ''} onClick={() => setActiveTab('bot')}>Trading Bot</button>
                    <button className={activeTab === 'history' ? 'active' : ''} onClick={() => setActiveTab('history')}>Trading History</button>
                </nav>
                {activeTab === 'bot' ? <>
                    <div className="flash-balance"><small>ACCOUNT BALANCE</small><div><strong>${balance}</strong><b>{currency}</b></div><span className="wallet">◈</span></div>
                    <section className="flash-config">
                        <h2>CONFIGURATION</h2>
                        <div className="flash-connect-row"><div><small>DERIV ACCOUNT</small><b>{connected ? 'Account connected' : 'Not connected'}</b></div><button onClick={connectAccount}>{connected ? 'Reconnect' : 'Connect Deriv'}</button></div>
                        <div className="flash-fields two">
                            <label>STAKE ({currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={e => setStake(e.target.value)} /></label>
                            <label>RUNS<input type="number" min="1" value={runs} onChange={e => setRuns(e.target.value)} /></label>
                            <label>TARGET ({currency})<input type="number" min="0" step="0.01" value={target} onChange={e => setTarget(e.target.value)} /></label>
                            <label>MARTINGALE<select value={martingale} onChange={e => setMartingale(e.target.value)}><option value="2">2x</option><option value="1.5">1.5x</option><option value="2.5">2.5x</option></select></label>
                        </div>
                        <label className="flash-single">MAX CONSECUTIVE LOSSES<input type="number" min="1" value={maxLoss} onChange={e => setMaxLoss(e.target.value)} /></label>
                        <p className="flash-caution">These are saved configuration values only. Martingale can rapidly increase losses; this build does not place trades.</p>
                    </section>
                </> : <div className="flash-history"><h2>Trading History</h2><p>No executed trades in this session.</p></div>}
            </div>
        </section>
        <div className="flash-actions"><button className="start" onClick={start}>▶ START BOT</button><button className="stop" onClick={stop}>■ STOP BOT</button></div>
        <section className="flash-white">
            <div className="flash-inner">
                <div className="activity-title"><span>⌁</span><h2>System Activity</h2></div>
                <div className="activity-cards">
                    <div><small>SESSION PROGRESS</small><b>{progress} / {runs || '10'}</b></div>
                    <div><small>CURRENT STAKE</small><b>${currentStake.toFixed(2)}</b></div>
                    <div><small>TOTAL PROFIT</small><b className="green">${profit.toFixed(2)}</b></div>
                </div>
                <section className="execution">
                    <div className="execution-grid">
                        <div><small>MARKET</small><b>Continuous</b></div><div><small>VOLATILITY</small><b>{symbol}</b></div>
                        <div><small>TRADE TYPE</small><b>{contractType}</b></div><div><small>CONTRACT</small><b>Digit Over</b></div>
                        <div><small>PREDICTION</small><b className="green">{prediction}</b></div><div><small>OUTCOME</small><b>{outcome}</b></div>
                    </div>
                    <div className="pl-row"><small>PROFIT / LOSS</small><b>{pl}</b></div>
                </section>
                <section className="flash-log"><h3>System log</h3>{logs.length ? logs.map((line, i) => <p key={i}>{line}</p>) : <p>Connect Deriv to view account and connection activity.</p>}</section>
                <p className="flash-disclaimer">Account data is read from Deriv after authorization. This initial build is monitoring-only; no contracts are purchased.</p>
            </div>
        </section>
    </main>;
}
