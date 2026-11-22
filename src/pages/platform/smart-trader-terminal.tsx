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
    hasReachedProfitTarget,
    type SmartTraderOptions,
    type SmartTraderTick,
} from '@/flash-bot/intelligence/smart-trader-engine';
import './smart-trader.scss';

type OpenTrade = { contract_id: number; buy_price?: number; payout?: number };
type TradeRow = { id: string; contract: string; market: string; pnl: number; status: string; time: string };
type ContractConfirmation = { reference: string; payout: number; cost: number; profit: number; market: string; contract: string; barrier: string; quote: string; digit: string; outcome?: 'won' | 'lost' | 'even'; settledProfit?: number };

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
const CONTRACTS = ([
    ['HIGHER','Higher'],['LOWER','Lower'],['CALL','Rise'],['PUT','Fall'],
    ['DIGITOVER','Digit Over'],['DIGITUNDER','Digit Under'],['DIGITMATCH','Matches'],['DIGITDIFF','Differs'],['DIGITEVEN','Even'],['DIGITODD','Odd'],
    ['UPORDOWN','Up/Down'],['EXPIRYRANGE','Ends Between'],['EXPIRYRANGEE','Ends Outside'],['RANGE','Stays Between'],['ONETOUCH','Touch'],['NOTOUCH','No Touch'],
    ['MULTUP','Multiplier Up'],['MULTDOWN','Multiplier Down'],['ACCU','Accumulator'],
    ['ASIAND','Asian Down'],['ASIANU','Asian Up'],['CALLE','Call'],['PUTE','Put'],
    ['TICKHIGH','Highest Tick'],['TICKLOW','Lowest Tick'],['RESETCALL','Reset Call'],['RESETPUT','Reset Put'],
    ['RUNHIGH','Runs High'],['RUNLOW','Runs Low'],['EXPIRYMISS','Expiry Miss'],['EXPIRYMISSE','Expiry Miss (Extended)'],
    ['VANILLALONGCALL','Vanilla Call'],['VANILLALONGPUT','Vanilla Put'],['TURBOSLONG','Turbos Long'],['TURBOSSHORT','Turbos Short'],
] as const).map(([value, label]) => ({ value, label }));

const digitFromQuote = (quote: number, pipSize: number) => {
    const fixed = quote.toFixed(Math.max(0, Math.min(10, pipSize)));
    return Number(fixed.replace('.', '').slice(-1));
};

