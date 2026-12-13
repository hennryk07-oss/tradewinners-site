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
    analyzeSmartTrader,
    buildSmartTraderProposal,
    validateSmartTraderProposal,
    hasReachedProfitTarget,
    type SmartTraderOptions,
    type SmartTraderTick,
} from '@/flash-bot/intelligence/smart-trader-engine';
import { type HybridAIAnalysisSnapshot } from '@/flash-bot/intelligence/hybrid-ai-engine';
import { type BackgroundDigitProcessorSnapshot } from '@/flash-bot/intelligence/background-digit-processor';
import { isFreshDigitStrike, getSpeedBotRiskBlock } from '@/flash-bot/intelligence/speed-bot-execution-engine';
import { runSpeedBotBackgroundEngines } from '@/flash-bot/intelligence/speed-bot-background-engines';
import { runBackgroundIntelligence } from '@/flash-bot/intelligence/background-intelligence-coordinator';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { VolatilityMarketScanner, type MarketSnapshot } from '@/flash-bot/intelligence/market-scanner';
import { analyzeSniperTarget } from '@/flash-bot/intelligence/sniper-target-analysis';
import { SmartTraderSniperTimingEngine } from '@/flash-bot/intelligence/smart-trader-sniper-timing-engine';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import { evaluateHybridAIBackground } from '@/flash-bot/intelligence/hybrid-ai-engine';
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
    const reconnectTimer = useRef<number | null>(null);
    const reconnectAttempts = useRef(0);
    const reqId = useRef(20);
    const samples = useRef<SmartTraderTick[]>([]);
    const volatilityScanner = useRef(new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 2));
    const sniperTiming = useRef(new SmartTraderSniperTimingEngine());
    const sniperProposalRequestedAt = useRef(0);
    const scanStatusTimer = useRef<number | null>(null);
    const scanStartedAt = useRef(0);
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
    const entryCountdownTimer = useRef<number | null>(null);
    const entryCountdownSymbol = useRef<string | null>(null);
    const entryCountdownDigit = useRef<number | null>(null);
    // Background-only Hybrid AI diagnostics; never bypasses the existing strategy or risk gates.
    const hybridAIAnalysis = useRef<(HybridAIAnalysisSnapshot & { digitIntelligence?: BackgroundDigitProcessorSnapshot }) | null>(null);
    const previousLiveDigit = useRef<number | null>(null);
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
    const [entryCountdown, setEntryCountdown] = useState<number | null>(null);
    const [scannerStatus, setScannerStatus] = useState('AI scanner is idle');
    const [scannerCandidate, setScannerCandidate] = useState<{ symbol: string; digit: number; score: number } | null>(null);
    const [scannerFeedCount, setScannerFeedCount] = useState(0);
    const [scannerAnalysedCount, setScannerAnalysedCount] = useState(0);
    const [scannerContractCount, setScannerContractCount] = useState(0);
    const [scannerMarkets, setScannerMarkets] = useState<MarketSnapshot[]>([]);
    const [scannerDigitAnalysis, setScannerDigitAnalysis] = useState<BackgroundDigitProcessorSnapshot | null>(null);
    const [scannerAnalysisMarket, setScannerAnalysisMarket] = useState('');
    const [scannerBlocker, setScannerBlocker] = useState('Waiting for live Deriv market data.');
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
        if (entryCountdownTimer.current !== null) window.clearInterval(entryCountdownTimer.current);
        entryCountdownTimer.current = null;
        entryCountdownSymbol.current = null;
        entryCountdownDigit.current = null;
        setEntryCountdown(null);
        setScannerCandidate(null);
        setScannerStatus('Scanner stopped · no new entry will be submitted');
        if (scanStatusTimer.current !== null) { window.clearInterval(scanStatusTimer.current); scanStatusTimer.current = null; }
        sniperTiming.current.clear();
        if (!speedBotMode) {
            volatilityScanner.current.stop(send);
        }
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
        } else if (tradeCount >= Math.max(1, Number(maxTrades) || 1)) {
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
            const opportunity = update.opportunity;
            const liveMarkets = update.markets.filter(item => item.connection === 'SUBSCRIBED');
            const digitMarkets = update.markets.filter(item => item.sampleCount >= 300 && item.lastDigit !== null);
            const analysedMarkets = update.markets.filter(item => Boolean(item.digitIntelligence && item.digitIntelligence.processedSamples >= 100));
            const contractMarkets = update.markets.filter(item => item.contractSupported);
            setScannerMarkets(update.markets);
            // Processing stages are driven by the actual scanner snapshot, never by a cosmetic timer.
            if (running.current && entryCountdownTimer.current === null && !pendingProposal.current && pendingBuyId.current === 0 && !openTrade.current) {
                if (liveMarkets.length < update.markets.length) setScannerStatus(`Subscribing to live Deriv feeds · ${liveMarkets.length}/${update.markets.length}`);
                else if (digitMarkets.length < update.markets.length) setScannerStatus(`Fetching tick history and extracting real last digits · ${digitMarkets.length}/${update.markets.length} warmed`);
                else if (analysedMarkets.length < update.markets.length) setScannerStatus(`Processing digit frequency, repetitions and walk-forward evidence · ${analysedMarkets.length}/${update.markets.length} analysed`);
                else if (contractMarkets.length < update.markets.length) setScannerStatus(`Verifying Over 3 / 2-tick contract support · ${contractMarkets.length}/${update.markets.length}`);
                else setScannerStatus('13 live Deriv feeds processed · ranking qualified Over 3 entries');
            }
            setScannerFeedCount(liveMarkets.length);
            setScannerAnalysedCount(analysedMarkets.length);
            setScannerContractCount(contractMarkets.length);
            // Show a real per-index processor snapshot even while another trade is pending.
            const diagnosticMarket = update.markets.find(item => item.selected) ??
                update.markets.slice().sort((a, b) => b.sampleCount - a.sampleCount)[0];
            setScannerAnalysisMarket(diagnosticMarket?.symbol ?? '');
            setScannerDigitAnalysis(diagnosticMarket?.digitIntelligence ?? null);
            const diagnosticTick = diagnosticMarket ? scanner.getSamples(diagnosticMarket.symbol).slice(-1)[0] : undefined;
            setScannerBlocker(diagnosticMarket ? analyzeSniperTarget(diagnosticMarket, diagnosticTick).reason : 'Waiting for a live Deriv market feed.');
            if (!running.current || pendingProposal.current || pendingBuyId.current > 0 || openTrade.current) return;

            // Use the scanner's own selected flag so cooldown and ranking rules
            // stay centralized in VolatilityMarketScanner.
            const selectedMarket = update.markets.find(item => item.selected);

            // A countdown is valid only while the same market remains the top
            // qualified candidate and its entry digit is unchanged.
            if (entryCountdownTimer.current !== null) {
                const expectedSymbol = entryCountdownSymbol.current;
                const expectedDigit = entryCountdownDigit.current;
                const latestExpectedTick = expectedSymbol ? scanner.getSamples(expectedSymbol).slice(-1)[0] : undefined;
                const expectedMarket = expectedSymbol ? update.markets.find(item => item.symbol === expectedSymbol) : undefined;
                const stillQualified = Boolean(
                    expectedSymbol && expectedDigit !== null &&
                    selectedMarket?.symbol === expectedSymbol &&
                    selectedMarket.lastDigit !== null && selectedMarket.lastDigit > expectedDigit &&
                    latestExpectedTick !== undefined && latestExpectedTick.digit > expectedDigit &&
                    analyzeSniperTarget(expectedMarket, latestExpectedTick).approved
                );
                if (!stillQualified) {
                    window.clearInterval(entryCountdownTimer.current);
                    entryCountdownTimer.current = null;
                    entryCountdownSymbol.current = null;
                    entryCountdownDigit.current = null;
                    setEntryCountdown(null);
                    setScannerCandidate(null);
                    setScannerStatus('Entry changed or became weak · countdown cancelled · rescanning all 13 indices');
                    setSniperStatus('Entry confirmation changed · scanning again; no purchase submitted');
                    setSignal('The selected market or entry digit changed, or the signal weakened. Countdown cancelled; rescanning.');
                    return;
                }
                if (latestExpectedTick) {
                    // The fixed Over 3 barrier is the entry target; live digits may
                    // move among 4–9 without invalidating the winning-set condition.
                    setScannerCandidate(current => current && expectedSymbol
                        ? { ...current, digit: latestExpectedTick.digit }
                        : current);
                }
            }

            const targetSymbol = opportunity?.symbol || selectedMarket?.symbol;
            if (!targetSymbol) {
                if (entryCountdownTimer.current === null) {
                    setScannerCandidate(null);
                    setScannerStatus('Scanning all 13 volatility indices · rejecting weak or unverified entries');
                }
                return;
            }
            const marketSamples = scanner.getSamples(targetSymbol);
            const latest = marketSamples[marketSamples.length - 1];
            if (!latest) return;
            if (targetSymbol !== marketRef.current || samples.current.length === 0) {
                marketRef.current = targetSymbol;
                setMarket(targetSymbol);
                samples.current = marketSamples.filter(item => Number.isFinite(Number(item.quote))).slice(-600).map(item => ({ quote: Number(item.quote), digit: item.digit, epoch: item.epoch }));
                setTickCount(samples.current.length);
                setLatestQuote(Number(latest.quote).toFixed(2));
                setLastDigit(String(latest.digit));
                setChartValues(marketSamples.slice(-90).map(item => Number(item.quote)).filter(Number.isFinite));
            }
            if (!opportunity || latest.epoch !== opportunity.epoch) return;
            const initialMarket = update.markets.find(item => item.symbol === opportunity.symbol);
            if (!analyzeSniperTarget(initialMarket, latest).approved) return;
            if (entryCountdownTimer.current !== null) return;

            const candidateDigit = Number(latest.digit);
            entryCountdownSymbol.current = opportunity.symbol;
            // Store the fixed contract barrier, not a single tick's digit.
            entryCountdownDigit.current = 3;
            setScannerCandidate({ symbol: opportunity.symbol, digit: candidateDigit, score: opportunity.score });
            setEntryCountdown(5);
            setScannerStatus('Qualified entry found · verifying market and digit stability');
            setSniperStatus('AI entry confirmation qualified · five-second stability check');
            setSignal('Over 3 entry candidate found on ' + opportunity.symbol + ' · checking the same entry digit for 5 seconds.');

            let secondsRemaining = 5;
            entryCountdownTimer.current = window.setInterval(() => {
                secondsRemaining -= 1;
                setEntryCountdown(Math.max(0, secondsRemaining));
                if (secondsRemaining > 0) return;

                if (entryCountdownTimer.current !== null) window.clearInterval(entryCountdownTimer.current);
                entryCountdownTimer.current = null;
                const confirmedSymbol = entryCountdownSymbol.current;
                const confirmedDigit = entryCountdownDigit.current;
                entryCountdownSymbol.current = null;
                entryCountdownDigit.current = null;
                setEntryCountdown(null);

                if (!running.current || !confirmedSymbol || confirmedDigit === null ||
                    pendingProposal.current || pendingBuyId.current > 0 || openTrade.current) return;

                const finalSnapshot = scanner.snapshot();
                const finalMarket = finalSnapshot.find(item => item.symbol === confirmedSymbol);
                const finalSamples = scanner.getSamples(confirmedSymbol);
                const finalTick = finalSamples[finalSamples.length - 1];
                const finalSelectedMarket = finalSnapshot.find(item => item.selected);
                const finalTarget = analyzeSniperTarget(finalMarket, finalTick);
                if (!finalTick || !finalMarket || finalSelectedMarket?.symbol !== confirmedSymbol ||
                    finalTick.digit <= confirmedDigit || finalMarket.lastDigit === null ||
                    finalMarket.lastDigit <= confirmedDigit || !finalTarget.approved) {
                    setScannerCandidate(null);
                    setScannerStatus('Entry changed or failed final validation · rescanning all 13 indices');
                    setSniperStatus('Five-second check rejected the changed or weak entry · no purchase submitted');
                    setSignal('Final entry validation failed. No trade submitted; scanning for a new qualified setup.');
                    return;
                }

                const current = latestOptions.current;
                if (!current || !sniperTiming.current.arm({
                    symbol: confirmedSymbol, digit: confirmedDigit, epoch: finalTick.epoch, createdAt: Date.now(),
                })) {
                    setScannerCandidate(null);
                    setScannerStatus('Could not freeze a fresh entry · rescanning');
                    return;
                }
                marketRef.current = confirmedSymbol;
                setMarket(confirmedSymbol);
                samples.current = finalSamples.filter(item => Number.isFinite(Number(item.quote))).slice(-600)
                    .map(item => ({ quote: Number(item.quote), digit: item.digit, epoch: item.epoch }));
                setTickCount(samples.current.length);
                setLatestQuote(Number(finalTick.quote).toFixed(2));
                setLastDigit(String(finalTick.digit));
                latestOptions.current = { ...current, symbol: confirmedSymbol, contractType: 'DIGITOVER', barrier: '3', duration: 2, durationUnit: 't' };
                sniperReady.current = true;
                setScannerStatus('Entry stable · validating a fresh Deriv proposal');
                setSniperStatus('Five-second entry confirmation passed · validating fresh quote');
            setScannerStatus('Entry confirmed · checking live proposal, contract details and quote freshness');
                setSignal('Same market and entry digit confirmed · requesting a fresh Over 3 / 2-tick quote.');
                requestProposalRef.current();
            }, 1000);
        });
        return () => {
            if (entryCountdownTimer.current !== null) window.clearInterval(entryCountdownTimer.current);
            entryCountdownTimer.current = null;
            entryCountdownSymbol.current = null;
            entryCountdownDigit.current = null;
            scanner.setUpdateListener(null);
            scanner.stop(send);
        };
    }, [speedBotMode, send]);

    const connectSocket = useCallback((url: string, selected: DerivAccount) => {
        if (reconnectTimer.current !== null) { window.clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
        if (portfolioPollTimer.current !== null) { window.clearInterval(portfolioPollTimer.current); portfolioPollTimer.current = null; }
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
                const backgroundSnapshot = speedBotMode ? null : runBackgroundIntelligence(samples.current, {
                    strategyId: 'smart-trader',
                    connected: true,
                    portfolioReady: portfolioClearRef.current,
                    liveTick: false,
                    selectedDigit: null,
                });
                hybridAIAnalysis.current = backgroundSnapshot ? { ...backgroundSnapshot.hybridAIAnalysis, digitIntelligence: backgroundSnapshot.backgroundDigitAnalysis } : null;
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
                const previousDigit = previousLiveDigit.current;
                previousLiveDigit.current = digit;
                const sample = { quote, digit, epoch: tickEpoch };
                samples.current = [...samples.current, sample].slice(-600);
                if (speedBotMode) runSpeedBotBackgroundEngines(sample, samples.current, pip);
                const activeOptions = latestOptions.current;
                const backgroundSnapshot = speedBotMode ? null : runBackgroundIntelligence(samples.current, {
                    strategyId: 'smart-trader',
                    connected: true,
                    portfolioReady: portfolioClearRef.current,
                    liveTick: true,
                    selectedDigit: activeOptions && ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'].includes(activeOptions.contractType) &&
                        isWinningDigitForContract(activeOptions.contractType, digit, activeOptions.barrier) ? digit : null,
                });
                hybridAIAnalysis.current = backgroundSnapshot ? { ...backgroundSnapshot.hybridAIAnalysis, digitIntelligence: backgroundSnapshot.backgroundDigitAnalysis } : null;
                setTickCount(samples.current.length);
                setLatestQuote(quote.toFixed(pip));
                setLastDigit(String(digit));
                setChartValues(values => [...values, quote].slice(-90));
                if (openTrade.current) setContractConfirmation(current => current ? { ...current, quote: quote.toFixed(pip), digit: String(digit) } : current);
                if (running.current) {
                    const current = latestOptions.current;
                    const digitContracts = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'];
                    if (current && digitContracts.includes(current.contractType)) {
                        const currentDigitWins = speedBotMode ? isFreshDigitStrike({ digit, epoch: sample.epoch, previousEpoch: speedTriggerEpoch.current, nowEpoch: Date.now() / 1000 }) : isWinningDigitForContract(current.contractType, digit, current.barrier);
                        const previousDigitWins = previousDigit !== null && isWinningDigitForContract(current.contractType, previousDigit, current.barrier);
                        const targetTouched = speedBotMode ? currentDigitWins : currentDigitWins && (previousDigit === null || !previousDigitWins);
                        const liveTickAge = Date.now() / 1000 - sample.epoch;
                        const analysis = hybridAIAnalysis.current;
                        // Entry follows the actual contract's green winning set. The background
                        // AI remains diagnostic; it must not veto a valid fresh green digit merely
                        // because its separate market-regime score is conservative.
                        // Preserve the original live-green entry path: background analytics are diagnostic only.
                        const freshLiveGreenDigit = liveTickAge >= -2 && liveTickAge <= 2;
                        if (targetTouched && currentDigitWins && freshLiveGreenDigit && !pendingProposal.current && pendingBuyId.current === 0 && !openTrade.current && portfolioClearRef.current && cooldownUntil.current <= Date.now()) {
                            // Trigger on the exact live tick that touches the user's selected digit.
                            // Deriv still requires a fresh proposal response before a safe BUY.
                            sniperReady.current = true;
                            if (speedBotMode) { speedTriggerEpoch.current = sample.epoch; setSpeedAiVisible(false); }
                            const message = speedBotMode ? 'SPEED BOT digit 9 trigger · requesting UNDER 8 one-tick proposal' : `Winning digit ${digit} touched by live cursor · requesting immediate Deriv proposal`;
                            setSniperStatus(message);
                            setSignal(message);
                            log(message);
                            requestProposalRef.current();
                        } else if (!pendingProposal.current && !openTrade.current && !currentDigitWins) {
                            const message = `Live cursor ${digit} landed on a BLACK / losing digit for ${current.contractType}; ignored. Waiting for a green winning digit.`;
                            setSniperStatus(message);
                            setSignal(message);
                        } else if (!pendingProposal.current && !openTrade.current) {
                            setSniperStatus(`Live cursor ${digit} is in the GREEN winning set · waiting for a fresh entry transition · ${current.duration} ${current.durationUnit === 't' ? 'ticks' : current.durationUnit}`);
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
                const echo = data.echo_req || {};
                if (!speedBotMode && (
                    echo.contract_type !== 'DIGITOVER' ||
                    String(echo.barrier) !== '3' ||
                    Number(echo.duration) !== 2 ||
                    echo.duration_unit !== 't' ||
                    echo.underlying_symbol !== current.symbol
                )) {
                    if (data.subscription?.id) send({ forget: Number(data.subscription.id) });
                    proposalSubscriptionId.current = null;
                    sniperReady.current = false;
                    setSignal('Strict contract guard rejected the quote. Required: DIGITOVER, barrier 3, selected index, 2 ticks.');
                    return;
                }
                const proposal = { ...data.proposal, contract_type: echo.contract_type || current.contractType, underlying_symbol: echo.underlying_symbol || current.symbol, barrier: echo.barrier ?? current.barrier, duration: echo.duration ?? Number(current.duration), duration_unit: echo.duration_unit || current.durationUnit };
                const integrityCheck = integrityGuard.current.validateProposal(proposal, { symbol: current.symbol, contractType: current.contractType, ...(current.barrier !== undefined && current.barrier !== '' ? { barrier: current.barrier } : {}), duration: Number(current.duration), durationUnit: current.durationUnit });
                if (!integrityCheck.valid) { if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current }); proposalSubscriptionId.current = null; setSignal('Trade Integrity discarded this proposal: ' + integrityCheck.reason); return; }
                const validation = validateSmartTraderProposal(proposal, current);
                const latestLiveSample = samples.current[samples.current.length - 1];
                if (!speedBotMode) {
                    const timingDecision = sniperTiming.current.validateProposal({
                        symbol: current.symbol,
                        latestDigit: latestLiveSample?.digit ?? null,
                        latestEpoch: latestLiveSample?.epoch ?? null,
                        requestedAt: sniperProposalRequestedAt.current,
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
                    const cursorStillGreen = Boolean(latestLiveSample && (speedBotMode
                        ? latestLiveSample.digit === 9 && latestLiveSample.epoch === speedTriggerEpoch.current
                        : isWinningDigitForContract(current.contractType, latestLiveSample.digit, current.barrier)));
                    if (!speedBotMode) {
                        const finalSniperCheck = evaluateHybridAIBackground(samples.current, {
                            connected: true,
                            portfolioReady: portfolioClearRef.current,
                            liveTick: true,
                            selectedDigit: cursorStillGreen && latestLiveSample ? latestLiveSample.digit : null,
                        });
                        hybridAIAnalysis.current = finalSniperCheck;
                    }
                    const finalTickAge = latestLiveSample ? Date.now() / 1000 - latestLiveSample.epoch : Infinity;
                    const finalGreenStillFresh = Boolean(latestLiveSample && finalTickAge >= -2 && finalTickAge <= 2);
                    if (!cursorStillGreen || !finalGreenStillFresh) {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        sniperReady.current = false;
                        setSignal(cursorStillGreen
                            ? 'Live green digit or clean tick history expired before purchase. Proposal discarded; waiting for the next green entry.'
                            : 'Cursor moved to a BLACK / losing digit before purchase. Proposal discarded; no trade submitted.');
                        setSniperStatus(cursorStillGreen
                            ? 'Green entry expired · waiting for a fresh live winning digit.'
                            : 'Black digit ignored · waiting for the cursor to enter the green winning range again.');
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
                if (!speedBotMode) {
                    const edgeSamples: SmartTraderTick[] = volatilityScanner.current.getSamples(current.symbol)
                        .filter(item => Number.isFinite(Number(item.quote)))
                        .map(item => ({ quote: Number(item.quote), digit: item.digit, epoch: item.epoch }));
                    const edge = analyzeSmartTrader(edgeSamples, current, Number(proposal.payout));
                    if (edge.decision !== 'TRADE') {
                        if (proposalSubscriptionId.current) send({ forget: proposalSubscriptionId.current });
                        proposalSubscriptionId.current = null;
                        sniperReady.current = false;
                        setSignal('Probability / payout filter: ' + edge.reason + ' No purchase sent.');
                        return;
                    }
                }
                setSignal('Live Over 3 proposal accepted · sending purchase');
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
                setSignal('Submitting through mandatory Python risk gate · no browser BUY fallback');
                setScannerStatus('Entry validated · submitting approved order to Python risk gate');
                log('Python risk-gated execution requested. Direct browser BUY is disabled.');
                try {
                    const response = await fetch('/api/smart-trader/python-execute/' + executionAccountType, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
                        body: JSON.stringify({
                            account_id: selectedAccount.account_id,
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
                recordTradingEvent('buy_confirmed', `diamond-buy-${data.buy.contract_id}`, { market: marketRef.current, contract_type: latestOptions.current?.contractType || 'UNKNOWN', stake: boughtStake, buy_price: boughtStake, payout: Number(data.buy.payout || 0), account_type: accountRef.current?.account_type || 'unknown', purchase_time: boughtAt });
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
            running.current = false;
            if (scanStatusTimer.current !== null) window.clearInterval(scanStatusTimer.current);
            scanStatusTimer.current = null;
            sniperTiming.current.clear();
            if (reconnectTimer.current !== null) window.clearTimeout(reconnectTimer.current);
            if (portfolioPollTimer.current !== null) window.clearInterval(portfolioPollTimer.current);
            portfolioPollTimer.current = null;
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
            duration: 2,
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
        if (entryCountdownTimer.current !== null) window.clearInterval(entryCountdownTimer.current);
        entryCountdownTimer.current = null;
        entryCountdownSymbol.current = null;
        entryCountdownDigit.current = null;
        setEntryCountdown(null);
        sniperReady.current = false;
        hybridAIAnalysis.current = null;
        previousLiveDigit.current = null;
        speedTriggerEpoch.current = null;
        running.current = true;
        setIsRunning(true);
        setEntryCountdown(null);
        setScannerCandidate(null);
        setScannerFeedCount(0);
        setScannerAnalysedCount(0);
        setScannerContractCount(0);
        setScannerMarkets([]);
        setScannerDigitAnalysis(null);
        setScannerAnalysisMarket('');
        setScannerBlocker('Waiting for live Deriv market data.');
        setScannerStatus(speedBotMode ? 'Speed AI active' : 'Starting live 13-index feeds and digit processors…');
        if (speedBotMode) {
            setSpeedAiVisible(true);
            setSpeedExecutionStatus('AI active · waiting for a fresh digit 9 tick…');
        } else {
            scanStartedAt.current = Date.now();
            if (scanStatusTimer.current !== null) window.clearInterval(scanStatusTimer.current);
            scanStatusTimer.current = window.setInterval(() => {
                if (!running.current || pendingProposal.current || pendingBuyId.current > 0 || openTrade.current) return;
                if (Date.now() - scanStartedAt.current < 45000) return;
                scanStartedAt.current = Date.now();
                const snapshot = volatilityScanner.current.snapshot();
                const contractMarkets = snapshot.filter(item => item.contractSupported).length;
                const liveMarkets = snapshot.filter(item => item.connection === 'SUBSCRIBED').length;
                if (!contractMarkets) {
                    setSignal('No volatility index has verified the required two-tick Digit Over contract yet. No trade was sent.');
                    setSniperStatus('Market verification blocked · checking Deriv availability');
                } else if (!liveMarkets) {
                    setSignal(contractMarkets + ' markets passed contract checks, but no live tick stream is active yet. No trade was sent.');
                    setSniperStatus('Waiting for verified live tick streams');
                } else {
                    setSignal('No qualified Over 3 setup in the last 45 seconds. ' + liveMarkets + ' verified live markets are still scanning; no trade was forced.');
                    setSniperStatus('Live scan active · ' + liveMarkets + ' markets · waiting for a fresh Over 3 setup');
                }
            }, 5000);
            volatilityScanner.current.start(send);
            if (!volatilityScanner.current.isActive) {
                running.current = false;
                if (scanStatusTimer.current !== null) window.clearInterval(scanStatusTimer.current);
                scanStatusTimer.current = null;
                setIsRunning(false);
                setError('Could not start the 13-index live scanner. No trade was submitted.');
                return;
            }
        }
        setSignal(speedBotMode ? 'Live digit 9 trigger armed · waiting for a fresh tick' : 'Scanning 13 verified volatility indices for a qualified Over 3 setup.');
        setSniperStatus(speedBotMode ? 'Digit 9 trigger armed · event-driven execution' : 'Over 3 scanner active · two-tick validation · live Deriv feed');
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
                    <label>{speedBotMode ? 'MAXIMUM SEQUENTIAL STRIKES' : 'MAXIMUM TRADES PER SESSION'}<input type='number' min='1' max='100' step='1' disabled={speedBotMode && isRunning} value={maxTrades} onChange={e => setMaxTrades(e.target.value)} /></label>
                </div>
            </div>
            <div className='diamond-dashboard__run-controls'>
                <div className='smart-trader__actions'>
                        <button className='smart-trader__start-btn' onClick={start} disabled={isRunning || !connected}>{speedBotMode ? '▶ START AI' : '▶ START'}</button>
                        <button className='smart-trader__stop-btn' onClick={stopButton} disabled={!isRunning}>■ STOP</button>
                    </div>
            </div>
            {!speedBotMode && isRunning && <section className='smart-trader__ai-scanner' role='status' aria-live='polite'>
                <div className='smart-trader__ai-scanner-visual' aria-hidden='true'>
                    <div className='smart-trader__ai-scanner-orbit smart-trader__ai-scanner-orbit--clockwise'><i /></div>
                    <div className='smart-trader__ai-scanner-orbit smart-trader__ai-scanner-orbit--anticlockwise'><i /></div>
                    <div className='smart-trader__ai-scanner-core'>➤</div>
                </div>
                <div className='smart-trader__ai-scanner-copy'>
                    <strong>SEVEN 7 · AI MARKET SCANNER</strong>
                    <span>{scannerStatus}</span>
                    <small>1. Live Deriv feeds {scannerFeedCount}/13 → 2. Digit recognition and processing {scannerAnalysedCount}/13 → 3. Over 3 contract verification {scannerContractCount}/13</small>
                    <small>Digit processor {scannerAnalysisMarket || 'waiting'}: {scannerDigitAnalysis ? `${scannerDigitAnalysis.processedSamples} valid ticks · ${scannerDigitAnalysis.discardedSamples} discarded · ${(scannerDigitAnalysis.digitRecognition.integrity * 100).toFixed(1)}% integrity` : 'waiting for verified live/history ticks'}</small>
                    {scannerDigitAnalysis && <small>Repetition analysis: latest run {scannerDigitAnalysis.repetitionPatterns.latestRun} · longest run {scannerDigitAnalysis.repetitionPatterns.longestRun} · repeated pairs {scannerDigitAnalysis.repetitionPatterns.repeatedPairs} · repeated triples {scannerDigitAnalysis.repetitionPatterns.repeatedTriples}</small>}
                    {scannerDigitAnalysis && <small>Digit picker (observed history only): {scannerDigitAnalysis.digitPickerRanking.slice(0, 3).map(item => `${item.digit} (${(item.observedRate * 100).toFixed(1)}%)`).join(' · ')} · walk-forward hit rate {scannerDigitAnalysis.targetSelection.walkForward.hitRate === null ? 'warming up' : `${(scannerDigitAnalysis.targetSelection.walkForward.hitRate * 100).toFixed(1)}%`}</small>}
                    <small>Current execution blocker: {scannerBlocker}</small>
                    {scannerDigitAnalysis && <small>4. AI evidence review: {scannerDigitAnalysis.processedSamples >= 100 ? 'historical frequency and walk-forward evidence available · not a guaranteed next-digit prediction' : 'warming up from real observations'} → 5. execution eligibility: waits for a fresh Over 3 / 2-tick opportunity and independent Deriv/Python checks</small>}
                    {scannerCandidate && <small>Candidate: {scannerCandidate.symbol} · current qualifying digit {scannerCandidate.digit} · score {scannerCandidate.score}</small>}
                    <div className='smart-trader__digit-stream' aria-label='Latest live digits from Deriv volatility indices'>
                        {scannerMarkets.map(item => <div className={'smart-trader__digit-stream-item' + (item.connection === 'SUBSCRIBED' ? ' is-live' : '') + (item.selected ? ' is-selected' : '')} key={item.symbol}>
                            <b>{item.symbol}</b><strong>{item.lastDigit ?? '—'}</strong><small>{item.connection === 'SUBSCRIBED' ? `${item.sampleCount} ticks` : item.connection.toLowerCase()}</small>
                        </div>)}
                    </div>
                    {entryCountdown !== null && <b className='smart-trader__ai-countdown'>RECHECKING ENTRY · {entryCountdown}s</b>}
                </div>
            </section>}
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
            {!speedBotMode && <section className='diamond-dashboard__profit-box' aria-live='polite'>
                <div><small>SESSION PROFIT</small><h2>YOUR PROFIT</h2></div>
                <strong className={profit >= 0 ? 'positive' : 'negative'}>{profit >= 0 ? '+' : '-'}{Math.abs(profit).toFixed(2)} {currency}</strong>
                <p>Updated from settled Deriv contracts in this session.</p>
            </section>}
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
