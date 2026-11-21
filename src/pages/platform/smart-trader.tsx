import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { useApiBase } from '@/hooks/useApiBase';
import { isDemoAccount } from '@/utils/account-helpers';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { api_base } from '@/external/bot-skeleton';
import { buildAuthorizationUrl, SMART_TRADER_APP_ID, getSmartTraderRedirectUri } from '@/external/deriv-core';
import { getSmartTraderAuthInfo } from '@/external/deriv-core/auth/storage';
import { buildSmartTraderProposal, validateSmartTraderProposal, type SmartTraderOptions } from '@/flash-bot/intelligence/smart-trader-engine';
import './smart-trader.scss';

type ContractOption = { value: string; label: string; group: string; barrier?: 'digit' | 'price' | 'range' };
const CONTRACTS: ContractOption[] = [
    { value: 'CALL', label: 'Rise', group: 'Rise / Fall' },
    { value: 'PUT', label: 'Fall', group: 'Rise / Fall' },
    { value: 'HIGHER', label: 'Higher', group: 'Higher / Lower', barrier: 'price' },
    { value: 'LOWER', label: 'Lower', group: 'Higher / Lower', barrier: 'price' },
    { value: 'DIGITOVER', label: 'Digit Over', group: 'Digits', barrier: 'digit' },
    { value: 'DIGITUNDER', label: 'Digit Under', group: 'Digits', barrier: 'digit' },
    { value: 'DIGITMATCH', label: 'Matches', group: 'Digits', barrier: 'digit' },
    { value: 'DIGITDIFF', label: 'Differs', group: 'Digits', barrier: 'digit' },
    { value: 'DIGITEVEN', label: 'Even', group: 'Even / Odd' },
    { value: 'DIGITODD', label: 'Odd', group: 'Even / Odd' },
    { value: 'ONETOUCH', label: 'Touch', group: 'Touch' },
    { value: 'NOTOUCH', label: 'No Touch', group: 'Touch' },
    { value: 'EXPIRYRANGE', label: 'Ends Between', group: 'In / Out', barrier: 'range' },
    { value: 'EXPIRYMISS', label: 'Ends Outside', group: 'In / Out', barrier: 'range' },
    { value: 'RUNHIGH', label: 'Only Ups', group: 'Runs' },
    { value: 'RUNLOW', label: 'Only Downs', group: 'Runs' },
];
const SYMBOLS = ['1HZ100V','R_100','1HZ50V','R_50','1HZ75V','R_75','1HZ25V','R_25','1HZ10V','R_10','RDBEAR','RDBULL'];
const DURATION_UNITS = [{ value: 't', label: 'Ticks' }, { value: 's', label: 'Seconds' }, { value: 'm', label: 'Minutes' }, { value: 'h', label: 'Hours' }, { value: 'd', label: 'Days' }];
const demoLogin = (loginid: string) => isDemoAccount(loginid) || loginid.startsWith('VRT') || loginid.startsWith('VRTC');

