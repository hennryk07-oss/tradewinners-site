import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import { sharedMarketFeed } from '@/trading/shared-market-feed-client';
import type { NewStrategyId } from '@/flash-bot/intelligence/strategy-engine-core';
import { DigitComboBotSession } from '@/flash-bot/intelligence/digit-combination-bot-session';
import type { DigitComboStrategyId } from '@/flash-bot/intelligence/digit-combination-engine';
import { SmartChart, type TGranularity } from '@deriv-com/smartcharts-champion';
import { useDevice } from '@deriv-com/ui';
import { useSmartChartAdaptor } from '@/hooks/useSmartChartAdaptor';
import '@deriv-com/smartcharts-champion/dist/smartcharts.css';
type TerminalStrategyId = 'rise-fall' | DigitComboStrategyId | 'sniper-direct' | 'diffx' | 'apex' | 'lite' | 'money-loader';
type DerivCandle = { epoch: number; open: number; high: number; low: number; close: number };
import './strategy-terminal.scss';
import './bot-result-fade.scss';
import './money-loader.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';

const legacyEngines: Record<'rise-fall', { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }> = {
    'rise-fall': { number: '05', name: 'Quantum AI · Volatility Bot', subtitle: 'Live volatility intelligence', contracts: 'CALL · PUT', duration: '5 ticks', detail: 'Uses authenticated Deriv live candles and a rolling five-tick direction signal. RSI, MACD and Balance of Power are shown as supporting context, not as a promise of prediction.' },
};

const digitComboEngines: Record<DigitComboStrategyId, { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }> = {
    'over2-under7': { number: '02', name: 'MONEY LOADER · EVEN / ODD AUTO-SWITCHER', subtitle: 'Live last-digit parity · automatic loss-side switch', contracts: 'DIGITEVEN ↔ DIGITODD', duration: '1 tick', detail: 'Uses genuine Deriv ticks and one-tick parity contracts. The selected side follows the live final digit; after a confirmed loss, the next entry switches to the opposite parity. No token field is required; account access uses secure Deriv authorization.' },
    'over5-under5': { number: '03', name: 'Over 5 / Under 5 Automated Pro', subtitle: 'Balanced digit barrier strategy', contracts: 'DIGITOVER 5 · DIGITUNDER 5', duration: '1 tick', detail: 'Evaluates Over 5 and Under 5 independently; equality with barrier 5 is not a win for either contract.' },
    'over3-under8': { number: '04', name: 'Over 3 / Under 8 Automated Scalper', subtitle: 'One-tick digit strategy', contracts: 'DIGITOVER 3 · DIGITUNDER 8', duration: '1 tick', detail: 'Requires Deriv contract availability, fresh quotes and conservative holdout evidence before a demo entry.' },
    'even-under7': { number: '06', name: 'Even / Under 7 AI Bot', subtitle: 'Parity and digit strategy', contracts: 'DIGITEVEN · DIGITUNDER 7', duration: '1 tick', detail: 'Compares parity and digit-under legs separately and selects only a leg that clears the proposal break-even gate.' },
    'odd-over1': { number: '07', name: 'Odd / Over 1 AI Bot', subtitle: 'Parity and digit strategy', contracts: 'DIGITODD · DIGITOVER 1', duration: '1 tick', detail: 'Compares parity and digit-over legs separately and requires a fresh, contract-matched streamed proposal.' },
};
const engines: Record<TerminalStrategyId, { number: string; name: string; subtitle: string; contracts: string; duration: string; detail: string }> = {
    ...digitComboEngines,
    ...legacyEngines,
    'sniper-direct': { number: '08', name: 'SEVEN 7 Sniper', subtitle: 'Direct live-tick trigger · digits 3–6', contracts: 'OVER 2 + UNDER 7', duration: '1 tick', detail: 'Uses the selected live market only. A real tick ending in 3, 4, 5 or 6 triggers fresh one-tick Over 2 and Under 7 quotes, then submits both buys concurrently from one split total stake.' },
    diffx: { number: '09', name: 'Diffx Bot', subtitle: 'Repeated live digit trigger', contracts: 'DIGITDIFF · BARRIER 3', duration: '1 tick', detail: 'Waits for two consecutive identical live final digits, then validates a fresh Deriv DIGITDIFF barrier 3 proposal before one real purchase.' },
    apex: { number: '10', name: 'Apex Bot', subtitle: 'Specific live digit trigger · 5', contracts: 'DIGITOVER · BARRIER 3', duration: '1 tick', detail: 'Digit 5 triggers a fresh one-tick Over 3 quote. Recovery is capped, the stake cannot exceed balance / 25, and the bot stops at its 40% starting-balance floor.' },
    lite: { number: '11', name: 'Lite Bot', subtitle: 'Live digit trigger · 8 or 9', contracts: 'DIGITUNDER · BARRIER 8', duration: '1 tick', detail: 'A live final digit 8 or 9 triggers a fresh Under 8 quote. Recovery is balance-capped and each session is limited to ten settled trades.' },
    'money-loader': { number: '12', name: 'Money Loader', subtitle: 'Live Deriv parity · one-tick auto execution', contracts: 'DIGITEVEN ↔ DIGITODD', duration: '1 tick', detail: 'Scans the configured volatility markets and executes only a fresh, validated Deriv one-tick parity proposal. A confirmed loss switches the next entry to the opposite parity.' },
};

function getQuantumMetrics(candles: DerivCandle[]) {
    const closes = candles.map(item => item.close).filter(Number.isFinite);
    const ema = (values: number[], period: number) => {
        const alpha = 2 / (period + 1);
        return values.reduce<number[]>((out, value, index) => {
            out.push(index === 0 ? value : alpha * value + (1 - alpha) * out[index - 1]);
            return out;
        }, []);
    };
    let rsi: number | null = null;
    if (closes.length >= 15) {
        let gains = 0, losses = 0;
        for (let i = closes.length - 14; i < closes.length; i++) {
            const change = closes[i] - closes[i - 1];
            if (change > 0) gains += change; else losses -= change;
        }
        rsi = losses === 0 ? (gains > 0 ? 100 : 50) : 100 - 100 / (1 + gains / losses);
    }
    let macd: number | null = null;
    if (closes.length >= 35) {
        const fast = ema(closes, 12), slow = ema(closes, 26);
        const line = fast.map((value, index) => value - slow[index]);
        const signal = ema(line, 9);
        macd = line[line.length - 1] - signal[signal.length - 1];
    }
    const recent = candles.slice(-14);
    const bop = recent.length ? recent.reduce((sum, candle) => {
        const range = candle.high - candle.low;
        return sum + (range > 0 ? (candle.close - candle.open) / range : 0);
    }, 0) / recent.length : null;
    let score = 0;
    if (rsi !== null) score += rsi < 30 ? 2 : rsi < 45 ? 1 : rsi > 70 ? -2 : rsi > 55 ? -1 : 0;
    if (macd !== null) score += macd > 0 ? 2 : macd < 0 ? -2 : 0;
    if (bop !== null) score += bop > 0.15 ? 2 : bop < -0.15 ? -2 : 0;
    return {
        price: candles.length ? candles[candles.length - 1].close : null,
        rsi, macd, bop, score,
        bias: score >= 2 ? 'CALL' : score <= -2 ? 'PUT' : 'WAIT',
        conviction: Math.round(Math.abs(score) / 6 * 100),
    };
}

type QuantumCandlePattern = {
    name: string;
    direction: 'CALL' | 'PUT';
    score: number;
    explanation: string;
    epoch: number;
};

function detectQuantumCandlestickPatterns(rows: DerivCandle[]): QuantumCandlePattern[] {
    const found: QuantumCandlePattern[] = [];
    const body = (candle: DerivCandle) => Math.abs(candle.close - candle.open);
    const bullish = (candle: DerivCandle) => candle.close > candle.open;
    for (let i = Math.max(2, rows.length - 12); i < rows.length; i += 1) {
        const current = rows[i], previous = rows[i - 1], previousTwo = rows[i - 2];
        const range = current.high - current.low;
        if (!Number.isFinite(range) || range <= 0) continue;
        const add = (name: string, direction: 'CALL' | 'PUT', score: number, explanation: string) =>
            found.push({ name, direction, score, explanation, epoch: current.epoch });
        if (bullish(current) && !bullish(previous) && current.close > previous.open &&
            current.open <= previous.close && body(current) > body(previous) * 1.1) {
            add('Bullish Engulfing', 'CALL', 80, 'A completed bullish candle engulfs the previous bearish candle.');
        }
        if (!bullish(current) && bullish(previous) && current.close < previous.open &&
            current.open >= previous.close && body(current) > body(previous) * 1.1) {
            add('Bearish Engulfing', 'PUT', 80, 'A completed bearish candle engulfs the previous bullish candle.');
        }
        const lowerWick = Math.min(current.open, current.close) - current.low;
        const upperWick = current.high - Math.max(current.open, current.close);
        if (lowerWick > body(current) * 2 && upperWick < body(current) * 0.8) {
            add('Hammer / Bull Pin', 'CALL', 70, 'A long lower wick shows downside rejection.');
        }
        if (upperWick > body(current) * 2 && lowerWick < body(current) * 0.8) {
            add('Shooting Star / Bear Pin', 'PUT', 70, 'A long upper wick shows upside rejection.');
        }
        if (!bullish(previousTwo) && !bullish(previous) && bullish(current) &&
            current.close > (previousTwo.open + previousTwo.close) / 2) {
            add('Morning Star', 'CALL', 88, 'A three-candle bullish reversal structure has completed.');
        }
        if (bullish(previousTwo) && !bullish(previous) && !bullish(current) &&
            current.close < (previousTwo.open + previousTwo.close) / 2) {
            add('Evening Star', 'PUT', 88, 'A three-candle bearish reversal structure has completed.');
        }
    }
    return found.sort((a, b) => b.epoch - a.epoch || b.score - a.score).slice(0, 8);
}

