import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { evaluateMarketRegimeEntryGate } from '@/services/market-regime-intelligence.service';
import {
    analyzeDigitCandidates, analyzeSmartTrader, buildSmartTraderProposal, validateSmartTraderProposal,
    type SmartTraderOptions, type SmartTraderTick, type SmartTraderSignal,
} from '@/flash-bot/intelligence/smart-trader-engine';
import './prime-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const initialSignal: SmartTraderSignal = {
    decision: 'NO_TRADE', contractType: '', estimatedProbability: null, lowerConfidenceBound: null,
    breakEvenProbability: null, expectedNet: null, samples: 0, reason: 'Connect a demo account and select a market and contract.',
};

type Market = { symbol: string; display_name: string; market?: string; submarket?: string; pip_size?: number };
type Contract = { contract_type: string; contract_category?: string; contract_category_display?: string; contract_display?: string; min_contract_duration?: string; max_contract_duration?: string; expiry_type?: string };

export default function PrimeBot() {
    const initialParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const initialContract = initialParams?.get('contract') || '';
    const socket = useRef<WebSocket | null>(null);
    const ticksRef = useRef<SmartTraderTick[]>([]);
    const proposalSamples = useRef<SmartTraderTick[]>([]);
    const running = useRef(false);
    const buying = useRef(false);
    const openContract = useRef<string | null>(null);
    const req = useRef(10);
    const lastProposalEpoch = useRef(0);
    const proposalPending = useRef(false);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [markets, setMarkets] = useState<Market[]>([]);
    const [contracts, setContracts] = useState<Contract[]>([]);
    const [symbol, setSymbol] = useState('');
    const [contractType, setContractType] = useState(initialContract);
    const [duration, setDuration] = useState('1');
    const [durationUnit, setDurationUnit] = useState<'t' | 's' | 'm'>('t');
    const [stake, setStake] = useState('0.35');
    const [barrier, setBarrier] = useState(initialParams?.get('barrier') || (initialContract === 'DIGITMATCH' ? '7' : '2'));
    const [barrier2, setBarrier2] = useState('');
    const [balance, setBalance] = useState('--');
    const [currency, setCurrency] = useState('USD');
    const [connected, setConnected] = useState(false);
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState('CONNECT A DERIV DEMO ACCOUNT');
    const [signal, setSignal] = useState(initialSignal);
    const [marketRegime, setMarketRegime] = useState('INSUFFICIENT DATA');
    const [history, setHistory] = useState<SmartTraderTick[]>([]);
    const [payout, setPayout] = useState<number | null>(null);
    const [lastTrade, setLastTrade] = useState('No trades this session');
    const [net, setNet] = useState(0);
    const [digitScan, setDigitScan] = useState<ReturnType<typeof analyzeDigitCandidates> | null>(null);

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
        proposalSamples.current = [];
        openContract.current = null;
        socket.current?.close();
        socket.current = null;
        setConnected(false);
        setMarketRegime('INSUFFICIENT DATA');
    }, []);

    const connect = useCallback(async (selected: DerivAccount, token: string) => {
        disconnect();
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
            };
            ws.onmessage = event => {
                if (socket.current !== ws) return;
                let msg: any;
                try { msg = JSON.parse(String(event.data)); } catch { return; }
                if (msg.error) { proposalPending.current = false; proposalSamples.current = []; buying.current = false; setStatus(msg.error.message || 'DERIV API ERROR'); return; }
                if (msg.msg_type === 'active_symbols') {
                    const rows = (msg.active_symbols || []).filter((m: Market) => m.symbol && m.display_name);
                    setMarkets(rows);
                    if (!symbol && rows[0]) setSymbol(rows[0].symbol);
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
                    const regimeGate = evaluateMarketRegimeEntryGate(ticksRef.current);
                    setMarketRegime(regimeGate.metrics.label);
                    if (running.current && regimeGate.allowed && !buying.current && !proposalPending.current && !openContract.current && ticksRef.current.length >= 200 && item.epoch - lastProposalEpoch.current >= 5) {
                        const current = optionsRef.current;
                        const opts: SmartTraderOptions = { symbol: current.symbol, contractType: current.contractType, currency: current.currency, stake: Number(current.stake), duration: Number(current.duration), durationUnit: current.durationUnit, barrier: current.barrier, barrier2: current.barrier2 };
                        const preview = buildSmartTraderProposal(opts);
                        proposalSamples.current = [...ticksRef.current];
                        lastProposalEpoch.current = item.epoch;
                        proposalPending.current = true;
                        send(preview);
                    }
                }
                if (msg.msg_type === 'proposal' && msg.proposal && running.current && !buying.current && !openContract.current) {
                    proposalPending.current = false;
                    const current = optionsRef.current;
                    const opts: SmartTraderOptions = { symbol: current.symbol, contractType: current.contractType, currency: current.currency, stake: Number(current.stake), duration: Number(current.duration), durationUnit: current.durationUnit, barrier: current.barrier, barrier2: current.barrier2 };
                    const p = msg.proposal;
                    setPayout(Number(p.payout));
                    const analysis = analyzeSmartTrader(proposalSamples.current, opts, Number(p.payout));
                    proposalSamples.current = [];
                    const regimeGate = evaluateMarketRegimeEntryGate(ticksRef.current);
                    setMarketRegime(regimeGate.metrics.label);
                    const validation = validateSmartTraderProposal(p, opts);
                    if (!regimeGate.allowed) {
                        setSignal({ ...analysis, decision: 'NO_TRADE', reason: regimeGate.reason });
                        setStatus('MARKET REGIME BLOCKED · STAND ASIDE');
                    } else if (analysis.decision === 'TRADE' && validation.valid) {
                        setSignal(analysis);
                        buying.current = true;
                        setStatus('SIGNAL QUALIFIED · BUYING DEMO CONTRACT');
                        send({ buy: p.id, price: Number(p.ask_price) });
                    } else {
                        setSignal(analysis);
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
                    if (c.is_sold) {
                        const profit = Number(c.profit || 0);
                        setNet(value => value + profit);
                        setLastTrade((profit >= 0 ? 'WIN ' : 'LOSS ') + (profit >= 0 ? '+' : '') + profit.toFixed(2) + ' ' + currency);
                        openContract.current = null;
                        buying.current = false;
                        setStatus(running.current ? 'SETTLED · RESUMING ANALYSIS' : 'CONTRACT SETTLED');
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
            sessionStorage.setItem('seven7_prime_return_to', '/smart-trader');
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
            ticksRef.current = [];
            setHistory([]);
            setDigitScan(null);
            setContracts([]);
            setContractType('');
            send({ contracts_for: symbol, currency, product_type: 'basic' });
            send({ ticks_history: symbol, count: 500, end: 'latest', style: 'ticks' });
            send({ ticks: symbol, subscribe: 1 });
        }
    }, [connected, symbol, currency, send]);

    const scanDigits = () => {
        if (durationUnit !== 't') {
            setDigitScan({
                contractType, candidates: [], best: null,
                reason: 'AI digit analysis currently supports tick expiry only. Choose Ticks to run expiry-aligned analysis.',
                trainingSamples: 0, testSamples: 0, recentSamples: 0, horizon: Number(duration),
            });
            return;
        }
        const result = analyzeDigitCandidates(ticksRef.current, contractType, Number(duration));
        setDigitScan(result);
        if (result.best) {
            setBarrier(result.best.barrier);
            setStatus('AI SCAN COMPLETE · REVIEW LIVE PAYOUT BEFORE TRADING');
        } else {
            setStatus('AI SCAN NEEDS MORE DATA');
        }
    };

    const start = () => {
        if (!connected || !symbol || !contractType || Number(stake) <= 0 || !Number.isInteger(Number(duration)) || Number(duration) < 1) return;
        try {
            const options: SmartTraderOptions = { symbol, contractType, currency, stake: Number(stake), duration: Number(duration), durationUnit, barrier, barrier2 };
            buildSmartTraderProposal(options);
            if (durationUnit !== 't') throw new Error('Automatic AI execution currently supports tick-duration models only. Choose ticks; other duration types remain disabled until their models are validated.');
            running.current = true;
            proposalPending.current = false;
            setSignal(initialSignal);
            setStatus('AI SCANNING · DEMO ONLY');
            if (ticksRef.current.length >= 200) {
                proposalSamples.current = [...ticksRef.current];
                proposalPending.current = true;
                send(buildSmartTraderProposal(options));
            }
        } catch (error) { setStatus(error instanceof Error ? error.message : 'INVALID SETTINGS'); }
    };
    const stop = () => {
        running.current = false;
        proposalPending.current = false;
        proposalSamples.current = [];
        setStatus(openContract.current ? 'STOPPED · OPEN CONTRACT WILL STILL SETTLE' : 'BOT STOPPED');
    };

    return (
        <main className='prime-bot'>
            <header className='prime-header'>
                <Link to='/' className='prime-brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /><span><b>SEVEN 7</b><small>INTELLIGENT TRADING</small></span></Link>
                <nav><Link to='/'>Home</Link><Link to='/funds'>Funds</Link><Link to='/bots'>Bots</Link></nav>
                <span className='prime-live'><i />{connected ? 'DEMO CONNECTED' : 'OFFLINE'}</span>
            </header>
            <section className='prime-hero'><div><small>SEVEN 7 · SMART TRADER · AI ANALYSIS TERMINAL</small><h1>Smart Trader</h1><p>Connect Deriv inside SEVEN 7, select a market and contract, then run AI Analysis to compare expiry-aligned historical outcomes, confidence bounds and recent stability before reviewing any demo trade.</p></div><b>DEMO MODE</b></section>
            <section className='prime-layout'>
                <div className='prime-main'>
                    <div className='prime-card'>
                        <div className='prime-card-heading'><div><small>MARKET & CONTRACT</small><h2>Trade configuration</h2></div><span>{connected ? 'CONNECTED' : 'NOT CONNECTED'}</span></div>
                        <div className='prime-fields'>
                            <label>MARKET<select value={symbol} onChange={e => setSymbol(e.target.value)} disabled={!connected}><option value=''>Select market</option>{markets.map(m => <option key={m.symbol} value={m.symbol}>{m.display_name}</option>)}</select></label>
                            <label>CONTRACT TYPE<select value={contractType} onChange={e => { setContractType(e.target.value); setDigitScan(null); }} disabled={!contracts.length}><option value=''>Select contract</option>{contracts.map(c => <option key={c.contract_type} value={c.contract_type}>{c.contract_display || c.contract_type} · {c.contract_type}</option>)}</select></label>
                            <label>DURATION<input type='number' min='1' step='1' value={duration} onChange={e => { setDuration(e.target.value); setDigitScan(null); }} /></label>
                            <label>UNIT<select value={durationUnit} onChange={e => setDurationUnit(e.target.value as 't'|'s'|'m')}><option value='t'>Ticks</option><option value='s'>Seconds</option><option value='m'>Minutes</option></select></label>
                            <label>STAKE ({currency})<input type='number' min='0.01' step='0.01' value={stake} onChange={e => setStake(e.target.value)} /></label>
                            <label>BARRIER / PREDICTION<input value={barrier} onChange={e => setBarrier(e.target.value)} placeholder='Required for digit/barrier contracts' /></label>
                            <label>SECOND BARRIER<input value={barrier2} onChange={e => setBarrier2(e.target.value)} placeholder='For range contracts' /></label>
                        </div>
                        <p className='prime-hint'>The available contract list is loaded from Deriv for the selected market. Some contract families need additional dedicated analysis and remain NO TRADE until validated.</p>
                        <div className='prime-buttons'><button onClick={authorize} disabled={loading || connected}>{loading ? 'CONNECTING…' : connected ? 'DERIV CONNECTED' : 'CONNECT WITH DERIV'}</button><button className='prime-scan-button' onClick={scanDigits} disabled={!contractType || history.length < 200}>✦ RUN AI ANALYSIS</button><button className='prime-start' onClick={start} disabled={!connected || running.current || !contractType}>▶ START AUTO TRADING</button><button className='prime-stop' onClick={stop} disabled={!connected}>STOP</button></div>
                    </div>
                    <div className='prime-card'>
                        <div className='prime-card-heading'><div><small>LIVE MARKET DATA</small><h2>Recent price movement</h2></div><span>{history.length} OBSERVATIONS</span></div>
                        <div className='prime-chart'>{history.slice(-36).map((t,i) => <i key={t.epoch + '-' + i} style={{height: (12 + Math.min(76, Math.abs(t.quote - (history[Math.max(0, history.length-36)].quote || t.quote)) * 100)) + '%'}} />)}</div>
                        <div className='prime-price'><span>Latest quote</span><b>{history.length ? history[history.length-1].quote : '--'}</b><span>Last digit: {history.length ? history[history.length-1].digit : '--'}</span></div>
                    </div>
                    <div className='prime-card prime-digit-scan'>
                        <div className='prime-card-heading'><div><h2>AI analysis results</h2></div><span>{digitScan ? 'ANALYSIS COMPLETE' : 'READY TO ANALYZE'}</span></div>
                        <p className='prime-scan-context'>Selected contract: <b>{contractType || 'Choose a contract type'}</b> · Expiry: <b>{duration} {durationUnit}</b> · Available ticks: <b>{history.length}</b></p>
                        {digitScan ? <>
                            <p className='prime-scan-reason'>{digitScan.reason}</p>
                            {digitScan.best ? <div className='prime-best-digit'><span>TOP HISTORICAL BARRIER · REVIEW BEFORE USE</span><b>{digitScan.best.barrier}</b><small>{(digitScan.best.estimatedProbability * 100).toFixed(1)}% test-window frequency · {(digitScan.best.lowerConfidenceBound * 100).toFixed(1)}% Wilson lower bound</small><small>Training {(digitScan.best.trainingProbability * 100).toFixed(1)}% · Recent {(digitScan.best.recentProbability * 100).toFixed(1)}% · Stability {(digitScan.best.stability * 100).toFixed(1)}%</small></div> : null}
                            <div className='prime-analysis-meta'><span>Training outcomes <b>{digitScan.trainingSamples}</b></span><span>Test outcomes <b>{digitScan.testSamples}</b></span><span>Recent window <b>{digitScan.recentSamples}</b></span><span>Expiry horizon <b>{digitScan.horizon} ticks</b></span></div>{digitScan.candidates.slice(0, 5).map((candidate, index) => <div className='prime-digit-row' key={candidate.barrier}><span>#{index + 1} · Barrier {candidate.barrier}</span><b>{(candidate.estimatedProbability * 100).toFixed(1)}%</b><small>Lower bound {(candidate.lowerConfidenceBound * 100).toFixed(1)}% · Training {(candidate.trainingProbability * 100).toFixed(1)}% · Recent {(candidate.recentProbability * 100).toFixed(1)}% · Stability {(candidate.stability * 100).toFixed(1)}%</small></div>)}
                        </> : <p className='prime-scan-reason'>Select a digit contract, collect at least 200 ticks, then press RUN AI ANALYSIS. The engine compares expiry-aligned outcomes across training, out-of-sample and recent windows. The top-ranked barrier is copied into the prediction field for your review.</p>}
                        <small className='prime-scan-disclaimer'>Historical frequencies are descriptive, not guaranteed next-tick probabilities or proof of an edge. The analysis button does not place a trade. Auto execution remains demo-only and requires a fresh Deriv proposal plus the existing conservative expected-value gate.</small>
                    </div>
                </div>
                <aside className='prime-side'>
                    <div className='prime-card prime-account'><small>DEMO ACCOUNT BALANCE</small><strong>{balance} <em>{currency}</em></strong><span>{account?.account_id || 'Not connected'}</span><div>{status}</div></div>
                    <div className='prime-card'><small>MARKET REGIME GUARD</small><strong>{marketRegime}</strong><p>Automatic demo entries are blocked unless the latest 120-tick regime is STABLE / OBSERVE. CAUTION, STAND ASIDE and insufficient data all block new proposals and purchases.</p></div>
                    <div className='prime-card prime-signal'><small>SMART TRADER DECISION</small><h2>{signal.decision}</h2><p>{signal.reason}</p><dl><dt>Selected contract</dt><dd>{contractType || '--'}</dd><dt>Estimated probability</dt><dd>{signal.estimatedProbability === null ? '--' : (signal.estimatedProbability*100).toFixed(1)+'%'}</dd><dt>Conservative lower bound</dt><dd>{signal.lowerConfidenceBound === null ? '--' : (signal.lowerConfidenceBound*100).toFixed(1)+'%'}</dd><dt>Break-even probability</dt><dd>{signal.breakEvenProbability === null ? '--' : (signal.breakEvenProbability*100).toFixed(1)+'%'}</dd><dt>Proposal payout</dt><dd>{payout === null ? '--' : payout.toFixed(2)+' '+currency}</dd><dt>Evidence samples</dt><dd>{signal.samples}</dd></dl></div>
                    <div className='prime-card'><small>SESSION PERFORMANCE</small><strong className={net >= 0 ? 'prime-positive' : 'prime-negative'}>{net >= 0 ? '+' : ''}{net.toFixed(2)} {currency}</strong><p>{lastTrade}</p></div>
                </aside>
            </section>
            <footer className='prime-footer'>SEVEN 7 SMART TRADER · AI ANALYSIS · FIXED STAKE · DEMO ONLY</footer>
        </main>
    );
}
