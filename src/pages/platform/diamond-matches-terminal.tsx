import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    getAuthInfo,
    initiateLogin,
    SMART_TRADER_APP_ID,
    getSmartTraderRedirectUri,
} from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import {
    buildSmartTraderProposal,
    validateSmartTraderProposal,
    analyzeDigitCandidates,
    analyzeSmartTrader,
    type SmartTraderOptions,
    type SmartTraderTick,
} from '@/flash-bot/intelligence/smart-trader-engine';
import { evaluateBackgroundLayers } from '@/flash-bot/intelligence/background-analysis-layers';
import { analyzeDigitMetrics, analyzeRepetitionPatterns, processDigitSamples, recognizeLastDigit } from '@/flash-bot/intelligence/digit-match-engine';
import './diamond-matches.scss';

type OpenTrade = { contract_id: number; buy_price?: number; payout?: number };
type TradeRow = { id: string; contract: string; market: string; pnl: number; status: string; time: string };
type ContractConfirmation = { reference: string; payout: number; cost: number; profit: number; market: string; contract: string; barrier: string; quote: string; digit: string; result?: 'won' | 'lost' };

const MARKETS = [
    { value: 'R_10', label: 'Volatility 10' },
    { value: 'R_25', label: 'Volatility 25' },
    { value: 'R_50', label: 'Volatility 50' },
    { value: 'R_75', label: 'Volatility 75' },
    { value: 'R_100', label: 'Volatility 100' },
    { value: '1HZ10V', label: 'Volatility 10 (1s)' },
    { value: '1HZ15V', label: 'Volatility 15 (1s)' },
    { value: '1HZ25V', label: 'Volatility 25 (1s)' },
    { value: '1HZ30V', label: 'Volatility 30 (1s)' },
    { value: '1HZ50V', label: 'Volatility 50 (1s)' },
    { value: '1HZ75V', label: 'Volatility 75 (1s)' },
    { value: '1HZ90V', label: 'Volatility 90 (1s)' },
    { value: '1HZ100V', label: 'Volatility 100 (1s)' },
];
const CONTRACTS = [
    { value: 'DIGITMATCH', label: 'Digit Matches' },
];

const digitFromQuote = (quote: number, pipSize: number) =>
    recognizeLastDigit(quote, 10 ** -Math.max(0, Math.min(10, pipSize)));

