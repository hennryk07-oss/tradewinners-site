import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import {
    analyzeSmartTrader,
    buildSmartTraderProposal,
    validateSmartTraderProposal,
    type DerivContractAvailability,
    type SmartTraderOptions,
    type SmartTraderTick,
    type SmartTraderSignal,
} from '@/flash-bot/intelligence/smart-trader-engine';
import './smart-trader.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
type Market = { symbol: string; display_name: string; market_display_name?: string; submarket_display_name?: string; pip?: number };
type Pending = { resolve: (value: any) => void; reject: (reason: Error) => void };
type Trade = { id: number; type: string; symbol: string; stake: number; payout: number; pnl?: number; status: string };

const initialStatus = 'Connect a Deriv demo account to load markets and contract types.';

export default function SmartTrader() {
    const socketRef = useRef<WebSocket | null>(null);
    const pendingRef = useRef<Map<number, Pending>>(new Map());
    const reqRef = useRef(1);
    const ticksRef = useRef<SmartTraderTick[]>([]);
    const runningRef = useRef(false);
    const openContractRef = useRef<number | null>(null);
    const tradeLockRef = useRef(false);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [connecting, setConnecting] = useState(false);
    const [connected, setConnected] = useState(false);
    const [markets, setMarkets] = useState<Market[]>([]);
    const [contracts, setContracts] = useState<DerivContractAvailability[]>([]);
    const [symbol, setSymbol] = useState('');
    const [contractType, setContractType] = useState('');
    const [stake, setStake] = useState('0.35');
    const [duration, setDuration] = useState('1');
    const [durationUnit, setDurationUnit] = useState<'t' | 's' | 'm' | 'h' | 'd'>('t');
    const [barrier, setBarrier] = useState('5');
    const [barrier2, setBarrier2] = useState('8');
    const [multiplier, setMultiplier] = useState('10');
    const [growthRate, setGrowthRate] = useState('0.01');
    const [selectedTick, setSelectedTick] = useState('1');
    const [maxDailyLoss, setMaxDailyLoss] = useState('5');
    const [maxLosses, setMaxLosses] = useState('3');
    const [status, setStatus] = useState(initialStatus);
    const [ticks, setTicks] = useState<SmartTraderTick[]>([]);
    const [signal, setSignal] = useState<SmartTraderSignal | null>(null);
    const [proposalPreview, setProposalPreview] = useState<{ ask: number; payout: number; profit: number } | null>(null);
    const [trades, setTrades] = useState<Trade[]>([]);
    const [balance, setBalance] = useState<number | null>(null);
    const [currency, setCurrency] = useState('USD');
    const [autoMode, setAutoMode] = useState(false);
    const [dailyNet, setDailyNet] = useState(0);
    const [consecutiveLosses, setConsecutiveLosses] = useState(0);

    const send = useCallback((payload: Record<string, unknown>, expectedType?: string): Promise<any> => {
        const ws = socketRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Deriv connection is not open.'));
        const req_id = reqRef.current++;
        return new Promise((resolve, reject) => {
            const timeout = window.setTimeout(() => {
                pendingRef.current.delete(req_id);
                reject(new Error('Deriv request timed out. Please reconnect and try again.'));
            }, 12000);
            pendingRef.current.set(req_id, {
                resolve: value => { window.clearTimeout(timeout); pendingRef.current.delete(req_id); resolve(value); },
                reject: error => { window.clearTimeout(timeout); pendingRef.current.delete(req_id); reject(error); },
            });
            ws.send(JSON.stringify({ ...payload, req_id }));
        }).then(response => {
            if (response.error) throw new Error(response.error.message || 'Deriv request failed.');
            if (expectedType && response.msg_type !== expectedType) throw new Error('Unexpected Deriv response: ' + response.msg_type);
            return response;
        });
    }, []);

    const loadContracts = useCallback(async (market: string) => {
        if (!market) return;
        setStatus('Loading contracts available for selected market…');
        try {
            const response = await send({ contracts_for: market, currency }, 'contracts_for');
            const available = (response.contracts_for?.available || []) as DerivContractAvailability[];
            setContracts(available);
            setContractType(current => available.some(item => item.contract_type === current) ? current : (available[0]?.contract_type || ''));
            setStatus(available.length ? 'Market contracts loaded. Choose the contract type you want Smart Trader to evaluate.' : 'No contracts are currently available for this market.');
        } catch (error) {
            setStatus(error instanceof Error ? error.message : 'Could not load market contracts.');
            setContracts([]);
        }
    }, [currency, send]);

    const loadMarkets = useCallback(async () => {
        const response = await send({ active_symbols: 'full' }, 'active_symbols');
        const list = (response.active_symbols || []) as Market[];
        const sorted = list.filter(item => item.symbol && item.display_name).sort((a, b) => a.display_name.localeCompare(b.display_name));
        setMarkets(sorted);
        const first = sorted.find(item => item.symbol === symbol) || sorted.find(item => item.symbol === 'R_100') || sorted[0];
        if (first) {
            setSymbol(first.symbol);
            await loadContracts(first.symbol);
        }
    }, [loadContracts, send, symbol]);

    const onMessage = useCallback((event: MessageEvent) => {
        let data: any;
        try { data = JSON.parse(String(event.data)); } catch { return; }
        if (data.req_id && pendingRef.current.has(Number(data.req_id))) {
            const pending = pendingRef.current.get(Number(data.req_id))!;
            pending.resolve(data);
        }
        if (data.msg_type === 'tick' && data.tick) {
            const market = markets.find(item => item.symbol === data.tick.symbol);
            const precision = market?.pip ? Math.max(0, String(market.pip).split('.')[1]?.length || 0) : 2;
            const quote = Number(data.tick.quote);
            const digits = quote.toFixed(precision).replace('.', '');
            const digit = Number(digits.slice(-1));
            const next = { quote, digit, epoch: Number(data.tick.epoch) };
            ticksRef.current = [...ticksRef.current.slice(-599), next];
            setTicks(ticksRef.current);
        }
        if (data.msg_type === 'proposal' && data.proposal) {
            const ask = Number(data.proposal.ask_price);
            const payout = Number(data.proposal.payout);
            if (Number.isFinite(ask) && Number.isFinite(payout)) setProposalPreview({ ask, payout, profit: payout - ask });
        }
        if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract) {
            const contract = data.proposal_open_contract;
            if (contract.is_sold || contract.status === 'won' || contract.status === 'lost') {
                const pnl = Number(contract.profit || 0);
                setTrades(old => old.map(item => item.id === Number(contract.contract_id) ? { ...item, pnl, status: String(contract.status || 'settled') } : item));
                setDailyNet(old => old + pnl);
                setConsecutiveLosses(old => pnl < 0 ? old + 1 : 0);
                openContractRef.current = null;
                tradeLockRef.current = false;
                if (runningRef.current) setStatus('Contract settled. Re-evaluating the selected contract after the next market sample.');
            }
        }
        if (data.msg_type === 'buy' && data.buy) {
            const contractId = Number(data.buy.contract_id);
            openContractRef.current = contractId;
            setTrades(old => [{ id: contractId, type: contractType, symbol, stake: Number(data.buy.buy_price), payout: Number(data.buy.payout), status: 'open' }, ...old].slice(0, 20));
            void send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 }, 'proposal_open_contract').catch(error => setStatus(error.message));
            setStatus('Demo contract purchased. Monitoring settlement.');
        }
    }, [contractType, markets, send, symbol]);

    const connectDemo = useCallback(async (selected: DerivAccount, token: string) => {
        setConnecting(true);
        setStatus('Opening secure Deriv demo connection…');
        try {
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(token, selected.account_id);
            const ws = new WebSocket(url);
            socketRef.current?.close();
            socketRef.current = ws;
            ws.onmessage = onMessage;
            ws.onopen = async () => {
                if (socketRef.current !== ws) return;
                setConnected(true);
                setAccount(selected);
                setCurrency(selected.currency || 'USD');
                setBalance(Number(selected.balance));
                setStatus('Connected to Deriv demo. Loading active markets…');
                try { await loadMarkets(); } catch (error) { setStatus(error instanceof Error ? error.message : 'Market discovery failed.'); }
                setConnecting(false);
            };
            ws.onerror = () => { setConnected(false); setConnecting(false); setStatus('Deriv connection error.'); };
            ws.onclose = () => { setConnected(false); setConnecting(false); runningRef.current = false; setAutoMode(false); setStatus('Disconnected from Deriv. Automatic trading stopped.'); };
        } catch (error) {
            setConnecting(false);
            setStatus(error instanceof Error ? error.message : 'Could not connect to Deriv demo.');
        }
    }, [loadMarkets, onMessage]);

    const restore = useCallback(async () => {
        const auth = getAuthInfo();
        if (!auth?.access_token) return;
        try {
            const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
            DerivWSAccountsService.storeAccounts(accounts);
            const demo = accounts.find(item => item.account_type === 'demo' && item.account_id === localStorage.getItem('active_loginid'))
                || accounts.find(item => item.account_type === 'demo');
            if (demo) await connectDemo(demo, auth.access_token);
        } catch { setStatus('Could not restore Deriv demo session. Reconnect to continue.'); }
    }, [connectDemo]);

    useEffect(() => {
        void restore();
        window.addEventListener('seven7-deriv-authorized', restore);
        return () => {
            window.removeEventListener('seven7-deriv-authorized', restore);
            runningRef.current = false;
            socketRef.current?.close();
            pendingRef.current.forEach(item => item.reject(new Error('Smart Trader workspace closed.')));
            pendingRef.current.clear();
        };
    }, [restore]);

    const connect = async () => {
        const auth = getAuthInfo();
        if (!auth?.access_token) {
            sessionStorage.setItem('seven7_strategy_return_to', '/smart-trader');
            setConnecting(true);
            try { await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' }); }
            catch (error) { setConnecting(false); setStatus(error instanceof Error ? error.message : 'Deriv authorization failed.'); }
            return;
        }
        const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
        const demo = accounts.find(item => item.account_type === 'demo');
        if (!demo) { setStatus('No Deriv demo account found. Real accounts are not enabled in Smart Trader.'); return; }
        await connectDemo(demo, auth.access_token);
    };

    const changeMarket = async (next: string) => {
        setSymbol(next);
        setContracts([]);
        setContractType('');
        ticksRef.current = [];
        setTicks([]);
        setSignal(null);
        setProposalPreview(null);
        await loadContracts(next);
        await send({ ticks: next, subscribe: 1 }, 'tick').catch(() => undefined);
        await send({ ticks_history: next, count: 600, end: 'latest', style: 'ticks' }, 'history').then(response => {
            const history = (response.history?.prices || []).map((price: number, index: number) => {
                const precision = markets.find(item => item.symbol === next)?.pip ? Math.max(0, String(markets.find(item => item.symbol === next)?.pip).split('.')[1]?.length || 0) : 2;
                const digit = Number(Number(price).toFixed(precision).replace('.', '').slice(-1));
                return { quote: Number(price), digit, epoch: Number(response.history.times[index]) };
            });
            ticksRef.current = history;
            setTicks(history);
        }).catch(error => setStatus(error.message));
    };

    const buildOptions = (): SmartTraderOptions => ({
        symbol, contractType, currency, stake: Number(stake), duration: Number(duration), durationUnit,
        ...( ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'HIGHER', 'LOWER'].includes(contractType) ? { barrier } : {}),
        ...( ['EXPIRYRANGE', 'EXPIRYRANGEE', 'RANGE'].includes(contractType) ? { barrier, barrier2 } : {}),
        ...( ['MULTUP', 'MULTDOWN'].includes(contractType) ? { multiplier: Number(multiplier) } : {}),
        ...(contractType === 'ACCU' ? { growthRate: Number(growthRate) } : {}),
        ...( ['TICKHIGH', 'TICKLOW'].includes(contractType) ? { selectedTick: Number(selectedTick) } : {}),
    });

    const requestProposal = async (options: SmartTraderOptions) => {
        const request = buildSmartTraderProposal(options);
        const response = await send(request, 'proposal');
        const proposal = response.proposal;
        const validation = validateSmartTraderProposal(proposal, options);
        if (!validation.valid) throw new Error(validation.reason);
        setProposalPreview({ ask: Number(proposal.ask_price), payout: Number(proposal.payout), profit: Number(proposal.payout) - Number(proposal.ask_price) });
        return proposal;
    };

    const startAuto = async () => {
        if (!connected || !account || account.account_type !== 'demo') { setStatus('Connect a Deriv demo account first.'); return; }
        if (runningRef.current || tradeLockRef.current || openContractRef.current) return;
        if (!symbol || !contracts.some(item => item.contract_type === contractType)) { setStatus('Choose a contract type currently available for this market.'); return; }
        const options = buildOptions();
        if (!Number.isFinite(options.stake) || options.stake <= 0) { setStatus('Enter a valid fixed stake.'); return; }
        if (dailyNet <= -Math.abs(Number(maxDailyLoss)) || consecutiveLosses >= Number(maxLosses)) { setStatus('Risk limit reached. Automatic trading is blocked.'); return; }
        runningRef.current = true;
        setAutoMode(true);
        setStatus('AI analysing the selected market and contract. No trade will be forced.');
        try {
            if (ticksRef.current.length < 200) {
                const response = await send({ ticks_history: symbol, count: 600, end: 'latest', style: 'ticks' }, 'history');
                const precision = markets.find(item => item.symbol === symbol)?.pip ? Math.max(0, String(markets.find(item => item.symbol === symbol)?.pip).split('.')[1]?.length || 0) : 2;
                ticksRef.current = (response.history?.prices || []).map((price: number, index: number) => ({
                    quote: Number(price), digit: Number(Number(price).toFixed(precision).replace('.', '').slice(-1)), epoch: Number(response.history.times[index]),
                }));
                setTicks(ticksRef.current);
            }
            const proposal = await requestProposal(options);
            const analysis = analyzeSmartTrader(ticksRef.current, options, Number(proposal.payout));
            setSignal(analysis);
            if (analysis.decision !== 'TRADE') { setStatus('NO TRADE · ' + analysis.reason); runningRef.current = false; setAutoMode(false); return; }
            if (openContractRef.current || tradeLockRef.current) throw new Error('An open or pending contract already exists.');
            tradeLockRef.current = true;
            setStatus('Signal passed. Validating fresh proposal and submitting one demo purchase…');
            const freshProposal = await requestProposal(options);
            const freshAnalysis = analyzeSmartTrader(ticksRef.current, options, Number(freshProposal.payout));
            if (freshAnalysis.decision !== 'TRADE' || freshProposal.contract_type !== options.contractType) throw new Error('Signal or contract selection changed. Purchase blocked.');
            const bought = await send({ buy: String(freshProposal.id), price: Number(freshProposal.ask_price) }, 'buy');
            const contractId = Number(bought.buy.contract_id);
            openContractRef.current = contractId;
            setTrades(old => [{ id: contractId, type: options.contractType, symbol: options.symbol, stake: Number(bought.buy.buy_price), payout: Number(bought.buy.payout), status: 'open' }, ...old].slice(0, 20));
            await send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 }, 'proposal_open_contract');
            setStatus('Demo purchase accepted. Waiting for settlement; no second position will be opened.');
        } catch (error) {
            tradeLockRef.current = false;
            runningRef.current = false;
            setAutoMode(false);
            setStatus(error instanceof Error ? error.message : 'Smart Trader stopped after an execution error.');
        }
    };

    const stop = () => {
        runningRef.current = false;
        setAutoMode(false);
        setStatus(openContractRef.current ? 'Stopped. Existing demo contract will still be monitored to settlement.' : 'Automatic trading stopped. No new purchases will be made.');
    };

    const selectedMarket = markets.find(item => item.symbol === symbol);
    const selectedContract = contracts.find(item => item.contract_type === contractType);
    const needsBarrier = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'HIGHER', 'LOWER'].includes(contractType);
    const needsTwoBarriers = ['EXPIRYRANGE', 'EXPIRYRANGEE', 'RANGE'].includes(contractType);
    const needsMultiplier = ['MULTUP', 'MULTDOWN'].includes(contractType);

    return (
        <main className='seven-smart-trader'>
            <header className='seven-smart-trader__header'>
                <Link to='/' className='seven-smart-trader__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /><span>SMART TRADER</span></Link>
                <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link><Link to='/bots'>All bots</Link></nav>
                <span className={connected ? 'is-connected' : ''}>{connected ? 'DEMO CONNECTED' : 'NOT CONNECTED'}</span>
            </header>
            <section className='seven-smart-trader__hero'>
                <div><small>SEVEN 7 · UNIFIED TRADING WORKSPACE</small><h1>Smart <em>Trader.</em></h1><p>Choose your market and contract. AI evaluates the contract you selected and only trades when its evidence passes the safety gates.</p></div>
                <div className='seven-smart-trader__account'><small>DEMO ACCOUNT BALANCE</small><strong>{balance === null ? '—' : balance.toFixed(2)} <i>{currency}</i></strong><button onClick={connect} disabled={connecting}>{connecting ? 'CONNECTING…' : account ? 'RECONNECT DEMO' : 'CONNECT DERIV DEMO'}</button><small>{account?.account_id || 'Demo account only · Real-money trading disabled'}</small></div>
            </section>
            <section className='seven-smart-trader__grid'>
                <article className='seven-smart-trader__panel seven-smart-trader__config'>
                    <div className='seven-smart-trader__panel-title'><div><small>01 / CONFIGURATION</small><h2>Choose your trade</h2></div><b>FIXED STAKE</b></div>
                    <label>MARKET<select value={symbol} onChange={event => void changeMarket(event.target.value)} disabled={!connected}>{markets.map(item => <option key={item.symbol} value={item.symbol}>{item.display_name} · {item.symbol}</option>)}</select></label>
                    <label>CONTRACT TYPE<select value={contractType} onChange={event => { setContractType(event.target.value); setSignal(null); setProposalPreview(null); }} disabled={!contracts.length}>{contracts.map(item => <option key={item.contract_type} value={item.contract_type}>{item.contract_type}</option>)}</select></label>
                    <div className='seven-smart-trader__two'>
                        <label>DURATION<input type='number' min='1' step='1' value={duration} onChange={event => setDuration(event.target.value)} /></label>
                        <label>UNIT<select value={durationUnit} onChange={event => setDurationUnit(event.target.value as any)}><option value='t'>Ticks</option><option value='s'>Seconds</option><option value='m'>Minutes</option><option value='h'>Hours</option><option value='d'>Days</option></select></label>
                    </div>
                    <label>STAKE ({currency})<input type='number' min='0.01' step='0.01' value={stake} onChange={event => setStake(event.target.value)} /></label>
                    {needsBarrier && <label>{contractType.startsWith('DIGIT') ? 'PREDICTION DIGIT (0–9)' : 'BARRIER'}<input value={barrier} onChange={event => setBarrier(event.target.value)} /></label>}
                    {needsTwoBarriers && <div className='seven-smart-trader__two'><label>LOWER BARRIER<input value={barrier} onChange={event => setBarrier(event.target.value)} /></label><label>UPPER BARRIER<input value={barrier2} onChange={event => setBarrier2(event.target.value)} /></label></div>}
                    {needsMultiplier && <label>MULTIPLIER<input type='number' min='1' value={multiplier} onChange={event => setMultiplier(event.target.value)} /></label>}
                    {contractType === 'ACCU' && <label>GROWTH RATE<input type='number' min='0.01' step='0.01' value={growthRate} onChange={event => setGrowthRate(event.target.value)} /></label>}
                    {['TICKHIGH', 'TICKLOW'].includes(contractType) && <label>PREDICTED TICK<input type='number' min='1' step='1' value={selectedTick} onChange={event => setSelectedTick(event.target.value)} /></label>}
                    <div className='seven-smart-trader__risk'><label>MAX DAILY LOSS<input type='number' min='0.01' value={maxDailyLoss} onChange={event => setMaxDailyLoss(event.target.value)} /></label><label>MAX CONSECUTIVE LOSSES<input type='number' min='1' max='3' value={maxLosses} onChange={event => setMaxLosses(event.target.value)} /></label></div>
                    <p className='seven-smart-trader__contract-meta'>{selectedMarket?.display_name || 'Select a market'} · {selectedContract?.contract_type || 'No contract selected'} · Deriv availability list</p>
                </article>
                <article className='seven-smart-trader__panel'>
                    <div className='seven-smart-trader__panel-title'><div><small>02 / LIVE MARKET</small><h2>Market intelligence</h2></div><b>{ticks.length} TICKS</b></div>
                    <div className='seven-smart-trader__quote'>{ticks.length ? ticks[ticks.length - 1].quote.toFixed(selectedMarket?.pip ? String(selectedMarket.pip).split('.')[1]?.length || 2 : 2) : '—'}<small>Latest quote</small></div>
                    <div className='seven-smart-trader__spark'>{ticks.slice(-50).map((item, index) => <i key={index} style={{ height: (12 + (item.quote - Math.min(...ticks.slice(-50).map(t => t.quote))) / Math.max(0.0000001, Math.max(...ticks.slice(-50).map(t => t.quote)) - Math.min(...ticks.slice(-50).map(t => t.quote))) * 70) + '%' }} />)}</div>
                    <div className='seven-smart-trader__proposal'><div><small>LIVE PROPOSAL ASK</small><b>{proposalPreview ? proposalPreview.ask.toFixed(2) + ' ' + currency : '—'}</b></div><div><small>POTENTIAL PAYOUT</small><b>{proposalPreview ? proposalPreview.payout.toFixed(2) + ' ' + currency : '—'}</b></div><div><small>NET IF WON</small><b className='positive'>{proposalPreview ? '+' + proposalPreview.profit.toFixed(2) + ' ' + currency : '—'}</b></div></div>
                    <div className='seven-smart-trader__analysis'><small>AI DECISION</small><strong className={signal?.decision === 'TRADE' ? 'positive' : 'warning'}>{signal?.decision || 'WAITING FOR ANALYSIS'}</strong><p>{signal?.reason || 'Start Smart Trader to evaluate out-of-sample evidence for your selected contract. Unsupported contract models remain NO TRADE.'}</p>{signal && <div className='seven-smart-trader__metrics'><span>Estimated win rate: {signal.estimatedProbability === null ? '—' : (signal.estimatedProbability * 100).toFixed(1) + '%'}</span><span>Conservative bound: {signal.lowerConfidenceBound === null ? '—' : (signal.lowerConfidenceBound * 100).toFixed(1) + '%'}</span><span>Samples: {signal.samples}</span></div>}</div>
                    <div className='seven-smart-trader__actions'><button className='primary' onClick={startAuto} disabled={!connected || autoMode || !!openContractRef.current}>▶ START AUTO TRADER</button><button className='stop' onClick={stop} disabled={!autoMode}>■ STOP</button></div>
                    <div className='seven-smart-trader__status'>{status}</div>
                </article>
            </section>
            <section className='seven-smart-trader__panel seven-smart-trader__history'><div className='seven-smart-trader__panel-title'><div><small>03 / EXECUTION HISTORY</small><h2>Demo contracts</h2></div><b>NET {dailyNet.toFixed(2)} {currency}</b></div>
                <div className='seven-smart-trader__table'><div className='row head'><span>CONTRACT</span><span>MARKET</span><span>STAKE</span><span>STATUS / P&amp;L</span></div>{trades.length ? trades.map(item => <div className='row' key={item.id}><span>{item.type} · #{item.id}</span><span>{item.symbol}</span><span>{item.stake.toFixed(2)} {currency}</span><span>{item.status}{item.pnl !== undefined ? ' · ' + item.pnl.toFixed(2) : ''}</span></div>) : <p>No demo purchases yet.</p>}</div>
            </section>
            <footer>SEVEN 7 SMART TRADER · FIXED STAKE · ONE OPEN CONTRACT · DEMO ONLY</footer>
        </main>
    );
}
