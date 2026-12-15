import { extractFinalDigit } from '@/trading/central-tick-intelligence';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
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
} from '@/flash-bot/intelligence/smart-trader-contract-adapter';
import { isFreshDigitStrike, getSpeedBotRiskBlock } from '@/flash-bot/intelligence/speed-bot-execution-engine';
import { runSpeedBotBackgroundEngines } from '@/flash-bot/intelligence/speed-bot-background-engines';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { VolatilityMarketScanner } from '@/flash-bot/intelligence/market-scanner';
import { sharedMarketFeed } from '@/trading/shared-market-feed-client';
import { SmartTraderSniperTimingEngine } from '@/flash-bot/intelligence/smart-trader-sniper-timing-engine';
import { evaluateSmartTraderLayers } from '@/flash-bot/intelligence/smart-trader-layered-engine';
import { analyzeSniperTarget } from '@/flash-bot/intelligence/sniper-target-analysis';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import './smart-trader.scss';
import TargetProfitCelebration from './target-profit-celebration';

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
const SPEED_BOT_MARKETS = MARKETS.filter(item => item.value !== '1HZ90V');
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

const digitFromQuote = (quote: number, pipSize: number) => extractFinalDigit(quote, pipSize) ?? -1;

const isWinningDigitForContract = (contractType: string, digit: number, barrier: number | string) => {
    const barrierValue = typeof barrier === 'string' && barrier.trim() === '' ? NaN : Number(barrier);
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) return false;
    if (contractType === 'DIGITEVEN') return digit % 2 === 0;
    if (contractType === 'DIGITODD') return digit % 2 === 1;
    if (!Number.isFinite(barrierValue)) return false;
    if (contractType === 'DIGITOVER') return digit > barrierValue;
    if (contractType === 'DIGITUNDER') return digit < barrierValue;
    if (contractType === 'DIGITMATCH') return digit === barrierValue;
    if (contractType === 'DIGITDIFF') return digit !== barrierValue;
    return false;
};