const DiamondMatches = () => {
    const socket = useRef<WebSocket | null>(null);
    const reqId = useRef(20);
    const samples = useRef<SmartTraderTick[]>([]);
    const historyPrices = useRef<{ prices: number[]; times: number[] } | null>(null);
    const running = useRef(false);
    const pendingProposal = useRef(false);
    const pendingProposalId = useRef(0);
    const pendingBuyId = useRef(0);
    const proposalSubscriptionId = useRef<number | null>(null);
    const openTrade = useRef<OpenTrade | null>(null);
    const latestOptions = useRef<SmartTraderOptions | null>(null);
    const sessionProfit = useRef(0);
    const lastEntryAt = useRef(0);
    const scanStartedAt = useRef(0);
    const accountRef = useRef<DerivAccount | null>(null);
    const [accounts, setAccounts] = useState<DerivAccount[]>([]);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [connected, setConnected] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [status, setStatus] = useState('Not connected');
    const [market, setMarket] = useState('1HZ100V');
    const [contractType, setContractType] = useState('DIGITMATCH');
    const [prediction, setPrediction] = useState('0');
    const [stake, setStake] = useState('1.00');
    const [duration, setDuration] = useState('1');
    const [takeProfit, setTakeProfit] = useState('');
    const [stopLoss, setStopLoss] = useState('');
    const [maxTrades, setMaxTrades] = useState('20');
    const [balance, setBalance] = useState('--');
    const [currency, setCurrency] = useState('USD');
    const [profit, setProfit] = useState(0);
    const [tradeCount, setTradeCount] = useState(0);
    const [tickCount, setTickCount] = useState(0);
    const [latestQuote, setLatestQuote] = useState('--');
    const [lastDigit, setLastDigit] = useState('—');
    const [signal, setSignal] = useState('Waiting for market history');
    const [logs, setLogs] = useState<string[]>([]);
    const [history, setHistory] = useState<TradeRow[]>([]);
    const [isRunning, setIsRunning] = useState(false);
    const [error, setError] = useState('');
    const [contractConfirmation, setContractConfirmation] = useState<ContractConfirmation | null>(null);
    const marketRef = useRef(market);
    const currencyRef = useRef(currency);
    const balanceRef = useRef(balance);
    const takeProfitRef = useRef(takeProfit);
    const stopLossRef = useRef(stopLoss);
    const requestProposalRef = useRef<() => void>(() => {});
    const portfolioClearRef = useRef(false);
    marketRef.current = market;
    currencyRef.current = currency;
    balanceRef.current = balance;
    takeProfitRef.current = takeProfit;
    stopLossRef.current = stopLoss;

    const log = useCallback((message: string) => {
        setLogs(previous => [new Date().toLocaleTimeString() + ' · ' + message, ...previous].slice(0, 30));
    }, []);

    const send = useCallback((payload: Record<string, unknown>) => {
        const ws = socket.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(payload));
        return true;
    }, []);

    const stop = useCallback((reason: string) => {
        running.current = false;
        pendingProposal.current = false;
        pendingProposalId.current = 0;
        setIsRunning(false);
        setSignal(reason);
        log(reason);
    }, [log]);

    const requestProposal = useCallback(() => {
        let current = latestOptions.current;
        if (!current || !running.current || pendingProposal.current || openTrade.current || !portfolioClearRef.current) return;
        if (Date.now() - scanStartedAt.current >= 180000) {
            stop('Three-minute signal window ended without a qualified Digit Match. No trade was forced.');
            return;
        }
        if (Date.now() - lastEntryAt.current < 12000) return;
        if (tradeCount >= Math.max(1, Number(maxTrades) || 1)) {
            stop('Maximum trade count reached. Automation stopped.');
            return;
        }
        if (current.contractType === 'DIGITMATCH') {
            const processedSamples = processDigitSamples(samples.current);
            const metrics = analyzeDigitMetrics(processedSamples);
            const repetition = analyzeRepetitionPatterns(processedSamples);
            const scanTicks: SmartTraderTick[] = processedSamples.map(sample => ({ quote: sample.quote ?? 0, digit: sample.digit, epoch: sample.epoch }));
            const scan = analyzeDigitCandidates(scanTicks, 'DIGITMATCH', current.duration);
            if (!scan.best) {
                setSignal(scan.reason);
                return;
            }
            current = { ...current, barrier: scan.best.barrier };
            log('Digit processor: ' + metrics.sampleCount + ' clean ticks · entropy ' + metrics.entropy.toFixed(3) + ' · latest repetition run ' + repetition.latestRun + '.');
            latestOptions.current = current;
            setPrediction(scan.best.barrier);
        }
        const id = ++reqId.current;
        try {
            const payload = buildSmartTraderProposal(current);
            payload.subscribe = 1;
            pendingProposal.current = true;
            pendingProposalId.current = id;
            setSignal('Checking the selected digit against a fresh Deriv proposal');
            send({ ...payload, req_id: id });
            window.setTimeout(() => {
                if (pendingProposal.current && pendingProposalId.current === id && running.current) {
                    pendingProposal.current = false;
                    pendingProposalId.current = 0;
                    setSignal('Proposal timed out. Waiting for the next live tick.');
                    log('Proposal request timed out; no purchase was submitted.');
                }
            }, 12000);
        } catch (e) {
            stop(e instanceof Error ? e.message : 'Trading settings are invalid.');
        }
    }, [maxTrades, send, stop, tradeCount]);

    const connectSocket = useCallback((url: string, selected: DerivAccount) => {
        socket.current?.close();
        portfolioClearRef.current = false;
        const ws = new WebSocket(url);
        socket.current = ws;
        accountRef.current = selected;
        setAccount(selected);
        setStatus('Connecting securely to Deriv…');
        ws.onopen = () => {
            if (socket.current !== ws) return;
            setConnected(true);
            setConnecting(false);
            setStatus('Connected · ' + selected.account_type.toUpperCase());
            ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 }));
            ws.send(JSON.stringify({ portfolio: 1, req_id: 2 }));
            log('Deriv session connected. Checking account and open positions.');
        };
        ws.onmessage = event => {
            if (socket.current !== ws) return;
            let data: any;
            try { data = JSON.parse(event.data); } catch { return; }
            if (data.error) {
                const message = data.error.message || 'Deriv returned an API error.';
                const isBuyError = pendingBuyId.current > 0 && Number(data.req_id) === pendingBuyId.current;
                const isExpiredProposal = /proposal.*(expired|no longer valid|unavailable)|(?:expired|unavailable).*proposal/i.test(message);
                if (isBuyError && isExpiredProposal) {
                    pendingBuyId.current = 0;
                    if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                    proposalSubscriptionId.current = null;
                    setError('');
                    setSignal('Quote expired · requesting a fresh live quote');
                    log('Deriv expired the quote before purchase. No contract was opened; requesting a fresh proposal.');
                    if (running.current) requestProposalRef.current();
                    return;
                }
                pendingProposal.current = false;
                pendingProposalId.current = 0;
                pendingBuyId.current = 0;
                if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                proposalSubscriptionId.current = null;
                setError(message);
                log(message);
                if (data.req_id && running.current) stop('Deriv rejected a request. Automation stopped safely.');
                return;
            }
            if (data.msg_type === 'balance' && data.balance) {
                const amount = Number(data.balance.balance);
                if (Number.isFinite(amount)) setBalance(amount.toFixed(2));
                setCurrency(data.balance.currency || selected.currency || 'USD');
            }
            if (data.msg_type === 'portfolio') {
                const contracts = data.portfolio && data.portfolio.contracts;
                if (Array.isArray(contracts) && contracts.length === 0) {
                    portfolioClearRef.current = true;
                    setStatus('Connected · account clear');
                } else if (Array.isArray(contracts) && contracts.length > 0) {
                    portfolioClearRef.current = false;
                    setStatus('Connected · existing open contracts');
                    log('Existing open contracts detected. Automation will wait until the account is clear.');
                }
            }
            if (data.msg_type === 'history' && data.history) {
                const prices: number[] = data.history.prices || [];
                const times: number[] = data.history.times || [];
                // Deriv's history payload may not include quote precision. Keep raw
                // prices until the first live tick supplies the market's pip_size.
                historyPrices.current = { prices, times };
                samples.current = [];
                setTickCount(0);
                send({ ticks: marketRef.current, subscribe: 1, req_id: ++reqId.current });
                setSignal('History received · confirming market precision from live tick');
                log('Received ' + prices.length + ' historical prices. Waiting for the live market precision before digit analysis.');
            }
            if (data.msg_type === 'tick' && data.tick) {
                const quote = Number(data.tick.quote);
                const pip = Number(data.tick.pip_size);
                if (!Number.isInteger(pip) || pip < 0 || pip > 10) {
                    stop('Deriv did not provide valid quote precision. Automation stopped without trading.');
                    return;
                }
                if (historyPrices.current) {
                    const historical = historyPrices.current;
                    samples.current = historical.prices.map((price, index) => ({
                        quote: Number(price),
                        digit: digitFromQuote(Number(price), pip),
                        epoch: Number(historical.times[index] || 0),
                    })).filter(item => Number.isFinite(item.quote)).slice(-600);
                    historyPrices.current = null;
                }
                const digit = digitFromQuote(quote, pip);
                const sample = { quote, digit, epoch: Number(data.tick.epoch || 0) };
                samples.current = [...samples.current, sample].slice(-600);
                setTickCount(samples.current.length);
                setLatestQuote(quote.toFixed(pip));
                setLastDigit(String(digit));
                setContractConfirmation(previous => previous && !previous.result ? { ...previous, quote: quote.toFixed(pip), digit: String(digit) } : previous);
                if (running.current && samples.current.length >= 200) requestProposalRef.current();
            }
            if (data.msg_type === 'proposal' && pendingProposal.current && Number(data.req_id) === pendingProposalId.current) {
                pendingProposal.current = false;
                pendingProposalId.current = 0;
                if (!running.current) return;
                const current = latestOptions.current;
                if (!current || !data.proposal) return;
                proposalSubscriptionId.current = Number(data.subscription?.id) || null;
                const proposal = { ...data.proposal, contract_type: data.echo_req?.contract_type || current.contractType, underlying_symbol: data.echo_req?.underlying_symbol || current.symbol };
                if (current.contractType === 'DIGITMATCH' && Number(data.echo_req?.barrier) !== Number(current.barrier)) {
                    if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                    proposalSubscriptionId.current = null;
                    setSignal('No trade: Deriv proposal digit did not match the selected scanner digit.');
                    return;
                }
                const validation = validateSmartTraderProposal(proposal, current);
                if (!validation.valid) {
                    setSignal(validation.reason);
                    return;
                }
                if (current.contractType === 'DIGITMATCH') {
                    const evidence = analyzeSmartTrader(samples.current, current, Number(proposal.payout));
                    if (evidence.decision !== 'TRADE') {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        setSignal('No trade: ' + evidence.reason);
                        log('Digit ' + current.barrier + ' rejected by out-of-sample evidence. No purchase submitted.');
                        return;
                    }
                    const latest = samples.current[samples.current.length - 1];
                    const layers = evaluateBackgroundLayers({
                        connected: socket.current?.readyState === WebSocket.OPEN,
                        portfolioReady: portfolioClearRef.current,
                        selectedMarket: current.symbol,
                        availableContracts: ['DIGITMATCH'],
                        requiredContracts: ['DIGITMATCH'],
                        latestEpoch: latest?.epoch ?? null,
                        samples: samples.current,
                        minimumSamples: 200,
                        proposalFresh: true,
                        proposalEdgeCleared: true,
                        riskAllowed: Number(current.stake) > 0 && current.stake <= Number(balanceRef.current),
                    });
                    const blocked = layers.filter(layer => layer.status !== 'READY');
                    if (blocked.length) {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        setSignal('No trade: background checks blocked entry (' + blocked.map(layer => layer.name).join(', ') + ').');
                        log('18-layer engine blocked Digit Match purchase. No trade submitted.');
                        return;
                    }
                    log('18 background layers ready. Digit ' + current.barrier + ' cleared the independent evidence and live payout checks.');
                }
                setSignal('Live proposal accepted · sending purchase');
                if (openTrade.current) return;
                const amount = Number(proposal.ask_price);
                if (!Number.isFinite(amount) || amount > Number(balanceRef.current)) {
                    stop('Insufficient balance for the proposed stake. Automation stopped.');
                    return;
                }
                const buyReqId = ++reqId.current;
                pendingBuyId.current = buyReqId;
                setSignal('Submitting purchase from the live Deriv quote');
                send({ buy: proposal.id, price: amount, req_id: buyReqId });
            }
            if (data.msg_type === 'buy' && data.buy?.contract_id && Number(data.req_id) === pendingBuyId.current) {
                pendingBuyId.current = 0;
                if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                proposalSubscriptionId.current = null;
                portfolioClearRef.current = false;
                openTrade.current = {
                    contract_id: Number(data.buy.contract_id),
                    buy_price: Number(data.buy.buy_price),
                    payout: Number(data.buy.payout),
                };
                const paid = Number(data.buy.buy_price || 0);
                const payout = Number(data.buy.payout || 0);
                setContractConfirmation({
                    reference: String(data.buy.transaction_id || data.buy.contract_id),
                    payout, cost: paid, profit: payout - paid,
                    market: marketRef.current, contract: latestOptions.current?.contractType || 'Contract',
                    barrier: latestOptions.current?.barrier || '',
                    quote: samples.current.length ? samples.current[samples.current.length - 1].quote.toString() : '--',
                    digit: samples.current.length ? String(samples.current[samples.current.length - 1].digit) : '—',
                });
                lastEntryAt.current = Date.now();
                setSignal('Trade open · waiting for settlement');
                log('Purchase accepted by Deriv. Contract #' + data.buy.contract_id);
                send({ proposal_open_contract: 1, contract_id: data.buy.contract_id, subscribe: 1, req_id: ++reqId.current });
            }
            if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract?.is_sold) {
                const contract = data.proposal_open_contract;
                if (!openTrade.current || Number(contract.contract_id) !== openTrade.current.contract_id) return;
                const pnl = Number(contract.profit || 0);
                const settledDisplay = String(contract.exit_tick_display ?? '');
                const settledDigits = settledDisplay.replace(/[^0-9]/g, '');
                const settledDigit = settledDigits ? settledDigits.slice(-1) : null;
                setContractConfirmation(previous => previous ? {
                    ...previous,
                    ...(settledDigit !== null ? { digit: settledDigit } : {}),
                    result: pnl > 0 ? 'won' : 'lost',
                } : previous);
                sessionProfit.current += pnl;
                setProfit(sessionProfit.current);
                setTradeCount(value => value + 1);
                setHistory(rows => [{
                    id: String(contract.contract_id),
                    contract: contract.contract_type || contract.shortcode || 'Contract',
                    market: contract.underlying || market,
                    pnl,
                    status: pnl >= 0 ? 'Won' : 'Lost',
                    time: new Date().toLocaleTimeString(),
                }, ...rows].slice(0, 50));
                openTrade.current = null;
                portfolioClearRef.current = false;
                send({ portfolio: 1, req_id: ++reqId.current });
                send({ balance: 1, subscribe: 1, req_id: ++reqId.current });
                log('Contract settled: ' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + ' ' + currencyRef.current);
                const target = Number(takeProfitRef.current);
                const lossLimit = Number(stopLossRef.current);
                if (running.current && target > 0 && sessionProfit.current >= target) stop('Take Profit reached. New trades stopped.');
                else if (running.current && lossLimit > 0 && sessionProfit.current <= -lossLimit) stop('Stop Loss reached. New trades stopped.');
                else if (running.current) setSignal('Trade settled · scanning for the next qualified signal');
            }
        };
        ws.onerror = () => {
            if (socket.current !== ws) return;
            setConnected(false);
            setConnecting(false);
            stop('Deriv connection error. Automation stopped.');
            setStatus('Connection error');
        };
        ws.onclose = () => {
            if (socket.current !== ws) return;
            setConnected(false);
            setConnecting(false);
            stop('Deriv disconnected. Automation stopped.');
            setStatus('Disconnected');
        };
    }, [log, send, stop]);

    const restore = useCallback(async () => {
        const auth = getAuthInfo();
        if (!auth?.access_token) return;
        try {
            let saved = DerivWSAccountsService.getStoredAccounts() || [];
            saved = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
            setAccounts(saved);
            const chosen = saved.find(item => item.account_type === 'demo')
                || saved.find(item => item.account_id === localStorage.getItem('active_loginid')) || saved[0];
            if (!chosen) return;
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, chosen.account_id);
            connectSocket(url, chosen);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not restore Deriv connection.');
        }
    }, [connectSocket]);

    useEffect(() => {
        void restore();
        window.addEventListener('tw-diamond-matches-authorized', restore);
        return () => {
            window.removeEventListener('tw-diamond-matches-authorized', restore);
            running.current = false;
            socket.current?.close();
        };
    }, [restore]);

    useEffect(() => {
        if (!connected || !socket.current || socket.current.readyState !== WebSocket.OPEN) return;
        samples.current = [];
        historyPrices.current = null;
        setTickCount(0);
        send({ forget_all: 'ticks' });
        send({ ticks_history: marketRef.current, count: 500, end: 'latest', style: 'ticks', req_id: ++reqId.current });
    }, [market, connected, send]);

    requestProposalRef.current = requestProposal;

    const connect = async () => {
        setError('');
        setConnecting(true);
        sessionStorage.setItem('tw_diamond_matches_oauth_pending', '1');
        try {
            await initiateLogin({
                clientId: SMART_TRADER_APP_ID,
                redirectUri: getSmartTraderRedirectUri(),
                scopes: 'trade',
                tokenExchangeUrl: '/api/deriv/oauth/token',
            });
        } catch (e) {
            sessionStorage.removeItem('tw_diamond_matches_oauth_pending');
            setConnecting(false);
            setError(e instanceof Error ? e.message : 'Unable to start Deriv login.');
        }
    };

    const switchAccount = async (id: string) => {
        const chosen = accounts.find(item => item.account_id === id);
        const auth = getAuthInfo();
        if (!chosen || !auth?.access_token) return;
        stop('Account changed. Automation stopped.');
        try {
            localStorage.setItem('active_loginid', chosen.account_id);
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, chosen.account_id);
            connectSocket(url, chosen);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not switch account.');
        }
    };

    const start = () => {
        setError('');
        if (!connected || !socket.current || socket.current.readyState !== WebSocket.OPEN) {
            setError('Connect your Deriv account first.');
            return;
        }
        if (account?.account_type === 'real' && !window.confirm('REAL MONEY WARNING: automated trades can lose your deposited funds. Confirm that you want to start on your real account.')) return;
        const amount = Number(stake);
        const target = Number(takeProfit);
        const lossLimit = Number(stopLoss);
        const ticks = Number(duration);
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(target) || target <= 0 || !Number.isInteger(ticks) || ticks < 1) {
            setError('Enter a positive stake, a Take Profit target, and a whole-number duration.');
            return;
        }
        if (stopLoss.trim() && (!Number.isFinite(lossLimit) || lossLimit <= 0)) {
            setError('Stop Loss must be a positive amount, or left blank.');
            return;
        }
        if (Number(balance) > 0 && amount > Number(balance)) {
            setError('Stake is greater than the available account balance.');
            return;
        }
        if (!portfolioClearRef.current) {
            setError('Deriv has not confirmed that the account is clear of open contracts. Wait for the portfolio check.');
            return;
        }
        if (openTrade.current || pendingBuyId.current) {
            setError('A purchase is still open or being confirmed. Wait for it to settle before starting again.');
            return;
        }
        const barrierRequired = ['DIGITUNDER', 'DIGITOVER', 'DIGITMATCH', 'DIGITDIFF'].includes(contractType);
        if (contractType === 'DIGITMATCH' && !running.current && samples.current.length < 200) {
            setError('Collect at least 200 live and historical ticks before starting automatic digit selection.');
            return;
        }
        const options: SmartTraderOptions = {
            symbol: market,
            contractType,
            currency,
            stake: amount,
            duration: contractType === 'DIGITMATCH' ? 1 : ticks,
            durationUnit: 't',
            ...(barrierRequired ? { barrier: '0' } : {}),
        };
        try {
            buildSmartTraderProposal(options);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Invalid trading parameters.');
            return;
        }
        latestOptions.current = options;
        scanStartedAt.current = Date.now();
        window.setTimeout(() => {
            if (running.current && Date.now() - scanStartedAt.current >= 180000) {
                stop('Three-minute signal window ended without a qualified Digit Match. No trade was forced.');
            }
        }, 180000);
        sessionProfit.current = 0;
        setProfit(0);
        setTradeCount(0);
        setHistory([]);
        pendingProposal.current = false;
        pendingProposalId.current = 0;
        pendingBuyId.current = 0;
        running.current = true;
        setIsRunning(true);
        setSignal('Scanning digits 0–9 and automatically selecting the strongest eligible Digit Match');
        log('Independent Diamond Matches scanner started on ' + (account?.account_type || 'unknown').toUpperCase() + '. It will only buy after the digit analysis, 18 background checks and live payout validation pass. Fixed stake only; no martingale.');
        // Request immediately on Start rather than waiting for another market tick.
        requestProposalRef.current();
    };

    const stopButton = () => stop('Stop pressed. No new trades will be opened; an existing contract will settle normally.');

    return (
        <main className='diamond-matches'>
            <header className='diamond-matches__hero'>
                <div className='diamond-matches__brand'>
                    <span className='diamond-matches__brand-mark'>TW</span>
                    <div><small>TRADEWINNERS · DIAMOND MATCHES</small><h1>Diamond Matches 💎</h1><p>Live Deriv contract execution</p></div>
                </div>
                <span className='diamond-matches__live-pill'><i />{connected ? status : 'OFFLINE'}</span>
            </header>
            <section className='diamond-matches__account'>
                <div><small>ACCOUNT BALANCE</small><strong>{balance} {currency}</strong><span>{account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'Connect a Deriv account'}</span></div>
                <div className='diamond-matches__account-actions'>
                    {account && <select aria-label='Deriv account' value={account.account_id} onChange={e => void switchAccount(e.target.value)}>{accounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_type.toUpperCase()} · {item.account_id}</option>)}</select>}
                    <button className='diamond-matches__connect-btn' onClick={connect} disabled={connecting}>{connecting ? 'CONNECTING…' : connected ? 'RECONNECT' : 'CONNECT DERIV'}</button>
                </div>
            </section>
            {error && <p role='alert'>{error}</p>}
            <div className='diamond-matches__workspace'>
                <section className='diamond-matches__chart-wrap'>
                    <div className='diamond-matches__section-head'><div><small>LIVE MARKET</small><h2>{MARKETS.find(item => item.value === market)?.label || market}</h2></div><strong>{latestQuote}</strong></div>
                    <div className='diamond-matches__market-ticker'><small>LIVE LAST DIGIT</small><strong>{lastDigit}</strong><span>{tickCount} historical/live observations collected</span><p>Market ticks are used to evaluate historical outcomes. A signal is not a guarantee of future results.</p></div>
                    <section className='diamond-matches__monitor'>
                        <div className='diamond-matches__monitor-head'><div><small>EXECUTION MONITOR</small><h2>{isRunning ? 'Automation running' : 'Automation stopped'}</h2></div><span className={isRunning ? 'open' : ''}>{isRunning ? 'ACTIVE' : 'IDLE'}</span></div>
                        <p className='diamond-matches__trade-status'>{signal}</p>
                        <div className='diamond-bot__status-line'><span>{tickCount} live observations</span><span>{tradeCount} completed contracts</span><span>Target: {takeProfit || 'not set'} {currency}</span></div>
                    </section>
                </section>
                <aside className='diamond-matches__ticket'>
                    <div className='diamond-matches__ticket-head'><span>ST</span><div><small>TRADE SETTINGS</small><h2>Diamond Matches ticket</h2></div></div>
                    <label>MARKET<select value={market} disabled={isRunning} onChange={e => setMarket(e.target.value)}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                    <label>CONTRACT TYPE<select value={contractType} disabled={isRunning} onChange={e => setContractType(e.target.value)}>{CONTRACTS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                    {contractType === 'DIGITMATCH' && <div className='smart-trader__auto-digit'><small>AUTOMATIC DIGIT SELECTION</small><strong>{prediction}</strong><span>The scanner selects the digit from 0–9 in the background. You do not need to choose it.</span></div>}
                    <label>STAKE ({currency})<input type='number' min='0.35' step='0.01' disabled={isRunning} value={stake} onChange={e => setStake(e.target.value)} /></label>
                    <label>DURATION (TICKS)<input type='number' min='1' step='1' disabled={isRunning} value={duration} onChange={e => setDuration(e.target.value)} /></label>
                    <label>TAKE PROFIT TARGET ({currency})<input type='number' min='0.01' step='0.01' placeholder='Enter your target' value={takeProfit} onChange={e => setTakeProfit(e.target.value)} /></label>
                    <label>STOP LOSS LIMIT ({currency})<input type='number' min='0.01' step='0.01' placeholder='Recommended safety limit' value={stopLoss} onChange={e => setStopLoss(e.target.value)} /></label>
                    <label>MAXIMUM TRADES PER SESSION<input type='number' min='1' max='100' step='1' value={maxTrades} onChange={e => setMaxTrades(e.target.value)} /></label>
                    <div className='diamond-matches__actions'>
                        <button className='diamond-matches__start-btn' onClick={start} disabled={isRunning || !connected}>▶ START</button>
                        <button className='diamond-matches__stop-btn' onClick={stopButton} disabled={!isRunning}>■ STOP</button>
                    </div>
                    <p className='diamond-matches__quote-status'>Press Start to request a fresh live Deriv quote and submit the purchase automatically. Fixed stake only; no martingale.</p>
                </aside>
            </div>
            {contractConfirmation && <div className='diamond-bot__confirm-backdrop' role='dialog' aria-modal='true' aria-label='Contract confirmation'>
                <section className='diamond-bot__confirm'>
                    <button className='diamond-bot__confirm-close' type='button' onClick={() => setContractConfirmation(null)} aria-label='Close contract confirmation'>×</button>
                    <h2>Contract Confirmation</h2>
                    <div className='diamond-bot__confirm-values'>
                        <div><b>Potential Payout</b><strong>{contractConfirmation.payout.toFixed(2)} {currency}</strong></div>
                        <div><b>Total Cost</b><strong>{contractConfirmation.cost.toFixed(2)} {currency}</strong></div>
                        <div><b>Potential Profit</b><strong>{contractConfirmation.profit.toFixed(2)} {currency}</strong></div>
                    </div>
                    <p className='diamond-bot__reference'>Your transaction reference is {contractConfirmation.reference}</p>
                    <div className='diamond-bot__live-price'>{contractConfirmation.quote}</div>
                    <div className='diamond-bot__digit-strip' aria-label='Digit outcome display'>
                        <div className='diamond-bot__digit-market'>Market: {MARKETS.find(item => item.value === contractConfirmation.market)?.label || contractConfirmation.market}</div>
                        <div className='diamond-bot__digit-row'>{Array.from({ length: 10 }, (_, digit) => {
                            const type = contractConfirmation.contract;
                            const barrier = Number(contractConfirmation.barrier);
                            const wins = type === 'DIGITOVER' ? digit > barrier
                                : type === 'DIGITUNDER' ? digit < barrier
                                : type === 'DIGITMATCH' ? digit === barrier
                                : type === 'DIGITDIFF' ? digit !== barrier
                                : type === 'DIGITEVEN' ? digit % 2 === 0
                                : type === 'DIGITODD' ? digit % 2 === 1 : false;
                            const landed = Number(contractConfirmation.digit) === digit;
                            return <span key={digit} className={'diamond-bot__digit-cell' + (wins ? ' is-winning' : '') + (landed ? ' is-landed' : '') + (landed && contractConfirmation.result === 'won' ? ' is-won' : '') + (landed && contractConfirmation.result === 'lost' ? ' is-lost' : '')}>
                                {digit}{landed && <small>{contractConfirmation.result === 'won' ? 'WIN' : contractConfirmation.result === 'lost' ? 'LOSS' : 'LIVE'}</small>}
                            </span>;
                        })}</div>
                        <b>Last digit: {contractConfirmation.digit}</b>
                    </div>
                    <p className='diamond-bot__confirm-note'>Purchase accepted by Deriv. The displayed payout and profit are potential amounts; the final result depends on contract settlement.</p>
                </section>
            </div>}

        </main>
    );
};

export default DiamondMatches;