function QuantumDerivSmartChart({ symbol, granularity, connected }: { symbol: string; granularity: number; connected: boolean }) {
    const { adapterInitialized, chartData, getQuotes, subscribeQuotes, unsubscribeQuotes, error } = useSmartChartAdaptor();
    const { isMobile } = useDevice();
    if (!adapterInitialized || !chartData.activeSymbols.length) {
        return <div className="quantum-terminal__chart-loading" role="status">
            {!connected ? 'Connect Deriv to load the native live chart.' : error
                ? 'Native Deriv SmartChart is reconnecting. No locally drawn or simulated chart is shown.'
                : 'Connecting to the native Deriv SmartChart…'}
            {error && <small>{error.message}</small>}
        </div>;
    }
    return <div className="quantum-terminal__smart-chart">
        <SmartChart
            id={'seven7-quantum-' + symbol}
            key={symbol + '-' + granularity}
            symbol={symbol}
            granularity={granularity as TGranularity}
            chartType="candles"
            isLive
            isMobile={isMobile}
            enabledNavigationWidget={!isMobile}
            enabledChartFooter={false}
            showLastDigitStats={false}
            getQuotes={getQuotes}
            subscribeQuotes={subscribeQuotes}
            unsubscribeQuotes={unsubscribeQuotes}
            chartData={{ activeSymbols: chartData.activeSymbols, tradingTimes: chartData.tradingTimes }}
            settings={{ countdown: true, language: 'en', position: 'bottom', theme: 'dark' }}
            isConnectionOpened={adapterInitialized}
            leftMargin={76}
            drawingToolFloatingMenuPosition={isMobile ? { x: 90, y: 90 } : { x: 180, y: 180 }}
        />
    </div>;
}


const initialSnapshot: StrategyBotSnapshot = {
    active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD',
    phase: 'OFFLINE', sampleCount: 0, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
    completedTrades: 0, wins: 0, losses: 0, consecutiveLosses: 0, dailyNet: 0, lastReason: 'Connect a Deriv account to begin.', history: [],
};