const SmartTrader = () => {
    const { chart_store, client } = useStore();
    const { accountList, activeLoginid, connectionStatus } = useApiBase();
    const [symbol, setSymbol] = useState('1HZ100V');
    const [contractType, setContractType] = useState('CALL');
    const [stake, setStake] = useState('1.00');
    const [duration, setDuration] = useState('5');
    const [durationUnit, setDurationUnit] = useState<'t'|'s'|'m'|'h'|'d'>('t');
    const [barrier, setBarrier] = useState('5');
    const [barrier2, setBarrier2] = useState('7');
    const [livePrice, setLivePrice] = useState<number|null>(null);
    const [quote, setQuote] = useState<any>(null);
    const [quoteStatus, setQuoteStatus] = useState('Choose your market and contract, then request a live Deriv quote.');
    const [tradeStatus, setTradeStatus] = useState('No active contract');
    const [openContract, setOpenContract] = useState<any>(null);
    const [tradeHistory, setTradeHistory] = useState<any[]>([]);
    const [availableContracts, setAvailableContracts] = useState<string[]>([]);
    const [availabilityStatus, setAvailabilityStatus] = useState('Checking Deriv contract availability…');
    const [busy, setBusy] = useState(false);
    const [apiReady, setApiReady] = useState(false);
    const [clock, setClock] = useState(new Date());
    const [stakeCurrency, setStakeCurrency] = useState('');
    const [smartAuthReady, setSmartAuthReady] = useState(() => !!getSmartTraderAuthInfo());
    const [authError, setAuthError] = useState(() => sessionStorage.getItem('tw_smarttrader_auth_error') || '');
    const proposalReq = useRef(8100);
    const contractsReq = useRef(7600);
    const pendingOptions = useRef<SmartTraderOptions|null>(null);
    const buyReq = useRef(9100);
    const pendingQuote = useRef(false);
    const pendingBuy = useRef(false);
    const openContractId = useRef<string|null>(null);
    const tradeSubscription = useRef<any>(null);
    const tickSubscription = useRef<any>(null);
    const tickSubId = useRef<string|null>(null);
    const reqTimer = useRef<number|null>(null);
    const isDemo = demoLogin(String(activeLoginid || ''));
    const currency = String((api_base.account_info as any)?.currency || stakeCurrency || '');
    const selectedContract = useMemo(() => CONTRACTS.find(item => item.value === contractType) || CONTRACTS[0], [contractType]);

    const connectSmartTrader = useCallback(async () => {
        try {
            setAuthError('');
            sessionStorage.removeItem('tw_smarttrader_auth_error');
            const url = await buildAuthorizationUrl({
                clientId: SMART_TRADER_APP_ID,
                redirectUri: getSmartTraderRedirectUri(),
                scopes: 'trade',
            });
            sessionStorage.setItem('tw_smarttrader_oauth_pending', '1');
            window.location.assign(url);
        } catch (error) {
            setAuthError(error instanceof Error ? error.message : 'Could not start secure Deriv authorization.');
        }
    }, []);

    useEffect(() => {
        const authorized = () => { setSmartAuthReady(true); setAuthError(''); };
        const failed = () => setAuthError(sessionStorage.getItem('tw_smarttrader_auth_error') || 'Deriv authorization failed.');
        window.addEventListener('tw-smarttrader-authorized', authorized);
        window.addEventListener('tw-smarttrader-auth-failed', failed);
        return () => {
            window.removeEventListener('tw-smarttrader-authorized', authorized);
            window.removeEventListener('tw-smarttrader-auth-failed', failed);
        };
    }, []);

    useEffect(() => { const timer = window.setInterval(() => setClock(new Date()), 1000); return () => window.clearInterval(timer); }, []);
    useEffect(() => {
        let cancelled = false;
        if (api_base.api) { if (api_base.api.connection?.readyState === 1) setApiReady(true); return () => { cancelled = true; }; }
        api_base.init().then(() => { if (!cancelled && api_base.api?.connection?.readyState === 1) setApiReady(true); }).catch(error => { if (!cancelled) setTradeStatus('Deriv connection is not ready: ' + (error instanceof Error ? error.message : 'connect your account')); });
        return () => { cancelled = true; };
    }, []);
    useEffect(() => { if (api_base.api?.connection?.readyState === 1) setApiReady(true); }, [connectionStatus]);
    useEffect(() => { chart_store.onSymbolChange(symbol); }, [chart_store, symbol]);

    useEffect(() => {
        let cancelled = false;
        const waitForChart = (attempt = 0) => {
            if (chart_api.api?.connection?.readyState === 1) {
                if (!cancelled) {
                    const id = 8200 + Math.floor(Math.random() * 1000);
                    tickSubscription.current?.unsubscribe?.();
                    tickSubscription.current = chart_api.api.onMessage().subscribe(({ data }: any) => {
                        if (data?.msg_type === 'tick' && data.tick?.symbol === symbol) setLivePrice(Number(data.tick.quote));
                        if (data?.subscription?.id && Number(data.req_id) === id) tickSubId.current = String(data.subscription.id);
                    });
                    chart_api.api.send({ ticks: symbol, subscribe: 1, req_id: id });
                }
                return;
            }
            if (attempt < 40 && !cancelled) window.setTimeout(() => waitForChart(attempt + 1), 250);
        };
        waitForChart();
        return () => {
            cancelled = true;
            try { if (tickSubId.current) chart_api.api?.send({ forget: tickSubId.current }); } catch {}
            tickSubscription.current?.unsubscribe?.();
            tickSubscription.current = null;
            tickSubId.current = null;
        };
    }, [symbol]);

    useEffect(() => {
        const api = api_base.api;
        if (!apiReady || !api || api.connection?.readyState !== 1) {
            setAvailableContracts([]);
            setAvailabilityStatus('Connect your Deriv account to load this market’s available contracts.');
            return;
        }
        const id = ++contractsReq.current;
        const subscription = api.onMessage().subscribe(({ data }: any) => {
            if (Number(data?.req_id) !== id) return;
            if (data.error) {
                setAvailableContracts([]);
                setAvailabilityStatus('Deriv availability check failed: ' + String(data.error.message || 'unknown error'));
                return;
            }
            if (data.msg_type === 'contracts_for') {
                const available = Array.isArray(data.contracts_for?.available)
                    ? data.contracts_for.available.map((item: any) => String(item.contract_type)).filter(Boolean)
                    : [];
                setAvailableContracts(available);
                setAvailabilityStatus(available.length
                    ? available.length + ' contract types available for ' + symbol + ' on Deriv.'
                    : 'Deriv returned no available contract types for this market.');
            }
        });
        setAvailabilityStatus('Checking Deriv contract availability for ' + symbol + '…');
        api.send({ contracts_for: symbol, req_id: id });
        return () => subscription?.unsubscribe?.();
    }, [symbol, activeLoginid, apiReady, connectionStatus]);

    useEffect(() => {
        const api = api_base.api;
        if (!apiReady || !api || api.connection?.readyState !== 1) return;
        tradeSubscription.current?.unsubscribe?.();
        tradeSubscription.current = api.onMessage().subscribe(({ data }: any) => {
            if (!data) return;
            const reqId = Number(data.req_id);
            if (data.error && (reqId === proposalReq.current || reqId === buyReq.current)) {
                if (reqId === proposalReq.current) pendingQuote.current = false;
                if (reqId === buyReq.current) pendingBuy.current = false;
                if (reqTimer.current !== null) window.clearTimeout(reqTimer.current);
                reqTimer.current = null;
                setBusy(false);
                setQuote(null);
                pendingOptions.current = null;
                setQuoteStatus('Deriv rejected the request: ' + String(data.error.message || 'Unknown API error'));
                return;
            }
            if (data.msg_type === 'proposal' && reqId === proposalReq.current && pendingQuote.current) {
                pendingQuote.current = false;
                if (reqTimer.current !== null) window.clearTimeout(reqTimer.current);
                reqTimer.current = null;
                setBusy(false);
                const proposal = data.proposal;
                const options = pendingOptions.current;
                if (!proposal?.id || !options) {
                    setQuoteStatus('Deriv returned an incomplete quote. Request a new quote.');
                    return;
                }
                const validation = validateSmartTraderProposal(proposal, options);
                if (!validation.valid) {
                    setQuote(null);
                    setQuoteStatus('Quote not accepted: ' + validation.reason);
                    return;
                }
                pendingOptions.current = options;
                setQuote({ proposal, options, receivedAt: Date.now() });
                setQuoteStatus('Live quote received from Deriv. Review the payout, then press Buy to execute.');
            }
            if (data.msg_type === 'buy' && reqId === buyReq.current) {
                pendingBuy.current = false;
                if (reqTimer.current !== null) window.clearTimeout(reqTimer.current);
                reqTimer.current = null;
                const id = data.buy?.contract_id;
                if (!id) {
                    setBusy(false);
                    setTradeStatus('No contract ID was returned. Check your Deriv portfolio before trying again.');
                    return;
                }
                openContractId.current = String(id);
                setOpenContract({ contract_id: id, contract_type: data.buy?.contract_type, buy_price: data.buy?.buy_price, payout: data.buy?.payout, status: 'open' });
                setQuote(null);
                setBusy(false);
                setTradeStatus('Purchase confirmed by Deriv · contract #' + id + ' · monitoring live settlement.');
                api_base.api?.send({ proposal_open_contract: 1, contract_id: id, subscribe: 1 });
            }
            if (data.msg_type === 'proposal_open_contract' && openContractId.current && String(data.proposal_open_contract?.contract_id) === openContractId.current) {
                const contract = data.proposal_open_contract;
                setOpenContract(contract);
                if (contract.is_sold || (contract.status && contract.status !== 'open')) {
                    const profit = Number(contract.profit) || 0;
                    setTradeStatus('Contract settled · ' + (profit >= 0 ? '+' : '') + profit.toFixed(2) + ' ' + currency);
                    setTradeHistory(previous => [{ id: contract.contract_id, type: contract.contract_type, profit, buyPrice: Number(contract.buy_price), payout: Number(contract.sell_price), time: new Date().toLocaleTimeString() }, ...previous].slice(0, 20));
                    openContractId.current = null;
                    setOpenContract(null);
                }
            }
        });
        return () => {
            tradeSubscription.current?.unsubscribe?.();
            tradeSubscription.current = null;
        };
    }, [currency, apiReady, activeLoginid, connectionStatus]);

    const switchAccount = useCallback((demo: boolean) => {
        if (busy || pendingBuy.current || openContractId.current) {
            setTradeStatus('Wait for the current request or contract to finish before switching accounts.');
            return;
        }
        const target = accountList?.find((account: any) => {
            const id = String(account.loginid || '');
            const virtual = account.is_virtual === true || Number(account.is_virtual) === 1 || demoLogin(id);
            return virtual === demo;
        });
        if (!target) {
            setTradeStatus(demo ? 'No authorized Demo account is linked. Add one through Deriv first.' : 'No authorized Real account is linked.');
            return;
        }
        if (!demo && !window.confirm('Switch to your REAL Deriv account? Purchases can use deposited funds and may lose the full stake.')) return;
        localStorage.setItem('active_loginid', String(target.loginid));
        client?.checkAndRegenerateWebSocket();
        setQuote(null);
        pendingOptions.current = null;
        setTradeStatus('Switching account to ' + (demo ? 'DEMO' : 'REAL') + '…');
    }, [accountList, busy, client]);

    const requestQuote = useCallback(() => {
        const api = api_base.api;
        const amount = Number(stake);
        const durationValue = Number(duration);
        const tradeCurrency = String((api_base.account_info as any)?.currency || '');
        if (!apiReady || !api || api.connection?.readyState !== 1 || !api_base.is_authorized || !tradeCurrency) {
            setQuoteStatus('Connect and authorize a Deriv account before requesting a quote.');
            return;
        }
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(durationValue) || durationValue < 1) {
            setQuoteStatus('Enter a valid stake and whole-number duration.');
            return;
        }
        if (!availableContracts.includes(contractType)) {
            setQuoteStatus(availabilityStatus || 'This contract is not available for the selected market on Deriv.');
            return;
        }
        if (openContractId.current || pendingBuy.current) {
            setQuoteStatus('One contract is already open or being purchased. Wait for settlement first.');
            return;
        }
        const options: SmartTraderOptions = {
            symbol, contractType, currency: tradeCurrency, stake: amount,
            duration: durationValue, durationUnit,
            ...(selectedContract.barrier ? { barrier } : {}),
            ...(selectedContract.barrier === 'range' ? { barrier2 } : {}),
        };
        let request: Record<string, unknown>;
        try { request = buildSmartTraderProposal(options); }
        catch (error) {
            setQuoteStatus(error instanceof Error ? error.message : 'The selected contract parameters are invalid.');
            return;
        }
        pendingOptions.current = options;
        setQuote({ options, proposal: null, receivedAt: Date.now() });
        pendingQuote.current = true;
        proposalReq.current += 1;
        setBusy(true);
        setQuoteStatus('Requesting a fresh Deriv proposal…');
        api.send({ ...request, subscribe: 0, req_id: proposalReq.current });
        if (reqTimer.current !== null) window.clearTimeout(reqTimer.current);
        const expected = proposalReq.current;
        reqTimer.current = window.setTimeout(() => {
            if (pendingQuote.current && proposalReq.current === expected) {
                pendingQuote.current = false;
                proposalReq.current += 1;
                pendingOptions.current = null;
                setBusy(false);
                setQuote(null);
                setQuoteStatus('Deriv quote request timed out. No purchase was made. Try requesting a fresh quote.');
            }
        }, 12000);
    }, [stake, duration, durationUnit, symbol, contractType, barrier, barrier2, selectedContract, availableContracts, availabilityStatus, apiReady]);

    const buyContract = useCallback(() => {
        const api = api_base.api;
        if (!quote?.proposal?.id || !api || api.connection?.readyState !== 1 || !api_base.is_authorized) {
            setQuoteStatus('Request a fresh valid quote before buying.');
            return;
        }
        if (Number(quote.proposal.valid_to) <= Math.floor(Date.now() / 1000)) {
            setQuote(null);
            pendingOptions.current = null;
            setQuoteStatus('This quote has expired. Request a fresh Deriv quote before buying.');
            return;
        }
        if (openContractId.current || pendingBuy.current) {
            setQuoteStatus('A contract is already open or a purchase is pending.');
            return;
        }
        if (!isDemo && !window.confirm('REAL ACCOUNT PURCHASE: Deriv will debit ' + quote.proposal.ask_price + ' ' + currency + ' from your real balance. You can lose the full stake. Buy this contract?')) return;
        pendingBuy.current = true;
        buyReq.current += 1;
        setBusy(true);
        setTradeStatus('Sending purchase request to Deriv…');
        api.send({ buy: quote.proposal.id, price: Number(quote.proposal.ask_price), req_id: buyReq.current });
        if (reqTimer.current !== null) window.clearTimeout(reqTimer.current);
        const expected = buyReq.current;
        reqTimer.current = window.setTimeout(() => {
            if (pendingBuy.current && buyReq.current === expected) {
                setBusy(false);
                setTradeStatus('Purchase confirmation timed out. Trading is paused; check your Deriv portfolio before retrying to avoid a duplicate purchase.');
            }
        }, 15000);
    }, [quote, isDemo, currency]);

    const cancelQuote = () => {
        if (pendingBuy.current || openContractId.current) return;
        pendingQuote.current = false;
        proposalReq.current += 1;
        setQuote(null);
        pendingOptions.current = null;
        setQuoteStatus('Quote cleared. No contract was purchased.');
        setBusy(false);
    };

    const potentialProfit = quote?.proposal ? Number(quote.proposal.payout) - Number(quote.proposal.ask_price) : null;
    const balance = (api_base.account_info as any)?.balance;
    const grouped = [...new Set(CONTRACTS.map(item => item.group))];

    return <main className='smart-trader'>
        <header className='smart-trader__hero'>
            <div className='smart-trader__brand'><span className='smart-trader__brand-mark'>ST</span><div><small>TRADEWINNERS · DERIV TERMINAL</small><h1>SMART TRADER</h1><p>Live prices. Clear contract controls. Direct Deriv execution.</p></div></div>
            <div className='smart-trader__live-pill'><i/> LIVE DERIV WORKSPACE</div>
            {!smartAuthReady && <button className='smart-trader__connect-btn' onClick={connectSmartTrader}>CONNECT DERIV ACCOUNT</button>}
        </header>
        {authError && <div className='smart-trader__quote-status' role='alert'>{authError}</div>}
        <section className='smart-trader__account'>
            <div><small>CONNECTED ACCOUNT</small><strong>{smartAuthReady ? String(activeLoginid || 'CONNECTING…') : 'NOT CONNECTED'}</strong><span>{smartAuthReady ? (isDemo ? 'DEMO MODE · PRACTICE FUNDS' : 'REAL ACCOUNT · LIVE FUNDS') : 'AUTHORIZE THIS SMARTTRADER APP TO CONTINUE'}</span></div>
            <div className='smart-trader__account-actions'><button className={isDemo ? 'active demo' : 'demo'} onClick={() => switchAccount(true)} disabled={!smartAuthReady || busy || !!openContractId.current}>DEMO</button><button className={!isDemo && !!activeLoginid ? 'active real' : 'real'} onClick={() => switchAccount(false)} disabled={!smartAuthReady || busy || !!openContractId.current}>REAL</button><b>{balance ?? '—'} {currency}</b></div>
        </section>
        <section className='smart-trader__workspace'>
            <div className='smart-trader__chart-wrap'><div className='smart-trader__section-head'><div><small>MARKET VIEW</small><h2>Live market chart</h2></div><strong>{livePrice === null ? 'Waiting for price…' : livePrice.toFixed(5)}</strong></div><div className='smart-trader__market-ticker' role='status' aria-live='polite'><small>LIVE DERIV QUOTE</small><strong>{livePrice === null ? 'Waiting for market ticks…' : livePrice.toFixed(5)}</strong><span>{symbol}</span><p>The live market feed updates here. Trade controls and contract monitoring remain available below.</p></div></div>
            <aside className='smart-trader__ticket'>
                <div className='smart-trader__ticket-head'><span>01</span><div><small>TRADE TICKET</small><h2>Set up your contract</h2></div></div>
                <label>Market<select value={symbol} onChange={e => { setSymbol(e.target.value); setQuote(null); pendingOptions.current = null; }} disabled={busy || !!openContractId.current}>{SYMBOLS.map((item, index) => <option key={item + index} value={item}>{item}</option>)}</select></label>
                <label>Contract type<select value={contractType} onChange={e => { setContractType(e.target.value); setQuote(null); pendingOptions.current = null; }}>{grouped.map(group => <optgroup key={group} label={group}>{CONTRACTS.filter(item => item.group === group).map(item => <option key={item.value} value={item.value} disabled={availableContracts.length > 0 && !availableContracts.includes(item.value)}>{item.label}{availableContracts.length > 0 && !availableContracts.includes(item.value) ? ' · unavailable' : ''}</option>)}</optgroup>)}</select><small className='smart-trader__availability'>{availabilityStatus}</small></label>
                {selectedContract.barrier && <div className='smart-trader__barriers'><label>{selectedContract.barrier === 'digit' ? 'Prediction digit (0–9)' : selectedContract.barrier === 'range' ? 'Lower barrier' : 'Barrier'}<input value={barrier} onChange={e => setBarrier(e.target.value)} inputMode={selectedContract.barrier === 'digit' ? 'numeric' : 'decimal'}/></label>{selectedContract.barrier === 'range' && <label>Upper barrier<input value={barrier2} onChange={e => setBarrier2(e.target.value)} inputMode='decimal'/></label>}</div>}
                <div className='smart-trader__two'><label>Stake ({currency || 'currency'})<input type='number' min='0.35' step='0.01' value={stake} onChange={e => { setStake(e.target.value); setQuote(null); pendingOptions.current = null; }}/></label><label>Duration<input type='number' min='1' step='1' value={duration} onChange={e => { setDuration(e.target.value); setQuote(null); pendingOptions.current = null; }}/></label></div>
                <label>Duration unit<select value={durationUnit} onChange={e => { setDurationUnit(e.target.value as any); setQuote(null); }}><option value='t'>Ticks</option><option value='s'>Seconds</option><option value='m'>Minutes</option><option value='h'>Hours</option><option value='d'>Days</option></select></label>
                <div className='smart-trader__quote-actions'><button className='smart-trader__quote-btn' onClick={requestQuote} disabled={busy || !!openContractId.current}>GET LIVE QUOTE</button></div>
                <div className='smart-trader__quote-status' aria-live='polite'>{quoteStatus}</div>
                {quote?.proposal && <div className='smart-trader__quote-card'><div><small>LIVE PURCHASE PRICE</small><b>{Number(quote.proposal.ask_price).toFixed(2)} {currency}</b></div><div><small>POTENTIAL PAYOUT</small><b>{Number(quote.proposal.payout).toFixed(2)} {currency}</b></div><div><small>POTENTIAL PROFIT</small><b className='positive'>{potentialProfit?.toFixed(2)} {currency}</b></div><p>Quote expires at {new Date(Number(quote.proposal.valid_to) * 1000).toLocaleTimeString()} · Review before buying.</p><button className='smart-trader__buy-btn' onClick={buyContract} disabled={busy || !!openContractId.current}>BUY CONTRACT ↗</button><button className='smart-trader__cancel-btn' onClick={cancelQuote} disabled={busy}>Cancel quote</button></div>}
            </aside>
        </section>
        <section className='smart-trader__monitor'>
            <div className='smart-trader__monitor-head'><div><small>02 · CONTRACT MONITOR</small><h2>Open contract & settlement</h2></div><span className={openContract ? 'open' : ''}>{openContract ? 'CONTRACT OPEN' : 'NO OPEN CONTRACT'}</span></div>
            {openContract ? <div className='smart-trader__contract-grid'><div><small>CONTRACT ID</small><b>#{openContract.contract_id}</b></div><div><small>CONTRACT</small><b>{openContract.contract_type}</b></div><div><small>BUY PRICE</small><b>{Number(openContract.buy_price || 0).toFixed(2)} {currency}</b></div><div><small>CURRENT VALUE</small><b>{Number(openContract.bid_price || openContract.sell_price || 0).toFixed(2)} {currency}</b></div><div><small>RUNNING PROFIT</small><b className={Number(openContract.profit) >= 0 ? 'positive' : 'negative'}>{Number(openContract.profit || 0).toFixed(2)} {currency}</b></div><div><small>STATUS</small><b>{openContract.status || 'open'}</b></div></div> : <p className='smart-trader__empty'>When Deriv confirms a purchase, its contract and live value appear here. This panel updates from Deriv's open-contract subscription.</p>}
            <div className='smart-trader__trade-status'>{tradeStatus}</div>
        </section>
        <section className='smart-trader__history'><div className='smart-trader__monitor-head'><div><small>03 · TRADE HISTORY</small><h2>Recent settled contracts</h2></div><span>{tradeHistory.length} RECORDS</span></div>{tradeHistory.length ? <div className='smart-trader__history-list'>{tradeHistory.map(item => <div key={item.id}><b>#{item.id} · {item.type}</b><span>{item.time}</span><strong className={item.profit >= 0 ? 'positive' : 'negative'}>{item.profit >= 0 ? '+' : ''}{item.profit.toFixed(2)} {currency}</strong></div>)}</div> : <p className='smart-trader__empty'>No settled contracts in this session yet.</p>}</section>
        <footer className='smart-trader__footer'><span>LOCAL TIME · {clock.toLocaleTimeString()}</span><span>TRADE EXECUTION · DERIV PROPOSAL → BUY → OPEN CONTRACT → SETTLEMENT</span><p>Smart Trader uses the connected Deriv account and Deriv's live contract proposal and purchase APIs. A quote is not a purchase: you must press Buy. Real-account purchases require confirmation. Contract availability and outcomes depend on Deriv, market conditions and network connectivity. Practice on Demo first.</p></footer>
    </main>;
};

export default SmartTrader;