const SmartTrader = () => {
    const speedBotMode = typeof window !== 'undefined' && window.location.pathname === '/speed-bot';
    const [ownerAccess, setOwnerAccess] = useState(false);
    const socket = useRef<WebSocket | null>(null);
    const portfolioPollTimer = useRef<number | null>(null);
    const heartbeatTimer = useRef<number | null>(null);
    const reconnectTimer = useRef<number | null>(null);
    const reconnectAttempts = useRef(0);
    const reqId = useRef(20);
    const samples = useRef<SmartTraderTick[]>([]);
    // Render Python observer is optional, read-only telemetry; never part of the order path.
    const pythonShadowInFlight = useRef(false);
    const pythonShadowLastAttemptAt = useRef(0);
    const volatilityScanner = useRef(new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 3, { sharedFeed: sharedMarketFeed }));
    const sniperTiming = useRef(new SmartTraderSniperTimingEngine());
    const sniperProposalRequestedAt = useRef(0);
    const buyRequestStartedAt = useRef(0);
    const proposalLatencyMs = useRef<number | null>(null);
    const integrityGuard = useRef(new TradeIntegrityGuard());
    const running = useRef(false);
    const pendingProposal = useRef(false);
    const pendingProposalId = useRef(0);
    const pendingBuyId = useRef(0);
    const proposalSubscriptionId = useRef<number | null>(null);
    const openTrade = useRef<OpenTrade | null>(null);
    const latestOptions = useRef<SmartTraderOptions | null>(null);
    const sessionProfit = useRef(0);
    const sniperReady = useRef(false);
    const speedTriggerEpoch = useRef<number | null>(null);
    const accountRef = useRef<DerivAccount | null>(null);
    const winAudio = useRef<HTMLAudioElement | null>(null);
    const lossAudio = useRef<HTMLAudioElement | null>(null);
    const [accounts, setAccounts] = useState<DerivAccount[]>([]);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [connected, setConnected] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [status, setStatus] = useState('Not connected');
    const [market, setMarket] = useState('R_10');
    const [marketPrices, setMarketPrices] = useState<Record<string, string>>({});
    const [contractType, setContractType] = useState('DIGITOVER');
    const [availableContractTypes, setAvailableContractTypes] = useState<string[]>([]);
    const [barrier, setBarrier] = useState('3');
    const [barrier2, setBarrier2] = useState('');
    const [multiplier, setMultiplier] = useState('10');
    const [growthRate, setGrowthRate] = useState('0.01');
    const [selectedTick, setSelectedTick] = useState('5');
    const [durationUnit, setDurationUnit] = useState<'t' | 's' | 'm' | 'h' | 'd'>('t');
    const [prediction, setPrediction] = useState(speedBotMode ? '8' : '3');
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
    const [duration, setDuration] = useState(speedBotMode ? '1' : '2');
    const [takeProfit, setTakeProfit] = useState(speedBotMode ? '5.00' : '');
    const [marketPickerOpen, setMarketPickerOpen] = useState(true);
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
    const lastPipSize = useRef(2);
    const [sniperStatus, setSniperStatus] = useState('Sniper engine idle · waiting to start');
    const [scannerStatus, setScannerStatus] = useState('AI scanner is idle');
    const [scannerMarkets, setScannerMarkets] = useState<ReturnType<VolatilityMarketScanner['snapshot']>>([]);
    const [scannerEntryPoint, setScannerEntryPoint] = useState<{ symbol: string; digit: number; quote: number } | null>(null);
    const scannerEntryTimer = useRef<number | null>(null);
    const [signal, setSignal] = useState('Waiting for market history');
    const [logs, setLogs] = useState<string[]>([]);
    const [history, setHistory] = useState<TradeRow[]>([]);
    const [activeTab, setActiveTab] = useState<'bot' | 'history'>('bot');
    const [isRunning, setIsRunning] = useState(false);
    const [error, setError] = useState('');
    const [contractConfirmation, setContractConfirmation] = useState<ContractConfirmation | null>(null);
    const [speedExecutionStatus, setSpeedExecutionStatus] = useState('Waiting for a fresh digit 9 trigger…');
    const [speedAiVisible, setSpeedAiVisible] = useState(false);
    const [targetCompleteOpen, setTargetCompleteOpen] = useState(false);
    const [activityToast, setActivityToast] = useState<{ key: string; label: string } | null>(null);
    const activityQueue = useRef<Array<{ key: string; label: string }>>([]);
    const activitySeen = useRef<Set<string>>(new Set());
    const activityTimer = useRef<number | null>(null);
    const marketRef = useRef(market);
    const currencyRef = useRef(currency);
    const balanceRef = useRef(balance);
    const takeProfitRef = useRef(takeProfit);
    const stopLossRef = useRef(stopLoss);
    const requestProposalRef = useRef<() => void>(() => {});
    const portfolioClearRef = useRef(false);
    const portfolioRequestIds = useRef<Set<number>>(new Set());
    const marketPriceRequestIds = useRef<Set<number>>(new Set());
    marketRef.current = market;
    currencyRef.current = currency;
    balanceRef.current = balance;
    takeProfitRef.current = takeProfit;
    stopLossRef.current = stopLoss;

    // One-shot status queue driven only by real scanner, analysis and broker milestones.
    useEffect(() => {
        if (speedBotMode) return;
        if (!isRunning) {
            activityQueue.current = [];
            activitySeen.current.clear();
            if (activityTimer.current !== null) window.clearTimeout(activityTimer.current);
            activityTimer.current = null;
            setActivityToast(null);
            return;
        }
        const enqueue = (key: string, label: string) => {
            if (activitySeen.current.has(key)) return;
            activitySeen.current.add(key);
            activityQueue.current.push({ key, label });
        };
        enqueue('analyzing-market', 'Analyzing market');
        const intelligenceMarket = scannerMarkets.find(item => item.selected && item.digitIntelligence)
            || scannerMarkets.find(item => item.digitIntelligence);
        const intelligence = intelligenceMarket?.digitIntelligence ?? null;
        if (scannerMarkets.some(item => item.sampleCount > 0)) enqueue('digit-processing', 'Digit processing');
        if (scannerMarkets.some(item => item.regime !== 'INSUFFICIENT' && item.evidence !== null)) {
            enqueue('data-analyzing', 'Data analyzing');
        }
        if (intelligence && intelligence.digitRecognition.validSamples > 0) {
            enqueue('digit-recognition-engine', 'Digit recognition engine');
            enqueue('candidate-picker-engine', 'Candidate digit picker');
            enqueue('repetition-engine', 'Repetition pattern intelligence');
            enqueue('parity-engine', 'Parity and transition analysis');
        }
        if (intelligence && intelligence.targetSelection.walkForward.observations > 0) {
            enqueue('walk-forward-engine', 'Statistical walk-forward validator');
        }
        if (scannerEntryPoint) enqueue('signal-found', 'Signal found · validating fresh entry');
        if (signal.includes('Layered 3–9 candidate evaluation passed')) {
            enqueue('decision-engine', 'Decision and consensus engine approved');
        }
        if (signal.includes('Submitting through mandatory Python risk gate')) {
            enqueue('executing', 'Executing · Python risk gate and Deriv order');
        }
        if (signal.includes('Trade open · waiting for settlement')) {
            enqueue('trade-confirmed', 'Trade executed · Deriv confirmed the contract');
        }
        const showNext = () => {
            const next = activityQueue.current.shift();
            if (!next) {
                activityTimer.current = null;
                setActivityToast(null);
                return;
            }
            setActivityToast(next);
            activityTimer.current = window.setTimeout(showNext, 1550);
        };
        if (activityTimer.current === null && activityQueue.current.length > 0) showNext();
    }, [speedBotMode, isRunning, scannerMarkets, scannerEntryPoint, signal]);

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
        audio.volume = 1;
        audio.currentTime = 0;
        void audio.play().catch(() => {
            log('Win audio could not play in this browser session.');
        });
    }, [log]);

    const playLossSound = useCallback(() => {
        // Use the bundled, subdued descending loss sound; it is primed in the START gesture
        // so mobile browsers can play it when Deriv confirms a losing settlement.
        const audio = lossAudio.current;
        if (!audio) {
            log('Loss audio is not ready in this browser session.');
            return;
        }
        audio.volume = 1;
        audio.currentTime = 0;
        void audio.play().catch(() => {
            log('Loss audio could not play in this browser session.');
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
            body: JSON.stringify({ account_id: linked.account_id, strategy_id: speedBotMode ? 'speed-bot' : 'smart-trader-diamond', ...record }),
        }).catch(() => undefined);
    }, [speedBotMode]);

    const reconcileSelectedAccount = useCallback(async () => {
        const auth = getAuthInfo();
        const selected = accountRef.current;
        if (!auth?.access_token || !selected) {
            log('Broker reconciliation skipped: selected Deriv authorization is unavailable.');
            return;
        }
        const eventId = 'st_reconcile_' + selected.account_type + '_' + Date.now().toString(36);
        recordTradingEvent('reconciliation_started', eventId, {
            account_type: selected.account_type,
            reason: 'execution_outcome_not_confirmed',
            started_at: new Date().toISOString(),
        });
        try {
            const response = await fetch('/api/smart-trader/python-reconciliation/' + selected.account_type, {
                method: 'POST',
                headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
                body: JSON.stringify({ account_id: selected.account_id }),
            });
            const result = await response.json().catch(() => ({})) as Record<string, unknown>;
            const complete = response.ok && result.snapshot_saved === true && result.profit_table_complete === true;
            recordTradingEvent('reconciliation_completed', eventId + '_result', {
                account_type: selected.account_type,
                snapshot_saved: result.snapshot_saved === true,
                profit_table_complete: result.profit_table_complete === true,
                profit_table_records: Number(result.profit_table_records) || 0,
                completed_at: new Date().toISOString(),
            });
            log(complete
                ? 'Read-only Deriv reconciliation snapshot saved. Trading remains stopped; verify the order before restarting.'
                : 'Deriv reconciliation was incomplete or unavailable. Trading remains stopped; do not retry an uncertain BUY.');
        } catch {
            log('Deriv reconciliation could not be completed. Trading remains stopped; verify the account before retrying.');
        }
    }, [log, recordTradingEvent]);

    const send = useCallback((payload: Record<string, unknown>) => {
        const ws = socket.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(payload));
        return true;
    }, []);

    const stop = useCallback((reason: string) => {
        // Stop immediately: invalidate any outstanding proposal and unsubscribe its stream.
        // A purchase already accepted by Deriv cannot be cancelled here; it is still reconciled
        // and settled, but no subsequent proposal will be submitted.
        running.current = false;
        sniperTiming.current.clear();
        if (!speedBotMode) {
            volatilityScanner.current.stop(send);
            setScannerMarkets(volatilityScanner.current.snapshot());
        }
        if (scannerEntryTimer.current !== null) { window.clearTimeout(scannerEntryTimer.current); scannerEntryTimer.current = null; }
        setScannerEntryPoint(null);
        setSpeedAiVisible(false);
        pendingProposal.current = false;
        pendingProposalId.current = 0;
        const activeProposalSubscription = proposalSubscriptionId.current;
        if (activeProposalSubscription !== null && socket.current?.readyState === WebSocket.OPEN) {
            socket.current.send(JSON.stringify({ forget: activeProposalSubscription }));
        }
        proposalSubscriptionId.current = null;
        sniperReady.current = false;
        setIsRunning(false);
        setSignal(reason);
        log(reason);
    }, [log, send, speedBotMode]);

    const requestProposal = useCallback(() => {
        const current = latestOptions.current;
        if (!current || !running.current || pendingProposal.current || pendingBuyId.current > 0 || openTrade.current || !portfolioClearRef.current) return;
        if (cooldownUntil.current > Date.now()) return;
        if (['DIGITOVER', 'DIGITUNDER'].includes(current.contractType) && !sniperReady.current) return;
        if (speedBotMode) {
            const riskBlock = getSpeedBotRiskBlock({
                completedTrades: tradeCount,
                maxTrades: Number(maxTrades),
                sessionProfit: sessionProfit.current,
                targetProfit: Number(takeProfitRef.current),
                stopLoss: Number(stopLossRef.current),
                stake: current.stake,
                balance: Number(balanceRef.current),
            });
            if (riskBlock) {
                stop(riskBlock);
                return;
            }
        }
        const id = ++reqId.current;
        try {
            const payload = buildSmartTraderProposal(current);
            // Deriv requires a streaming proposal ID for a purchase.
            payload.subscribe = 1;
            pendingProposal.current = true;
            pendingProposalId.current = id;
            if (['DIGITOVER', 'DIGITUNDER'].includes(current.contractType)) sniperReady.current = false;
            setSniperStatus('Entry confirmed · validating a fresh Deriv quote');
            setSignal('Sniper timing confirmed · checking live Deriv proposal');
            sniperProposalRequestedAt.current = Date.now();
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
                    sniperTiming.current.clear();
                    setSignal('Deriv quote timed out after 2.5 seconds. No purchase was sent; waiting for a fresh live setup.');
                    setSniperStatus('Quote timeout · sniper will only retry on a new fresh signal');
                    log('Proposal request timed out after 2.5 seconds; no purchase was submitted.');
                }
            }, 2500);
        } catch (e) {
            stop(e instanceof Error ? e.message : 'Trading settings are invalid.');
        }
    }, [maxTrades, send, stop, tradeCount]);

    useEffect(() => {
        if (speedBotMode) return;
        const scanner = volatilityScanner.current;
        scanner.setUpdateListener(update => {
            setScannerMarkets(update.markets);
            // Keep the existing scanner and engines. Report the real index currently
            // being evaluated so the UI never leaves users with a generic "Analyzing market".
            if (running.current && !pendingProposal.current && pendingBuyId.current === 0 && !openTrade.current) {
                const liveFeeds = update.markets.filter(item => item.connection === 'SUBSCRIBED').length;
                const tradableMarkets = update.markets.filter(item => item.contractCheckComplete && item.contractSupported).length;
                const focusMarket = update.markets.find(item => item.selected) ??
                    update.markets.slice().sort((a, b) =>
                        b.latestEpoch - a.latestEpoch || b.sampleCount - a.sampleCount
                    )[0];
                const scanPrefix = '13-index AI scan · live feeds ' + liveFeeds + '/13 · Over 3 · 3-tick support ' + tradableMarkets + '/13';
                if (!focusMarket) {
                    setScannerStatus(scanPrefix + ' · waiting for live Deriv market snapshots');
                } else {
                    const focus = focusMarket.label + ' (' + focusMarket.symbol + ')';
                    let detail = '';
                    if (focusMarket.connection !== 'SUBSCRIBED') {
                        detail = 'connecting live tick feed · ' + focusMarket.connection.toLowerCase();
                    } else if (!focusMarket.contractCheckComplete) {
                        detail = 'verifying Deriv Over 3 three-tick availability';
                    } else if (!focusMarket.contractSupported) {
                        detail = 'Deriv does not offer the required three-tick Over 3 contract on this index';
                    } else {
                        const liveCandidate = focusMarket.lastDigit;
                        const candidateEvidence = liveCandidate !== null && liveCandidate >= 3 && liveCandidate <= 9
                            ? focusMarket.evidence?.[liveCandidate as 3 | 4 | 5 | 6 | 7 | 8 | 9]
                            : null;
                        detail = candidateEvidence?.validated
                            ? 'candidate-conditioned three-tick evidence validated · awaiting a fresh qualified 3–9 entry'
                            : 'building independent 3–9 candidate-conditioned holdout evidence';
                    }
                    setScannerStatus(scanPrefix + ' · ' + focus + ' · ' + detail);
                }
            }
            if (!running.current || pendingProposal.current || pendingBuyId.current > 0 || openTrade.current) return;
            const opportunity = update.opportunity;
            if (!opportunity) return;
            const candidateMarket = update.markets.find(item => item.symbol === opportunity.symbol);
            const latestTick = scanner.getSamples(opportunity.symbol).slice(-1)[0];
            if (!candidateMarket || candidateMarket.connection !== 'SUBSCRIBED' ||
                !candidateMarket.contractSupported || !latestTick ||
                latestTick.epoch !== opportunity.epoch || latestTick.digit !== opportunity.digit ||
                latestTick.digit < 0 || latestTick.digit > 9) return;
            const targetDecision = analyzeSniperTarget(
                candidateMarket, latestTick, Date.now() / 1000,
                opportunity.contractType, opportunity.barrier,
            );
            if (!targetDecision.approved) return;
            const current = latestOptions.current;
            if (!current || !sniperTiming.current.arm({
                symbol: opportunity.symbol, digit: latestTick.digit,
                contractType: opportunity.contractType, barrier: opportunity.barrier,
                epoch: latestTick.epoch, createdAt: Date.now(),
            })) return;
            marketRef.current = opportunity.symbol;
            setMarket(opportunity.symbol);
            samples.current = scanner.getSamples(opportunity.symbol)
                .filter(item => Number.isFinite(Number(item.quote))).slice(-600)
                .map(item => ({ quote: Number(item.quote), digit: item.digit, epoch: item.epoch }));
            setTickCount(samples.current.length);
            setLatestQuote(Number(latestTick.quote).toFixed(2));
            setLastDigit(String(latestTick.digit));
            setChartValues(scanner.getSamples(opportunity.symbol).slice(-90)
                .map(item => Number(item.quote)).filter(Number.isFinite));
            latestOptions.current = { ...current, symbol: opportunity.symbol,
                contractType: opportunity.contractType, barrier: String(opportunity.barrier), duration: 3, durationUnit: 't' };
            sniperReady.current = true;
            if (scannerEntryTimer.current !== null) window.clearTimeout(scannerEntryTimer.current);
            setScannerEntryPoint({ symbol: opportunity.symbol, digit: latestTick.digit, quote: Number(latestTick.quote) });
            scannerEntryTimer.current = window.setTimeout(() => {
                setScannerEntryPoint(null);
                scannerEntryTimer.current = null;
            }, 900);
            setSniperStatus('Candidate digit ' + latestTick.digit + ' (3–9) confirmed · requesting a fresh three-tick Deriv quote');
            setSignal('Candidate digit ' + latestTick.digit + ' found on ' + opportunity.symbol + ' · Over 3 barrier · 3 ticks · validating fresh Deriv quote.');
            requestProposalRef.current();
        });
        return () => {
            scanner.setUpdateListener(null);
            scanner.stop(send);
        };
    }, [speedBotMode, send]);

    const connectSocket = useCallback((url: string, selected: DerivAccount) => {
        if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
        if (portfolioPollTimer.current !== null) { window.clearInterval(portfolioPollTimer.current); portfolioPollTimer.current = null; }
        if (heartbeatTimer.current !== null) { window.clearInterval(heartbeatTimer.current); heartbeatTimer.current = null; }
        socket.current?.close();
        portfolioClearRef.current = false;
        portfolioRequestIds.current.clear();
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
            portfolioRequestIds.current.add(2);
            setStatus('Connected · checking open contracts…');
            ws.send(JSON.stringify({ portfolio: 1, req_id: 2 }));
            heartbeatTimer.current = window.setInterval(() => {
                if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) {
                    if (heartbeatTimer.current !== null) window.clearInterval(heartbeatTimer.current);
                    heartbeatTimer.current = null;
                    return;
                }
                try { ws.send(JSON.stringify({ ping: 1 })); }
                catch { handleDisconnect('Deriv heartbeat failed.', 'connection_lost'); }
            }, 25000);
            if (portfolioPollTimer.current !== null) window.clearInterval(portfolioPollTimer.current);
            portfolioPollTimer.current = window.setInterval(() => {
                if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) {
                    if (portfolioPollTimer.current !== null) window.clearInterval(portfolioPollTimer.current);
                    portfolioPollTimer.current = null;
                    return;
                }
                // Stagger read-only portfolio checks to reduce request pressure across shared users.
                const portfolioReqId = ++reqId.current;
                portfolioRequestIds.current.add(portfolioReqId);
                if (portfolioRequestIds.current.size > 5) {
                    const oldest = portfolioRequestIds.current.values().next().value;
                    if (oldest !== undefined) portfolioRequestIds.current.delete(oldest);
                }
                ws.send(JSON.stringify({ portfolio: 1, req_id: portfolioReqId }));
            }, 90000);
            ws.send(JSON.stringify({ contracts_for: marketRef.current, req_id: ++reqId.current }));
            if (speedBotMode) SPEED_BOT_MARKETS.filter(item => item.value !== marketRef.current).forEach(item => {
                const marketReqId = ++reqId.current;
                marketPriceRequestIds.current.add(marketReqId);
                ws.send(JSON.stringify({ ticks: item.value, subscribe: 1, req_id: marketReqId }));
            });
            log('Deriv session connected. Checking account and open positions.');
        };
        ws.onmessage = async event => {
            if (socket.current !== ws) return;
            let data: any;
            try { data = JSON.parse(event.data); } catch { return; }
            if (!speedBotMode && volatilityScanner.current.isActive) {
                const scannerUpdate = volatilityScanner.current.handleMessage(data, payload => {
                    try {
                        if (ws.readyState !== WebSocket.OPEN) return false;
                        ws.send(JSON.stringify(payload));
                        return true;
                    } catch { return false; }
                });
                if (data.error && scannerUpdate) {
                    return;
                }
                if (scannerUpdate && ['active_symbols', 'contracts_for', 'history'].includes(String(data.msg_type))) {
                    return;
                }
            }
            if (data.error) {
                const message = data.error.message || 'Deriv returned an API error.';
                if (marketPriceRequestIds.current.delete(Number(data.req_id))) {
                    log('Live price subscription unavailable for one volatility market: ' + message);
                    return;
                }
                if (portfolioRequestIds.current.delete(Number(data.req_id))) {
                    portfolioClearRef.current = false;
                    const detail = data.error.code ? `${data.error.code}: ${message}` : message;
                    setStatus('Portfolio check failed · account not verified');
                    setError('Deriv could not verify open contracts: ' + detail + '. Reconnect and try again.');
                    log('Portfolio verification failed: ' + detail);
                    return;
                }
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
                if (types.length && !speedBotMode) setContractType(current => types.includes(current) ? current : types[0]);
            }
            if (data.msg_type === 'balance' && data.balance) {
                const amount = Number(data.balance.balance);
                if (Number.isFinite(amount)) setBalance(amount.toFixed(2));
                setCurrency(data.balance.currency || selected.currency || 'USD');
            }
            if (data.msg_type === 'portfolio') {
                portfolioRequestIds.current.delete(Number(data.req_id));
                const contracts = data.portfolio && data.portfolio.contracts;
                if (Array.isArray(contracts) && contracts.length === 0) {
                    portfolioClearRef.current = true;
                    setError('');
                    setStatus('Connected · account clear');
                } else if (Array.isArray(contracts) && contracts.length > 0) {
                    portfolioClearRef.current = false;
                    setStatus(`Connected · ${contracts.length} open contract${contracts.length === 1 ? '' : 's'}`);
                    log('Existing open contracts detected. Automation will wait until the account is clear.');
                } else {
                    portfolioClearRef.current = false;
                    setStatus('Portfolio response incomplete · account not verified');
                    setError('Deriv responded, but the open-contract list was missing or invalid. START remains locked for your protection.');
                    log('Portfolio response was missing the expected contracts list; trading remains locked.');
                }
            }
            if (data.msg_type === 'history' && data.history) {
                const prices: number[] = data.history.prices || [];
                const times: number[] = data.history.times || [];
                const pip = Number(data.pip_size ?? data.history.pip_size ?? lastPipSize.current);
                lastPipSize.current = Number.isInteger(pip) && pip >= 0 && pip <= 10 ? pip : lastPipSize.current;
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
                const tickSymbol = String(data.tick.symbol || '');
                if (!speedBotMode && volatilityScanner.current.isActive && tickSymbol !== marketRef.current) return;
                if (speedBotMode && SPEED_BOT_MARKETS.some(item => item.value === tickSymbol)) {
                    const marketQuote = Number(data.tick.quote), marketPip = Number(data.tick.pip_size);
                    if (Number.isFinite(marketQuote) && Number.isInteger(marketPip) && marketPip >= 0 && marketPip <= 10) setMarketPrices(current => ({ ...current, [tickSymbol]: marketQuote.toFixed(marketPip) }));
                    if (tickSymbol !== marketRef.current) return;
                }
                const quote = Number(data.tick.quote);
                const reportedPip = Number(data.tick.pip_size);
                const pip = Number.isInteger(reportedPip) && reportedPip >= 0 && reportedPip <= 10 ? reportedPip : lastPipSize.current;
                lastPipSize.current = pip;
                const digit = digitFromQuote(quote, pip);
                const tickEpoch = Number(data.tick.epoch);
                if (!Number.isFinite(quote) || !Number.isInteger(tickEpoch) || tickEpoch <= 0) return;
                const integrityTick = integrityGuard.current.observeTick({ symbol: tickSymbol, quote, epoch: tickEpoch, digit });
                if (!integrityTick.accepted) return;
                const sample = { quote, digit, epoch: tickEpoch };
                samples.current = [...samples.current, sample].slice(-600);
                // Send a bounded, read-only snapshot to the Render Python observer at most once
                // every 15 seconds while Smart Trader is running. This never gates or delays BUY.
                if (!speedBotMode && running.current && tickSymbol === marketRef.current &&
                    samples.current.length >= 30 && !pythonShadowInFlight.current &&
                    Date.now() - pythonShadowLastAttemptAt.current >= 15000) {
                    const selectedAccount = accountRef.current;
                    const options = latestOptions.current;
                    if (selectedAccount && options) {
                        pythonShadowLastAttemptAt.current = Date.now();
                        pythonShadowInFlight.current = true;
                        const observation = {
                            strategy_id: 'smart-trader-diamond',
                            account_type: selectedAccount.account_type,
                            symbol: tickSymbol,
                            contract_type: options.contractType,
                            currency: currencyRef.current,
                            stake: options.stake,
                            ticks: samples.current.slice(-120),
                        };
                        void fetch('/api/smart-trader/python-shadow', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify(observation),
                            signal: AbortSignal.timeout(2500),
                        }).catch(() => undefined).finally(() => {
                            pythonShadowInFlight.current = false;
                        });
                    }
                }
                if (speedBotMode) runSpeedBotBackgroundEngines(sample, samples.current, pip);
                setTickCount(samples.current.length);
                setLatestQuote(quote.toFixed(pip));
                setLastDigit(String(digit));
                setChartValues(values => [...values, quote].slice(-90));
                if (openTrade.current) setContractConfirmation(current => current ? { ...current, quote: quote.toFixed(pip), digit: String(digit) } : current);
                if (running.current) {
                    const current = latestOptions.current;
                    const digitContracts = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'];
                    if (speedBotMode && current && digitContracts.includes(current.contractType)) {
                        const freshSpeedDigit = isFreshDigitStrike({
                            digit, epoch: sample.epoch, previousEpoch: speedTriggerEpoch.current,
                            nowEpoch: Date.now() / 1000,
                        });
                        const liveTickAge = Date.now() / 1000 - sample.epoch;
                        if (freshSpeedDigit && liveTickAge >= -2 && liveTickAge <= 2 &&
                            !pendingProposal.current && pendingBuyId.current === 0 && !openTrade.current &&
                            portfolioClearRef.current && cooldownUntil.current <= Date.now()) {
                            sniperReady.current = true;
                            speedTriggerEpoch.current = sample.epoch;
                            setSpeedAiVisible(false);
                            const message = 'SPEED BOT digit 9 trigger · requesting UNDER 8 one-tick proposal';
                            setSniperStatus(message);
                            setSignal(message);
                            log(message);
                            requestProposalRef.current();
                        }
                    } else if (current && !digitContracts.includes(current.contractType)) {
                        requestProposalRef.current();
                    }
                    // Smart Trader entry selection is owned exclusively by its new
                    // candidate-conditioned scanner and layered evaluation pipeline.
                }
            }
            if (data.msg_type === 'proposal' && pendingProposal.current && Number(data.req_id) === pendingProposalId.current) {
                pendingProposal.current = false;
                pendingProposalId.current = 0;
                if (!running.current) return;
                const current = latestOptions.current;
                if (!current || !data.proposal) return;
                proposalLatencyMs.current = Math.max(0, Date.now() - sniperProposalRequestedAt.current);
                proposalSubscriptionId.current = Number(data.subscription?.id) || null;
                const echo = data.echo_req || {};
                if (!speedBotMode && (
                    echo.contract_type !== current.contractType ||
                    String(echo.barrier) !== String(current.barrier) ||
                    Number(echo.duration) !== 3 ||
                    echo.duration_unit !== 't' ||
                    echo.underlying_symbol !== current.symbol
                )) {
                    if (data.subscription?.id) send({ forget: Number(data.subscription.id) });
                    proposalSubscriptionId.current = null;
                    sniperReady.current = false;
                    setSignal('Strict contract guard rejected the quote. Required: DIGITOVER barrier 3, selected standard Volatility index, 3 ticks.');
                    return;
                }
                const proposal = { ...data.proposal, contract_type: echo.contract_type || current.contractType, underlying_symbol: echo.underlying_symbol || current.symbol, barrier: echo.barrier ?? current.barrier, duration: echo.duration ?? Number(current.duration), duration_unit: echo.duration_unit || current.durationUnit };
                const integrityCheck = integrityGuard.current.validateProposal(proposal, { symbol: current.symbol, contractType: current.contractType, ...(current.barrier !== undefined && current.barrier !== '' ? { barrier: current.barrier } : {}), duration: Number(current.duration), durationUnit: current.durationUnit });
                if (!integrityCheck.valid) { if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current }); proposalSubscriptionId.current = null; setSignal('Trade Integrity discarded this proposal: ' + integrityCheck.reason); return; }
                const validation = validateSmartTraderProposal(proposal, current);
                const latestLiveSample = samples.current[samples.current.length - 1];
                // Capture the immutable candidate before Sniper validation clears its
                // internal signal. The same frozen candidate must survive every later
                // pre-purchase check in this proposal lifecycle.
                const frozenCandidateSignal = speedBotMode ? null : sniperTiming.current.snapshot();
                if (!speedBotMode) {
                    const askPrice = Number(proposal.ask_price);
                    const payout = Number(proposal.payout);
                    const frozenCandidate = frozenCandidateSignal?.digit ?? null;
                    const layeredEvaluation = evaluateSmartTraderLayers({
                        symbol: current.symbol,
                        samples: samples.current,
                        nowEpochSeconds: Date.now() / 1000,
                        stake: askPrice,
                        payout,
                    });
                    if (layeredEvaluation.status !== 'READY' ||
                        frozenCandidate === null ||
                        layeredEvaluation.entryCandidate !== frozenCandidate) {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        sniperReady.current = false;
                        sniperTiming.current.clear();
                        setSignal('No purchase: the fresh proposal did not validate the frozen candidate through repetition, regime, holdout and payout-adjusted evaluation.');
                        setSniperStatus('Layered candidate validation rejected · standing aside');
                        return;
                    }
                }
                if (!speedBotMode) {
                    const timingDecision = sniperTiming.current.validateProposal({
                        symbol: current.symbol,
                        latestDigit: latestLiveSample?.digit ?? null,
                        latestEpoch: latestLiveSample?.epoch ?? null,
                        requestedAt: sniperProposalRequestedAt.current,
                        contractType: current.contractType as 'DIGITOVER',
                        barrier: Number(current.barrier) as 3,
                    });
                    if (!timingDecision.accepted) {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        sniperTiming.current.clear();
                        sniperReady.current = false;
                        setSignal('Sniper timing rejected this quote: ' + timingDecision.reason + ' No purchase sent.');
                        setSniperStatus('Stale or slow quote rejected · waiting for a new live setup');
                        return;
                    }
                    sniperTiming.current.clear();
                }
                const isDigitContract = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'].includes(current.contractType);
                if (isDigitContract) {
                    const frozenCandidateDigit = frozenCandidateSignal?.digit ?? null;
                    const cursorStillGreen = Boolean(latestLiveSample && (speedBotMode
                        ? latestLiveSample.digit === 9 && latestLiveSample.epoch === speedTriggerEpoch.current
                        : frozenCandidateDigit !== null && latestLiveSample.digit === frozenCandidateDigit));
                    // The selected 3–9 entry candidate is distinct from the Over 3
                    // expiry barrier. Fresh tick, exact proposal, trade-integrity,
                    // account, idempotency and Python risk checks remain mandatory below.
                    const finalTickAge = latestLiveSample ? Date.now() / 1000 - latestLiveSample.epoch : Infinity;
                    const finalGreenStillFresh = Boolean(latestLiveSample && finalTickAge >= -2 && finalTickAge <= 2);
                    if (!cursorStillGreen || !finalGreenStillFresh) {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        sniperReady.current = false;
                        setSignal(cursorStillGreen
                            ? 'Live candidate or clean tick history expired before purchase. Proposal discarded; waiting for the next entry.'
                            : 'Cursor moved away from the selected 3–9 candidate before purchase. Proposal discarded; no trade submitted.');
                        setSniperStatus(cursorStillGreen
                            ? 'Candidate entry expired · waiting for a fresh qualifying tick.'
                            : 'Candidate changed before purchase · waiting for a new qualified entry.');
                        return;
                    }
                }
                if (!validation.valid) {
                    if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                    proposalSubscriptionId.current = null;
                    sniperReady.current = false;
                    setSignal(validation.reason);
                    return;
                }
                // Live Over 3 entry is selected by the fixed strategy on a fresh tick.
                // Deriv proposal freshness, exact-contract, account and Python risk gates remain mandatory.
                setSignal('Layered 3–9 candidate evaluation passed · fresh Over 3 three-tick proposal accepted for Python risk authorization');
                if (openTrade.current) return;
                const amount = Number(proposal.ask_price);
                if (speedBotMode) {
                    const riskBlock = getSpeedBotRiskBlock({
                        completedTrades: tradeCount,
                        maxTrades: Number(maxTrades),
                        sessionProfit: sessionProfit.current,
                        targetProfit: Number(takeProfitRef.current),
                        stopLoss: Number(stopLossRef.current),
                        stake: amount,
                        balance: Number(balanceRef.current),
                    });
                    if (riskBlock) {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        stop(riskBlock);
                        return;
                    }
                }
                if (!Number.isFinite(amount) || amount <= 0 || amount > Number(balanceRef.current)) {
                    stop('Insufficient balance for the proposed stake. Automation stopped.');
                    return;
                }
                const selectedAccount = accountRef.current;
                const claimAccepted = !!selectedAccount && integrityGuard.current.claimPurchases([{ accountId: selectedAccount.account_id, accountType: selectedAccount.account_type, botId: speedBotMode ? 'speed-bot-terminal' : 'smart-trader', symbol: current.symbol, contractType: current.contractType, ...(current.barrier !== undefined && current.barrier !== '' ? { barrier: current.barrier } : {}), duration: Number(current.duration), proposalId: String(proposal.id) }]);
                if (!claimAccepted) { if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current }); proposalSubscriptionId.current = null; setSignal('Trade Integrity ignored a duplicate or unscoped purchase claim. No BUY was sent.'); return; }
                const buyReqId = ++reqId.current;
                pendingBuyId.current = buyReqId;
                const auth = getAuthInfo();
                if (!auth?.access_token || !selectedAccount) {
                    pendingBuyId.current = 0;
                    stop('Deriv authorization is missing. Python execution was not attempted and no purchase was submitted.');
                    return;
                }
                const executionAccountType = selectedAccount.account_type;
                const idempotencyKey = 'st_' + executionAccountType + '_' + selectedAccount.account_id + '_' + Date.now().toString(36) + '_' + buyReqId.toString(36);
                const signalId = 'st_signal_' + Date.now().toString(36) + '_' + buyReqId.toString(36);
                buyRequestStartedAt.current = Date.now();
                setSignal('Submitting through mandatory Python risk gate · no browser BUY fallback');
                setScannerStatus('Entry validated · submitting approved order to Python risk gate');
                log('Python risk-gated execution requested. Direct browser BUY is disabled.');
                try {
                    const response = await fetch('/api/smart-trader/python-execute/' + executionAccountType, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
                        body: JSON.stringify({
                            account_id: selectedAccount.account_id,
                            strategy_id: speedBotMode ? 'speed-bot' : 'smart-trader',
                            symbol: current.symbol,
                            contract_type: current.contractType,
                            stake: current.stake,
                            duration: Number(current.duration),
                            duration_unit: current.durationUnit,
                            ...(current.barrier !== undefined && current.barrier !== '' ? { barrier: Number(current.barrier) } : {}),
                            idempotency_key: idempotencyKey,
                            signal_id: signalId,
                        }),
                    });
                    const result = await response.json().catch(() => ({})) as Record<string, any>;
                    if (!response.ok || result.order_submitted !== true || !result.contract_id) {
                        pendingBuyId.current = 0;
                        const reason = typeof result.detail === 'string' ? result.detail : typeof result.error === 'string' ? result.error : typeof result.message === 'string' ? result.message : 'Python risk gate did not confirm a purchase.';
                        setError(reason + ' No direct BUY fallback was attempted. Reconcile the Deriv account before retrying if the execution outcome is uncertain.');
                        if (result.order?.status === 'UNKNOWN' || /outcome is unknown|reconcile/i.test(reason)) void reconcileSelectedAccount();
                        setScannerStatus('Python risk gate blocked or could not confirm execution · no purchase fallback');
                        log('Python execution did not confirm a BUY: ' + reason);
                        stop('Python risk-gated execution blocked or could not confirm the trade. No browser BUY fallback is permitted.');
                        return;
                    }
                    if (socket.current !== ws || !running.current) {
                        pendingBuyId.current = 0;
                        setError('Python confirmed a Deriv contract after the terminal session changed. Reconnect and reconcile the account; no additional purchase will be attempted.');
                        stop('Execution session changed after Python confirmed the contract. No further trades will be opened.');
                        return;
                    }
                    data = {
                        msg_type: 'buy',
                        req_id: buyReqId,
                        buy: {
                            contract_id: Number(result.contract_id),
                            transaction_id: result.transaction_id,
                            buy_price: Number(result.buy_price),
                            payout: Number(result.payout),
                        },
                    };
                    log('Python risk engine confirmed Deriv contract #' + result.contract_id + ' · ' + executionAccountType.toUpperCase());
                    setScannerStatus('Python risk gate approved · Deriv confirmed contract #' + result.contract_id);
                } catch (executionError) {
                    pendingBuyId.current = 0;
                    const reason = executionError instanceof Error ? executionError.message : 'Python execution request failed.';
                    setError(reason + ' No direct BUY fallback was attempted. Reconcile the Deriv account before retrying.');
                    void reconcileSelectedAccount();
                    log('Python execution gateway failed closed: ' + reason);
                    stop('Python execution gateway unavailable. Trading stopped; no browser BUY fallback is permitted.');
                    return;
                }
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
                if (speedBotMode) setSpeedExecutionStatus('Purchasing… · ' + (MARKETS.find(item => item.value === marketRef.current)?.label || marketRef.current) + ' · ' + (samples.current.length ? samples.current[samples.current.length - 1].quote.toFixed(lastPipSize.current) : '--'));
                setContractConfirmation({
                    reference: String(data.buy.transaction_id || data.buy.contract_id),
                    payout, cost: paid, profit: payout - paid,
                    market: marketRef.current, contract: latestOptions.current?.contractType || 'Contract',
                    barrier: latestOptions.current?.barrier || '',
                    quote: samples.current.length ? samples.current[samples.current.length - 1].quote.toFixed(lastPipSize.current) : '--',
                    digit: samples.current.length ? String(samples.current[samples.current.length - 1].digit) : '—',
                });
                setSignal('Trade open · waiting for settlement');
                log('Purchase accepted by Deriv. Contract #' + data.buy.contract_id);
                const boughtAt = new Date().toISOString();
                const boughtStake = Number(data.buy.buy_price || latestOptions.current?.stake || 0);
                recordTrade({ contract_id: String(data.buy.contract_id), contract_type: latestOptions.current?.contractType || 'UNKNOWN', symbol: marketRef.current, stake: boughtStake, payout: Number(data.buy.payout || 0), profit: null, status: 'open', opened_at: boughtAt });
                recordTradingEvent('buy_confirmed', `diamond-buy-${data.buy.contract_id}`, { market: marketRef.current, contract_type: latestOptions.current?.contractType || 'UNKNOWN', barrier: latestOptions.current?.barrier || null, duration: latestOptions.current?.duration || null, duration_unit: latestOptions.current?.durationUnit || null, stake: boughtStake, buy_price: boughtStake, payout: Number(data.buy.payout || 0), account_type: accountRef.current?.account_type || 'unknown', proposal_latency_ms: proposalLatencyMs.current, python_execution_latency_ms: buyRequestStartedAt.current ? Math.max(0, Date.now() - buyRequestStartedAt.current) : null, purchase_time: boughtAt });
                send({ proposal_open_contract: 1, contract_id: data.buy.contract_id, subscribe: 1, req_id: ++reqId.current });
            }
            if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract?.is_sold) {
                const contract = data.proposal_open_contract;
                if (!openTrade.current || Number(contract.contract_id) !== openTrade.current.contract_id) return;
                const finalTick = Array.isArray(contract.tick_stream) ? contract.tick_stream[contract.tick_stream.length - 1] : null;
                const finalDisplay = String(contract.current_spot_display_value ?? finalTick?.tick_display_value ?? '');
                const finalQuote = Number(contract.current_spot ?? finalTick?.tick);
                const finalDigitText = finalDisplay.replace(/\D/g, '');
                const finalDigit = finalDigitText ? Number(finalDigitText.slice(-1)) : Number.isFinite(finalQuote) ? digitFromQuote(finalQuote, lastPipSize.current) : null;
                setContractConfirmation(current => current ? {
                    ...current,
                    quote: finalDisplay || (Number.isFinite(finalQuote) ? finalQuote.toFixed(lastPipSize.current) : current.quote),
                    digit: finalDigit !== null && Number.isInteger(finalDigit) ? String(finalDigit) : current.digit,
                } : current);
                const pnl = Number(contract.profit || 0);
                if (!speedBotMode) volatilityScanner.current.cooldown(String(contract.underlying || latestOptions.current?.symbol || marketRef.current));
                if (speedBotMode) setSpeedExecutionStatus((pnl > 0 ? '🏆 Won' : pnl < 0 ? 'Lost' : 'Breakeven') + ' · ' + (pnl > 0 ? '+' : '') + pnl.toFixed(2) + ' ' + currencyRef.current + ' · ' + (MARKETS.find(item => item.value === marketRef.current)?.label || marketRef.current));
                const settledAt = new Date().toISOString();
                const settledStatus = pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'sold';
                recordTrade({ contract_id: String(contract.contract_id), contract_type: String(contract.contract_type || contract.shortcode || 'UNKNOWN'), symbol: String(contract.underlying || marketRef.current), stake: Number(contract.buy_price || openTrade.current?.buy_price || latestOptions.current?.stake || 0.35), payout: Number(contract.sell_price ?? contract.payout ?? 0), profit: pnl, status: settledStatus, opened_at: new Date(Number(contract.date_start || Date.now() / 1000) * 1000).toISOString(), settled_at: settledAt });
                recordTradingEvent('contract_settled', `diamond-settled-${contract.contract_id}`, { market: String(contract.underlying || marketRef.current), contract_type: String(contract.contract_type || contract.shortcode || 'UNKNOWN'), buy_price: Number(contract.buy_price || openTrade.current?.buy_price || 0), payout: Number(contract.sell_price ?? contract.payout ?? 0), profit: pnl, currency: currencyRef.current, account_type: accountRef.current?.account_type || 'unknown', settlement_time: settledAt });
                if (pnl > 0) { playWinChime(); log('WIN confirmed by Deriv settlement · playing the Smart Trader win sound.'); }
                else if (pnl < 0) { playLossSound(); log('LOSS confirmed by Deriv settlement · playing the Smart Trader loss sound.'); }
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
                if (speedBotMode && running.current) setSpeedAiVisible(true);
                portfolioClearRef.current = false;
                send({ portfolio: 1, req_id: ++reqId.current });
                send({ balance: 1, subscribe: 1, req_id: ++reqId.current });
                log('Contract settled: ' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + ' ' + currencyRef.current);
                const target = Number(takeProfitRef.current);
                const lossLimit = Number(stopLossRef.current);
                if (running.current && target > 0 && hasReachedProfitTarget(sessionProfit.current, target)) {
                    recordTradingEvent('target_profit_reached', `diamond-target-${Date.now()}`, { session_profit: sessionProfit.current, target_profit: target, currency: currencyRef.current, account_type: accountRef.current?.account_type || 'unknown', trading_stopped: true, reached_at: new Date().toISOString() });
                    setTargetCompleteOpen(true);
                    stop('CONGRATS SESSION COMPLETE 🎉');
                }
                else if (running.current && lossLimit > 0 && sessionProfit.current <= -lossLimit) stop('Stop Loss reached. New trades stopped.');
                else if (running.current && cooldownUntil.current > Date.now()) setSignal('Recovery limit exceeded · 30-second safety cooldown');
                else if (running.current) setSignal(speedBotMode ? 'Trade settled · waiting for the next digit 9 tick' : 'Trade settled · scanning for the next qualified signal');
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
            if (portfolioPollTimer.current !== null) { window.clearInterval(portfolioPollTimer.current); portfolioPollTimer.current = null; }
            if (heartbeatTimer.current !== null) { window.clearInterval(heartbeatTimer.current); heartbeatTimer.current = null; }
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
    }, [log, playWinChime, playLossSound, recordTrade, recordTradingEvent, send, stop, speedBotMode]);

    const restore = useCallback(async () => {
        let ownerAuthorized = false;
        try {
            const ownerResponse = await fetch('/api/smart-trader/access', { credentials: 'same-origin' });
            const ownerStatus = ownerResponse.ok ? await ownerResponse.json() as { authorized?: boolean } : { authorized: false };
            ownerAuthorized = Boolean(ownerStatus.authorized);
            setOwnerAccess(ownerAuthorized);
        } catch {
            // Owner-access status is optional UI state; it must not block Deriv reconnect.
            setOwnerAccess(false);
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
            if (scannerEntryTimer.current !== null) window.clearTimeout(scannerEntryTimer.current);
            running.current = false;
            sniperTiming.current.clear();
            if (reconnectTimer.current !== null) window.clearTimeout(reconnectTimer.current);
            if (portfolioPollTimer.current !== null) window.clearInterval(portfolioPollTimer.current);
            if (heartbeatTimer.current !== null) window.clearInterval(heartbeatTimer.current);
            portfolioPollTimer.current = null;
            heartbeatTimer.current = null;
            reconnectTimer.current = null;
            const activeSocket = socket.current;
            socket.current = null;
            activeSocket?.close();
        };
    }, [restore]);

    useEffect(() => {
        if (!speedBotMode || !connected || !socket.current || socket.current.readyState !== WebSocket.OPEN) return;
        samples.current = [];
        setChartValues([]);
        setTickCount(0);
        send({ forget_all: 'ticks' });
        send({ ticks_history: marketRef.current, count: 500, end: 'latest', style: 'ticks', req_id: ++reqId.current });
        send({ contracts_for: marketRef.current, req_id: ++reqId.current });
    }, [market, connected, send, speedBotMode]);

    requestProposalRef.current = requestProposal;

    const connect = async () => {
        setError('');
        reconnectAttempts.current = 0;
        if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
        setConnecting(true);
        sessionStorage.setItem('tw_smarttrader_oauth_pending', '1');
        sessionStorage.setItem('tw_smarttrader_return_to', speedBotMode ? '/speed-bot' : '/smart-trader');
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
            sessionStorage.removeItem('tw_smarttrader_return_to');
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
        const ticks = speedBotMode ? 1 : 2;
        const tradeLimit = Number(maxTrades);
        if (speedBotMode && (!Number.isInteger(tradeLimit) || tradeLimit < 1 || tradeLimit > 100)) {
            setError('Maximum trades must be a whole number from 1 to 100.');
            return;
        }
        if (!Number.isFinite(amount) || amount <= 0 || (takeProfit.trim() && (!Number.isFinite(target) || target <= 0)) || !Number.isInteger(ticks) || ticks < 1) {
            setError('Enter a positive stake and a whole-number duration. Take Profit is optional.');
            return;
        }
        if (stopLoss.trim() && (!Number.isFinite(lossLimit) || lossLimit <= 0)) {
            setError('Stop Loss must be a positive amount, or left blank.');
            return;
        }
        if (speedBotMode && (!Number.isFinite(Number(balance)) || Number(balance) <= 0)) {
            setError('Waiting for Deriv to verify the account balance. Wait for the balance to load, then press START.');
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
        const options: SmartTraderOptions = speedBotMode ? {
            symbol: market,
            contractType: 'DIGITUNDER',
            currency,
            stake: amount,
            duration: 1,
            durationUnit: 't',
            barrier: '8',
        } : {
            symbol: market,
            contractType: 'DIGITOVER',
            currency,
            stake: amount,
            duration: 3,
            durationUnit: 't',
            barrier: '3',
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
                    audio.volume = 1;
                    winAudio.current = audio;
                }
                if (!lossAudio.current) {
                    const audio = new Audio('/sounds/loss.mp3');
                    audio.preload = 'auto';
                    audio.volume = 1;
                    lossAudio.current = audio;
                }
                // Prime both media elements during the user's START gesture so later
                // settlement playback is allowed by mobile browser audio policies.
                for (const audio of [winAudio.current, lossAudio.current]) {
                    if (!audio) continue;
                    audio.muted = true;
                    void audio.play().then(() => {
                        audio.pause();
                        audio.currentTime = 0;
                        audio.muted = false;
                    }).catch(() => { audio.muted = false; });
                }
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
        speedTriggerEpoch.current = null;
        running.current = true;
        setIsRunning(true);
        if (speedBotMode) {
            setSpeedAiVisible(true);
            setSpeedExecutionStatus('AI active · waiting for a fresh digit 9 tick…');
        } else {
            volatilityScanner.current.start(send);
            if (!volatilityScanner.current.isActive) {
                running.current = false;
                setIsRunning(false);
                setError('Could not start the 13-index live scanner. No trade was submitted.');
                return;
            }
        }
        setScannerMarkets([]);
        setScannerEntryPoint(null);
        setSignal(speedBotMode ? 'Live digit 9 trigger armed · waiting for a fresh tick' : 'Scanning all 13 volatility indices for qualified entry candidates 3–9 · Over 3 · 3 ticks.');
        setScannerStatus(speedBotMode ? scannerStatus : '13-index layered scanner active · candidates 3–9 · Over 3 · 3 ticks');
        setSniperStatus(speedBotMode ? 'Digit 9 trigger armed · event-driven execution' : 'Over 3 scanner active · three-tick validation · live Deriv feed');
        log('Automation started on ' + (account?.account_type || 'unknown').toUpperCase() + '. Base stake ' + amount.toFixed(2) + ' ' + currency + '; Martingale ' + (martingaleEnabled ? 'ON (1.5×)' : 'OFF') + '; Recovery ' + (recoveryEnabled ? 'ON (level ' + recoveryLevel + ')' : 'OFF') + '.');
        // Smart Trader waits for a qualified market and fresh live Over 3 digit before requesting a quote.
    };

    const stopButton = () => stop('Stop pressed. No new trades will be opened; an existing contract will settle normally.');

    return (
        <main className='smart-trader'>
            <TargetProfitCelebration open={targetCompleteOpen} botName={speedBotMode ? 'SPEED BOT' : 'Smart Trader'} onClose={() => setTargetCompleteOpen(false)} />
            
            {connecting && <div className='diamond-bot__connection-backdrop' role='status' aria-live='polite'><section className='diamond-bot__connection-card'><div className='diamond-bot__connection-orbit diamond-bot__connection-orbit--clockwise'><i /></div><div className='diamond-bot__connection-orbit diamond-bot__connection-orbit--counterclockwise'><i /></div><div className='diamond-bot__connection-core'>💎</div><small>TRADEWINNERS PRO · SECURE DERIV LINK</small><h2>Connecting to Deriv</h2><p>Analysing the connection and preparing your live trading workspace.</p><div className='diamond-bot__analysis-bars'><i/><i/><i/><i/><i/><i/><i/></div><span>PLEASE WAIT WHILE WE SECURE YOUR SESSION</span></section></div>}
            <header className='smart-trader__hero'>
                <div className='smart-trader__brand'>
                    <div className='smart-trader__brand-card'><img src='/seven7-logo.svg' alt='TradeWinners Pro'/></div>
                    <div><small>TRADEWINNERS PRO · {speedBotMode ? 'SPEED BOT' : 'SMARTTRADER DIAMOND'}</small><h1>{speedBotMode ? 'SPEED BOT ⚡' : 'SmartTrader Diamond 💎'}</h1><p>{speedBotMode ? 'Digit 9 trigger · UNDER 8 · one tick' : 'Premium trading workspace · Powered by Deriv'}</p></div>
                </div>
                <nav className='diamond-dashboard__nav'><Link to='/'>Platform Home</Link><span className='smart-trader__live-pill'><i />{connected ? status : 'OFFLINE'}</span></nav>
            </header>
            <section className='diamond-dashboard__purple'>
                <section className='smart-trader__account'>
                <div><small>ACCOUNT BALANCE</small><strong>{balance} {currency}</strong><span>{account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'Connect a Deriv account'}</span></div>
                <div className='smart-trader__account-actions'>
                    {account && <select aria-label='Deriv account' value={account.account_id} onChange={e => void switchAccount(e.target.value)}>{accounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_type.toUpperCase()} · {item.account_id}</option>)}</select>}
                    <button className='smart-trader__connect-btn' onClick={connect} disabled={connecting}>{connecting ? 'CONNECTING…' : connected ? 'RECONNECT' : 'CONNECT DERIV'}</button>
                </div>
            </section>
                <div className='diamond-dashboard__configuration'>
                    <div className='smart-trader__ticket'>
                    <div className='smart-trader__ticket-head'><span>{speedBotMode ? 'SB' : 'ST'}</span><div><small>TRADE SETTINGS</small><h2>{speedBotMode ? 'SPEED BOT ticket' : 'SmartTrader Diamond ticket'}</h2></div></div>
                    {speedBotMode && <p className='smart-trader__quote-status'>FIXED ENTRY · DIGIT 9 → UNDER 8 · 1 TICK</p>}
                    <label>BASE STAKE ({currency})<input type='number' min='0.01' step='0.01' disabled={isRunning} value={stake} onChange={e => setStake(e.target.value)} /></label>
                    {!speedBotMode && <label className='smart-trader__toggle-row'><span>MARTINGALE · 1.5×</span><input type='checkbox' checked={martingaleEnabled} onChange={e => { const enabled = e.target.checked; martingaleEnabledRef.current = enabled; setMartingaleEnabled(enabled); if (!enabled) { currentStake.current = baseStake.current; if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: baseStake.current }; setNextStake(baseStake.current); } log('Martingale manually switched ' + (enabled ? 'ON · 1.5× after a loss.' : 'OFF · fixed base stake.')); }} /><small>{martingaleEnabled ? 'ON · next stake increases 1.5× after a loss' : 'OFF · fixed base stake'}</small></label>}
                    {speedBotMode && <label className='smart-trader__toggle-row'><span>MARTINGALE · 1.5×</span><input type='checkbox' checked={martingaleEnabled} onChange={e => { const enabled = e.target.checked; martingaleEnabledRef.current = enabled; setMartingaleEnabled(enabled); if (!enabled) { currentStake.current = baseStake.current; if (latestOptions.current) latestOptions.current = { ...latestOptions.current, stake: baseStake.current }; setNextStake(baseStake.current); } log('SPEED BOT Martingale manually switched ' + (enabled ? 'ON · next loss increases stake 1.5×.' : 'OFF · base stake restored.')); }} /><small>{martingaleEnabled ? 'ON · after a loss, next stake ×1.5' : 'OFF · fixed base stake'}</small></label>}
                    {!speedBotMode && <label className='smart-trader__toggle-row'><span>RECOVERY MODE</span><input type='checkbox' disabled={isRunning} checked={recoveryEnabled} onChange={e => setRecoveryEnabled(e.target.checked)} /><small>{recoveryEnabled ? 'ON · manual recovery limit selected below' : 'OFF · not activated automatically'}</small></label>}
                    {!speedBotMode && recoveryEnabled && <label>RECOVERY LEVEL<select value={recoveryLevel} disabled={isRunning} onChange={e => setRecoveryLevel(e.target.value)}><option value='1'>Level 1 · 1 loss</option><option value='2'>Level 2 · 2 losses</option><option value='3'>Level 3 · 3 losses</option></select></label>}
                    <label>{speedBotMode ? 'TARGET PROFIT:' : 'FIXED SESSION PROFIT TARGET'} ({currency}) · {speedBotMode ? 'STOP BOT WHEN REACHED' : 'OPTIONAL'}<input type='number' min='0.01' step='0.01' disabled={isRunning} placeholder='Enter target amount' value={takeProfit} onChange={e => setTakeProfit(e.target.value)} /></label>
                    <label>STOP LOSS LIMIT ({currency})<input type='number' min='0.01' step='0.01' disabled={speedBotMode && isRunning} placeholder='Recommended safety limit' value={stopLoss} onChange={e => setStopLoss(e.target.value)} /></label>
                    {speedBotMode && <label>MAXIMUM SEQUENTIAL STRIKES<input type='number' min='1' max='100' step='1' disabled={isRunning} value={maxTrades} onChange={e => setMaxTrades(e.target.value)} /></label>}
                </div>
            </div>
            <div className='diamond-dashboard__run-controls'>
                <div className='smart-trader__actions'>
                        <button className='smart-trader__start-btn' onClick={start} disabled={isRunning || !connected}>{speedBotMode ? '▶ START AI' : '▶ START'}</button>
                        <button className='smart-trader__stop-btn' onClick={stopButton} disabled={!isRunning}>■ STOP</button>
                    </div>
            </div>
            {speedBotMode && speedAiVisible && isRunning && <section className='speed-bot__ai-stage' role='status' aria-live='polite'><div className='speed-bot__ai-orbit speed-bot__ai-orbit--cw'><i /></div><div className='speed-bot__ai-orbit speed-bot__ai-orbit--ccw'><i /></div><div className='speed-bot__ai-core'>AI</div><div className='speed-bot__ai-copy'><strong>AI LIVE DIGIT ANALYSIS</strong><span>Recognizing incoming ticks · entry trigger: 9</span><small>Background engines active · execution remains event-driven</small></div></section>}
            {error && <p className='diamond-dashboard__error' role='alert'>{error}</p>}
            </section>
            <section className='diamond-dashboard__white-panel'>
                <div className='diamond-dashboard__tabs' role='tablist' aria-label='SmartTrader Diamond views'>
                    <button type='button' role='tab' aria-selected={activeTab === 'bot'} className={activeTab === 'bot' ? 'selected' : ''} onClick={() => setActiveTab('bot')}>⚙ Trading Bot</button>
                    <button type='button' role='tab' aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'selected' : ''} onClick={() => setActiveTab('history')}>Trading History</button>
                </div>
                {activeTab === 'bot' ? <>
                    <div className='diamond-dashboard__stats'>
                        <article><small>COMPLETED TRADES</small><strong>{tradeCount}</strong></article>
                        <article><small>CURRENT STAKE</small><strong>{nextStake.toFixed(2)} {currency}</strong></article>
                        <article><small>TOTAL PROFIT</small><strong className={profit >= 0 ? 'positive' : 'negative'}>{profit >= 0 ? '+' : '-'}{Math.abs(profit).toFixed(2)} {currency}</strong></article>
                    </div>
                    {speedBotMode && <section aria-live='polite' style={{ margin: '14px 0 18px', padding: '16px 18px', borderRadius: 14, background: 'linear-gradient(135deg,#eefbf5,#f4f8ff)', border: '1px solid #ccebdc', color: '#153c2d' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}><div><small style={{ fontWeight: 900, letterSpacing: 1 }}>SPEED BOT PROFIT</small><strong style={{ display: 'block', fontSize: 25, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{profit >= 0 ? '+' : '-'}{Math.abs(profit).toFixed(2)} {currency}</strong></div><strong style={{ color: profit > 0 ? '#16834d' : '#526273' }}>{history[0]?.status === 'Won' ? '🏆 WIN · PROFIT IS GOING UP' : profit > 0 ? '↗ PROFIT IS GOING UP' : 'LIVE PROFIT TRACKING'}</strong></div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 12, fontWeight: 800 }}><span>TARGET PROFIT</span><span>{Number(takeProfit) > 0 ? Number(takeProfit).toFixed(2) + ' ' + currency : 'Not set'}</span></div>
                        <div style={{ height: 9, borderRadius: 99, background: '#d9e9e1', overflow: 'hidden', marginTop: 7 }}><div style={{ height: '100%', width: Number(takeProfit) > 0 ? Math.min(100, Math.max(0, profit / Number(takeProfit) * 100)) + '%' : '0%', borderRadius: 99, background: 'linear-gradient(90deg,#22a56a,#42c88a)', transition: 'width .45s ease' }} /></div>
                    </section>}
                    {!speedBotMode && <section className={'smart-trader__ai-scanner' + (isRunning ? ' is-running' : '')} aria-live='polite'>
                        <div className='smart-trader__ai-scanner-visual'>
                            <span className='smart-trader__ai-scanner-orbit smart-trader__ai-scanner-orbit--clockwise'><i /></span>
                            <span className='smart-trader__ai-scanner-orbit smart-trader__ai-scanner-orbit--anticlockwise'><i /></span>
                            <div className='smart-trader__ai-scanner-core'>✦</div>
                        </div>
                        <div className='smart-trader__ai-scanner-copy'>
                            <strong>SEVEN 7 AI SCANNER</strong>
                            <span>{isRunning ? 'Scanning 13 live Volatility indices · qualified candidates 3–9' : 'Scanner on standby'}</span>
                            <small>{scannerStatus}</small>
                            {scannerEntryPoint && <span className='smart-trader__ai-countdown'>ENTRY {scannerEntryPoint.digit} · {scannerEntryPoint.symbol}</span>}
                        </div>
                    </section>}
                    {!speedBotMode && activityToast && <div className='smart-trader__activity-toast' role='status' aria-live='polite'>
                        <div className='smart-trader__activity-orb' aria-hidden='true'>
                            <span className='smart-trader__activity-orbit smart-trader__activity-orbit--clockwise'><i /></span>
                            <span className='smart-trader__activity-orbit smart-trader__activity-orbit--anticlockwise'><i /></span>
                            <b>✦</b>
                        </div>
                        <div className='smart-trader__activity-copy'>
                            <small>SEVEN 7 · BACKGROUND ENGINE</small>
                            <strong key={activityToast.key}>{activityToast.label}</strong>
                            <span>Live engine milestone · shown once</span>
                        </div>
                    </div>}
                    {!speedBotMode && <section
                        className='smart-trader__digit-intelligence'
                        aria-live='polite'
                        aria-label='Digit Intelligence and Decision System background status'
                        style={{ margin: '0 0 18px', padding: '12px 14px', borderRadius: 12, background: 'rgba(13, 24, 48, .94)', border: '1px solid rgba(232, 189, 98, .32)', color: '#f8fafc', boxShadow: '0 8px 22px rgba(8, 15, 32, .12)' }}
                    >
                        {(() => {
                            const connectedMarkets = scannerMarkets.filter(item => item.connection === 'SUBSCRIBED').length;
                            const receivingMarkets = scannerMarkets.filter(item => item.sampleCount > 0).length;
                            const intelligenceMarket = scannerMarkets.find(item => item.selected && item.digitIntelligence)
                                || scannerMarkets.find(item => item.digitIntelligence);
                            const intelligence = intelligenceMarket?.digitIntelligence ?? null;
                            const candidates = intelligence?.digitPickerRanking.filter(item => item.digit >= 3 && item.digit <= 9).slice(0, 4) ?? [];
                            const feedReady = isRunning && receivingMarkets > 0 && !!intelligence;
                            const pipelineSteps = [
                                { label: '1. Fetch live Deriv ticks', detail: receivingMarkets ? `${receivingMarkets} market streams have observations` : 'Waiting for live market observations', ready: receivingMarkets > 0 },
                                { label: '2. Validate and normalize ticks', detail: intelligence ? `${intelligence.digitRecognition.validSamples} valid observations · integrity ${(intelligence.digitRecognition.integrity * 100).toFixed(1)}%` : 'Waiting for validated observations', ready: (intelligence?.digitRecognition.validSamples ?? 0) > 0 },
                                { label: '3. Recognize latest digit', detail: intelligence?.latestDigit !== null && intelligence?.latestDigit !== undefined ? `Latest recognized digit: ${intelligence.latestDigit}` : 'No recognized digit yet', ready: intelligence?.latestDigit !== null && intelligence?.latestDigit !== undefined },
                                { label: '4. Rank candidate digits 3–9', detail: candidates.length ? `${candidates.length} leading candidates ranked from observed history` : 'Collecting enough observations to rank candidates', ready: candidates.length > 0 },
                                { label: '5. Calculate repetition and parity patterns', detail: intelligence ? `Longest repeated run: ${intelligence.repetitionPatterns.longestRun} · entropy: ${intelligence.normalizedEntropy.toFixed(3)}` : 'Pattern metrics await valid ticks', ready: !!intelligence },
                                { label: '6. Run chronological walk-forward checks', detail: intelligence ? `${intelligence.targetSelection.walkForward.observations} historical checks completed` : 'Waiting for a usable history window', ready: (intelligence?.targetSelection.walkForward.observations ?? 0) > 0 },
                            ];
                            const activePipelineStep = pipelineSteps.find(step => !step.ready);
                            return <>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                                    <div>
                                        <strong style={{ display: 'block', fontSize: 12, letterSpacing: '.06em' }}>DIGIT INTELLIGENCE &amp; DECISION SYSTEM</strong>
                                        <small style={{ color: '#aebbd0', fontSize: 10 }}>BACKGROUND FETCH · VALIDATE · RANK · WALK-FORWARD CHECK</small>
                                    </div>
                                    <span style={{ borderRadius: 20, padding: '4px 8px', fontSize: 9, fontWeight: 900, letterSpacing: '.05em', color: feedReady ? '#86efac' : '#fcd48a', background: feedReady ? 'rgba(34,197,94,.12)' : 'rgba(245,158,11,.12)' }}>
                                        {feedReady ? 'LIVE DATA PROCESSING' : isRunning ? 'WARMING UP' : 'STANDBY'}
                                    </span>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8, marginTop: 10 }}>
                                    <div><small style={{ display: 'block', color: '#9eacc2', fontSize: 9 }}>MARKETS RECEIVING</small><b style={{ fontSize: 14 }}>{receivingMarkets}/13</b></div>
                                    <div><small style={{ display: 'block', color: '#9eacc2', fontSize: 9 }}>LIVE SUBSCRIPTIONS</small><b style={{ fontSize: 14 }}>{connectedMarkets}</b></div>
                                    <div><small style={{ display: 'block', color: '#9eacc2', fontSize: 9 }}>VALID TICKS</small><b style={{ fontSize: 14 }}>{intelligence?.digitRecognition.validSamples ?? 0}</b></div>
                                </div>
                                <div style={{ marginTop: 10, paddingTop: 9, borderTop: '1px solid rgba(148,163,184,.18)' }}>
                                    <small style={{ display: 'block', color: '#d8c69d', fontSize: 9, fontWeight: 800, letterSpacing: '.06em', marginBottom: 6 }}>BACKGROUND PROCESS · ONE STAGE AFTER ANOTHER</small>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 5 }}>
                                        {pipelineSteps.map((step, index) => <div key={step.label} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '5px 7px', borderRadius: 7, background: step.ready ? 'rgba(34,197,94,.07)' : index === pipelineSteps.findIndex(item => !item.ready) && isRunning ? 'rgba(245,158,11,.09)' : 'rgba(148,163,184,.05)', border: '1px solid ' + (step.ready ? 'rgba(34,197,94,.16)' : 'rgba(148,163,184,.10)') }}>
                                            <span aria-hidden='true' style={{ flex: '0 0 15px', color: step.ready ? '#86efac' : '#fcd48a', fontSize: 11, fontWeight: 900 }}>{step.ready ? '✓' : '○'}</span>
                                            <span style={{ minWidth: 0, flex: 1 }}>
                                                <b style={{ display: 'block', fontSize: 9, color: '#f8fafc' }}>{step.label}</b>
                                                <small style={{ display: 'block', color: '#9eacc2', fontSize: 8, lineHeight: 1.35 }}>{step.detail}</small>
                                            </span>
                                            <small style={{ color: step.ready ? '#86efac' : '#fcd48a', fontSize: 8, fontWeight: 800 }}>{step.ready ? 'DONE' : isRunning ? 'WAITING' : 'IDLE'}</small>
                                        </div>)}
                                    </div>
                                    <small style={{ display: 'block', color: '#8796ad', fontSize: 8, marginTop: 6 }}>
                                        {activePipelineStep ? `Current stage: ${activePipelineStep.label.replace(/^\\d+\\. /, '')}. The next stage becomes available when its real input is present.` : feedReady ? 'All displayed analysis stages have data and refresh as new Deriv ticks arrive.' : 'Start Smart Trader and connect a Deriv feed to begin this pipeline.'}
                                    </small>
                                </div>
                                <div style={{ marginTop: 9, paddingTop: 8, borderTop: '1px solid rgba(148,163,184,.18)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                                        <small style={{ color: '#aebbd0', fontSize: 9 }}>FETCHED MARKET</small>
                                        <b style={{ fontSize: 10 }}>{intelligenceMarket?.symbol ?? 'Waiting for first market ticks'}</b>
                                        <small style={{ color: '#aebbd0', fontSize: 9 }}>LATEST DIGIT: <b style={{ color: '#fff' }}>{intelligence?.latestDigit ?? '—'}</b></small>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                                        <small style={{ color: '#aebbd0', fontSize: 9 }}>TOP OBSERVED CANDIDATES · DIGITS 3–9</small>
                                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                                            {candidates.length ? candidates.map(item => <span key={item.digit} style={{ minWidth: 34, textAlign: 'center', padding: '4px 6px', borderRadius: 7, background: 'rgba(232,189,98,.14)', border: '1px solid rgba(232,189,98,.28)', fontSize: 10, fontWeight: 800 }}>{item.digit} <small style={{ color: '#d8c69d', fontSize: 8 }}>#{item.score.toFixed(2)}</small></span>) : <small style={{ color: '#aebbd0', fontSize: 9 }}>Collecting verified Deriv history…</small>}
                                        </div>
                                    </div>
                                    <small style={{ display: 'block', color: '#9eacc2', fontSize: 9, marginTop: 7 }}>
                                        {intelligence ? `${intelligence.processedSamples} processed observations · ${intelligence.discardedSamples} discarded · ${intelligence.targetSelection.walkForward.observations} chronological checks` : 'No digit ranking is shown until real market observations arrive.'}
                                    </small>
                                </div>
                                <small style={{ display: 'block', color: '#8796ad', fontSize: 8, lineHeight: 1.4, marginTop: 7 }}>
                                    Rankings describe observed history only; they are not a prediction, live signal, or trade authorization. Trade decisions remain subject to the separate strategy, freshness, and risk gates.
                                </small>
                            </>;
                        })()}
                    </section>}
                    {!speedBotMode && <section className='smart-trader__chart-wrap'>
                    <div className='smart-trader__section-head'><div><small>LIVE MARKET</small><h2>{MARKETS.find(item => item.value === market)?.label || market}</h2></div><strong>{latestQuote}</strong></div>
                    <div className='smart-trader__live-chart-card'><div className='smart-trader__chart-title'><div><small>DERIV LIVE PRICE CHART</small><h3>{MARKETS.find(item => item.value === market)?.label || market}</h3></div><strong>{latestQuote}</strong></div><div className='smart-trader__chart-canvas'>{chartValues.length > 1 ? <svg viewBox='0 0 720 210' preserveAspectRatio='none' role='img' aria-label='Live Deriv tick price chart'><defs><linearGradient id='seven7-chart-fill' x1='0' y1='0' x2='0' y2='1'><stop offset='0%' stopColor='#e8bd62' stopOpacity='.32'/><stop offset='100%' stopColor='#e8bd62' stopOpacity='0'/></linearGradient></defs><polyline points={chartValues.map((value, index) => `${(index / Math.max(chartValues.length - 1, 1)) * 720},${190 - ((value - Math.min(...chartValues)) / Math.max(Math.max(...chartValues) - Math.min(...chartValues), Math.abs(Math.max(...chartValues)) * 0.000001, 0.0000001)) * 170}`).join(' ')} fill='none' stroke='#e8bd62' strokeWidth='3' strokeLinecap='round' strokeLinejoin='round'/></svg> : <div className='smart-trader__chart-empty'>Connect Deriv to load live market ticks and draw the chart.</div>}</div><div className='smart-trader__chart-foot'><span>● LIVE DERIV TICKS</span><span>{chartValues.length} plotted points</span></div></div>
                    <div className='smart-trader__market-ticker'><small>LIVE LAST DIGIT</small><strong>{lastDigit}</strong></div>

                    </section>}
                    {speedBotMode && <section className='speed-bot__execution-feed' aria-live='polite'><div className='speed-bot__execution-heading'><small>TRADE EXECUTION</small><span>{isRunning ? 'AUTOMATION ACTIVE' : 'READY'}</span></div><strong>{speedExecutionStatus}</strong><div><span>VOLATILITY INDEX</span><b>{MARKETS.find(item => item.value === market)?.label || market}</b></div><div><span>CURRENT PRICE</span><b>{marketPrices[market] || latestQuote}</b></div></section>}
                </> : <div className='diamond-dashboard__history'>
                    <div className='diamond-dashboard__history-head'><div><small>SETTLED CONTRACTS</small><h2>Trading History</h2></div><strong>{history.length} records</strong></div>
                    {history.length ? history.map(item => <div className='diamond-dashboard__history-row' key={item.id}>
                        <span><b>{CONTRACTS.find(option => option.value === item.contract)?.label || item.contract}</b><small>{MARKETS.find(option => option.value === item.market)?.label || item.market} · {item.status} · {item.time}</small></span>
                        <strong className={item.pnl >= 0 ? 'positive' : 'negative'}>{item.pnl >= 0 ? '+' : '-'}{Math.abs(item.pnl).toFixed(2)} {currency}</strong>
                    </div>) : <p className='diamond-dashboard__empty'>No settled trades yet. Completed contracts will appear here.</p>}
                </div>}
            </section>
            {speedBotMode && <section className='speed-bot-market-prices' style={{ margin: '24px auto', maxWidth: 760, padding: 16, borderRadius: 14, background: '#fff', color: '#17233a', border: '1px solid #e2e8f0', opacity: marketPickerOpen ? 1 : .94, transition: 'opacity .35s ease' }}><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}><div><small style={{ fontWeight: 900, letterSpacing: 1 }}>VOLATILITY INDEX</small><h2 style={{ margin: '5px 0', fontSize: 18 }}>{MARKETS.find(item => item.value === market)?.label || market}</h2><small>{market} · LIVE PRICE: {marketPrices[market] || latestQuote}</small></div><button type='button' onClick={() => setMarketPickerOpen(value => !value)} style={{ border: 0, borderRadius: 9, padding: '10px 14px', background: '#edf3ff', color: '#214b8d', fontWeight: 900 }}>{marketPickerOpen ? 'HIDE INDICES' : 'CHANGE MARKET'}</button></div>{marketPickerOpen && <div style={{ marginTop: 14, animation: 'speedBotPickerFade .35s ease' }}><label style={{ display: 'grid', gap: 7, fontSize: 12, fontWeight: 900 }}>CHOOSE A VOLATILITY INDEX<select value={market} disabled={isRunning} onChange={e => { setMarket(e.target.value); setMarketPickerOpen(false); }} style={{ width: '100%', minHeight: 44, border: '1px solid #d8e0ec', borderRadius: 9, padding: '9px 12px', background: '#fff', color: '#17233a' }}>{SPEED_BOT_MARKETS.map(item => <option key={item.value} value={item.value}>{item.label} · {item.value}</option>)}</select></label><p style={{ margin: '8px 0 0', color: '#64748b', fontSize: 11 }}>Select a market before starting. The picker fades away after selection; use CHANGE MARKET to reopen it.</p></div>}</section>}
            <Link className='diamond-dashboard__back' to='/'>← Back to SEVEN 7 homepage</Link>
            {contractConfirmation && !speedBotMode && <div className={'diamond-bot__confirm-backdrop' + (contractConfirmation.outcome ? ' has-settled ' + contractConfirmation.outcome : '')} role='dialog' aria-modal='true' aria-label='Contract confirmation'>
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
                        <div className='diamond-bot__digit-contract'>Contract type: <b>{CONTRACTS.find(item => item.value === contractConfirmation.contract)?.label || contractConfirmation.contract}{['DIGITOVER','DIGITUNDER','DIGITMATCH','DIGITDIFF'].includes(contractConfirmation.contract) ? ' ' + contractConfirmation.barrier : ''}</b></div>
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