const SmartTrader = () => {
    const [ownerAccess, setOwnerAccess] = useState(false);
    const [ownerCode, setOwnerCode] = useState('');
    const [ownerCodeError, setOwnerCodeError] = useState('');
    const [ownerCodeBusy, setOwnerCodeBusy] = useState(false);
    const [accessReady, setAccessReady] = useState(false);
    const socket = useRef<WebSocket | null>(null);
    const reconnectTimer = useRef<number | null>(null);
    const reconnectAttempts = useRef(0);
    const reqId = useRef(20);
    const samples = useRef<SmartTraderTick[]>([]);
    const running = useRef(false);
    const pendingProposal = useRef(false);
    const pendingProposalId = useRef(0);
    const pendingBuyId = useRef(0);
    const proposalSubscriptionId = useRef<number | null>(null);
    const openTrade = useRef<OpenTrade | null>(null);
    const pythonOrderRef = useRef<{ order_id: string; account_type: 'demo' | 'real'; account_id: string } | null>(null);
    const latestOptions = useRef<SmartTraderOptions | null>(null);
    const sessionProfit = useRef(0);
    const lastEntryAt = useRef(0);
    const sniperReady = useRef(false);
    const previousLiveDigit = useRef<number | null>(null);
    const accountRef = useRef<DerivAccount | null>(null);
    const brokerReconciliationRef = useRef<{ key: string; attemptedAt: number; complete: boolean } | null>(null);
    const winAudio = useRef<HTMLAudioElement | null>(null);
    const [accounts, setAccounts] = useState<DerivAccount[]>([]);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [connected, setConnected] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [status, setStatus] = useState('Not connected');
    const [market, setMarket] = useState('1HZ100V');
    const [contractType, setContractType] = useState('DIGITUNDER');
    const [availableContractTypes, setAvailableContractTypes] = useState<string[]>([]);
    const [barrier, setBarrier] = useState('');
    const [barrier2, setBarrier2] = useState('');
    const [multiplier, setMultiplier] = useState('10');
    const [growthRate, setGrowthRate] = useState('0.01');
    const [selectedTick, setSelectedTick] = useState('5');
    const [durationUnit, setDurationUnit] = useState<'t' | 's' | 'm' | 'h' | 'd'>('t');
    const [prediction, setPrediction] = useState('5');
    const [stake, setStake] = useState('0.35');
    const [martingaleEnabled, setMartingaleEnabled] = useState(false);
    const [recoveryEnabled, setRecoveryEnabled] = useState(false);
    const [recoveryLevel, setRecoveryLevel] = useState('3');
    const [lossStreak, setLossStreak] = useState(0);
    const [nextStake, setNextStake] = useState(0.35);
    const [cooldownSeconds, setCooldownSeconds] = useState(0);
    const baseStake = useRef(0.35);
    const currentStake = useRef(0.35);
    const consecutiveLosses = useRef(0);
    const martingaleEnabledRef = useRef(false);
    const recoveryEnabledRef = useRef(false);
    const recoveryLevelRef = useRef(3);
    const cooldownUntil = useRef(0);
    const [duration, setDuration] = useState('7');
    const [takeProfit, setTakeProfit] = useState('');
    const [stopLoss, setStopLoss] = useState('');
    const [maxTrades, setMaxTrades] = useState('20');
    const [balance, setBalance] = useState('--');
    const [currency, setCurrency] = useState('USD');
    const [profit, setProfit] = useState(0);
    const [tradeCount, setTradeCount] = useState(0);
    const [tickCount, setTickCount] = useState(0);
    const [latestQuote, setLatestQuote] = useState('--');
    const [chartValues, setChartValues] = useState<number[]>([]);
    const [lastDigit, setLastDigit] = useState('—');
    const [scanCursorIndex, setScanCursorIndex] = useState(0);
    const [sniperStatus, setSniperStatus] = useState('Sniper engine idle · waiting to start');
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

    useEffect(() => {
        if (!isRunning) return;
        const timer = window.setInterval(() => setScanCursorIndex(index => (index + 1) % 10), 180);
        return () => window.clearInterval(timer);
    }, [isRunning]);

    useEffect(() => {
        if (cooldownSeconds <= 0) return;
        const timer = window.setInterval(() => setCooldownSeconds(value => Math.max(0, value - 1)), 1000);
        return () => window.clearInterval(timer);
    }, [cooldownSeconds]);

    useEffect(() => {
        if (cooldownSeconds === 0 && cooldownUntil.current > 0 && Date.now() >= cooldownUntil.current) {
            cooldownUntil.current = 0;
            consecutiveLosses.current = 0;
            setLossStreak(0);
            if (running.current) {
                setSignal('Recovery cooldown complete · returning to base stake');
                requestProposalRef.current();
            }
        }
    }, [cooldownSeconds]);

    const log = useCallback((message: string) => {
        setLogs(previous => [new Date().toLocaleTimeString() + ' · ' + message, ...previous].slice(0, 30));
    }, []);

    const playWinChime = useCallback(() => {
        const audio = winAudio.current;
        if (!audio) return;
        audio.currentTime = 0;
        void audio.play().catch(() => {
            log('Win audio could not play in this browser session.');
        });
    }, [log]);

    const recordTradingEvent = useCallback((eventType: string, eventId: string, details: Record<string, unknown>) => {
        const auth = getAuthInfo();
        const linked = accountRef.current;
        if (!auth?.access_token || !linked) return;
        void fetch('/api/trading/events', {
            method: 'POST',
            headers: { 'content-type': 'application/json', Authorization: `Bearer ${auth.access_token}` },
            body: JSON.stringify({ account_id: linked.account_id, event_id: eventId, event_type: eventType, details }),
        }).catch(() => undefined);
    }, []);

    const recordTrade = useCallback((record: Record<string, unknown>) => {
        const auth = getAuthInfo();
        const linked = accountRef.current;
        if (!auth?.access_token || !linked) return;
        void fetch('/api/trading/trades', {
            method: 'POST',
            headers: { 'content-type': 'application/json', Authorization: `Bearer ${auth.access_token}` },
            body: JSON.stringify({ account_id: linked.account_id, strategy_id: 'smart-trader-diamond', ...record }),
        }).catch(() => undefined);
    }, []);

    const [pythonEngineStatus, setPythonEngineStatus] = useState('Standby · waiting for a trade proposal');
    const [reconciliationBusy, setReconciliationBusy] = useState(false);
    const [reconciliationResult, setReconciliationResult] = useState('');
    
    const refreshBrokerReconciliation = useCallback(async () => {
        const selectedAccount = accountRef.current;
        const auth = getAuthInfo();
        if (!selectedAccount || !auth?.access_token || !socket.current || socket.current.readyState !== WebSocket.OPEN) {
            setReconciliationResult('Reconnect the selected Deriv account before reconciliation.');
            return;
        }
        if (running.current || reconciliationBusy) return;
        const accountType = selectedAccount.account_type === 'real' ? 'real' : 'demo';
        setReconciliationBusy(true);
        setReconciliationResult('Reading the selected account portfolio and transaction history from Deriv…');
        setPythonEngineStatus('Refreshing broker reconciliation · ' + accountType.toUpperCase());
        try {
            const response = await fetch('/api/smart-trader/python-reconciliation/' + accountType, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
                body: JSON.stringify({ account_id: selectedAccount.account_id }),
            });
            const result = await response.json().catch(() => ({})) as {
                account_id?: string;
                account_type?: string;
                snapshot_saved?: boolean;
                profit_table_complete?: boolean;
                profit_table_truncated?: boolean;
                profit_table_records?: number;
                broker_contracts_upserted?: number;
                external_broker_contracts?: number;
                error?: string;
            };
            if (!response.ok) throw new Error(result.error || 'Broker reconciliation unavailable (' + response.status + ').');
            if (result.account_id !== selectedAccount.account_id || result.account_type !== accountType) {
                throw new Error('Reconciliation response did not match the selected Deriv account.');
            }
            const complete = result.snapshot_saved === true && result.profit_table_complete === true && result.profit_table_truncated !== true;
            brokerReconciliationRef.current = {
                key: accountType + ':' + selectedAccount.account_id,
                attemptedAt: Date.now(),
                complete,
            };
            if (!complete) {
                setReconciliationResult('Deriv returned an incomplete history snapshot. The execution lock remains in place; do not retry.');
                setPythonEngineStatus('Reconciliation incomplete · ' + accountType.toUpperCase());
                return;
            }
            const imported = Number(result.broker_contracts_upserted || 0);
            const external = Number(result.external_broker_contracts || 0);
            setReconciliationResult('Complete broker snapshot for ' + accountType.toUpperCase() + ' ' + selectedAccount.account_id + ': ' + Number(result.profit_table_records || 0) + ' history records read, ' + imported + ' contracts synchronized, ' + external + ' external contracts identified. Check Deriv open positions and transaction history to match the uncertain attempt. This result alone does not authorize another BUY.');
            setPythonEngineStatus('Broker history reconciled · ' + accountType.toUpperCase() + ' · execution remains paused');
            log('Read-only Deriv broker reconciliation completed for ' + accountType.toUpperCase() + ' ' + selectedAccount.account_id + '. Execution remains paused pending confirmation of the uncertain order.');
        } catch (reconciliationError) {
            const message = reconciliationError instanceof Error ? reconciliationError.message : 'Broker reconciliation failed.';
            setReconciliationResult(message + ' Execution remains paused; do not retry.');
            setPythonEngineStatus('Reconciliation failed · execution paused');
            log(message);
        } finally {
            setReconciliationBusy(false);
        }
    }, [log, reconciliationBusy]);

    const observeWithPython = useCallback((options: SmartTraderOptions, accountType: 'demo' | 'real') => {
        setPythonEngineStatus('Running background analysis…');
        const payload = {
            strategy_id: 'smart-trader-diamond',
            account_type: accountType,
            symbol: options.symbol,
            contract_type: options.contractType,
            currency: options.currency,
            stake: options.stake,
            ticks: samples.current.slice(-600).map(item => ({
                quote: item.quote,
                digit: item.digit,
                epoch: item.epoch,
            })),
        };
        // Shadow-only: this request never approves, rejects, delays or submits a Deriv order.
        void fetch('/api/smart-trader/python-shadow', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
        }).then(async response => {
            if (!response.ok) throw new Error('Python observer unavailable');
            const result = await response.json() as { sample_count?: number; status?: string };
            setPythonEngineStatus('Active · ' + Number(result.sample_count || 0) + ' tick samples');
        }).catch(() => {
            setPythonEngineStatus('Offline · local Diamond execution unaffected');
        });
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
        sniperReady.current = false;
        setIsRunning(false);
        setSignal(reason);
        log(reason);
    }, [log]);

    const requestProposal = useCallback(() => {
        const current = latestOptions.current;
        if (!current || !running.current || pendingProposal.current || openTrade.current || !portfolioClearRef.current) return;
        if (cooldownUntil.current > Date.now()) return;
        if (Date.now() - lastEntryAt.current < 12000) return;
        if (['DIGITOVER', 'DIGITUNDER'].includes(current.contractType) && !sniperReady.current) return;
        if (tradeCount >= Math.max(1, Number(maxTrades) || 1)) {
            stop('Maximum trade count reached. Automation stopped.');
            return;
        }
        const id = ++reqId.current;
        try {
            const payload = buildSmartTraderProposal(current);
            // Deriv requires a streaming proposal ID for a purchase.
            payload.subscribe = 1;
            pendingProposal.current = true;
            pendingProposalId.current = id;
            if (['DIGITOVER', 'DIGITUNDER'].includes(current.contractType)) sniperReady.current = false;
            setSniperStatus('Entry confirmed · checking selected-account risk');
            setSignal('Checking Python account preflight before requesting a fresh Deriv quote');

            const dispatchProposal = () => {
                if (!running.current || !pendingProposal.current || pendingProposalId.current !== id) return;
                setSignal('Risk preflight complete · requesting a fresh Deriv quote');
                if (!send({ ...payload, req_id: id })) {
                    pendingProposal.current = false;
                    pendingProposalId.current = 0;
                    setSignal('Deriv connection is unavailable · no purchase submitted');
                    return;
                }
                window.setTimeout(() => {
                    if (pendingProposal.current && pendingProposalId.current === id && running.current) {
                        pendingProposal.current = false;
                        pendingProposalId.current = 0;
                        setSignal('Proposal timed out. Waiting for the next live tick.');
                        log('Proposal request timed out; no purchase was submitted.');
                    }
                }, 12000);
            };

            const selectedAccount = accountRef.current;
            const accountType = selectedAccount?.account_type === 'real' ? 'real' : 'demo';
            const preflightSupported = ['CALL', 'PUT', 'DIGITEVEN', 'DIGITODD', 'DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(current.contractType);
            const auth = getAuthInfo();
            if (!preflightSupported || !selectedAccount || !auth?.access_token) {
                setPythonEngineStatus('Preflight unavailable for this contract/session · existing executor continues');
                dispatchProposal();
                return;
            }

            const digitContract = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(current.contractType);
            void (async () => {
                const reconciliationKey = accountType + ':' + selectedAccount.account_id;
                const previousReconciliation = brokerReconciliationRef.current;
                const refreshInterval = previousReconciliation?.complete ? 240000 : 60000;
                const shouldReconcile = !previousReconciliation ||
                    previousReconciliation.key !== reconciliationKey ||
                    Date.now() - previousReconciliation.attemptedAt >= refreshInterval;
                if (shouldReconcile) {
                    brokerReconciliationRef.current = {
                        key: reconciliationKey,
                        attemptedAt: Date.now(),
                        complete: false,
                    };
                    setPythonEngineStatus('Refreshing Deriv broker reconciliation · ' + accountType.toUpperCase());
                    try {
                        const reconciliationResponse = await fetch('/api/smart-trader/python-reconciliation/' + accountType, {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
                            body: JSON.stringify({ account_id: selectedAccount.account_id }),
                        });
                        if (!reconciliationResponse.ok) throw new Error('Broker reconciliation unavailable (' + reconciliationResponse.status + ')');
                        const reconciliation = await reconciliationResponse.json() as {
                            snapshot_saved?: boolean;
                            profit_table_complete?: boolean;
                            broker_contracts_upserted?: number;
                            external_broker_contracts?: number;
                        };
                        const complete = reconciliation.snapshot_saved === true && reconciliation.profit_table_complete === true;
                        brokerReconciliationRef.current = {
                            key: reconciliationKey,
                            attemptedAt: Date.now(),
                            complete,
                        };
                        if (complete) {
                            log('Deriv broker reconciliation refreshed · ' + Number(reconciliation.broker_contracts_upserted || 0) + ' contracts · ' + accountType.toUpperCase());
                        } else {
                            log('Deriv reconciliation returned an incomplete snapshot; Python preflight will ignore it for broker-backed risk.');
                        }
                    } catch (reconciliationError) {
                        brokerReconciliationRef.current = {
                            key: reconciliationKey,
                            attemptedAt: Date.now(),
                            complete: false,
                        };
                        log(reconciliationError instanceof Error ? reconciliationError.message : 'Broker reconciliation unavailable; using existing risk context.');
                    }
                }
                if (!running.current || pendingProposalId.current !== id) return;
                setPythonEngineStatus('Checking Python risk preflight · ' + accountType.toUpperCase());
                const response = await fetch('/api/smart-trader/python-preflight/' + accountType, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
                    body: JSON.stringify({
                        account_id: selectedAccount.account_id,
                        symbol: current.symbol,
                        contract_type: current.contractType,
                        stake: current.stake,
                        duration: current.duration,
                        duration_unit: current.durationUnit,
                        ...(digitContract ? { barrier: Number(current.barrier) } : {}),
                    }),
                });
                if (!running.current || pendingProposalId.current !== id) return;
                if (response.status === 503) {
                    setPythonEngineStatus('Python host not configured · existing executor continues');
                    dispatchProposal();
                    return;
                }
                if (!response.ok) throw new Error('Python preflight unavailable (' + response.status + ')');
                const result = await response.json() as { risk?: { can_trade?: boolean; reason?: string; decision?: string }; broker_risk_context?: { eligible?: boolean } };
                if (typeof result.risk?.can_trade !== 'boolean') throw new Error('Python preflight returned an invalid risk decision.');
                if (!result.risk.can_trade) {
                    pendingProposal.current = false;
                    pendingProposalId.current = 0;
                    const reason = result.risk.reason || 'The selected account did not pass the Python risk limits.';
                    setPythonEngineStatus('Risk rejected · ' + reason);
                    setError(reason);
                    stop('Python risk preflight rejected this trade. Review the stake and account risk limits.');
                    return;
                }
                const brokerRiskStatus = result.broker_risk_context?.eligible ? ' · broker reconciled' : ' · local risk context';
                setPythonEngineStatus('Risk approved · ' + accountType.toUpperCase() + brokerRiskStatus + ' · ' + current.stake.toFixed(2) + ' ' + current.currency);
                dispatchProposal();
            })().catch(error => {
                if (!running.current || pendingProposalId.current !== id) return;
                setPythonEngineStatus('Python preflight unavailable · existing executor continues');
                log(error instanceof Error ? error.message : 'Python preflight unavailable; using the existing executor.');
                dispatchProposal();
            });
        } catch (e) {
            stop(e instanceof Error ? e.message : 'Trading settings are invalid.');
        }
    }, [maxTrades, send, stop, tradeCount]);

    const connectSocket = useCallback((url: string, selected: DerivAccount) => {
        if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
        socket.current?.close();
        portfolioClearRef.current = false;
        const ws = new WebSocket(url);
        socket.current = ws;
        accountRef.current = selected;
        setAccount(selected);
        setConnecting(true);
        setStatus('Connecting securely to Deriv…');
        ws.onopen = () => {
            if (socket.current !== ws) return;
            const wasReconnect = reconnectAttempts.current > 0;
            reconnectAttempts.current = 0;
            if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
            setConnected(true);
            setConnecting(false);
            setStatus(wasReconnect ? 'Reconnected · automation remains stopped' : 'Connected · ' + selected.account_type.toUpperCase());
            if (wasReconnect) log('Deriv connection restored. Automation remains stopped; review the account and press START when ready.');
            ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 }));
            ws.send(JSON.stringify({ portfolio: 1, req_id: 2 }));
            ws.send(JSON.stringify({ contracts_for: marketRef.current, req_id: ++reqId.current }));
            log('Deriv session connected. Checking account and open positions.');
        };
        ws.onmessage = event => {
            if (socket.current !== ws) return;
            let data: any;
            try { data = JSON.parse(event.data); } catch { return; }
            if (data.error) {
                const message = data.error.message || 'Deriv returned an API error.';
                const isBuyError = pendingBuyId.current > 0 && Number(data.req_id) === pendingBuyId.current;
                if (isBuyError) recordTradingEvent('buy_failed', `diamond-buy-failed-${data.req_id}-${Date.now()}`, { market: marketRef.current, contract_type: latestOptions.current?.contractType || 'UNKNOWN', error: message, account_type: accountRef.current?.account_type || 'unknown', failed_at: new Date().toISOString() });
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
            if (data.msg_type === 'contracts_for' && data.contracts_for) {
                const types = (data.contracts_for.available || []).map((item: any) => item.contract_type).filter((value: unknown): value is string => typeof value === 'string');
                setAvailableContractTypes(types);
                if (types.length) setContractType(current => types.includes(current) ? current : types[0]);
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
                const pip = 2;
                samples.current = prices.map((price, index) => ({
                    quote: Number(price),
                    digit: digitFromQuote(Number(price), pip),
                    epoch: Number(times[index] || 0),
                })).filter(item => Number.isFinite(item.quote)).slice(-600);
                setTickCount(samples.current.length);
                setChartValues(prices.map(Number).filter(Number.isFinite).slice(-90));
                send({ ticks: marketRef.current, subscribe: 1, req_id: ++reqId.current });
                setSignal('History loaded · waiting for live ticks');
                log('Loaded ' + samples.current.length + ' historical ticks for the selected market.');
            }
            if (data.msg_type === 'tick' && data.tick) {
                const quote = Number(data.tick.quote);
                const pip = Number(data.tick.pip_size || 2);
                const digit = digitFromQuote(quote, pip);
                const previousDigit = previousLiveDigit.current;
                previousLiveDigit.current = digit;
                const sample = { quote, digit, epoch: Number(data.tick.epoch || 0) };
                samples.current = [...samples.current, sample].slice(-600);
                setTickCount(samples.current.length);
                setLatestQuote(quote.toFixed(pip));
                setLastDigit(String(digit));
                setChartValues(values => [...values, quote].slice(-90));
                if (openTrade.current) setContractConfirmation(current => current ? { ...current, quote: quote.toFixed(pip), digit: String(digit) } : current);
                if (running.current && samples.current.length >= 200) {
                    const current = latestOptions.current;
                    if (current?.contractType === 'DIGITOVER' || current?.contractType === 'DIGITUNDER') {
                        const threshold = Number(current.barrier);
                        const setupDigits = current.contractType === 'DIGITOVER'
                            ? [threshold - 1, threshold].filter(value => value >= 0 && value <= 9)
                            : [threshold + 1, threshold + 2].filter(value => value >= 0 && value <= 9);
                        const confirmationPassed = current.contractType === 'DIGITOVER' ? digit > threshold : digit < threshold;
                        const setupMatched = previousDigit !== null && setupDigits.includes(previousDigit);
                        if (setupMatched && confirmationPassed && !pendingProposal.current && !openTrade.current && portfolioClearRef.current && cooldownUntil.current <= Date.now() && Date.now() - lastEntryAt.current >= 12000) {
                            sniperReady.current = true;
                            const message = current.contractType === 'DIGITOVER'
                                ? `Over ${threshold}: setup digit ${previousDigit} confirmed by ${digit} · sniper entry armed`
                                : `Under ${threshold}: setup digit ${previousDigit} confirmed by ${digit} · sniper entry armed`;
                            setSniperStatus(message);
                            setSignal(message);
                            log(message);
                            requestProposalRef.current();
                        } else if (!pendingProposal.current && !openTrade.current) {
                            setSniperStatus(current.contractType === 'DIGITOVER'
                                ? `Scanning Over ${threshold} · setup ${setupDigits.join('/')} → confirmation ${Math.max(0, threshold + 1)}–9`
                                : `Scanning Under ${threshold} · setup ${setupDigits.join('/')} → confirmation 0–${Math.max(0, threshold - 1)}`);
                        }
                    } else {
                        requestProposalRef.current();
                    }
                }
            }
            if (data.msg_type === 'proposal' && pendingProposal.current && Number(data.req_id) === pendingProposalId.current) {
                pendingProposal.current = false;
                pendingProposalId.current = 0;
                if (!running.current) return;
                const current = latestOptions.current;
                if (!current || !data.proposal) return;
                proposalSubscriptionId.current = Number(data.subscription?.id) || null;
                const proposal = { ...data.proposal, contract_type: data.echo_req?.contract_type || current.contractType, underlying_symbol: data.echo_req?.underlying_symbol || current.symbol };
                const validation = validateSmartTraderProposal(proposal, current);
                if (!validation.valid) {
                    setSignal(validation.reason);
                    return;
                }
                observeWithPython(current, accountRef.current?.account_type === 'real' ? 'real' : 'demo');
                setSignal('Live proposal accepted · sending purchase');
                if (openTrade.current) return;
                const amount = Number(proposal.ask_price);
                if (!Number.isFinite(amount) || amount > Number(balanceRef.current)) {
                    stop('Insufficient balance for the proposed stake. Automation stopped.');
                    return;
                }
                const buyReqId = ++reqId.current;
                pendingBuyId.current = buyReqId;
                const selected = accountRef.current;
                const authInfo = getAuthInfo();
                const selectedType = selected?.account_type === 'real' ? 'real' : 'demo';
                if (!selected || !authInfo?.access_token) {
                    pendingBuyId.current = 0;
                    stop('Selected Deriv account authorization is unavailable. No purchase was submitted.');
                    return;
                }
                setPythonEngineStatus('Submitting one idempotent Python BUY · ' + selectedType.toUpperCase());
                setSignal('Python is submitting the fresh, risk-approved Deriv proposal');
                void (async () => {
                    try {
                        const executionResponse = await fetch('/api/smart-trader/python-execute/' + selectedType, {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + authInfo.access_token },
                            body: JSON.stringify({
                                account_id: selected.account_id,
                                symbol: current.symbol,
                                contract_type: current.contractType,
                                stake: current.stake,
                                duration: current.duration,
                                duration_unit: current.durationUnit,
                                ...(digitContract ? { barrier: Number(current.barrier) } : {}),
                                idempotency_key: 'diamond-' + selectedType + '-' + selected.account_id + '-' + crypto.randomUUID(),
                                signal_id: 'diamond-signal-' + crypto.randomUUID(),
                            }),
                        });
                        const executionBody = await executionResponse.json().catch(() => ({})) as { error?: string; detail?: string };
                        const hostNotConfigured = executionResponse.status === 503 &&
                            (executionBody.error === 'Python execution host is not configured.' ||
                             (typeof executionBody.detail === 'string' && executionBody.detail.startsWith('Engine API is locked')));
                        if (hostNotConfigured) {
                            pendingBuyId.current = 0;
                            setPythonEngineStatus('Python host not configured · using existing JavaScript executor');
                            setSignal('Python host not configured · submitting the validated live quote through the existing executor');
                            send({ buy: proposal.id, price: amount, req_id: buyReqId });
                            return;
                        }
                        if (!executionResponse.ok) {
                            throw new Error(executionBody.detail || executionBody.error || 'Python execution failed (' + executionResponse.status + '). Reconcile Deriv before retrying.');
                        }
                        const execution = executionBody as {
                            order_submitted?: boolean; contract_id?: string; transaction_id?: string;
                            buy_price?: number; payout?: number; message?: string;
                            order?: { status?: string; order_id?: string };
                        };
                        pendingBuyId.current = 0;
                        if (!execution.order_submitted || !execution.contract_id) {
                            if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                            proposalSubscriptionId.current = null;
                            setPythonEngineStatus('Python execution not confirmed · ' + (execution.order?.status || 'unknown'));
                            stop(execution.message || 'Python did not confirm a BUY. Reconcile the selected Deriv account before retrying.');
                            return;
                        }
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        if (execution.order?.order_id) pythonOrderRef.current = { order_id: execution.order.order_id, account_type: selectedType, account_id: selected.account_id };
                        const contractId = Number(execution.contract_id);
                        const paid = Number(execution.buy_price || amount);
                        const payout = Number(execution.payout || 0);
                        openTrade.current = { contract_id: contractId, buy_price: paid, payout };
                        portfolioClearRef.current = false;
                        setContractConfirmation({
                            reference: String(execution.transaction_id || execution.contract_id),
                            payout, cost: paid, profit: payout - paid,
                            market: marketRef.current, contract: current.contractType,
                            barrier: current.barrier || '',
                            quote: samples.current.length ? samples.current[samples.current.length - 1].quote.toString() : '--',
                            digit: samples.current.length ? String(samples.current[samples.current.length - 1].digit) : '—',
                        });
                        lastEntryAt.current = Date.now();
                        setPythonEngineStatus('Python BUY confirmed · ' + selectedType.toUpperCase());
                        setSignal('Trade open · Python BUY confirmed by Deriv · waiting for settlement');
                        log('Python submitted and Deriv confirmed contract #' + execution.contract_id);
                        const boughtAt = new Date().toISOString();
                        recordTrade({ contract_id: String(execution.contract_id), contract_type: current.contractType, symbol: current.symbol, stake: paid, payout, profit: null, status: 'open', opened_at: boughtAt });
                        recordTradingEvent('buy_confirmed', 'diamond-python-buy-' + execution.contract_id, {
                            market: current.symbol, contract_type: current.contractType, stake: paid, buy_price: paid,
                            payout, account_type: selectedType, purchase_time: boughtAt, execution_engine: 'python',
                        });
                        send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1, req_id: ++reqId.current });
                    } catch (executionError) {
                        pendingBuyId.current = 0;
                        const message = executionError instanceof Error ? executionError.message : 'Python execution outcome is unknown.';
                        setPythonEngineStatus('Python execution uncertain · reconcile before retry');
                        log(message);
                        stop('Python execution was not confirmed. Do not retry until the selected Deriv account has been reconciled.');
                    }
                })();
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
                const boughtAt = new Date().toISOString();
                const boughtStake = Number(data.buy.buy_price || latestOptions.current?.stake || 0);
                recordTrade({ contract_id: String(data.buy.contract_id), contract_type: latestOptions.current?.contractType || 'UNKNOWN', symbol: marketRef.current, stake: boughtStake, payout: Number(data.buy.payout || 0), profit: null, status: 'open', opened_at: boughtAt });
                recordTradingEvent('buy_confirmed', `diamond-buy-${data.buy.contract_id}`, { market: marketRef.current, contract_type: latestOptions.current?.contractType || 'UNKNOWN', stake: boughtStake, buy_price: boughtStake, payout: Number(data.buy.payout || 0), account_type: accountRef.current?.account_type || 'unknown', purchase_time: boughtAt });
                send({ proposal_open_contract: 1, contract_id: data.buy.contract_id, subscribe: 1, req_id: ++reqId.current });
            }
            if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract?.is_sold) {
                const contract = data.proposal_open_contract;
                if (!openTrade.current || Number(contract.contract_id) !== openTrade.current.contract_id) return;
                const pnl = Number(contract.profit || 0);
                const settledAt = new Date().toISOString();
                const settledStatus = pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'sold';
                recordTrade({ contract_id: String(contract.contract_id), contract_type: String(contract.contract_type || contract.shortcode || 'UNKNOWN'), symbol: String(contract.underlying || marketRef.current), stake: Number(contract.buy_price || openTrade.current?.buy_price || latestOptions.current?.stake || 0.35), payout: Number(contract.sell_price ?? contract.payout ?? 0), profit: pnl, status: settledStatus, opened_at: new Date(Number(contract.date_start || Date.now() / 1000) * 1000).toISOString(), settled_at: settledAt });
                recordTradingEvent('contract_settled', `diamond-settled-${contract.contract_id}`, { market: String(contract.underlying || marketRef.current), contract_type: String(contract.contract_type || contract.shortcode || 'UNKNOWN'), buy_price: Number(contract.buy_price || openTrade.current?.buy_price || 0), payout: Number(contract.sell_price ?? contract.payout ?? 0), profit: pnl, currency: currencyRef.current, account_type: accountRef.current?.account_type || 'unknown', settlement_time: settledAt });
                const pythonOrder = pythonOrderRef.current;
                const settlementAuth = getAuthInfo();
                if (pythonOrder && settlementAuth?.access_token && pythonOrder.account_id === accountRef.current?.account_id &&
                    pythonOrder.account_type === accountRef.current?.account_type) {
                    void fetch('/api/smart-trader/python-contract-refresh/' + pythonOrder.account_type, {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + settlementAuth.access_token },
                        body: JSON.stringify({ account_id: pythonOrder.account_id, order_id: pythonOrder.order_id }),
                    }).then(async response => {
                        if (!response.ok) throw new Error('Python order settlement sync failed (' + response.status + ')');
                        const result = await response.json() as { order_status?: string };
                        if (result.order_status === 'SETTLED') {
                            pythonOrderRef.current = null;
                            log('Python order ledger synchronized with Deriv settlement.');
                        }
                    }).catch(error => log(error instanceof Error ? error.message : 'Python settlement sync is pending broker reconciliation.'));
                }
                if (pnl > 0) { playWinChime(); log('WIN confirmed by Deriv settlement · playing SEVEN 7 win chime.'); }
                setContractConfirmation(current => current ? { ...current, outcome: pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'even', settledProfit: pnl } : current);
                sessionProfit.current += pnl;
                if (pnl >= 0) {
                    consecutiveLosses.current = 0;
                    currentStake.current = baseStake.current;
                    if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: baseStake.current };
                    setLossStreak(0);
                    setNextStake(baseStake.current);
                } else {
                    consecutiveLosses.current += 1;
                    const losses = consecutiveLosses.current;
                    setLossStreak(losses);
                    if (recoveryEnabledRef.current && losses > recoveryLevelRef.current) {
                        currentStake.current = baseStake.current;
                        if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: baseStake.current };
                        setNextStake(baseStake.current);
                        cooldownUntil.current = Date.now() + 30000;
                        setCooldownSeconds(30);
                        setSignal('Recovery limit exceeded · 30-second safety cooldown');
                        log('Recovery level ' + recoveryLevelRef.current + ' exceeded. Trading paused for 30 seconds; stake reset to base.');
                    } else if (!recoveryEnabledRef.current && losses > 3) {
                        currentStake.current = baseStake.current;
                        if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: baseStake.current };
                        setNextStake(baseStake.current);
                        stop('Three consecutive losses reached the safety cap. Automation stopped; review settings before restarting.');
                    } else if (martingaleEnabledRef.current) {
                        currentStake.current = Number((currentStake.current * 1.5).toFixed(2));
                        if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: currentStake.current };
                        setNextStake(currentStake.current);
                        log('Loss ' + losses + ': Martingale 1.5× set the next stake to ' + currentStake.current.toFixed(2) + ' ' + currencyRef.current + '.');
                    } else {
                        currentStake.current = baseStake.current;
                        if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: baseStake.current };
                        setNextStake(baseStake.current);
                    }
                }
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
                if (running.current && hasReachedProfitTarget(sessionProfit.current, target)) {
                    recordTradingEvent('target_profit_reached', `diamond-target-${Date.now()}`, { session_profit: sessionProfit.current, target_profit: target, currency: currencyRef.current, account_type: accountRef.current?.account_type || 'unknown', trading_stopped: true, reached_at: new Date().toISOString() });
                    stop('Congratulations! Target Profit Reached. Trading stopped — don\'t overtrade. Thank you for trading with TradeWinners.');
                }
                else if (running.current && lossLimit > 0 && sessionProfit.current <= -lossLimit) stop('Stop Loss reached. New trades stopped.');
                else if (running.current && cooldownUntil.current > Date.now()) setSignal('Recovery limit exceeded · 30-second safety cooldown');
                else if (running.current) setSignal('Trade settled · scanning for the next qualified signal');
            }
        };
        let disconnectHandled = false;
        const scheduleReconnect = () => {
            if (reconnectTimer.current !== null) return;
            if (reconnectAttempts.current >= 5) {
                setStatus('Disconnected · automatic retries paused');
                setError('Deriv could not reconnect after five attempts. Tap RECONNECT to authorize a fresh session.');
                return;
            }
            const attempt = ++reconnectAttempts.current;
            const delay = Math.min(30000, 1000 * (2 ** (attempt - 1)));
            setStatus(`Connection lost · retry ${attempt}/5 in ${Math.ceil(delay / 1000)}s`);
            reconnectTimer.current = window.setTimeout(() => {
                reconnectTimer.current = null;
                void (async () => {
                    const auth = getAuthInfo();
                    if (!auth?.access_token) throw new Error('Deriv login expired. Tap RECONNECT to authorize again.');
                    const freshAccounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
                    const refreshedAccount = freshAccounts.find(item => item.account_id === selected.account_id);
                    if (!refreshedAccount) throw new Error('The selected Deriv account is no longer available.');
                    const freshUrl = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, refreshedAccount.account_id);
                    connectSocket(freshUrl, refreshedAccount);
                })().catch(error => {
                    setError(error instanceof Error ? error.message : 'Unable to restore the Deriv connection.');
                    scheduleReconnect();
                });
            }, delay);
        };
        const handleDisconnect = (reason: string, eventType: 'connection_lost') => {
            if (socket.current !== ws || disconnectHandled) return;
            disconnectHandled = true;
            socket.current = null;
            recordTradingEvent(eventType, `diamond-connection-lost-${Date.now()}`, { account_type: accountRef.current?.account_type || 'unknown', error: reason, occurred_at: new Date().toISOString() });
            setConnected(false);
            setConnecting(false);
            stop(reason + ' Automation stopped; reconnecting.');
            setStatus('Disconnected · reconnecting');
            try { ws.close(); } catch { /* The socket may already be closed. */ }
            scheduleReconnect();
        };
        ws.onerror = () => handleDisconnect('Deriv connection error.', 'connection_lost');
        ws.onclose = () => handleDisconnect('Deriv disconnected.', 'connection_lost');
    }, [log, observeWithPython, playWinChime, recordTrade, recordTradingEvent, send, stop]);

    const restore = useCallback(async () => {
        try {
            const response = await fetch('/api/smart-trader/access', { credentials: 'same-origin' });
            const status = response.ok ? await response.json() as { authorized?: boolean } : { authorized: false };
            setOwnerAccess(Boolean(status.authorized));
            setAccessReady(true);
            if (!status.authorized) return;
        } catch {
            setOwnerAccess(false);
            setAccessReady(true);
            return;
        }
        const auth = getAuthInfo();
        if (!auth?.access_token) return;
        setConnecting(true);
        try {
            let saved = DerivWSAccountsService.getStoredAccounts() || [];
            saved = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
            setAccounts(saved);
            const activeLoginId = localStorage.getItem('active_loginid');
            const chosen = saved.find(item => item.account_id === activeLoginId)
                || saved.find(item => item.account_type === 'demo') || saved[0];
            if (!chosen) { setConnecting(false); return; }
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, chosen.account_id);
            connectSocket(url, chosen);
        } catch (e) {
            setConnecting(false);
            setError(e instanceof Error ? e.message : 'Could not restore Deriv connection.');
        }
    }, [connectSocket]);

    useEffect(() => {
        void restore();
        window.addEventListener('tw-smarttrader-authorized', restore);
        return () => {
            window.removeEventListener('tw-smarttrader-authorized', restore);
            running.current = false;
            if (reconnectTimer.current !== null) window.clearTimeout(reconnectTimer.current);
            reconnectTimer.current = null;
            const activeSocket = socket.current;
            socket.current = null;
            activeSocket?.close();
        };
    }, [restore]);

    useEffect(() => {
        if (!connected || !socket.current || socket.current.readyState !== WebSocket.OPEN) return;
        samples.current = [];
        setChartValues([]);
        setTickCount(0);
        send({ forget_all: 'ticks' });
        send({ ticks_history: marketRef.current, count: 500, end: 'latest', style: 'ticks', req_id: ++reqId.current });
        send({ contracts_for: marketRef.current, req_id: ++reqId.current });
    }, [market, connected, send]);

    requestProposalRef.current = requestProposal;

    const connect = async () => {
        setError('');
        reconnectAttempts.current = 0;
        if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
        setConnecting(true);
        sessionStorage.setItem('tw_smarttrader_oauth_pending', '1');
        try {
            await initiateLogin({
                clientId: SMART_TRADER_APP_ID,
                redirectUri: getSmartTraderRedirectUri(),
                scopes: 'trade',
                tokenExchangeUrl: '/api/deriv/oauth/token',
                storageKey: 'smart-trader',
            });
        } catch (e) {
            sessionStorage.removeItem('tw_smarttrader_oauth_pending');
            setConnecting(false);
            setError(e instanceof Error ? e.message : 'Unable to start Deriv login.');
        }
    };

    const switchAccount = async (id: string) => {
        if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
        reconnectAttempts.current = 0;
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
        if (!Number.isFinite(amount) || amount < 0.35 || !Number.isFinite(target) || target <= 0 || !Number.isInteger(ticks) || ticks < 1) {
            setError('Minimum stake is 0.35. Enter a valid stake, Take Profit target, and whole-number duration.');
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
        const digitBarrier = ['DIGITUNDER', 'DIGITOVER', 'DIGITMATCH', 'DIGITDIFF'].includes(contractType);
        const rangeBarrier = ['EXPIRYRANGE', 'EXPIRYRANGEE', 'RANGE'].includes(contractType);
        const singleBarrier = ['HIGHER', 'LOWER', 'ONETOUCH', 'NOTOUCH'].includes(contractType);
        if (rangeBarrier && (!barrier || !barrier2 || Number(barrier) >= Number(barrier2))) { setError('Enter a lower and upper barrier; the lower barrier must be smaller.'); return; }
        if (singleBarrier && !barrier.trim()) { setError('Enter the contract price barrier.'); return; }
        if (['MULTUP','MULTDOWN'].includes(contractType) && Number(multiplier) <= 0) { setError('Enter a positive multiplier.'); return; }
        if (contractType === 'ACCU' && Number(growthRate) <= 0) { setError('Enter a positive accumulator growth rate.'); return; }
        if (['TICKHIGH','TICKLOW'].includes(contractType) && (!Number.isInteger(Number(selectedTick)) || Number(selectedTick) < 1)) { setError('Enter the predicted tick number.'); return; }
        if (digitBarrier && (!/^[0-9]$/.test(prediction))) {
            setError('Choose a prediction digit from 0 to 9.');
            return;
        }
        const options: SmartTraderOptions = {
            symbol: market,
            contractType,
            currency,
            stake: amount,
            duration: ticks,
            durationUnit,
            ...(digitBarrier ? { barrier: prediction } : {}),
            ...(singleBarrier || rangeBarrier ? { barrier } : {}),
            ...(rangeBarrier ? { barrier2 } : {}),
            ...(['MULTUP','MULTDOWN'].includes(contractType) ? { multiplier: Number(multiplier) } : {}),
            ...(contractType === 'ACCU' ? { growthRate: Number(growthRate) } : {}),
            ...(['TICKHIGH','TICKLOW'].includes(contractType) ? { selectedTick: Number(selectedTick) } : {}),
        };
        try {
            buildSmartTraderProposal(options);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Invalid trading parameters.');
            return;
        }
        if (typeof window !== 'undefined') {
            try {
                if (!winAudio.current) {
                    const audio = new Audio('/sounds/win.mp3');
                    audio.preload = 'auto';
                    audio.volume = 0.8;
                    winAudio.current = audio;
                }
                // Prime the media element during the user's START gesture so later
                // settlement playback is allowed by mobile browser audio policies.
                const audio = winAudio.current;
                audio.muted = true;
                void audio.play().then(() => {
                    audio.pause();
                    audio.currentTime = 0;
                    audio.muted = false;
                }).catch(() => { audio.muted = false; });
            } catch { /* Audio is optional; trading must remain available. */ }
        }
        baseStake.current = amount;
        currentStake.current = amount;
        consecutiveLosses.current = 0;
        martingaleEnabledRef.current = martingaleEnabled;
        recoveryEnabledRef.current = recoveryEnabled;
        recoveryLevelRef.current = Number(recoveryLevel);
        cooldownUntil.current = 0;
        setCooldownSeconds(0);
        setLossStreak(0);
        setNextStake(amount);
        latestOptions.current = options;
        sessionProfit.current = 0;
        setProfit(0);
        setTradeCount(0);
        setHistory([]);
        pendingProposal.current = false;
        pendingProposalId.current = 0;
        pendingBuyId.current = 0;
        sniperReady.current = false;
        previousLiveDigit.current = null;
        running.current = true;
        setIsRunning(true);
        setSignal(['DIGITOVER', 'DIGITUNDER'].includes(contractType) ? 'Sniper engine armed · waiting for setup and confirmation digits' : 'Requesting a live Deriv quote now');
        setSniperStatus(['DIGITOVER', 'DIGITUNDER'].includes(contractType) ? 'Sniper engine active · scanning live 0–9 sequence' : 'Timing monitor active');
        log('Automation started on ' + (account?.account_type || 'unknown').toUpperCase() + '. Base stake ' + amount.toFixed(2) + ' ' + currency + '; Martingale ' + (martingaleEnabled ? 'ON (1.5×)' : 'OFF') + '; Recovery ' + (recoveryEnabled ? 'ON (level ' + recoveryLevel + ')' : 'OFF') + '.');
        // Digit Over/Under waits for a live setup digit plus a confirming tick; it never buys immediately on Start.
        if (!['DIGITOVER', 'DIGITUNDER'].includes(contractType)) requestProposalRef.current();
    };

    const stopButton = () => stop('Stop pressed. No new trades will be opened; an existing contract will settle normally.');
    const unlockOwner = async (event: React.FormEvent) => {
        event.preventDefault(); setOwnerCodeError(''); setOwnerCodeBusy(true);
        try {
            const response = await fetch('/api/smart-trader/access', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ownerCode }) });
            const result = await response.json().catch(() => ({})) as { error?: string; authorized?: boolean };
            if (!response.ok || !result.authorized) throw new Error(result.error || 'Owner access could not be verified.');
            setOwnerAccess(true); setOwnerCode(''); setAccessReady(true); void restore();
        } catch (error) { setOwnerCodeError(error instanceof Error ? error.message : 'Unable to unlock Smart Trader Diamond.'); }
        finally { setOwnerCodeBusy(false); }
    };

    if (!accessReady) return <main className='smart-trader'><div className='diamond-bot__connection-backdrop' role='status'><section className='diamond-bot__connection-card'><h2>Checking private access</h2><p>Securing Smart Trader Diamond…</p></section></div></main>;
    if (!ownerAccess) return <main className='smart-trader'><div className='diamond-bot__connection-backdrop'><section className='diamond-bot__connection-card' style={{ maxWidth: 440, padding: 28 }}><div className='diamond-bot__connection-core'>🔐</div><small>SEVEN 7 · OWNER ONLY</small><h2>Smart Trader Diamond is locked</h2><p>Enter your private owner access code to open this trading workspace.</p><form onSubmit={unlockOwner} style={{ display: 'grid', gap: 12 }}><input aria-label='Owner access code' type='password' autoComplete='off' value={ownerCode} onChange={event => setOwnerCode(event.target.value)} required minLength={32} placeholder='Enter private owner code' style={{ padding: 14, borderRadius: 8, width: '100%' }} /><button type='submit' disabled={ownerCodeBusy || !ownerCode}>{ownerCodeBusy ? 'VERIFYING…' : 'UNLOCK DIAMOND'}</button></form>{ownerCodeError && <p role='alert'>{ownerCodeError}</p>}<p style={{ opacity: .7, fontSize: 12 }}>This private code is separate from your Deriv login. Keep it secret.</p></section></div></main>;

    return (
        <main className='smart-trader'>
            {connecting && <div className='diamond-bot__connection-backdrop' role='status' aria-live='polite'><section className='diamond-bot__connection-card'><div className='diamond-bot__connection-orbit diamond-bot__connection-orbit--clockwise'><i /></div><div className='diamond-bot__connection-orbit diamond-bot__connection-orbit--counterclockwise'><i /></div><div className='diamond-bot__connection-core'>💎</div><small>SEVEN 7 · SECURE DERIV LINK</small><h2>Connecting to Deriv</h2><p>Analysing the connection and preparing your live trading workspace.</p><div className='diamond-bot__analysis-bars'><i/><i/><i/><i/><i/><i/><i/></div><span>PLEASE WAIT WHILE WE SECURE YOUR SESSION</span></section></div>}
            <header className='smart-trader__hero'>
                <div className='smart-trader__brand'>
                    <div className='smart-trader__brand-card'><img src='/seven7-logo.svg' alt='SEVEN 7 Platform'/></div>
                    <div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h1>Diamond 💎 Bot</h1><p>Premium trading workspace · Powered by Deriv</p></div>
                </div>
                <span className='smart-trader__live-pill'><i />{connected ? status : 'OFFLINE'}</span>
            </header>
            <section className='smart-trader__account'>
                <div><small>ACCOUNT BALANCE</small><strong>{balance} {currency}</strong><span>{account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'Connect a Deriv account'}</span></div>
                <div className='smart-trader__account-actions'>
                    {account && <select aria-label='Deriv account' value={account.account_id} onChange={e => void switchAccount(e.target.value)}>{accounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_type.toUpperCase()} · {item.account_id}</option>)}</select>}
                    <button className='smart-trader__connect-btn' onClick={connect} disabled={connecting}>{connecting ? 'CONNECTING…' : connected ? 'RECONNECT' : 'CONNECT DERIV'}</button>
                </div>
            </section>
            {error && <p role='alert'>{error}</p>}
            <div className='smart-trader__workspace'>
                <section className='smart-trader__chart-wrap'>
                    <div className='smart-trader__section-head'><div><small>LIVE MARKET</small><h2>{MARKETS.find(item => item.value === market)?.label || market}</h2></div><strong>{latestQuote}</strong></div>
                    <div className='smart-trader__live-chart-card'><div className='smart-trader__chart-title'><div><small>DERIV LIVE PRICE CHART</small><h3>{MARKETS.find(item => item.value === market)?.label || market}</h3></div><strong>{latestQuote}</strong></div><div className='smart-trader__chart-canvas'>{chartValues.length > 1 ? <svg viewBox='0 0 720 210' preserveAspectRatio='none' role='img' aria-label='Live Deriv tick price chart'><defs><linearGradient id='seven7-chart-fill' x1='0' y1='0' x2='0' y2='1'><stop offset='0%' stopColor='#e8bd62' stopOpacity='.32'/><stop offset='100%' stopColor='#e8bd62' stopOpacity='0'/></linearGradient></defs><polyline points={chartValues.map((value, index) => `${(index / Math.max(chartValues.length - 1, 1)) * 720},${190 - ((value - Math.min(...chartValues)) / Math.max(Math.max(...chartValues) - Math.min(...chartValues), Math.abs(Math.max(...chartValues)) * 0.000001, 0.0000001)) * 170}`).join(' ')} fill='none' stroke='#e8bd62' strokeWidth='3' strokeLinecap='round' strokeLinejoin='round'/></svg> : <div className='smart-trader__chart-empty'>Connect Deriv to load live market ticks and draw the chart.</div>}</div><div className='smart-trader__chart-foot'><span>● LIVE DERIV TICKS</span><span>{chartValues.length} plotted points</span></div></div>
                    <div className='smart-trader__market-ticker'><small>LIVE LAST DIGIT</small><strong>{lastDigit}</strong></div>
                    <section className='smart-trader__monitor'>
                        <div className='smart-trader__monitor-head'><div><small>EXECUTION MONITOR</small><h2>{isRunning ? 'Automation running' : 'Automation stopped'}</h2></div><span className={isRunning ? 'open' : ''}>{isRunning ? 'ACTIVE' : 'IDLE'}</span></div>
                        <p className='smart-trader__trade-status'>{signal}</p>
                        <div className='diamond-bot__sniper-panel' role='status'><div><small>SNIPER TIMING ENGINE</small><strong>{sniperStatus}</strong></div><div className='diamond-bot__scan-label'>LIVE DIGIT SCAN · 180ms</div><div className='diamond-bot__scan-row'>{Array.from({ length: 10 }, (_, digit) => <span key={digit} className={scanCursorIndex === digit ? 'is-scan-active' : ''}>{digit}</span>)}</div><small className='diamond-bot__scan-foot'>Animated scan cursor is separate from the actual live last digit: <b>{lastDigit}</b></small></div>
                        <div className='diamond-bot__status-line'><span>{tradeCount} completed contracts</span><span>Target: {takeProfit || 'not set'} {currency}</span><span>Next stake: {nextStake.toFixed(2)} {currency}</span><span>Python engine: {pythonEngineStatus}</span></div>
                        <div className='diamond-bot__reconciliation' role='status' aria-live='polite'>
                            <button type='button' className='smart-trader__connect-btn' onClick={() => void refreshBrokerReconciliation()} disabled={!connected || !account || isRunning || reconciliationBusy}>
                                {reconciliationBusy ? 'RECONCILING…' : 'REFRESH DERIV RECONCILIATION'}
                            </button>
                            {reconciliationResult && <p>{reconciliationResult}</p>}
                        </div>
                        {(lossStreak > 0 || cooldownSeconds > 0) && <div className='diamond-bot__recovery-status' role='status'><strong>{cooldownSeconds > 0 ? 'LEVEL 4 · SAFETY PAUSE' : recoveryEnabled ? 'RECOVERY TRACKER' : 'LOSS TRACKER'}</strong><span>{cooldownSeconds > 0 ? 'Next trade in ' + cooldownSeconds + 's' : 'Consecutive losses: ' + lossStreak + ' · Recovery level ' + recoveryLevel}</span></div>}
                    </section>
                </section>
                <aside className='smart-trader__ticket'>
                    <div className='smart-trader__ticket-head'><span>ST</span><div><small>TRADE SETTINGS</small><h2>Diamond Bot ticket</h2></div></div>
                    <label>MARKET<select value={market} disabled={isRunning} onChange={e => setMarket(e.target.value)}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                    <label>CONTRACT TYPE<select value={contractType} disabled={isRunning} onChange={e => setContractType(e.target.value)}>{CONTRACTS.filter(item => !availableContractTypes.length || availableContractTypes.includes(item.value)).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                    {['DIGITUNDER', 'DIGITOVER', 'DIGITMATCH', 'DIGITDIFF'].includes(contractType) && <label>PREDICTION DIGIT<input inputMode='numeric' type='number' min='0' max='9' disabled={isRunning} value={prediction} onChange={e => setPrediction(e.target.value)} /></label>}
                    {['HIGHER','LOWER','ONETOUCH','NOTOUCH'].includes(contractType) && <label>PRICE BARRIER<input type='number' disabled={isRunning} value={barrier} onChange={e => setBarrier(e.target.value)} placeholder='Enter price barrier' /></label>}
                    {['EXPIRYRANGE','EXPIRYRANGEE','RANGE'].includes(contractType) && <><label>LOWER BARRIER<input type='number' disabled={isRunning} value={barrier} onChange={e => setBarrier(e.target.value)} /></label><label>UPPER BARRIER<input type='number' disabled={isRunning} value={barrier2} onChange={e => setBarrier2(e.target.value)} /></label></>}
                    {['MULTUP','MULTDOWN'].includes(contractType) && <label>MULTIPLIER<input type='number' min='1' step='1' disabled={isRunning} value={multiplier} onChange={e => setMultiplier(e.target.value)} /></label>}
                    {contractType === 'ACCU' && <label>ACCUMULATOR GROWTH RATE<input type='number' min='0.001' step='0.001' disabled={isRunning} value={growthRate} onChange={e => setGrowthRate(e.target.value)} /></label>}
                    {['TICKHIGH','TICKLOW'].includes(contractType) && <label>PREDICTED TICK NUMBER<input type='number' min='1' step='1' disabled={isRunning} value={selectedTick} onChange={e => setSelectedTick(e.target.value)} /></label>}
                    <label>DURATION UNIT<select value={durationUnit} disabled={isRunning} onChange={e => setDurationUnit(e.target.value as 't' | 's' | 'm' | 'h' | 'd')}><option value='t'>Ticks</option><option value='s'>Seconds</option><option value='m'>Minutes</option><option value='h'>Hours</option><option value='d'>Days</option></select></label>
                    <label>BASE STAKE ({currency})<input type='number' min='0.35' step='0.01' disabled={isRunning} value={stake} onChange={e => setStake(e.target.value)} /></label>
                    <label className='smart-trader__toggle-row'><span>MARTINGALE · 1.5×</span><input type='checkbox' disabled={isRunning} checked={martingaleEnabled} onChange={e => setMartingaleEnabled(e.target.checked)} /><small>{martingaleEnabled ? 'ON · next stake increases after a loss' : 'OFF · fixed base stake'}</small></label>
                    <label className='smart-trader__toggle-row'><span>RECOVERY MODE</span><input type='checkbox' disabled={isRunning} checked={recoveryEnabled} onChange={e => setRecoveryEnabled(e.target.checked)} /><small>{recoveryEnabled ? 'ON · manual recovery limit selected below' : 'OFF · not activated automatically'}</small></label>
                    {recoveryEnabled && <label>RECOVERY LEVEL<select value={recoveryLevel} disabled={isRunning} onChange={e => setRecoveryLevel(e.target.value)}><option value='1'>Level 1 · 1 loss</option><option value='2'>Level 2 · 2 losses</option><option value='3'>Level 3 · 3 losses</option></select></label>}
                    <label>DURATION (TICKS)<input type='number' min='1' step='1' disabled={isRunning} value={duration} onChange={e => setDuration(e.target.value)} /></label>
                    <label>FIXED SESSION PROFIT TARGET ({currency})<input type='number' min='0.01' step='0.01' disabled={isRunning} placeholder='Enter target amount' value={takeProfit} onChange={e => setTakeProfit(e.target.value)} /></label>
                    <label>STOP LOSS LIMIT ({currency})<input type='number' min='0.01' step='0.01' placeholder='Recommended safety limit' value={stopLoss} onChange={e => setStopLoss(e.target.value)} /></label>
                    <label>MAXIMUM TRADES PER SESSION<input type='number' min='1' max='100' step='1' value={maxTrades} onChange={e => setMaxTrades(e.target.value)} /></label>
                    <div className='smart-trader__actions'>
                        <button className='smart-trader__start-btn' onClick={start} disabled={isRunning || !connected || !ownerAccess || !accessReady}>▶ START</button>
                        <button className='smart-trader__stop-btn' onClick={stopButton} disabled={!isRunning}>■ STOP</button>
                    </div>
                    <p className='smart-trader__quote-status'>{cooldownSeconds > 0 ? 'Safety cooldown active: ' + cooldownSeconds + ' seconds remaining.' : 'Ready · ' + (account?.account_type === 'real' ? 'REAL ACCOUNT' : 'DEMO ACCOUNT') + ' · Minimum stake 0.35 · Martingale ' + (martingaleEnabled ? 'ON' : 'OFF') + ' · Recovery ' + (recoveryEnabled ? 'ON' : 'OFF')}</p>
                </aside>
            </div>
            {contractConfirmation && <div className={'diamond-bot__confirm-backdrop' + (contractConfirmation.outcome ? ' has-settled ' + contractConfirmation.outcome : '')} role='dialog' aria-modal='true' aria-label='Contract confirmation'>
                <section className={'diamond-bot__confirm' + (contractConfirmation.outcome ? ' is-' + contractConfirmation.outcome : '')}>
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
                            return <span key={digit} className={'diamond-bot__digit-cell' + (wins ? ' is-winning' : '') + (landed ? ' is-landed' : '')}>
                                {digit}{landed && <small>1/1</small>}
                            </span>;
                        })}</div>
                        <b>Last digit: {contractConfirmation.digit}</b>
                    </div>
                    {contractConfirmation.outcome ? <div className={'diamond-bot__settlement-result ' + contractConfirmation.outcome}><strong>{contractConfirmation.outcome === 'won' ? '🏆 WIN' : contractConfirmation.outcome === 'lost' ? 'LOSS' : 'BREAKEVEN'}</strong><span>{contractConfirmation.settledProfit !== undefined ? (contractConfirmation.settledProfit > 0 ? '+' : '') + contractConfirmation.settledProfit.toFixed(2) + ' ' + currency : ''}</span>{contractConfirmation.outcome === 'won' && <div className='diamond-bot__total-session-profit'><small>TOTAL SESSION PROFIT</small><strong>{profit > 0 ? '+' : ''}{profit.toFixed(2)} {currency}</strong></div>}<small>Contract settled by Deriv</small></div> : <p className='diamond-bot__confirm-note'>Purchase accepted by Deriv. Payout and profit are potential amounts until Deriv settles the contract.</p>}
                </section>
            </div>}

        </main>
    );
};

export default SmartTrader;