export default function StrategyTerminal() {
    const { strategyId: routeStrategyId } = useParams();
    const [searchParams] = useSearchParams();
    const pathBotId = (window.location.pathname.endsWith('/quantum-ai') || window.location.pathname.endsWith('/deriv-pattern-trader')) ? 'rise-fall' : window.location.pathname.endsWith('/diffx-bot') ? 'diffx' : window.location.pathname.endsWith('/apex-bot') ? 'apex' : window.location.pathname.endsWith('/lite-bot') ? 'lite' : window.location.pathname.endsWith('/money-loader') ? 'money-loader' : undefined;
    const strategyId = routeStrategyId ?? (searchParams.get('bot') === 'hybrid' ? 'over2-under7' : pathBotId);
    const validId = strategyId && Object.prototype.hasOwnProperty.call(engines, strategyId)
        ? strategyId as TerminalStrategyId : null;
    const engine = validId ? engines[validId] : null;
    const socketRef = useRef<WebSocket | null>(null);
    const sessionRef = useRef<StrategyBotSession | null>(null);
    const digitComboSessionRef = useRef<DigitComboBotSession | null>(null);
    const restoringRef = useRef(false);
    const reconnectAttemptRef = useRef(0);
    const reconnectTimerRef = useRef<number | null>(null);
    const heartbeatRef = useRef<number | null>(null);
    const hybridRunRequestedRef = useRef(false);
    const hybridRunConfigRef = useRef<{ stake: number; currency: string; maxDailyLoss?: number; maxDailyProfit?: number; martingale?: boolean } | null>(null);
    const restoreSessionRef = useRef<(() => Promise<void>) | null>(null);
    const [snapshot, setSnapshot] = useState<StrategyBotSnapshot>(initialSnapshot);
    const [tradeOutcome, setTradeOutcome] = useState<{ kind: 'win' | 'loss' | 'flat'; pnl: number; contractId: string } | null>(null);
    const winAudioRef = useRef<HTMLAudioElement | null>(null);
    const lossAudioRef = useRef<HTMLAudioElement | null>(null);
    const lastOutcomeContractRef = useRef('');
    const outcomeTimerRef = useRef<number | null>(null);
    const [account, setAccount] = useState<DerivAccount | null>(null);
    const [accountMode, setAccountMode] = useState<'demo' | 'real'>('demo');
    const [status, setStatus] = useState('OFFLINE');
    const [connecting, setConnecting] = useState(false);
    const [stake, setStake] = useState(validId === 'money-loader' ? '1' : '0.35');
    const [moneyLoaderActivity, setMoneyLoaderActivity] = useState<Array<{ id: number; text: string; kind: 'info' | 'trade' | 'win' | 'loss' }>>([]);
    const moneyLoaderLogRef = useRef<HTMLDivElement | null>(null);
    const moneyLoaderActivityIdRef = useRef(0);
    const lastMoneyLoaderPhaseRef = useRef('');
    const lastMoneyLoaderResultRef = useRef('');
    const [martingaleEnabled, setMartingaleEnabled] = useState(false);
    const [maxDailyLoss, setMaxDailyLoss] = useState('5.00');
    const [maxLosses, setMaxLosses] = useState('3');
    const [maxDailyProfit, setMaxDailyProfit] = useState('');
    const [selectedMarket, setSelectedMarket] = useState('1HZ100V');
    const [chartMarket, setChartMarket] = useState('1HZ100V');
    const [chartGranularity, setChartGranularity] = useState(60);
    const [durationTicks, setDurationTicks] = useState('5');
    const [directionMode, setDirectionMode] = useState<'AUTO' | 'CALL' | 'PUT'>('AUTO');
    const [candles, setCandles] = useState<DerivCandle[]>([]);
    const chartRequestIdRef = useRef<number | null>(null);
    const chartSubscriptionIdRef = useRef<string | null>(null);
    const chartRequestSequenceRef = useRef(610000);
    const chartMarketRef = useRef(chartMarket);
    const chartGranularityRef = useRef(chartGranularity);
    chartMarketRef.current = chartMarket;
    chartGranularityRef.current = chartGranularity;

    // Quantum AI is a long, mobile-first workspace. Some platform shells use a
    // fixed-height/overflow-hidden wrapper; temporarily make its ancestor chain
    // vertically scrollable while this bot is mounted, then restore prior styles.
    useEffect(() => {
        if (validId !== 'rise-fall') return;
        const terminal = document.querySelector<HTMLElement>('.quantum-terminal');
        if (!terminal) return;
        const ancestors: HTMLElement[] = [];
        let current: HTMLElement | null = terminal;
        while (current) {
            ancestors.push(current);
            if (current === document.documentElement) break;
            current = current.parentElement;
        }
        const previousOverscroll = document.documentElement.style.getPropertyValue('overscroll-behavior-y');
        const previousOverscrollPriority = document.documentElement.style.getPropertyPriority('overscroll-behavior-y');
        const previous = ancestors.map(element => ({
            element,
            overflowY: element.style.getPropertyValue('overflow-y'),
            overflowYPriority: element.style.getPropertyPriority('overflow-y'),
            overflowX: element.style.getPropertyValue('overflow-x'),
            overflowXPriority: element.style.getPropertyPriority('overflow-x'),
            height: element.style.getPropertyValue('height'),
            heightPriority: element.style.getPropertyPriority('height'),
            maxHeight: element.style.getPropertyValue('max-height'),
            maxHeightPriority: element.style.getPropertyPriority('max-height'),
        }));
        ancestors.forEach(element => {
            element.style.setProperty('overflow-y', 'auto', 'important');
            element.style.setProperty('max-height', 'none', 'important');
            element.style.setProperty('height', 'auto', 'important');
        });
        terminal.style.setProperty('overflow-x', 'hidden', 'important');
        document.documentElement.style.setProperty('overscroll-behavior-y', 'auto');
        return () => {
            previous.forEach(saved => {
                const restore = (property: string, value: string, priority: string) => {
                    if (value) saved.element.style.setProperty(property, value, priority);
                    else saved.element.style.removeProperty(property);
                };
                restore('overflow-y', saved.overflowY, saved.overflowYPriority);
                restore('overflow-x', saved.overflowX, saved.overflowXPriority);
                restore('height', saved.height, saved.heightPriority);
                restore('max-height', saved.maxHeight, saved.maxHeightPriority);
            });
            if (previousOverscroll) document.documentElement.style.setProperty('overscroll-behavior-y', previousOverscroll, previousOverscrollPriority);
            else document.documentElement.style.removeProperty('overscroll-behavior-y');
        };
    }, [validId]);

    const connectAccount = useCallback(async (selected: DerivAccount, accessToken: string, market = selectedMarket) => {
        if (!validId) return;
        setAccount(null);
        sessionRef.current?.stop('Replacing the selected Deriv account connection.');
        digitComboSessionRef.current?.stop('Replacing the selected Deriv account connection.');
        sessionRef.current = null;
        digitComboSessionRef.current = null;
        const previousSocket = socketRef.current;
        socketRef.current = null;
        if (heartbeatRef.current !== null) window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
        previousSocket?.close();
        if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
        setConnecting(true);
        setStatus(`GENERATING SECURE ${selected.account_type.toUpperCase()} LINK`);
        try {
            const url = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, selected.account_id);
            const ws = new WebSocket(url);
            socketRef.current = ws;
            ws.onopen = () => {
                if (socketRef.current !== ws) return;
                if (validId === 'sniper-direct') {
                    const session = new StrategyBotSession('over2', ws, setSnapshot, selected.account_id, selected.account_type, 'BOTH', false, {
                        marketSymbols: [market],
                        loadHistory: false,
                        riskNamespace: 'sniper-direct',
                        sharedFeed: sharedMarketFeed,
                    });
                    sessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                } else if (String(validId) === 'money-loader') {
                    const moneyLoaderMarkets = ['R_10', 'R_25', 'R_50', 'R_75', 'R_100', '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V'];
                    const session = new StrategyBotSession('parity', ws, setSnapshot, selected.account_id, selected.account_type, 'BOTH', false, {
                        marketSymbols: moneyLoaderMarkets,
                        autoSelectMarket: true,
                        moneyLoaderParity: true,
                        riskNamespace: 'hybrid-even-odd',
                        sharedFeed: null,
                    });
                    sessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                } else if (String(validId) === 'over2-under7') {
                    // Hybrid AI now uses the independent parity execution session.
                    // Its namespace isolates risk history from Diamond and all other bots.
                    const session = new StrategyBotSession('parity', ws, setSnapshot, selected.account_id, selected.account_type, 'BOTH', false, {
                        riskNamespace: 'hybrid-even-odd',
                        // Use the authenticated Deriv WebSocket for all 13 tick subscriptions.
                        // This avoids creating thirteen extra market-feed sockets for Hybrid.
                        sharedFeed: null,
                    });
                    sessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                } else if (Object.prototype.hasOwnProperty.call(digitComboEngines, validId)) {
                    const session = new DigitComboBotSession(validId as DigitComboStrategyId, ws, setSnapshot, selected.account_id, true, selected.account_type, { sharedFeed: sharedMarketFeed });
                    digitComboSessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                } else {
                    const isolatedDigitBot = validId === 'diffx' || validId === 'apex' || validId === 'lite';
                    const session = new StrategyBotSession(validId as NewStrategyId, ws, setSnapshot, selected.account_id, selected.account_type, 'BOTH', false, {
                        riskNamespace: isolatedDigitBot ? 'seven7-' + validId : undefined,
                        sharedFeed: isolatedDigitBot ? null : sharedMarketFeed,
                    });
                    if (String(validId) === 'rise-fall') session.selectMarket(selectedMarket);
                    sessionRef.current = session;
                    session.setConnected(true);
                    session.requestAccountSync();
                }
                reconnectAttemptRef.current = 0;
                if (heartbeatRef.current !== null) window.clearInterval(heartbeatRef.current);
                heartbeatRef.current = window.setInterval(() => {
                    if (socketRef.current === ws && ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ ping: 1 }));
                    }
                }, 20000);
                setAccount(selected);
                setStatus(`CONNECTED · ${selected.account_type.toUpperCase()}`);
                setConnecting(false);
            };
            ws.onmessage = event => {
                if (socketRef.current !== ws) return;
                try {
                    const message = JSON.parse(String(event.data));
                    if (Number(message.req_id) === chartRequestIdRef.current && Array.isArray(message.candles)) {
                        const parsed = message.candles.map((item: any) => ({
                            epoch: Number(item.epoch), open: Number(item.open), high: Number(item.high),
                            low: Number(item.low), close: Number(item.close),
                        })).filter((item: DerivCandle) => [item.epoch, item.open, item.high, item.low, item.close].every(Number.isFinite));
                        setCandles(parsed.slice(-80));
                        if (message.subscription?.id) chartSubscriptionIdRef.current = String(message.subscription.id);
                    }
                    if (message.msg_type === 'ohlc' && message.ohlc) {
                        const item = message.ohlc;
                        if (!item.symbol || String(item.symbol) === chartMarketRef.current) {
                            const next: DerivCandle = { epoch: Number(item.open_time ?? item.epoch), open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close) };
                            if ([next.epoch, next.open, next.high, next.low, next.close].every(Number.isFinite)) {
                                setCandles(previous => {
                                    const index = previous.findIndex(candle => candle.epoch === next.epoch);
                                    const updated = index >= 0 ? previous.map((candle, i) => i === index ? next : candle) : [...previous, next];
                                    return updated.sort((a, b) => a.epoch - b.epoch).slice(-80);
                                });
                            }
                            if (message.subscription?.id) chartSubscriptionIdRef.current = String(message.subscription.id);
                        }
                    }
                    sessionRef.current?.handleMessage(message);
                    digitComboSessionRef.current?.handleMessage(message);
                    // Resume only after the replacement socket has delivered fresh
                    // account data and the session has reconciled the open-contract portfolio.
                    if ((String(validId) === 'over2-under7' || String(validId) === 'money-loader') && hybridRunRequestedRef.current &&
                        hybridRunConfigRef.current && (message.msg_type === 'balance' || message.msg_type === 'portfolio')) {
                        const reconciled = sessionRef.current?.getSnapshot();
                        if (reconciled?.connected && reconciled.portfolioReady && reconciled.balance !== null) {
                            const resumed = sessionRef.current?.start(selected.account_type, hybridRunConfigRef.current);
                            if (resumed?.started) {
                                hybridRunRequestedRef.current = false;
                                setStatus('RUNNING · ' + selected.account_type.toUpperCase());
                            } else if (resumed && !resumed.reason.toLowerCase().includes('waiting for a fresh deriv portfolio')) {
                                hybridRunRequestedRef.current = false;
                            }
                        }
                    }
                } catch { /* Ignore malformed socket frames. */ }
            };
            ws.onerror = () => {
                if (socketRef.current !== ws) return;
                sessionRef.current?.setConnected(false);
                digitComboSessionRef.current?.setConnected(false);
                setStatus('CONNECTION ERROR');
                setConnecting(false);
            };
            ws.onclose = () => {
                if (socketRef.current !== ws) return;
                sessionRef.current?.setConnected(false);
                digitComboSessionRef.current?.setConnected(false);
                setConnecting(false);
                if ((validId === 'sniper-direct' || String(validId) === 'over2-under7' || String(validId) === 'money-loader' || validId === 'diffx' || validId === 'apex' || validId === 'lite') && reconnectAttemptRef.current < 12) {
                    reconnectAttemptRef.current += 1;
                    const delay = Math.min(1000 * (2 ** (reconnectAttemptRef.current - 1)), 30000);
                    if (heartbeatRef.current !== null) window.clearInterval(heartbeatRef.current);
                    heartbeatRef.current = null;
                    setStatus('CONNECTION LOST · RECONNECTING');
                    reconnectTimerRef.current = window.setTimeout(() => {
                        reconnectTimerRef.current = null;
                        void restoreSessionRef.current?.().catch(() => setStatus('RECONNECT FAILED · PRESS RECONNECT'));
                    }, delay);
                } else {
                    setStatus('DISCONNECTED · PRESS RECONNECT');
                }
            };
        } catch (error) {
            setConnecting(false);
            setStatus('CONNECTION FAILED');
            setSnapshot(old => ({ ...old, lastReason: error instanceof Error ? error.message : `Could not create the Deriv ${selected.account_type} connection.` }));
        }
    }, [selectedMarket, validId]);

    const restoreSession = useCallback(async () => {
        if (restoringRef.current || !validId) return;
        restoringRef.current = true;
        try {
            let auth = getAuthInfo();
            if (!auth?.access_token) {
                setStatus(`AUTHORIZE DERIV ${accountMode.toUpperCase()} ACCOUNT`);
                return;
            }
            if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30_000) {
                if (!auth.refresh_token) throw new Error('Deriv access token expired. Please reconnect your account.');
                auth = await refreshAccessToken(auth.refresh_token, APP_ID);
            }
            let accounts = DerivWSAccountsService.getStoredAccounts() || [];
            try { accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token); } catch { /* Fall back to the cached authorized account list. */ }
            const selected = accounts.find(item => item.account_type === accountMode && item.account_id === localStorage.getItem('active_loginid'))
                || accounts.find(item => item.account_type === accountMode);
            if (!selected) {
                setStatus(`NO ${accountMode.toUpperCase()} ACCOUNT FOUND`);
                setSnapshot(old => ({ ...old, lastReason: `Deriv did not return an authorized ${accountMode} account. Authorize Deriv with trade permission and choose an account of this type.` }));
                return;
            }
            await connectAccount(selected, auth.access_token);
        } finally {
            restoringRef.current = false;
        }
    }, [accountMode, connectAccount, validId]);

    useEffect(() => {
        restoreSessionRef.current = restoreSession;
        void restoreSession();
        window.addEventListener('seven7-deriv-authorized', restoreSession);
        return () => {
            window.removeEventListener('seven7-deriv-authorized', restoreSession);
            if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
            sessionRef.current?.stop('Workspace closed. Any open contract will settle normally.');
            digitComboSessionRef.current?.stop('Workspace closed. Any open contract will settle normally.');
            if (heartbeatRef.current !== null) window.clearInterval(heartbeatRef.current);
            heartbeatRef.current = null;
            hybridRunRequestedRef.current = false;
            hybridRunConfigRef.current = null;
            const socket = socketRef.current;
            socketRef.current = null;
            socket?.close();
        };
    }, [restoreSession]);

    useEffect(() => {
        if (String(validId) === 'over2-under7' || String(validId) === 'money-loader' || validId === 'diffx' || validId === 'apex' || validId === 'lite') return;
        const ws = socketRef.current;
        if (!snapshot.connected || !ws || ws.readyState !== WebSocket.OPEN) return;
        if (chartSubscriptionIdRef.current) ws.send(JSON.stringify({ forget: chartSubscriptionIdRef.current }));
        chartSubscriptionIdRef.current = null;
        setCandles([]);
        const requestId = ++chartRequestSequenceRef.current;
        chartRequestIdRef.current = requestId;
        ws.send(JSON.stringify({
            ticks_history: chartMarket,
            count: 80,
            end: 'latest',
            style: 'candles',
            granularity: chartGranularity,
            subscribe: 1,
            req_id: requestId,
        }));
        return () => {
            const activeSocket = socketRef.current;
            if (chartSubscriptionIdRef.current && activeSocket?.readyState === WebSocket.OPEN) {
                activeSocket.send(JSON.stringify({ forget: chartSubscriptionIdRef.current }));
            }
            chartSubscriptionIdRef.current = null;
        };
    }, [snapshot.connected, chartMarket, chartGranularity, validId]);

    const changeAccountMode = (mode: 'demo' | 'real') => {
        if (mode === accountMode || snapshot.active || snapshot.openContractId || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT') return;
        setAccount(null);
        setSnapshot(initialSnapshot);
        setStatus(`SWITCHING TO ${mode.toUpperCase()} ACCOUNT`);
        setAccountMode(mode);
    };

    const authorizeAccount = async () => {
        const auth = getAuthInfo();
        if (auth?.access_token) { await restoreSession(); return; }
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

    const primeOutcomeAudio = () => {
        try {
            if (!winAudioRef.current) { winAudioRef.current = new Audio('/sounds/win.mp3'); winAudioRef.current.preload = 'auto'; winAudioRef.current.volume = 1; }
            if (!lossAudioRef.current) { lossAudioRef.current = new Audio('/sounds/loss.mp3'); lossAudioRef.current.preload = 'auto'; lossAudioRef.current.volume = 1; }
            for (const audio of [winAudioRef.current, lossAudioRef.current]) {
                if (!audio) continue;
                audio.muted = true;
                void audio.play().then(() => { audio.pause(); audio.currentTime = 0; audio.muted = false; }).catch(() => { audio.muted = false; });
            }
        } catch { /* Sound is optional and never affects trade execution. */ }
    };

    const playOutcomeSound = useCallback((kind: 'win' | 'loss') => {
        const audio = kind === 'win' ? winAudioRef.current : lossAudioRef.current;
        if (!audio) return;
        audio.volume = 1;
        audio.currentTime = 0;
        void audio.play().catch(() => { /* Browser audio restrictions never affect settlement. */ });
    }, []);

    useEffect(() => {
        if (String(validId) !== 'over2-under7' && String(validId) !== 'money-loader' && validId !== 'rise-fall') return;
        const latest = snapshot.history[0];
        if (!latest || latest.contractId === lastOutcomeContractRef.current) return;
        lastOutcomeContractRef.current = latest.contractId;
        const kind = latest.pnl > 0 ? 'win' : latest.pnl < 0 ? 'loss' : 'flat';
        setTradeOutcome({ kind, pnl: latest.pnl, contractId: latest.contractId });
        if (kind !== 'flat') playOutcomeSound(kind);
        if (outcomeTimerRef.current !== null) window.clearTimeout(outcomeTimerRef.current);
        outcomeTimerRef.current = window.setTimeout(() => setTradeOutcome(null), 3200);
    }, [snapshot.history, validId, playOutcomeSound]);

    useEffect(() => () => {
        if (outcomeTimerRef.current !== null) window.clearTimeout(outcomeTimerRef.current);
        winAudioRef.current?.pause();
        lossAudioRef.current?.pause();
    }, []);

    const appendMoneyLoaderActivity = useCallback((text: string, kind: 'info' | 'trade' | 'win' | 'loss' = 'info') => {
        setMoneyLoaderActivity(previous => [...previous, { id: ++moneyLoaderActivityIdRef.current, text, kind }].slice(-300));
    }, []);

    useEffect(() => {
        if (String(validId) !== 'money-loader') return;
        if (snapshot.connected) appendMoneyLoaderActivity('Connected to Deriv. Account authorized.', 'info');
    }, [snapshot.connected, validId, appendMoneyLoaderActivity]);

    useEffect(() => {
        if (String(validId) !== 'money-loader') return;
        if (snapshot.phase === 'BUYING' && lastMoneyLoaderPhaseRef.current !== 'BUYING') {
            const contract = snapshot.selectedContractType || 'PARITY';
            appendMoneyLoaderActivity(`Trade sent: ${contract} (${Number(stake).toFixed(2)} ${snapshot.currency})`, 'trade');
        }
        lastMoneyLoaderPhaseRef.current = snapshot.phase;
    }, [snapshot.phase, snapshot.selectedContractType, stake, validId, appendMoneyLoaderActivity]);

    useEffect(() => {
        if (String(validId) !== 'money-loader') return;
        const latest = snapshot.history[0];
        if (!latest || latest.contractId === lastMoneyLoaderResultRef.current) return;
        lastMoneyLoaderResultRef.current = latest.contractId;
        const won = latest.pnl > 0;
        const lost = latest.pnl < 0;
        const result = won ? 'WIN' : lost ? 'LOSS' : 'DRAW';
        const amount = `${latest.pnl > 0 ? '+' : ''}${latest.pnl.toFixed(2)} ${snapshot.currency}`;
        appendMoneyLoaderActivity(`Result: ${result} (${amount})`, won ? 'win' : lost ? 'loss' : 'info');
        // The shared settlement listener above plays the same win/loss sound used by the other bots.
    }, [snapshot.history, validId, appendMoneyLoaderActivity, playOutcomeSound]);

    useEffect(() => {
        const log = moneyLoaderLogRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, [moneyLoaderActivity]);

    const startBot = () => {
        if (String(validId) === 'money-loader') {
            appendMoneyLoaderActivity('Starting bot...', 'info');
            if (!account || account.account_type !== accountMode || !snapshot.connected) {
                appendMoneyLoaderActivity('Connecting to Deriv authorization...', 'info');
                void authorizeAccount();
                return;
            }
            if (!snapshot.portfolioReady || snapshot.balance === null) {
                appendMoneyLoaderActivity('Waiting for Deriv account portfolio confirmation...', 'info');
                sessionRef.current?.requestAccountSync();
                return;
            }
            appendMoneyLoaderActivity('Authorized. Beginning trades...', 'info');
        }
        if (!validId || !account || account.account_type !== accountMode || (!sessionRef.current && !digitComboSessionRef.current)) return;
        const amount = Number(stake);
        const config = {
            stake: amount,
            currency: snapshot.currency,
            maxDailyLoss: Number(maxDailyLoss),
            ...(String(validId) === 'over2-under7' ? { martingale: martingaleEnabled } : String(validId) === 'money-loader' ? { martingale: false } : { maxConsecutiveLosses: validId === 'apex' ? 3 : Number(maxLosses) }),
            ...(String(validId) === 'rise-fall' ? { durationTicks: Math.max(1, Math.min(10, Math.floor(Number(durationTicks) || 5))), martingale: martingaleEnabled, directionMode } : {}),
            ...(maxDailyProfit.trim() ? { maxDailyProfit: Number(maxDailyProfit) } : {}),
            ...(validId === 'sniper-direct' ? { flashMode: 'PAIRED' as const } : {}),
        };
        if (accountMode === 'real' && !window.confirm('REAL ACCOUNT WARNING: This bot can place live Deriv contracts using your real funds. Losses are possible. Start this bot on the selected real account?')) return;
        if (String(validId) === 'over2-under7' || String(validId) === 'money-loader' || validId === 'rise-fall') {
            // Prime the shared win/loss audio during a user gesture; audio never gates execution.
            primeOutcomeAudio();
            lastOutcomeContractRef.current = snapshot.history[0]?.contractId ?? '';
            setTradeOutcome(null);
            if (outcomeTimerRef.current !== null) { window.clearTimeout(outcomeTimerRef.current); outcomeTimerRef.current = null; }
        }
        const result = digitComboSessionRef.current?.start(accountMode, config) || sessionRef.current?.start(accountMode, config);
        if (String(validId) === 'over2-under7' || String(validId) === 'money-loader') {
            hybridRunRequestedRef.current = Boolean(result?.started);
            hybridRunConfigRef.current = result?.started ? config : null;
        }
        setStatus(result?.started ? `RUNNING · ${accountMode.toUpperCase()}` : 'START BLOCKED');
    };

    const startManualQuantumTrade = (direction: 'CALL' | 'PUT') => {
        if (validId !== 'rise-fall' || !account || account.account_type !== accountMode || !sessionRef.current ||
            !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active ||
            snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT') return;
        const amount = Number(stake);
        const config = {
            stake: amount,
            currency: snapshot.currency,
            maxDailyLoss: Number(maxDailyLoss),
            maxConsecutiveLosses: Number(maxLosses),
            durationTicks: Math.max(1, Math.min(10, Math.floor(Number(durationTicks) || 5))),
            martingale: martingaleEnabled,
            directionMode: direction,
            manualEntryOnly: true,
            ...(maxDailyProfit.trim() ? { maxDailyProfit: Number(maxDailyProfit) } : {}),
        };
        if (accountMode === 'real' && !window.confirm('REAL ACCOUNT WARNING: This manual ' + direction + ' purchase uses live funds. Losses are possible. Place one contract on the selected real account?')) return;
        primeOutcomeAudio();
        lastOutcomeContractRef.current = snapshot.history[0]?.contractId ?? '';
        setTradeOutcome(null);
        if (outcomeTimerRef.current !== null) { window.clearTimeout(outcomeTimerRef.current); outcomeTimerRef.current = null; }
        setDirectionMode(direction);
        const result = sessionRef.current.start(accountMode, config);
        setStatus(result.started ? 'MANUAL ' + direction + ' · WAITING FOR FRESH DERIV QUOTE' : 'MANUAL ENTRY BLOCKED');
        if (!result.started) setSnapshot(previous => ({ ...previous, lastReason: result.reason }));
    };

    const changeSniperMarket = (symbol: string) => {
        if (snapshot.active || snapshot.openContractId || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT') return;
        setSelectedMarket(symbol);
        if (account) setStatus('SWITCHING LIVE MARKET · RECONNECTING');
    };

    const stopBot = () => {
        const reason = String(validId) === 'over2-under7' || String(validId) === 'money-loader'
            ? 'Bot paused. Press START BOT to begin a fresh session. Any accepted buy or open contract will still be reconciled and settled.'
            : 'Emergency STOP pressed. New purchases are blocked; an accepted buy or open contract will still be reconciled and settled.';
        if (String(validId) === 'over2-under7' || String(validId) === 'money-loader') {
            hybridRunRequestedRef.current = false;
            hybridRunConfigRef.current = null;
        }
        sessionRef.current?.stop(reason);
        digitComboSessionRef.current?.stop(reason);
        setStatus(String(validId) === 'over2-under7' || String(validId) === 'money-loader' ? 'PAUSED' : 'STOPPED');
    };

    const marketLabels: Record<string, string> = {
        R_10: 'Volatility 10', R_25: 'Volatility 25', R_50: 'Volatility 50',
        R_75: 'Volatility 75', R_100: 'Volatility 100',
        '1HZ10V': 'Volatility 10 (1s)', '1HZ15V': 'Volatility 15 (1s)',
        '1HZ25V': 'Volatility 25 (1s)', '1HZ30V': 'Volatility 30 (1s)',
        '1HZ50V': 'Volatility 50 (1s)', '1HZ75V': 'Volatility 75 (1s)',
        '1HZ90V': 'Volatility 90 (1s)', '1HZ100V': 'Volatility 100 (1s)',
    };
    const isDigitExecutionBot = validId === 'diffx' || validId === 'apex' || validId === 'lite';
    const phaseLabel = (validId === 'sniper-direct' || String(validId) === 'over2-under7' || isDigitExecutionBot) && snapshot.phase === 'SCANNING'
        ? 'WAITING FOR QUALIFIED LIVE SIGNAL'
        : snapshot.phase.replace(/_/g, ' ');
    const visibleCandles = candles.slice(-80);
    const chartLow = visibleCandles.length ? Math.min(...visibleCandles.map(item => item.low)) : 0;
    const chartHigh = visibleCandles.length ? Math.max(...visibleCandles.map(item => item.high)) : 1;
    const chartRange = Math.max(chartHigh - chartLow, Math.abs(chartHigh) * 0.000001, 0.000001);
    const chartY = (price: number) => 220 - ((price - chartLow) / chartRange) * 190;
    const quantumMetrics = getQuantumMetrics(visibleCandles);
    const completedQuantumCandles = candles.filter(candle => candle.epoch + chartGranularity <= Math.floor(Date.now() / 1000));
    const quantumCandlestickPatterns = detectQuantumCandlestickPatterns(completedQuantumCandles);
    const latestQuantumPattern = quantumCandlestickPatterns[0] || null;
    const quantumExecutionSignal = ['CALL', 'PUT'].includes(String(snapshot.selectedContractType)) && ['REQUESTING_QUOTES', 'BUYING', 'OPEN_CONTRACT'].includes(snapshot.phase) ? snapshot.selectedContractType : 'WAIT';
    const hybridWins = snapshot.wins ?? snapshot.history.filter(item => item.pnl > 0).length;
    const hybridLosses = snapshot.losses ?? snapshot.history.filter(item => item.pnl < 0).length;
    const hybridTarget = Number(maxDailyProfit);
    const hasHybridTarget = maxDailyProfit.trim().length > 0 && Number.isFinite(hybridTarget) && hybridTarget > 0;
    const hybridTargetReached = hasHybridTarget && snapshot.dailyNet >= hybridTarget;

    if (!engine || !validId) {
        return <main className='seven-strategy-terminal'><Link to='/bots'>← Back to strategy selector</Link><h1>Strategy not found</h1></main>;
    }

    if (String(validId) === 'rise-fall') {
        return (
            <main className="quantum-terminal">
                <header className="quantum-terminal__topbar">
                    <Link to="/bots" className="quantum-terminal__brand">
                        <img src="/seven7-logo.svg" alt="SEVEN 7" />
                        <span><b>SEVEN 7</b><small>DERIV LIVE PATTERN TRADER · LIVE TERMINAL</small></span>
                    </Link>
                    <nav aria-label="Platform navigation">
                        <Link to="/">Platform Home</Link><Link to="/funds">Account &amp; Funds</Link><Link to="/bots">All bots</Link>
                    </nav>
                    <span className={'quantum-terminal__connection' + (snapshot.connected ? ' is-online' : '')}>
                        <i /> {snapshot.connected ? 'DERIV LIVE' : 'NOT CONNECTED'}
                    </span>
                </header>

                <section className="quantum-terminal__balance">
                    <div><small>{accountMode.toUpperCase()} ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2)} <em>{snapshot.currency}</em></strong></div>
                    <div><small>DERIV ACCOUNT</small><b>{account?.account_id || 'Not connected'}</b></div>
                    <div><small>ENGINE STATUS</small><b>{snapshot.active ? 'AUTO-TRADE RUNNING' : phaseLabel}</b></div>
                </section>

                <div className="quantum-terminal__layout">
                    <section className="quantum-terminal__market-column">
                        <article className="quantum-terminal__card quantum-terminal__chart-card">
                            <div className="quantum-terminal__section-head">
                                <div><span>LIVE BROKER MARKET</span><h1>Deriv Candlestick Chart</h1><p>{marketLabels[chartMarket]} · {chartMarket}</p></div>
                                <div className="quantum-terminal__chart-controls">
                                    <label>MARKET<select value={chartMarket} onChange={event => {
                                        const symbol = event.target.value;
                                        setChartMarket(symbol);
                                        setSelectedMarket(symbol);
                                        sessionRef.current?.selectMarket(symbol);
                                    }} disabled={!snapshot.connected || snapshot.active}>
                                        {Object.entries(marketLabels).map(([symbol, label]) => <option key={symbol} value={symbol}>{label} · {symbol}</option>)}
                                    </select></label>
                                    <label>TIMEFRAME<select value={String(chartGranularity)} onChange={event => setChartGranularity(Number(event.target.value))} disabled={!snapshot.connected}>
                                        <option value="60">1 minute</option><option value="300">5 minutes</option><option value="900">15 minutes</option><option value="3600">1 hour</option><option value="86400">1 day</option>
                                    </select></label>
                                </div>
                            </div>
                            <QuantumDerivSmartChart symbol={chartMarket} granularity={chartGranularity} connected={snapshot.connected} />
                            <div className="quantum-terminal__pattern-callout" aria-live="polite">
                                <span className={latestQuantumPattern?.direction === 'PUT' ? 'is-put' : 'is-call'}>{latestQuantumPattern ? (latestQuantumPattern.direction === 'CALL' ? '▲' : '▼') : '◉'}</span>
                                <div><small>LIVE DERIV CANDLE PATTERN</small><b>{latestQuantumPattern ? latestQuantumPattern.name : 'WAITING FOR A COMPLETED PATTERN'}</b><em>{latestQuantumPattern ? latestQuantumPattern.direction + ' · ' + latestQuantumPattern.score + '/100 · completed candle' : 'Only completed broker candles are evaluated'}</em></div>
                            </div>
                            <div className="quantum-terminal__price-strip">
                                <div><small>LIVE PRICE</small><b>{quantumMetrics.price === null ? '—' : quantumMetrics.price.toFixed(3)}</b></div>
                                <div><small>OPEN</small><b>{visibleCandles.length ? visibleCandles[visibleCandles.length - 1].open.toFixed(3) : '—'}</b></div>
                                <div><small>HIGH</small><b>{visibleCandles.length ? visibleCandles[visibleCandles.length - 1].high.toFixed(3) : '—'}</b></div>
                                <div><small>LOW</small><b>{visibleCandles.length ? visibleCandles[visibleCandles.length - 1].low.toFixed(3) : '—'}</b></div>
                                <div><small>CLOSE</small><b>{visibleCandles.length ? visibleCandles[visibleCandles.length - 1].close.toFixed(3) : '—'}</b></div>
                            </div>
                            <div className="quantum-terminal__chart-foot"><span><i /> AUTHENTICATED DERIV OHLC FEED</span><span>{completedQuantumCandles.length} completed candles · {chartGranularity}s</span></div>
                        </article>

                        <section className="quantum-terminal__card quantum-terminal__patterns" aria-live="polite">
                            <div className="quantum-terminal__section-head compact"><div><span>LIVE CANDLE INTELLIGENCE</span><h2>Recognised Candlestick Patterns</h2></div><b className={snapshot.connected ? 'is-live' : ''}>{snapshot.connected ? '● DERIV FEED' : '○ OFFLINE'}</b></div>
                            {quantumCandlestickPatterns.length ? <div className="quantum-terminal__pattern-list">
                                {quantumCandlestickPatterns.map(pattern => <article key={pattern.name + '-' + pattern.epoch}>
                                    <span className={'quantum-terminal__pattern-icon ' + (pattern.direction === 'CALL' ? 'is-call' : 'is-put')}>{pattern.direction === 'CALL' ? '↗' : '↘'}</span>
                                    <div><b>{pattern.name}</b><small>{new Date(pattern.epoch * 1000).toLocaleTimeString()} · Completed Deriv candle</small><p>{pattern.explanation}</p></div>
                                    <strong className={pattern.direction === 'CALL' ? 'is-call' : 'is-put'}>{pattern.direction} · {pattern.score}/100</strong>
                                </article>)}
                            </div> : <p className="quantum-terminal__empty">{snapshot.connected ? 'Waiting for a recognised pattern on completed live Deriv candles. Patterns appear after the candle closes.' : 'Connect Deriv to detect patterns from broker OHLC candles.'}</p>}
                            <small className="quantum-terminal__disclaimer">Pattern recognition uses completed Deriv OHLC candles. Patterns are analytical observations, not guaranteed trade signals and do not bypass the execution engine.</small>
                        </section>

                        <section className="quantum-terminal__card quantum-terminal__monitor" aria-label="Live execution monitor">
                            <div className="quantum-terminal__section-head compact"><div><span>EXECUTION &amp; SETTLEMENT</span><h2>Live Bot Monitor</h2></div><b className={snapshot.connected ? 'is-live' : ''}>{phaseLabel}</b></div>
                            <p className="quantum-terminal__reason">{snapshot.lastReason}</p>
                            <div className="quantum-terminal__monitor-metrics">
                                <article><small>SETTLED TRADES</small><b>{snapshot.completedTrades}</b></article>
                                <article><small>WINS / LOSSES</small><b>{snapshot.wins} / {snapshot.losses}</b></article>
                                <article><small>SESSION P/L</small><b className={snapshot.dailyNet >= 0 ? 'is-call' : 'is-put'}>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {snapshot.currency}</b></article>
                                <article><small>OPEN CONTRACT</small><b>{snapshot.openContractId || 'NONE'}</b></article>
                            </div>
                            <div className="quantum-terminal__history">
                                {snapshot.history.slice(0, 4).map(item => <div key={item.contractId}><span>{item.status.toUpperCase()} · {item.contractType} · {item.symbol}</span><b className={item.pnl >= 0 ? 'is-call' : 'is-put'}>{item.pnl >= 0 ? '+' : ''}{item.pnl.toFixed(2)} {snapshot.currency}</b></div>)}
                                {!snapshot.history.length && <small>Broker-confirmed settlements appear here. No simulated results.</small>}
                            </div>
                        </section>
                    </section>

                    <aside className="quantum-terminal__control-column">
                        <section className="quantum-terminal__card quantum-terminal__ai-card" aria-label="Quantum AI live scanner">
                            <div className="quantum-terminal__ai-heading"><span>SEVEN 7 · LIVE MARKET ANALYSIS</span><b className={snapshot.connected ? 'is-live' : ''}>{snapshot.connected ? '● ONLINE' : '○ OFFLINE'}</b></div>
                            <div className="quantum-terminal__orbit-wrap">
                                <div className="quantum-terminal__orbit"><i/><i/><i/></div>
                                <div className="quantum-terminal__orbit-core"><strong>{quantumMetrics.conviction}%</strong><small>AI CONTEXT</small></div>
                            </div>
                            <h2>AI ANALYSIS IN PROGRESS</h2>
                            <p className="quantum-terminal__scanner-status">{snapshot.active ? 'AUTO-TRADE ACTIVE · ' + phaseLabel : snapshot.connected ? 'LIVE DERIV FEED · WAITING FOR FRESH SIGNAL' : 'CONNECT DERIV TO START LIVE SCANNING'}</p>
                            <div className={'quantum-terminal__bias quantum-terminal__bias--' + quantumMetrics.bias.toLowerCase()}>
                                {quantumMetrics.bias === 'CALL' ? '▲ INDICATOR BIAS · CALL' : quantumMetrics.bias === 'PUT' ? '▼ INDICATOR BIAS · PUT' : 'Ⅱ INDICATOR BIAS · WAIT'}
                            </div>
                            <div className="quantum-terminal__indicators">
                                <article><small>RSI (14)</small><b>{quantumMetrics.rsi === null ? '—' : quantumMetrics.rsi.toFixed(1)}</b></article>
                                <article><small>MACD HISTOGRAM</small><b>{quantumMetrics.macd === null ? '—' : quantumMetrics.macd.toFixed(5)}</b></article>
                                <article><small>BALANCE OF POWER</small><b>{quantumMetrics.bop === null ? '—' : quantumMetrics.bop.toFixed(2)}</b></article>
                                <article><small>CANDLE PATTERN</small><b>{latestQuantumPattern?.name || 'WAITING'}</b></article>
                            </div>
                            <div className="quantum-terminal__pattern-bias">
                                {latestQuantumPattern ? <><b className={latestQuantumPattern.direction === 'CALL' ? 'is-call' : 'is-put'}>{latestQuantumPattern.direction} · {latestQuantumPattern.score}/100</b><span>{latestQuantumPattern.name} · completed candle</span></> : <span>No confirmed pattern on the latest completed candles.</span>}
                            </div>
                            <p className="quantum-terminal__separation">Indicators and candle patterns provide market context. The execution engine independently checks its fresh five-tick direction, Deriv proposal, account risk and open-contract state before buying.</p>
                        </section>

                        <section className="quantum-terminal__card quantum-terminal__settings-card">
                            <div className="quantum-terminal__section-head compact"><div><span>TRADING CONTROLS</span><h2>Account &amp; Configuration</h2></div></div>
                            <div className="quantum-terminal__account-toggle" role="group" aria-label="Deriv account type">
                                <button type="button" className={accountMode === 'demo' ? 'is-selected' : ''} onClick={() => changeAccountMode('demo')} disabled={connecting || snapshot.active || Boolean(snapshot.openContractId) || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DEMO ACCOUNT</button>
                                <button type="button" className={accountMode === 'real' ? 'is-selected' : ''} onClick={() => changeAccountMode('real')} disabled={connecting || snapshot.active || Boolean(snapshot.openContractId) || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>REAL ACCOUNT</button>
                            </div>
                            <div className="quantum-terminal__connect-row"><span>{account ? account.account_id + ' · ' + accountMode.toUpperCase() : 'Deriv account not connected'}</span><button type="button" onClick={authorizeAccount} disabled={connecting}>{connecting ? 'CONNECTING…' : account ? 'RECONNECT' : 'CONNECT DERIV'}</button></div>
                            <div className="quantum-terminal__form-grid">
                                <label>STAKE ({snapshot.currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={event => setStake(event.target.value)} /></label>
                                <label>CONTRACT DURATION<select value={durationTicks} onChange={event => setDurationTicks(event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{[1,2,3,4,5,6,7,8,9,10].map(value => <option key={value} value={String(value)}>{value} tick{value === 1 ? '' : 's'}</option>)}</select></label>
                                <label>MAXIMUM DAILY LOSS ({snapshot.currency})<input type="number" min="0.01" step="0.01" value={maxDailyLoss} onChange={event => setMaxDailyLoss(event.target.value)} /></label>
                                <label>MAXIMUM CONSECUTIVE LOSSES<input type="number" min="1" max="3" step="1" value={maxLosses} onChange={event => setMaxLosses(event.target.value)} disabled={snapshot.active} /></label>
                                <label className="quantum-terminal__full-field">TAKE PROFIT · OPTIONAL ({snapshot.currency})<input type="number" min="0.01" step="0.01" value={maxDailyProfit} onChange={event => setMaxDailyProfit(event.target.value)} placeholder="No target set" /></label>
                            </div>
                            <label className="quantum-terminal__martingale"><input type="checkbox" checked={martingaleEnabled} onChange={event => setMartingaleEnabled(event.target.checked)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'} /><span><b>1.5× STAKE PROGRESSION</b><small>Optional. Resets after a win or flat settlement and remains bounded by your configured risk limits.</small></span></label>
                            <div className="quantum-terminal__direction" role="group" aria-label="Trade direction">
                                <button type="button" className={directionMode === 'CALL' ? 'is-call is-selected' : 'is-call'} onClick={() => startManualQuantumTrade('CALL')} disabled={connecting || !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>▲ BUY CALL</button>
                                <button type="button" className={directionMode === 'PUT' ? 'is-put is-selected' : 'is-put'} onClick={() => startManualQuantumTrade('PUT')} disabled={connecting || !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>▼ BUY PUT</button>
                                <button type="button" className={directionMode === 'AUTO' ? 'is-auto is-selected' : 'is-auto'} onClick={() => setDirectionMode('AUTO')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>✦ AI AUTO</button>
                            </div>
                            <div className="quantum-terminal__actions">
                                <button className="is-start" type="button" onClick={startBot} disabled={connecting || !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>▶ START AUTO-TRADE</button>
                                <button className="is-stop" type="button" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>■ STOP BOT</button>
                            </div>
                            <p className="quantum-terminal__risk-note">{accountMode === 'real' ? 'REAL ACCOUNT: live funds are at risk. Starting requires explicit confirmation. One open contract and configured loss limits remain enforced.' : 'DEMO ACCOUNT: virtual funds only. One open contract, broker-confirmed settlement and configured risk limits remain enforced.'}</p>
                        </section>
                    </aside>
                </div>
                <footer className="quantum-terminal__footer">SEVEN 7 · REAL DERIV MARKET DATA · BROKER-CONFIRMED EXECUTION · NO SIMULATED PRICES OR RESULTS</footer>
            </main>
        );
    }

    if (String(validId) === 'money-loader') {
        return (
            <main className="money-loader-screen">
                <section className="money-loader-card" aria-label="Money Loader automated trading bot">
                    <header className="money-loader-header">
                        <div className="money-loader-mark" aria-hidden="true">✦</div>
                        <div><span>DERIV AUTOMATED TRADER</span><h1>Money Loader</h1><small>LIVE AUTO TRADING</small></div>
                    </header>
                    <label className="money-loader-stake">Starting Stake ($)
                        <input
                            type="number"
                            min="0.35"
                            step="0.01"
                            value={stake}
                            onChange={event => setStake(event.target.value)}
                            disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}
                        />
                    </label>
                    <div className="money-loader-buttons">
                        <button
                            type="button"
                            className="money-loader-start"
                            onClick={startBot}
                            disabled={connecting || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}
                        >Start Bot</button>
                        <button
                            type="button"
                            className="money-loader-stop"
                            onClick={stopBot}
                            disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}
                        >Stop Bot</button>
                    </div>
                    <div className="money-loader-log">
                        <div className="money-loader-log-lines" ref={moneyLoaderLogRef} role="log" aria-live="polite" aria-label="Live trade activity and results">
                            {moneyLoaderActivity.map(item => (
                                <p key={item.id} className={'is-' + item.kind}>{item.text}</p>
                            ))}
                            {moneyLoaderActivity.length === 0 && <p className="is-running">Ready. Press Start Bot to connect and begin.</p>}
                        </div>
                    </div>
                </section>
            </main>
        );
    }

    return (
        <main className={'seven-bot-workspace' + (String(validId) === 'rise-fall' ? ' seven-quantum-workspace' : '')}>
            <header className="seven-bot-workspace__topbar">
                <Link to="/bots" className="seven-bot-workspace__brand">
                    <img src="/seven7-logo.svg" alt="SEVEN 7" />
                    <span><b>SEVEN 7</b><small>INDEPENDENT BOT WORKSPACE</small></span>
                </Link>
                <nav aria-label="Platform navigation">
                    <Link to="/">Platform Home</Link>
                    <Link to="/funds">Account &amp; Funds</Link>
                    <Link to="/bots">All bots</Link>
                </nav>
                <span className={snapshot.connected ? 'seven-bot-workspace__connection is-online' : 'seven-bot-workspace__connection'}>
                    <i /> {snapshot.connected ? 'DERIV CONNECTED' : 'NOT CONNECTED'}
                </span>
            </header>

            <div className="seven-bot-workspace__content">
                {String(validId) === 'rise-fall' && <section className="seven-bot-workspace__balance seven-quantum-live-balance" aria-label="Live Deriv account balance">
                    <div><small>DERIV LIVE ACCOUNT BALANCE · {accountMode.toUpperCase()}</small><strong>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2)} <em>{snapshot.currency}</em></strong></div>
                    <div className="seven-bot-workspace__account-state"><i /> {snapshot.connected && account ? 'LIVE ACCOUNT STREAM · ' + account.account_id : 'CONNECT DERIV TO LOAD LIVE BALANCE'}</div>
                </section>}
                <section className="seven-bot-workspace__purple">
                    <div className="seven-bot-workspace__heading">
                        <div>
                            <span className="seven-bot-workspace__eyebrow">{String(validId) === 'rise-fall' ? 'SEVEN 7 · LIVE DERIV AI ENGINE' : 'SEVEN 7 · INDEPENDENT BOT TERMINAL'}</span>
                            <h1>{engine.name}</h1>
                            {String(validId) === 'over2-under7' ? null : <p>{engine.subtitle} <span>·</span> {engine.contracts} <span>·</span> {engine.duration.toUpperCase()}</p>}
                        </div>
                        <span className="seven-bot-workspace__mode">{accountMode.toUpperCase()} MODE</span>
                    </div>

                    <div className="seven-bot-workspace__connect">
                        <div><small>SECURE DERIV CONNECTION</small><b>{String(validId) === 'over2-under7' && snapshot.connected && account ? `SUCCESSFULLY CONNECTED TO DERIV · ${accountMode.toUpperCase()}` : account ? `${accountMode.toUpperCase()} account authorized · reconnecting` : `Connect your Deriv ${accountMode} account`}</b></div>
                        <div className="seven-bot-workspace__account-modes" role="group" aria-label="Deriv account type">
                            <button type="button" className={accountMode === 'demo' ? 'is-selected' : ''} onClick={() => changeAccountMode('demo')} disabled={connecting || snapshot.active || Boolean(snapshot.openContractId) || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DEMO</button>
                            <button type="button" className={accountMode === 'real' ? 'is-selected' : ''} onClick={() => changeAccountMode('real')} disabled={connecting || snapshot.active || Boolean(snapshot.openContractId) || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>REAL</button>
                        </div>
                        <button onClick={authorizeAccount} disabled={connecting || Boolean(String(validId) === 'over2-under7' && account && snapshot.connected)}>
                            {connecting ? 'CONNECTING…' : String(validId) === 'over2-under7' && snapshot.connected && account ? 'SUCCESSFULLY CONNECTED ✓' : account ? `RECONNECT ${accountMode.toUpperCase()}` : `CONNECT ${accountMode.toUpperCase()} ACCOUNT`}
                        </button>
                    </div>

                    <div className="seven-bot-workspace__settings">
                        {(validId === 'sniper-direct') && <label>LIVE MARKET
                            <select value={selectedMarket} onChange={event => changeSniperMarket(event.target.value)} disabled={connecting || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>
                                {Object.entries(marketLabels).map(([symbol, label]) => <option key={symbol} value={symbol}>{label} · {symbol}</option>)}
                            </select>
                        </label>}
                        <label>{validId === 'sniper-direct' ? 'TOTAL STAKE PER SIGNAL' : 'STAKE PER TRADE'} ({snapshot.currency})
                            <input type="number" min={validId === 'sniper-direct' ? '0.02' : String(validId) === 'over2-under7' ? '0.35' : '0.01'} step="0.01" value={stake} onChange={event => setStake(event.target.value)} />
                        </label>
                        <label>MAXIMUM DAILY LOSS ({snapshot.currency})
                            <input type="number" min="0.01" step="0.01" value={maxDailyLoss} onChange={event => setMaxDailyLoss(event.target.value)} />
                        </label>
                        <label>MAXIMUM CONSECUTIVE LOSSES
                            <input type="number" min="1" max="3" step="1" value={maxLosses} onChange={event => setMaxLosses(event.target.value)} disabled={validId === 'apex'} />
                        </label>
                        {String(validId) === 'rise-fall' && <label>CONTRACT DURATION
                            <select value={durationTicks} onChange={event => setDurationTicks(event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>
                                {[1,2,3,4,5,6,7,8,9,10].map(value => <option key={value} value={String(value)}>{value} tick{value===1?'':'s'}</option>)}
                            </select>
                        </label>}
                        {(validId === 'sniper-direct' || String(validId) === 'over2-under7' || String(validId) === 'rise-fall') && <label>TAKE PROFIT (OPTIONAL) ({snapshot.currency})
                            <input type="number" min="0.01" step="0.01" value={maxDailyProfit} onChange={event => setMaxDailyProfit(event.target.value)} placeholder="No daily target" />
                        </label>}
                        {(String(validId) === 'over2-under7' || String(validId) === 'rise-fall') && <label className="seven-hybrid-martingale-toggle">
                            <span>1.5× MARTINGALE</span>
                            <span className="seven-hybrid-martingale-toggle__control">
                                <input type="checkbox" checked={martingaleEnabled} onChange={event => setMartingaleEnabled(event.target.checked)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'} />
                                <b>{martingaleEnabled ? 'ON' : 'OFF'}</b>
                            </span>
                            <small>After a confirmed loss, increase the next stake by 1.5×. Resets after a win or flat result; capped by your loss limits.</small>
                        </label>}
                    </div>

                    {String(validId) === 'rise-fall' && <div className="seven-quantum-direction" role="group" aria-label="Quantum AI trade direction">
                        <button type="button" className={directionMode === 'CALL' ? 'is-call is-selected' : 'is-call'} onClick={() => startManualQuantumTrade('CALL')} disabled={connecting || !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>▲ BUY CALL</button>
                        <button type="button" className={directionMode === 'PUT' ? 'is-put is-selected' : 'is-put'} onClick={() => startManualQuantumTrade('PUT')} disabled={connecting || !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>▼ BUY PUT</button>
                        <button type="button" className={directionMode === 'AUTO' ? 'is-auto is-selected' : 'is-auto'} onClick={() => setDirectionMode('AUTO')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>✦ AI AUTO</button>
                    </div>}
                    <div className="seven-bot-workspace__actions">
                        <button className="is-start" onClick={startBot} disabled={connecting || !snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{!snapshot.connected || !snapshot.portfolioReady || snapshot.balance === null ? 'WAITING FOR ACCOUNT CHECK' : String(validId) === 'rise-fall' ? '▶ START AUTO-TRADE' : '▶ START BOT'}</button>
                        <button className="is-stop" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>{String(validId) === 'rise-fall' ? '■ STOP AUTO-TRADE' : '■ STOP BOT'}</button>
                    </div>
                    {String(validId) !== 'over2-under7' && <p className="seven-bot-workspace__safety">{validId === 'sniper-direct' ? (accountMode === 'real' ? 'REAL ACCOUNT: each qualifying live tick can submit two real one-tick contracts. Your total stake is split across Over 2 and Under 7. Losses are possible; test on Demo first.' : 'DEMO ACCOUNT: each qualifying live tick submits Over 2 and Under 7 together. The total stake is split between both one-tick contracts; maximum two open contracts (one pair); daily loss, take-profit and consecutive-loss limits remain active.') : isDigitExecutionBot ? (accountMode === 'real' ? (validId === 'apex' ? 'REAL ACCOUNT: live funds are at risk. Apex uses a maximum stake of 1/25 balance, a 3-second recovery cooldown, a 40% starting-balance floor and a three-loss stop.' : validId === 'lite' ? 'REAL ACCOUNT: live funds are at risk. Lite recovery is capped at 1/25 balance, with ten settled trades per session and a 60-second cooldown.' : 'REAL ACCOUNT: live funds are at risk. Diffx uses a fixed stake and waits for two consecutive matching live digits before requesting a fresh quote.') : (validId === 'apex' ? 'DEMO ACCOUNT: Apex uses a maximum stake of 1/25 balance, a 3-second recovery cooldown, a 40% starting-balance floor and a three-loss stop.' : validId === 'lite' ? 'DEMO ACCOUNT: Lite recovery is capped at 1/25 balance, with ten settled trades per session and a 60-second cooldown.' : 'DEMO ACCOUNT: Diffx uses a fixed stake and waits for two consecutive matching live digits before requesting a fresh quote.')) : accountMode === 'real' ? 'REAL ACCOUNT: every accepted purchase uses live funds. Confirm the browser warning before starting. Fixed stake, one open contract at a time, and configured loss limits remain active.' : 'DEMO ACCOUNT: virtual funds only. Fixed stake, one open contract at a time, and configured loss limits remain active.'}</p>}
                </section>

                {String(validId) === 'over2-under7' && (
                    <section className={'seven-hybrid-feed' + (snapshot.connected && snapshot.sampleCount > 0 ? ' is-live' : '')}
                        aria-label="Live Deriv digit scanner" aria-live="polite" data-parity={snapshot.latestParity || 'WAITING'}>
                        <div className="seven-hybrid-feed__orbit" aria-hidden="true">
                            <span className="seven-hybrid-feed__ring seven-hybrid-feed__ring--clockwise" />
                            <span className="seven-hybrid-feed__ring seven-hybrid-feed__ring--anticlockwise" />
                            <span className="seven-hybrid-feed__orbit-core">
                                <strong>{snapshot.latestDigit ?? '—'}</strong>
                                <small>{snapshot.latestParity || 'LIVE'}</small>
                            </span>
                        </div>
                        <div className="seven-hybrid-feed__copy">
                            <span className="seven-hybrid-feed__eyebrow">SEVEN 7 · HYBRID</span>
                            <h2>{snapshot.connected ? (snapshot.sampleCount > 0 ? 'LIVE DIGIT SCANNER' : 'SUCCESSFULLY CONNECTED TO DERIV · FETCHING LIVE DIGITS') : 'CONNECT DERIV TO SCAN'}</h2>
                        </div>
                    </section>
                )}

                {String(validId) === 'over2-under7' && tradeOutcome && <div key={tradeOutcome.contractId} className={'seven-hybrid-outcome seven7-result-fade ' + tradeOutcome.kind} role="status" aria-live="polite"><strong>{tradeOutcome.kind === 'win' ? '🏆 WIN' : tradeOutcome.kind === 'loss' ? '✕ LOSS' : 'DRAW'}</strong><span>{tradeOutcome.pnl > 0 ? '+' : tradeOutcome.pnl < 0 ? '−' : ''}{snapshot.currency} {Math.abs(tradeOutcome.pnl).toFixed(2)}</span></div>}

                {String(validId) === 'over2-under7' && <section className="seven-hybrid-dashboard" aria-label="Hybrid session results">
                    {hybridTargetReached && <div className="seven-hybrid-target" role="status" aria-live="polite">
                        <strong>🎯 TARGET PROFIT REACHED</strong>
                        <span>Session profit {snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {snapshot.currency} · Target {hybridTarget.toFixed(2)} {snapshot.currency}. Trading is stopped.</span>
                    </div>}
                    <div className="seven-hybrid-dashboard__metrics">
                        <article><small>WINS</small><b className="is-win">{hybridWins}</b></article>
                        <article><small>LOSSES</small><b className="is-loss">{hybridLosses}</b></article>
                        <article><small>SESSION PROFIT / LOSS</small><b className={snapshot.dailyNet >= 0 ? 'is-win' : 'is-loss'}>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {snapshot.currency}</b></article>
                        <article><small>TAKE-PROFIT TARGET</small><b>{hasHybridTarget ? hybridTarget.toFixed(2) + ' ' + snapshot.currency : 'NOT SET'}</b></article>
                        <article><small>SELECTED CONTRACT</small><b>{snapshot.selectedContractType || 'WAITING'}</b></article>
                    </div>
                    <div className="seven-hybrid-dashboard__status">
                        <span>{phaseLabel}</span>
                        <p>{snapshot.lastReason}</p>
                    </div>
                    {snapshot.history.length > 0 && <div className="seven-hybrid-dashboard__history">
                        <b>RECENT SETTLED TRADES</b>
                        {snapshot.history.slice(0, 4).map(item => <div key={item.contractId}>
                            <span>{item.status.toUpperCase()} · {item.contractType}</span>
                            <strong className={item.pnl > 0 ? 'is-win' : item.pnl < 0 ? 'is-loss' : ''}>{item.pnl > 0 ? '+' : ''}{item.pnl.toFixed(2)} {snapshot.currency}</strong>
                        </div>)}
                    </div>}
                </section>}

                {isDigitExecutionBot && <section className="seven-bot-workspace__digit-scanner" aria-live="polite">
                    <div><small>LIVE DERIV DIGIT ENGINE</small><strong>{snapshot.latestDigit ?? '—'}</strong><span>{snapshot.selectedMarket || 'SCANNING ALL VERIFIED MARKETS'}</span></div>
                    <div><b>{snapshot.eligibleMarkets}/13</b><span>VOLATILITY MARKETS READY</span><small>{snapshot.sampleCount} rolling live samples · no market selector</small></div>
                    <p>{validId === 'diffx' ? 'Trigger: two consecutive matching live digits · DIGITDIFF barrier 3.' : validId === 'apex' ? 'Trigger: exact digit 5 · DIGITOVER barrier 3 · recovery cooldown 3 seconds.' : 'Trigger: exact digit 8 or 9 · DIGITUNDER barrier 8 · ten-trade session cap.'}</p>
                </section>}

                {String(validId) === 'rise-fall' && <section className="seven-quantum-ai-panel" aria-label="Quantum AI indicator engine">
                    <div className="seven-quantum-ai-panel__core">
                        <div className="seven-quantum-rings" aria-hidden="true"><span/><span/><span/></div>
                        <div className="seven-quantum-core"><strong>{quantumMetrics.conviction}%</strong><small>AI CONVICTION</small></div>
                    </div>
                    <div className={'seven-quantum-signal seven-quantum-signal--' + quantumMetrics.bias.toLowerCase()}>
                        {quantumMetrics.bias === 'CALL' ? '▲ AI BIAS · CALL' : quantumMetrics.bias === 'PUT' ? '▼ AI BIAS · PUT' : '⏳ AI BIAS · WAIT'}
                    </div>
                    <div className="seven-quantum-ai-panel__details">
                        <span className="seven-quantum-eyebrow">DERIV LIVE · MARKET INDICATORS</span>
                        <h2>Deriv Live Pattern Engine</h2>
                        <div className="seven-quantum-indicators">
                            <article><small>RSI (14)</small><b>{quantumMetrics.rsi === null ? '—' : quantumMetrics.rsi.toFixed(1)}</b></article>
                            <article><small>MACD HISTOGRAM</small><b>{quantumMetrics.macd === null ? '—' : quantumMetrics.macd.toFixed(5)}</b></article>
                            <article><small>BALANCE OF POWER</small><b>{quantumMetrics.bop === null ? '—' : quantumMetrics.bop.toFixed(2)}</b></article>
                            <article><small>LIVE PRICE</small><b>{quantumMetrics.price === null ? '—' : quantumMetrics.price.toFixed(3)}</b></article>
                        </div>
                        <div className={'seven-quantum-bias seven-quantum-bias--' + quantumMetrics.bias.toLowerCase()}>
                            INDICATOR BIAS · {quantumMetrics.bias}
                        </div>
                        <div className={'seven-quantum-execution seven-quantum-execution--' + String(quantumExecutionSignal).toLowerCase()}>
                            DERIV EXECUTION · {quantumExecutionSignal === 'WAIT' ? 'WAITING FOR A FRESH FIVE-TICK SIGNAL' : 'VALIDATING ' + quantumExecutionSignal}
                        </div>
                        <p>RSI, MACD and Balance of Power are market context. The execution engine independently requires a fresh completed five-tick direction, a matching live Deriv quote, account-risk approval and one open-contract slot.</p>
                    </div>
                </section>}

                {String(validId) !== 'over2-under7' && !isDigitExecutionBot && <section className="seven-bot-workspace__chart-panel">
                    <div className="seven-bot-workspace__chart-heading">
                        <div><span>LIVE MARKET DATA</span><h2>Deriv candlestick chart</h2><small>Authenticated Deriv OHLC feed · {chartMarket}</small></div>
                        <div className="seven-bot-workspace__chart-controls">
                            <label>MARKET<select value={chartMarket} onChange={event => { const symbol=event.target.value; setChartMarket(symbol); if(validId==='rise-fall'){setSelectedMarket(symbol);sessionRef.current?.selectMarket(symbol);} }} disabled={!snapshot.connected || snapshot.active}>
                                {Object.entries(marketLabels).map(([symbol, label]) => <option key={symbol} value={symbol}>{label} · {symbol}</option>)}
                            </select></label>
                            <label>TIMEFRAME<select value={String(chartGranularity)} onChange={event => setChartGranularity(Number(event.target.value))} disabled={!snapshot.connected}>
                                <option value="60">1 minute</option><option value="300">5 minutes</option><option value="900">15 minutes</option><option value="3600">1 hour</option><option value="86400">1 day</option>
                            </select></label>
                        </div>
                    </div>
                    <div className="seven-bot-workspace__candles">
                        {visibleCandles.length ? <svg viewBox="0 0 900 250" role="img" aria-label={`Real Deriv ${chartMarket} candlesticks, ${chartGranularity}-second timeframe`} preserveAspectRatio="none">
                            {[35, 82, 129, 176, 220].map(y => <line key={y} x1="0" x2="900" y1={y} y2={y} stroke="#e8edf4" strokeWidth="1" />)}
                            {visibleCandles.map((candle, index) => {
                                const x = 18 + index * (864 / Math.max(visibleCandles.length, 1));
                                const rising = candle.close >= candle.open;
                                const color = rising ? '#0b9b70' : '#e34f67';
                                const openY = chartY(candle.open), closeY = chartY(candle.close);
                                const bodyY = Math.min(openY, closeY), bodyHeight = Math.max(2, Math.abs(closeY - openY));
                                return <g key={candle.epoch}>
                                    <line x1={x + 4} x2={x + 4} y1={chartY(candle.high)} y2={chartY(candle.low)} stroke={color} strokeWidth="1.5" />
                                    <rect x={x} y={bodyY} width="8" height={bodyHeight} rx="1" fill={color} />
                                </g>;
                            })}
                        </svg> : <div className="seven-bot-workspace__chart-empty">{snapshot.connected ? 'Loading real Deriv candle history…' : 'Connect Deriv to load live market candlesticks.'}</div>}
                    </div>
                    {String(validId) === 'rise-fall' && <div className="seven-quantum-market-stats">
                        <article><small>LIVE PRICE</small><b>{quantumMetrics.price === null ? '—' : quantumMetrics.price.toFixed(3)}</b></article>
                        <article><small>AI TREND</small><b className={'is-' + quantumMetrics.bias.toLowerCase()}>{quantumMetrics.bias === 'CALL' ? '▲ BULLISH' : quantumMetrics.bias === 'PUT' ? '▼ BEARISH' : '— WAIT'}</b></article>
                        <article><small>DERIV BALANCE</small><b>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2) + ' ' + snapshot.currency}</b></article>
                    </div>}
                    <div className="seven-bot-workspace__chart-foot"><span><i /> LIVE DERIV FEED</span><span>{visibleCandles.length} candles · {visibleCandles.length ? new Date(visibleCandles[visibleCandles.length - 1].epoch * 1000).toLocaleTimeString() : 'Waiting for data'}</span></div>
                </section>}

                {String(validId) === 'rise-fall' && <section className="seven-quantum-monitor" aria-label="Live execution and settled results">
                    <div className="seven-quantum-monitor__head">
                        <div><small>LIVE EXECUTION MONITOR</small><b>{phaseLabel}</b></div>
                        <span className={snapshot.connected ? 'is-online' : ''}>{snapshot.connected ? '● DERIV LIVE' : '○ OFFLINE'}</span>
                    </div>
                    <p className="seven-quantum-monitor__reason">{snapshot.lastReason}</p>
                    <div className="seven-quantum-monitor__metrics">
                        <article><small>SETTLED TRADES</small><b>{snapshot.completedTrades}</b></article>
                        <article><small>WINS / LOSSES</small><b>{snapshot.wins} / {snapshot.losses}</b></article>
                        <article><small>SESSION NET</small><b className={snapshot.dailyNet >= 0 ? 'is-positive' : 'is-negative'}>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {snapshot.currency}</b></article>
                        <article><small>OPEN CONTRACT</small><b>{snapshot.openContractId || 'NONE'}</b></article>
                    </div>
                    <div className="seven-quantum-monitor__history">
                        {snapshot.history.slice(0,4).map(item => <div key={item.contractId}>
                            <span>{item.status.toUpperCase()} · {item.contractType} · {item.symbol}</span>
                            <b className={item.pnl >= 0 ? 'is-positive' : 'is-negative'}>{item.pnl >= 0 ? '+' : ''}{item.pnl.toFixed(2)} {snapshot.currency}</b>
                        </div>)}
                        {!snapshot.history.length && <small>Broker-confirmed settlements will appear here. No simulated results are displayed.</small>}
                    </div>
                </section>}

                {String(validId) !== 'over2-under7' && <footer className="seven-bot-workspace__footer">SEVEN 7 · {engine.name.toUpperCase()} · DERIV {accountMode.toUpperCase()} WORKSPACE</footer>}
            </div>
        </main>
    );
}
