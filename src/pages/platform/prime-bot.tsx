import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import {
    analyzeSmartTrader, buildSmartTraderProposal, validateSmartTraderProposal,
    type SmartTraderOptions, type SmartTraderTick, type SmartTraderSignal,
} from '@/flash-bot/intelligence/smart-trader-engine';
import {
    canPrimeBotTrade, loadPrimeBotRisk, persistPrimeBotRisk, recordPrimeBotSettlement,
    DEFAULT_PRIME_BOT_RISK_LIMITS, type PrimeBotRiskState,
} from './prime-bot-risk';
import './prime-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const initialSignal: SmartTraderSignal = {
    decision: 'NO_TRADE', contractType: '', estimatedProbability: null, lowerConfidenceBound: null,
    breakEvenProbability: null, expectedNet: null, samples: 0, reason: 'Connect a demo account and select a market and contract.',
};

type Market = { symbol: string; display_name: string; market?: string; submarket?: string; pip_size?: number };
type Contract = { contract_type: string; contract_category?: string; contract_category_display?: string; contract_display?: string; min_contract_duration?: string; max_contract_duration?: string; expiry_type?: string };

export default function PrimeBot() {
    const socket = useRef<WebSocket | null>(null);
    const ticksRef = useRef<SmartTraderTick[]>([]);
    const running = useRef(false);
    const buying = useRef(false);
    const openContract = useRef<string | null>(null);
    const openContractSubscription = useRef<string | null>(null);
    const settledContractIds = useRef<Set<string>>(new Set());
    const req = useRef(10);
    const lastProposalEpoch = useRef(0);
    const proposalPending = useRef(false);
    const portfolioReconciled = useRef(false);
    const riskRef = useRef<PrimeBotRiskState>({ day: new Date().toISOString().slice(0, 10), dailyNet: 0, consecutiveLosses: 0, halted: false });
    const [riskState, setRiskState] = useState<PrimeBotRiskState>(riskRef.current);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [markets, setMarkets] = useState<Market[]>([]);
    const [contracts, setContracts] = useState<Contract[]>([]);
    const [symbol, setSymbol] = useState('');
    const [contractType, setContractType] = useState('');
    const [duration, setDuration] = useState('1');
    const [durationUnit, setDurationUnit] = useState<'t' | 's' | 'm'>('t');
    const [stake, setStake] = useState('0.35');
    const [barrier, setBarrier] = useState('2');
    const [barrier2, setBarrier2] = useState('');
    const [balance, setBalance] = useState('--');
    const [currency, setCurrency] = useState('USD');
    const [connected, setConnected] = useState(false);
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState('CONNECT A DERIV DEMO ACCOUNT');
    const [signal, setSignal] = useState(initialSignal);
    const [history, setHistory] = useState<SmartTraderTick[]>([]);
    const [payout, setPayout] = useState<number | null>(null);
    const [lastTrade, setLastTrade] = useState('No trades this session');
    const [net, setNet] = useState(0);

    const optionsRef = useRef({ symbol, contractType, currency, stake, duration, durationUnit, barrier, barrier2, markets });
    optionsRef.current = { symbol, contractType, currency, stake, duration, durationUnit, barrier, barrier2, markets };

    const send = useCallback((payload: Record<string, unknown>) => {
        if (socket.current?.readyState !== WebSocket.OPEN) return false;
        socket.current.send(JSON.stringify({ ...payload, req_id: ++req.current }));
        return true;
    }, []);

    const disconnect = useCallback(() => {
        running.current = false;
        buying.current = false;
        openContract.current = null;
        openContractSubscription.current = null;
        portfolioReconciled.current = false;
        socket.current?.close();
        socket.current = null;
        setConnected(false);
    }, []);

    const connect = useCallback(async (selected: DerivAccount, token: string) => {
        disconnect();
        try {
            riskRef.current = loadPrimeBotRisk(window.localStorage, selected.account_id);
        } catch {
            riskRef.current = { day: new Date().toISOString().slice(0, 10), dailyNet: 0, consecutiveLosses: 3, halted: true };
        }
        setRiskState(riskRef.current);
        portfolioReconciled.current = false;
        setLoading(true);
        setStatus('CONNECTING TO DERIV DEMO');
        try {
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(token, selected.account_id);
            const ws = new WebSocket(url);
            socket.current = ws;
            ws.onopen = () => {
                if (socket.current !== ws) return;
                setConnected(true);
                setAccount(selected);
                setCurrency(selected.currency);
                setBalance(selected.balance);
                setStatus('CONNECTED · DEMO ONLY');
                setLoading(false);
                ws.send(JSON.stringify({ active_symbols: 'brief', product_type: 'basic', req_id: ++req.current }));
                ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++req.current }));
                // Do not permit a new purchase until Deriv confirms the current open-contract portfolio.
                ws.send(JSON.stringify({ portfolio: 1, req_id: ++req.current }));
            };
            ws.onmessage = event => {
                if (socket.current !== ws) return;
                let msg: any;
                try { msg = JSON.parse(String(event.data)); } catch { return; }
                if (msg.error) { proposalPending.current = false; buying.current = false; setStatus(msg.error.message || 'DERIV API ERROR'); return; }
                if (msg.msg_type === 'active_symbols') {
                    const rows = (msg.active_symbols || []).filter((m: Market) => m.symbol && m.display_name);
                    setMarkets(rows);
                    if (!symbol && rows[0]) setSymbol(rows[0].symbol);
                }
                if (msg.msg_type === 'portfolio') {
                    const active = (msg.portfolio?.contracts || []).filter((item: any) => item.contract_id && !item.is_sold);
                    if (active.length > 1) {
                        // Several existing positions cannot be safely tracked as one bot-owned contract.
                        // Keep the bot locked until the user closes them and reconnects.
                        openContract.current = 'MULTIPLE';
                        setLastTrade(`${active.length} EXISTING OPEN CONTRACTS · MANUAL REVIEW REQUIRED`);
                    } else if (active.length === 1) {
                        const existingId = String(active[0].contract_id);
                        openContract.current = existingId;
                        setLastTrade(`EXISTING CONTRACT ${existingId} · RECONCILED`);
                        send({ proposal_open_contract: 1, contract_id: Number(existingId), subscribe: 1 });
                    }
                    portfolioReconciled.current = true;
                    setStatus(active.length > 1 ? 'MULTIPLE OPEN POSITIONS · CLOSE ALL AND RECONNECT' : active.length === 1 ? 'EXISTING POSITION FOUND · NO NEW TRADES' : 'PORTFOLIO RECONCILED · DEMO READY');
                }
                if (msg.msg_type === 'balance') {
                    setBalance(Number(msg.balance?.balance || 0).toFixed(2));
                    if (msg.balance?.currency) setCurrency(msg.balance.currency);
                }
                if (msg.msg_type === 'contracts_for') {
                    const rows = (msg.contracts_for?.available || []) as Contract[];
                    setContracts(rows);
                    setContractType(current => rows.some(c => c.contract_type === current) ? current : (rows[0]?.contract_type || ''));
                }
                if (msg.msg_type === 'history') {
                    const prices = msg.history?.prices || [];
                    const times = msg.history?.times || [];
                    const current = optionsRef.current;
                    const decimals = current.markets.find(m => m.symbol === current.symbol)?.pip_size ?? 2;
                    const parsed = prices.map((quote: number, i: number) => ({
                        quote: Number(quote), digit: Math.abs(Math.round(Number(quote) * Math.pow(10, decimals))) % 10, epoch: Number(times[i] || i),
                    }));
                    ticksRef.current = parsed.slice(-1000);
                    setHistory(ticksRef.current);
                    setStatus(running.current ? 'AI SCANNING · DEMO' : 'MARKET DATA READY');
                }
                if (msg.msg_type === 'tick' && msg.tick) {
                    const quote = Number(msg.tick.quote);
                    const current = optionsRef.current;
                    const pip = current.markets.find(m => m.symbol === current.symbol)?.pip_size ?? 2;
                    const item = { quote, digit: Math.abs(Math.round(quote * Math.pow(10, pip))) % 10, epoch: Number(msg.tick.epoch) };
                    ticksRef.current = [...ticksRef.current.slice(-999), item];
                    setHistory(ticksRef.current);
                    if (running.current && portfolioReconciled.current && canPrimeBotTrade(riskRef.current, Number(optionsRef.current.stake)).allowed && !buying.current && !proposalPending.current && !openContract.current && ticksRef.current.length >= 200 && item.epoch - lastProposalEpoch.current >= 5) {
                        const current = optionsRef.current;
                        const opts: SmartTraderOptions = { symbol: current.symbol, contractType: current.contractType, currency: current.currency, stake: Number(current.stake), duration: Number(current.duration), durationUnit: current.durationUnit, barrier: current.barrier, barrier2: current.barrier2 };
                        const preview = buildSmartTraderProposal(opts);
                        lastProposalEpoch.current = item.epoch;
                        proposalPending.current = true;
                        send(preview);
                    }
                }
                if (msg.msg_type === 'proposal' && msg.proposal && running.current && portfolioReconciled.current && !buying.current && !openContract.current) {
                    proposalPending.current = false;
                    const current = optionsRef.current;
                    const opts: SmartTraderOptions = { symbol: current.symbol, contractType: current.contractType, currency: current.currency, stake: Number(current.stake), duration: Number(current.duration), durationUnit: current.durationUnit, barrier: current.barrier, barrier2: current.barrier2 };
                    const p = msg.proposal;
                    setPayout(Number(p.payout));
                    const analysis = analyzeSmartTrader(ticksRef.current, opts, Number(p.payout));
                    setSignal(analysis);
                    const validation = validateSmartTraderProposal(p, opts);
                    const riskCheck = canPrimeBotTrade(riskRef.current, opts.stake);
                    if (!riskCheck.allowed) {
                        running.current = false;
                        setStatus('RISK PAUSE · ' + riskCheck.reason);
                    } else if (analysis.decision === 'TRADE' && validation.valid) {
                        buying.current = true;
                        setStatus('SIGNAL QUALIFIED · BUYING DEMO CONTRACT');
                        send({ buy: p.id, price: Number(p.ask_price) });
                    } else {
                        setStatus('NO TRADE · WAITING FOR BETTER EVIDENCE');
                    }
                }
                if (msg.msg_type === 'buy' && msg.buy?.contract_id) {
                    const id = String(msg.buy.contract_id);
                    openContract.current = id;
                    buying.current = false;
                    setLastTrade('DEMO CONTRACT ' + id + ' OPEN');
                    setStatus('CONTRACT OPEN · MONITORING SETTLEMENT');
                    send({ proposal_open_contract: 1, contract_id: Number(id), subscribe: 1 });
                }
                if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
                    const c = msg.proposal_open_contract;
                    if (msg.subscription?.id) openContractSubscription.current = String(msg.subscription.id);
                    const settledId = String(c.contract_id || '');
                    if (c.is_sold && settledId && !settledContractIds.current.has(settledId)) {
                        settledContractIds.current.add(settledId);
                        if (openContractSubscription.current) {
                            send({ forget: openContractSubscription.current });
                            openContractSubscription.current = null;
                        }
                        const profit = Number(c.profit || 0);
                        const settled = recordPrimeBotSettlement(riskRef.current, profit);
                        riskRef.current = settled;
                        setRiskState(settled);
                        let persisted = false;
                        try { persisted = persistPrimeBotRisk(window.localStorage, selected.account_id, settled); } catch { persisted = false; }
                        if (!persisted) {
                            const halted = { ...settled, halted: true };
                            riskRef.current = halted;
                            setRiskState(halted);
                            running.current = false;
                        }
                        setNet(value => value + profit);
                        setLastTrade((profit >= 0 ? 'WIN ' : 'LOSS ') + (profit >= 0 ? '+' : '') + profit.toFixed(2) + ' ' + currency);
                        openContract.current = null;
                        buying.current = false;
                        const riskCheck = canPrimeBotTrade(riskRef.current, Number(optionsRef.current.stake));
                        if (!riskCheck.allowed) {
                            running.current = false;
                            setStatus('RISK PAUSE · ' + riskCheck.reason);
                        } else {
                            setStatus(running.current ? 'SETTLED · RESUMING ANALYSIS' : 'CONTRACT SETTLED');
                        }
                    }
                }
            };
            ws.onerror = () => { setStatus('CONNECTION ERROR'); setLoading(false); };
            ws.onclose = () => { setConnected(false); setLoading(false); if (!running.current) setStatus('DISCONNECTED'); };
        } catch (error) {
            setLoading(false);
            setStatus(error instanceof Error ? error.message : 'DEMO CONNECTION FAILED');
        }
    }, [barrier, barrier2, contractType, currency, disconnect, duration, durationUnit, markets, send, stake, symbol]);
    // The function above is stable enough for the socket's event lifetime; avoid auto-connecting on render.
    const authorize = async () => {
        setLoading(true);
        try {
            const auth = getAuthInfo();
            if (auth?.access_token) {
                const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
                const demo = accounts.find(a => a.account_type === 'demo');
                if (!demo) throw new Error('No Deriv demo account was returned.');
                await connect(demo, auth.access_token);
                return;
            }
            sessionStorage.setItem('seven7_prime_return_to', '/prime-bot');
            await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        } catch (error) {
            setLoading(false);
            setStatus(error instanceof Error ? error.message : 'DERIV AUTHORIZATION FAILED');
        }
    };

    useEffect(() => {
        const authHandler = async () => {
            const auth = getAuthInfo();
            if (!auth?.access_token) return;
            try {
                const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
                const demo = accounts.find(a => a.account_type === 'demo');
                if (demo) await connect(demo, auth.access_token);
            } catch (error) { setStatus(error instanceof Error ? error.message : 'DEMO CONNECTION FAILED'); }
        };
        window.addEventListener('seven7-deriv-authorized', authHandler);
        return () => { window.removeEventListener('seven7-deriv-authorized', authHandler); disconnect(); };
    }, [connect, disconnect]);

    useEffect(() => {
        if (connected && symbol) {
            setContracts([]);
            setContractType('');
            send({ contracts_for: symbol, currency, product_type: 'basic' });
            send({ ticks_history: symbol, count: 500, end: 'latest', style: 'ticks' });
            send({ ticks: symbol, subscribe: 1 });
        }
    }, [connected, symbol, currency, send]);

    const start = () => {
        if (!connected || !portfolioReconciled.current || openContract.current || !symbol || !contractType || Number(stake) <= 0 || !Number.isInteger(Number(duration)) || Number(duration) < 1) return;
        try {
            const options: SmartTraderOptions = { symbol, contractType, currency, stake: Number(stake), duration: Number(duration), durationUnit, barrier, barrier2 };
            buildSmartTraderProposal(options);
            const riskCheck = canPrimeBotTrade(riskRef.current, options.stake);
            if (!riskCheck.allowed) throw new Error(riskCheck.reason);
            if (durationUnit !== 't') throw new Error('Automatic AI execution currently supports tick-duration models only. Choose ticks; other duration types remain disabled until their models are validated.');
            running.current = true;
            proposalPending.current = false;
            setSignal(initialSignal);
            setStatus('AI SCANNING · DEMO ONLY');
            if (ticksRef.current.length >= 200) { proposalPending.current = true; send(buildSmartTraderProposal(options)); }
        } catch (error) { setStatus(error instanceof Error ? error.message : 'INVALID SETTINGS'); }
    };
    const stop = () => {
        running.current = false;
        proposalPending.current = false;
        setStatus(openContract.current ? 'STOPPED · OPEN CONTRACT WILL STILL SETTLE' : 'BOT STOPPED');
    };

    return (
        <main className='prime-bot'>
            <header className='prime-header'>
                <Link to='/' className='prime-brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /><span><b>SEVEN 7</b><small>INTELLIGENT TRADING</small></span></Link>
                <nav><Link to='/'>Home</Link><Link to='/funds'>Funds</Link><Link to='/bots'>Bots</Link></nav>
                <span className='prime-live'><i />{connected ? 'DEMO CONNECTED' : 'OFFLINE'}</span>
            </header>
            <section className='prime-hero'><div><small>SEVEN 7 · SMARTTRADER-STYLE TERMINAL</small><h1>Prime Bot</h1><p>Choose your market and contract. Prime Bot analyses the selected setup and can automatically trade qualifying signals on your Deriv demo account.</p></div><b>DEMO MODE</b></section>
            <section className='prime-layout'>
                <div className='prime-main'>
                    <div className='prime-card'>
                        <div className='prime-card-heading'><div><small>MARKET & CONTRACT</small><h2>Trade configuration</h2></div><span>{connected ? (portfolioReconciled.current ? 'PORTFOLIO VERIFIED' : 'VERIFYING PORTFOLIO') : 'NOT CONNECTED'}</span></div>
                        <div className='prime-fields'>
                            <label>MARKET<select value={symbol} onChange={e => setSymbol(e.target.value)} disabled={!connected}><option value=''>Select market</option>{markets.map(m => <option key={m.symbol} value={m.symbol}>{m.display_name}</option>)}</select></label>
                            <label>CONTRACT TYPE<select value={contractType} onChange={e => setContractType(e.target.value)} disabled={!contracts.length}><option value=''>Select contract</option>{contracts.map(c => <option key={c.contract_type} value={c.contract_type}>{c.contract_display || c.contract_type} · {c.contract_type}</option>)}</select></label>
                            <label>DURATION<input type='number' min='1' step='1' value={duration} onChange={e => setDuration(e.target.value)} /></label>
                            <label>UNIT<select value={durationUnit} onChange={e => setDurationUnit(e.target.value as 't'|'s'|'m')}><option value='t'>Ticks</option><option value='s'>Seconds</option><option value='m'>Minutes</option></select></label>
                            <label>STAKE ({currency})<input type='number' min='0.01' step='0.01' value={stake} onChange={e => setStake(e.target.value)} /></label>
                            <label>BARRIER / PREDICTION<input value={barrier} onChange={e => setBarrier(e.target.value)} placeholder='Required for digit/barrier contracts' /></label>
                            <label>SECOND BARRIER<input value={barrier2} onChange={e => setBarrier2(e.target.value)} placeholder='For range contracts' /></label>
                        </div>
                        <p className='prime-hint'>Risk guard: max daily loss {DEFAULT_PRIME_BOT_RISK_LIMITS.maxDailyLoss.toFixed(2)} {currency} and ${DEFAULT_PRIME_BOT_RISK_LIMITS.maxConsecutiveLosses} consecutive losses. Current daily net: {riskState.dailyNet.toFixed(2)} {currency}; consecutive losses: ${riskState.consecutiveLosses}. State persists in this browser for this Deriv account. A daily reset uses UTC. The available contract list is loaded from Deriv for the selected market. Some contract families need additional dedicated analysis and remain NO TRADE until validated.</p>
                        <div className='prime-buttons'><button onClick={authorize} disabled={loading || connected}>{loading ? 'CONNECTING…' : connected ? 'DEMO CONNECTED' : 'CONNECT DERIV DEMO'}</button><button className='prime-start' onClick={start} disabled={!connected || !portfolioReconciled.current || !!openContract.current || running.current || !contractType || !canPrimeBotTrade(riskState, Number(stake)).allowed}>▶ START AUTO TRADING</button><button className='prime-stop' onClick={stop} disabled={!connected}>STOP</button></div>
                    </div>
                    <div className='prime-card'>
                        <div className='prime-card-heading'><div><small>LIVE MARKET DATA</small><h2>Recent price movement</h2></div><span>{history.length} OBSERVATIONS</span></div>
                        <div className='prime-chart'>{history.slice(-36).map((t,i) => <i key={t.epoch + '-' + i} style={{height: (12 + Math.min(76, Math.abs(t.quote - (history[Math.max(0, history.length-36)].quote || t.quote)) * 100)) + '%'}} />)}</div>
                        <div className='prime-price'><span>Latest quote</span><b>{history.length ? history[history.length-1].quote : '--'}</b><span>Last digit: {history.length ? history[history.length-1].digit : '--'}</span></div>
                    </div>
                </div>
                <aside className='prime-side'>
                    <div className='prime-card prime-account'><small>DEMO ACCOUNT BALANCE</small><strong>{balance} <em>{currency}</em></strong><span>{account?.account_id || 'Not connected'}</span><div>{status}</div></div>
                    <div className='prime-card prime-signal'><small>PRIME AI DECISION</small><h2>{signal.decision}</h2><p>{signal.reason}</p><dl><dt>Selected contract</dt><dd>{contractType || '--'}</dd><dt>Estimated probability</dt><dd>{signal.estimatedProbability === null ? '--' : (signal.estimatedProbability*100).toFixed(1)+'%'}</dd><dt>Conservative lower bound</dt><dd>{signal.lowerConfidenceBound === null ? '--' : (signal.lowerConfidenceBound*100).toFixed(1)+'%'}</dd><dt>Break-even probability</dt><dd>{signal.breakEvenProbability === null ? '--' : (signal.breakEvenProbability*100).toFixed(1)+'%'}</dd><dt>Proposal payout</dt><dd>{payout === null ? '--' : payout.toFixed(2)+' '+currency}</dd><dt>Evidence samples</dt><dd>{signal.samples}</dd></dl></div>
                    <div className='prime-card'><small>SESSION PERFORMANCE</small><strong className={net >= 0 ? 'prime-positive' : 'prime-negative'}>{net >= 0 ? '+' : ''}{net.toFixed(2)} {currency}</strong><p>{lastTrade}</p></div>
                </aside>
            </section>
            <footer className='prime-footer'>SEVEN 7 PRIME BOT · FIXED STAKE · NO MARTINGALE · DEMO ONLY</footer>
        </main>
    );
}
