import type { TickSample } from '../engine';
import { isSniperEntryDigit } from '../sniper-engine';
import { evaluateMarketRegimeEntryGate, type RegimeTick } from '@/services/market-regime-intelligence.service';
import { DEFAULT_MARKET_REGISTRY } from './market-registry';
import { StrategyMarketScanner } from './strategy-market-scanner';
import { sharedMarketFeed, type SharedMarketFeedClient } from '@/trading/shared-market-feed-client';
import {
    buildStrategyBuyRequest,
    buildStrategyProposalRequests,
    evaluateStrategyEngine,
    type FlashLivePrediction,
    type InOutBarrierConfig,
    type NewStrategyId,
    type StrategyQuote,
    type StrategyTradeCandidate,
} from './strategy-engine-core';
import type { StrategyContractType } from './strategy-signal-evidence';
import { CapitalEfficiencyGuardian } from './execution-controller';
import { evaluateBackgroundLayers, type BackgroundLayerResult } from './background-analysis-layers';
import { type BackgroundDigitProcessorSnapshot } from './background-digit-processor';
import { evaluateHybridAIBackground, type HybridAIAnalysisSnapshot } from './hybrid-ai-engine';
import { runBackgroundIntelligence, type BackgroundIntelligenceSnapshot } from './background-intelligence-coordinator';
import type { DiamondParitySniperSnapshot } from './diamond-even-sniper-engine';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { analyzeCandlestickIntelligence } from './candlestick-intelligence';
import { selectMoneyLoaderParity } from './money-loader-decision-engine';

export type StrategyBotConfig = {
    stake: number;
    currency: string;
    maxDailyLoss?: number;
    maxConsecutiveLosses?: number;
    maxDailyProfit?: number;
    martingale?: boolean;
    barriers?: InOutBarrierConfig;
    flashMode?: 'AUTO' | 'MANUAL' | 'PAIRED';
    flashDirection?: 'OVER' | 'UNDER';
    flashBarrier?: number;
    durationTicks?: number;
    directionMode?: 'AUTO' | 'CALL' | 'PUT';
    /** One-shot user-initiated CALL/PUT entry; stop after the first broker settlement. */
    manualEntryOnly?: boolean;
};

export type StrategyBotSnapshot = {
    active: boolean;
    connected: boolean;
    portfolioReady: boolean;
    balance: number | null;
    currency: string;
    phase: 'OFFLINE' | 'WAITING_FOR_PORTFOLIO' | 'SCANNING' | 'REQUESTING_QUOTES' | 'BUYING' | 'OPEN_CONTRACT' | 'STOPPED';
    sampleCount: number;
    latestDigit?: number | null;
    latestParity?: 'EVEN' | 'ODD' | null;
    selectedContractType?: string | null;
    /** Next CALL/PUT direction selected by Quantum AI after the last confirmed settlement. */
    nextContractDirection?: 'CALL' | 'PUT' | null;
    eligibleMarkets: number;
    marketScan?: { candidates: number; discovered: number; contractVerified: number; dataReady: number; unavailable: number };
    selectedMarket: string | null;
    openContractId: string | null;
    openContractIds?: string[];
    /** Signal-to-buy-request processing time; not an exchange execution guarantee. */
    executionLatencyMs?: number | null;
    completedTrades: number;
    wins?: number;
    losses?: number;
    consecutiveLosses: number;
    dailyNet: number;
    lastReason: string;
    history: Array<{ contractId: string; contractType: string; pnl: number; status: string; symbol: string }>;
    backgroundLayers?: BackgroundLayerResult[];
    /** Background-only Hybrid AI diagnostics; never an execution authorization. */
    hybridAIAnalysis?: HybridAIAnalysisSnapshot;
    /** Internal telemetry only; intentionally not rendered by the dashboard. */
    backgroundDigitAnalysis?: BackgroundDigitProcessorSnapshot;
    /** Diamond-only private timing and target analysis; never rendered in the dashboard. */
    paritySniperAnalysis?: DiamondParitySniperSnapshot;
    aiPrediction?: BackgroundIntelligenceSnapshot['aiPrediction'];
    marketPrices?: Array<{ symbol: string; latestQuote: number | null; connection: string }>;
};

type Send = (payload: Record<string, unknown>) => boolean;

const toRegimeTicks = (samples: TickSample[]): RegimeTick[] => samples.flatMap(sample =>
    typeof sample.quote === 'number' && Number.isFinite(sample.quote)
        ? [{ quote: sample.quote, digit: sample.digit, epoch: sample.epoch }]
        : []
);
type PendingProposal = {
    symbol: string;
    samples: TickSample[];
    config: StrategyBotConfig;
    requestIds: Map<number, StrategyContractType>;
    received: Set<number>;
    quotes: Partial<Record<StrategyContractType, StrategyQuote>>;
    subscriptionIds: Set<string>;
    buyRequestId?: number;
    /** Time the single authenticated BUY was sent; proposal age must not count against this timeout. */
    buyRequestedAt?: number;
    buyRequestIds?: Map<number, StrategyContractType>;
    buyResponses?: Set<number>;
    pairCandidates?: Map<StrategyContractType, StrategyTradeCandidate>;
    pairFailed?: boolean;
    pairLegStakes?: Map<StrategyContractType, number>;
    earlySettlements?: Map<string, any>;
    candidate?: StrategyTradeCandidate;
    createdAt: number;
    /** Original fresh live tick that initiated the paired parity quote request. */
    signalDigit?: number;
    signalEpoch?: number;
    parityContract?: 'DIGITEVEN' | 'DIGITODD';
    flashDirection?: 'OVER' | 'UNDER';
    flashBarrier?: number;
};
type ActiveContract = { id: string; symbol: string; contractType: string; stake?: number; subscriptionId?: string };
type PairedRound = { remaining: Set<string>; net: number; failed: boolean };

const CONTRACTS: Record<NewStrategyId, readonly StrategyContractType[]> = {
    'flash-combo': ['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'],
    over2: ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'],
    parity: ['DIGITEVEN', 'DIGITODD'],
    differs9: ['DIGITDIFF'],
    'rise-fall': ['CALL', 'PUT'],
    asian: ['ASIANU', 'ASIAND'],
    'in-out': ['EXPIRYRANGE', 'EXPIRYMISS'],
    diffx: ['DIGITDIFF'],
    apex: ['DIGITOVER'],
    lite: ['DIGITUNDER'],
};
const MINIMUM_SAMPLES = 100;
const RISE_FALL_CANDLE_WARMUP_SAMPLES = 5;
const COOLDOWN_MS = 500;
const HYBRID_ENTRY_COOLDOWN_MS = 0;
const EXECUTION_PULSE_MS = 250;
const MAX_UNQUALIFIED_SCAN_MS = 60_000;
// Diamond uses its fresh live cursor as the signal; it must not wait for the
// generic 100-tick historical warm-up before requesting executable quotes.
const DIAMOND_MINIMUM_SAMPLES = 1;
const DIAMOND_PROPOSAL_TIMEOUT_MS = 8000;
const DIAMOND_QUOTE_FRESHNESS_SECONDS = 5;
const PROPOSAL_RESPONSE_TIMEOUT_MS = 10000;
// A missing BUY acknowledgement is ambiguous: never resend it. Reconcile the broker portfolio instead.
const BUY_RESPONSE_TIMEOUT_MS = 10000;
const PARITY_PROPOSAL_RESPONSE_TIMEOUT_MS = 2000;
const FLASH_PROPOSAL_RESPONSE_TIMEOUT_MS = 5000;
const FLASH_OVER_UNDER_MINIMUM_TICKS = 1;

/** Calculate an optional, bounded 1.5× stake progression after confirmed losses. */
export function calculateMartingaleStake(
    baseStake: number,
    consecutiveLosses: number,
    enabled: boolean,
    maxConsecutiveLosses = 4,
): number {
    if (!Number.isFinite(baseStake) || baseStake <= 0) return 0;
    if (!enabled) return baseStake;
    const allowedLosses = Number.isInteger(maxConsecutiveLosses)
        ? Math.max(1, Math.min(maxConsecutiveLosses, 4)) : 4;
    const maximumStep = Math.max(0, allowedLosses - 1);
    const step = Math.min(maximumStep, Math.max(0, Number.isInteger(consecutiveLosses) ? consecutiveLosses : 0));
    return Math.round((baseStake * Math.pow(1.5, step) + Number.EPSILON) * 100) / 100;
}

/** Reduce a next stake to the remaining configured loss budget without bypassing it. */
export function capStakeToRemainingDailyLoss(stake: number, maxDailyLoss: number | undefined, dailyNet: number): number {
    if (!Number.isFinite(stake) || stake <= 0) return 0;
    if (maxDailyLoss === undefined) return stake;
    if (!Number.isFinite(maxDailyLoss) || maxDailyLoss <= 0 || !Number.isFinite(dailyNet)) return 0;
    const remaining = Math.max(0, maxDailyLoss + dailyNet);
    return Math.floor((Math.min(stake, remaining) + 1e-9) * 100) / 100;
}

function marketHasRequiredContracts(
    strategyId: NewStrategyId,
    available: string[],
    parityContract: 'DIGITEVEN' | 'DIGITODD' | 'BOTH' = 'BOTH',
    requiredFlashContract?: 'DIGITOVER' | 'DIGITUNDER' | 'PAIRED',
): boolean {
    // Rise/Fall needs at least one verified direction. The exact direction is
    // checked again against Deriv's available list immediately before quoting.
    if (strategyId === 'rise-fall') return ['CALL', 'PUT'].some(type => available.includes(type));
    if (strategyId === 'parity') {
        return parityContract === 'BOTH'
            ? ['DIGITEVEN', 'DIGITODD'].every(type => available.includes(type))
            : available.includes(parityContract);
    }
    const required = CONTRACTS[strategyId];
    if (strategyId === 'flash-combo') return required.every(type => available.includes(type));
    // Manual mode must verify the exact selected leg; AUTO may compare any
    // Deriv-verified subset of its four fixed one-tick contracts.
    if (strategyId === 'over2') return requiredFlashContract === 'PAIRED' ? ['DIGITOVER', 'DIGITUNDER'].every(type => available.includes(type)) : requiredFlashContract ? available.includes(requiredFlashContract) : required.some(type => available.includes(type));
    return required.some(type => available.includes(type));
}

/**
 * Account-scoped parity execution coordinator. It never handles OAuth tokens;
 * callers supply a Deriv-authorized WebSocket URL and the verified account type.
 * Paired Flash may hold two linked one-tick contracts; other modes retain their existing execution limits.
 */
export class StrategyBotSession {
    private readonly strategyId: NewStrategyId;
    private readonly scanner: StrategyMarketScanner;
    private readonly send: Send;
    private readonly integrity = new TradeIntegrityGuard();
    private readonly onUpdate: (snapshot: StrategyBotSnapshot) => void;
    private active = false;
    private connected = false;
    private portfolioReady = false;
    private balance: number | null = null;
    private currency = 'USD';
    private phase: StrategyBotSnapshot['phase'] = 'OFFLINE';
    private requestSequence = 81000;
    private pending: PendingProposal | null = null;
    private proposalTimeout: ReturnType<typeof setTimeout> | null = null;
    private executionTimer: ReturnType<typeof setInterval> | null = null;
    private activeContract: ActiveContract | null = null;
    private readonly pairedContracts = new Map<string, ActiveContract>();
    private pairedRound: PairedRound | null = null;
    private lastProposalAt = 0;
    private completedTrades = 0;
    private consecutiveLosses = 0;
    /** Martingale progression belongs to the current Hybrid run, not the persisted daily risk streak. */
    private sessionMartingaleLosses = 0;
    private dailyNet = 0;
    /** Hybrid dashboard P/L is scoped to each explicit Start; dailyResults remains the risk ledger. */
    private sessionResults: number[] = [];
    private sessionNet = 0;
    private lastReason = 'Connect a Deriv account to begin.';
    private history: StrategyBotSnapshot['history'] = [];
    private risk = new CapitalEfficiencyGuardian();
    private config: StrategyBotConfig | null = null;
    private selectedMarket: string | null = null;
    private preferredMarket: string | null = null;
    private selectedContractType: string | null = null;
    private riseFallNextDirection: 'CALL' | 'PUT' | null = null;
    private marketCursor = 0;
    // Timestamp of the most recently accepted live tick; historical warm-up never sets this.
    private lastLiveTickAt = 0;
    private readonly accountId: string;
    private readonly accountType: 'demo' | 'real';
    private parityContract: 'DIGITEVEN' | 'DIGITODD' | 'BOTH';
    /** After a broker-confirmed loss, force exactly the opposite parity for the next entry. */
    private parityRecoveryContract: 'DIGITEVEN' | 'DIGITODD' | null = null;
    private readonly sniperParity: boolean;
    private readonly autoSelectMarket: boolean;
    /** Enables strict 30-tick majority gating only for the Money Loader parity scanner. */
    private readonly moneyLoaderParity: boolean;
    private readonly riskNamespace: string;
    private lastSniperSignalKey: string | null = null;
    /** Prevent repeated quote requests against the same live Flash CALL/PUT tick. */
    private lastRiseFallSignalKey: string | null = null;
    private nextEntryAllowedAt = 0;
    private unqualifiedScanElapsedMs = 0;
    private riskDayKey = new Date().toISOString().slice(0, 10);
    private dailyResults: number[] = [];
    /** Persisted independently so an acknowledged streak reset never erases daily PnL. */
    private persistedLossStreak: number | null = null;
    private lastExecutionLatencyMs: number | null = null;
    /** Flash Python observer is shadow-only and must never delay proposal or buy handling. */
    private flashPythonLastObservedCount = 0;
    private flashPythonLastObservedAt = 0;
    private flashPythonObservationInFlight = false;
    private botSessionStartBalance = 0;
    private botSessionNet = 0;
    private botSessionResults: number[] = [];
    private botSessionTrades = 0;
    private apexRecoveryLevel = 0;
    private liteLastLostStake = 0;
    private liteCooldownUntil = 0;
    private lastDigitBotSignalKey: string | null = null;
    private readonly liveDigitStreaks = new Map<string, { digit: number; count: number; epoch: number }>();

    constructor(
        strategyId: NewStrategyId,
        socket: WebSocket,
        onUpdate: (snapshot: StrategyBotSnapshot) => void,
        accountId: string,
        accountType: 'demo' | 'real' = 'demo',
        parityContract: 'DIGITEVEN' | 'DIGITODD' | 'BOTH' = 'BOTH',
        sniperParity = false,
        options: { marketSymbols?: string[]; loadHistory?: boolean; riskNamespace?: string; sharedFeed?: SharedMarketFeedClient | null; autoSelectMarket?: boolean; moneyLoaderParity?: boolean } = {},
    ) {
        this.strategyId = strategyId;
        this.accountId = accountId;
        this.accountType = accountType;
        this.parityContract = parityContract;
        this.sniperParity = sniperParity;
        this.autoSelectMarket = options.autoSelectMarket === true;
        this.moneyLoaderParity = options.moneyLoaderParity === true;
        this.riskNamespace = options.riskNamespace || strategyId;
        this.onUpdate = onUpdate;
        this.restoreDailyResults();
        this.restoreRiseFallDirection();
        this.restoreCooldown();
        this.restoreLiteCooldown();
        this.send = payload => {
            if (socket.readyState !== 1) return false;
            socket.send(JSON.stringify(payload));
            return true;
        };
        const requestedSymbols = options.marketSymbols?.filter(symbol => /^[A-Z0-9_]+$/.test(symbol)) ?? [];
        const symbols = requestedSymbols.length
            ? requestedSymbols
            : strategyId === 'flash-combo' ? ['1HZ10V'] : DEFAULT_MARKET_REGISTRY.filter(item => item.enabled).map(item => item.symbol);
        this.preferredMarket = this.autoSelectMarket ? null : requestedSymbols[0] ?? this.preferredMarket;
        this.scanner = new StrategyMarketScanner(strategyId, symbols, undefined, { loadHistory: options.loadHistory, sharedFeed: strategyId === 'rise-fall' ? null : (options.sharedFeed ?? null), onLiveTick: (symbol, tick) => this.handleSharedScannerLiveTick(symbol, tick) });
    }

    selectMarket(symbol: string): void {
        if (!/^[A-Z0-9_]+$/.test(symbol) || !DEFAULT_MARKET_REGISTRY.some(item => item.symbol === symbol)) return;
        this.preferredMarket = symbol;
        this.selectedMarket = symbol;
        this.flashPythonLastObservedCount = 0;
        this.flashPythonLastObservedAt = 0;
        this.publish();
    }

    setConnected(connected: boolean): void {
        this.connected = connected;
        if (!connected) {
            // Hybrid is resumed by the terminal after a fresh authenticated socket,
            // balance and portfolio reconciliation. Do not convert a transport blip
            // into a user-requested stop or erase its run intent.
            if (this.riskNamespace === 'hybrid-even-odd') {
                this.active = false;
                this.stopExecutionClock();
                this.portfolioReady = false;
                this.phase = 'OFFLINE';
                this.lastReason = 'Deriv connection interrupted. Reconnecting and reconciling the account before resuming.';
            } else {
                this.stop('Deriv connection lost. No new trades will be opened.');
                this.portfolioReady = false;
                this.phase = 'OFFLINE';
            }
        }
        this.publish();
    }

    /** Start the read-only volatility price tape before the user starts automation. */
    startMarketFeed(): void {
        if (!this.connected) return;
        this.scanner.start(this.send);
        this.publish();
    }

    requestAccountSync(): void {
        this.send({ balance: 1, subscribe: 1, req_id: ++this.requestSequence });
        this.send({ portfolio: 1, req_id: ++this.requestSequence });
        this.phase = 'WAITING_FOR_PORTFOLIO';
        this.lastReason = 'Synchronizing account balance and checking for existing open contracts.';
        this.publish();
    }

    start(accountType: 'demo' | 'real', config: StrategyBotConfig): { started: boolean; reason: string } {
        if (accountType !== this.accountType) return this.reject('Selected Deriv account type does not match this authenticated session. Reconnect the intended account.');
        if (!this.connected) return this.reject(`Connect a Deriv ${accountType} account first.`);
        if (!this.portfolioReady) {
            this.requestAccountSync();
            return this.reject('Waiting for a fresh Deriv portfolio response. Start again after it confirms zero open contracts.');
        }
        if (this.activeContract || this.pairedContracts.size || this.pending) return this.reject('An order or open contract is already being processed.');
        if (!Number.isFinite(config.stake) || config.stake < 0.35) return this.reject('Fixed stake must be at least 0.35 in the account currency.');
        if (this.strategyId === 'rise-fall' && (!Number.isInteger(config.durationTicks ?? 5) || (config.durationTicks ?? 5) < 1 || (config.durationTicks ?? 5) > 10)) return this.reject('Quantum AI duration must be between 1 and 10 ticks.');
        if (this.strategyId === 'over2' && config.flashMode === 'PAIRED' && (config.stake < 0.02 || Math.abs(config.stake - Math.round(config.stake * 100) / 100) > 0.000001)) return this.reject('Paired Flash requires a total stake of at least 0.02 with no more than two decimal places so both contract legs receive a valid amount.');
        if (this.balance === null || this.balance < config.stake) return this.reject('Selected account balance is insufficient for the fixed stake.');
        if ((this.strategyId === 'apex' || this.strategyId === 'lite') && config.stake > this.balance / 25) return this.reject('The configured base stake exceeds the bot safety cap of 1/25 of the current account balance. Reduce the base stake before starting.');
        if (this.strategyId === 'lite' && Date.now() < this.liteCooldownUntil) return this.reject('Lite completed its 10-trade session. Wait for the 60-second cooldown before starting a fresh session.');
        if (this.strategyId === 'lite' && this.liteCooldownUntil > 0 && Date.now() >= this.liteCooldownUntil) {
            this.liteCooldownUntil = 0;
            try { if (typeof window !== 'undefined') window.sessionStorage.removeItem(this.liteCooldownStorageKey()); } catch { /* Ignore storage restrictions. */ }
        }
        if (config.maxDailyLoss !== undefined && (!Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0)) return this.reject('Daily loss limit must be a positive amount or left blank.');
        if (config.maxDailyProfit !== undefined && (!Number.isFinite(config.maxDailyProfit) || config.maxDailyProfit <= 0)) return this.reject('Target profit must be a positive amount.');
        if (config.maxConsecutiveLosses !== undefined && (!Number.isInteger(config.maxConsecutiveLosses) || config.maxConsecutiveLosses < 1 || config.maxConsecutiveLosses > 1000)) {
            return this.reject('Consecutive-loss safety limit must be between one and one thousand, or left blank.');
        }
        if (this.strategyId === 'in-out' && (!config.barriers ||
            !Number.isFinite(config.barriers.lowerBarrier) ||
            !Number.isFinite(config.barriers.upperBarrier) ||
            config.barriers.lowerBarrier >= config.barriers.upperBarrier)) {
            return this.reject('Enter valid ascending In / Out barrier offsets before starting.');
        }
        if (this.strategyId === 'over2' && config.flashMode === 'MANUAL' &&
            (!config.flashDirection || !Number.isInteger(config.flashBarrier) ||
             (config.flashDirection === 'OVER' && (config.flashBarrier! < 0 || config.flashBarrier! > 8)) ||
             (config.flashDirection === 'UNDER' && (config.flashBarrier! < 1 || config.flashBarrier! > 9)))) {
            return this.reject('Choose a valid Over barrier from 0–8 or Under barrier from 1–9.');
        }
        this.config = { ...config };
        if (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') {
            this.botSessionStartBalance = this.balance;
            this.botSessionNet = 0;
            this.botSessionResults = [];
            this.botSessionTrades = 0;
            this.history = [];
            this.apexRecoveryLevel = 0;
            this.liteLastLostStake = 0;
            this.lastDigitBotSignalKey = null;
            this.liveDigitStreaks.clear();
        }
        this.rollRiskDay();
        this.risk = new CapitalEfficiencyGuardian({
            ...(config.maxDailyLoss !== undefined ? { maxDailyLoss: config.maxDailyLoss } : {}),
            ...(config.maxConsecutiveLosses !== undefined ? { maxConsecutiveLosses: config.maxConsecutiveLosses } : {}),
            maxSimultaneousExposure: this.strategyId === 'over2' && config.flashMode === 'PAIRED' ? 2 : 1,
            minimumBalance: 0.01,
        });
        this.dailyResults.forEach(pnl => { this.risk.opened(); this.risk.settled(pnl); });
        this.consecutiveLosses = this.persistedLossStreak ?? this.trailingLosses();
        this.risk.restoreConsecutiveLosses(this.consecutiveLosses);
        this.dailyNet = this.dailyResults.reduce((sum, pnl) => sum + pnl, 0);
        const priorProfitForTarget = this.riskNamespace === 'hybrid-even-odd' ? 0 : this.dailyNet;
        if (config.maxDailyProfit !== undefined && priorProfitForTarget >= config.maxDailyProfit) {
            // Keep the configured session target as a hard trading stop and explain
            // the exact reason to Flash AI instead of returning an empty rejection.
            const targetMessage = `Recorded session profit (${this.currency} ${priorProfitForTarget.toFixed(2)}) has already reached the configured take-profit target (${this.currency} ${config.maxDailyProfit.toFixed(2)}). New trades remain blocked by the profit-protection limit.`;
            return this.reject(targetMessage);
        }
        // Hybrid may start a fresh scanner session even when the remaining daily-loss
        // budget is smaller than the configured stake. The final pre-buy risk gate below
        // remains authoritative and will stand aside without stopping the scanner.
        if (this.riskNamespace === 'hybrid-even-odd') {
            // Start a clean dashboard and Martingale session without erasing the separate daily risk ledger.
            this.sessionMartingaleLosses = 0;
            this.sessionResults = [];
            this.sessionNet = 0;
            this.completedTrades = 0;
            this.history = [];
        }
        this.lastProposalAt = 0;
        this.selectedMarket = this.preferredMarket;
        this.unqualifiedScanElapsedMs = 0;
        this.active = true;
        this.phase = 'SCANNING';
        this.lastReason = this.sniperParity
            ? 'Diamond Differs 9 started. It waits for a verified live digit 9, then requests a one-tick DIGITDIFF barrier 9 quote; account-risk checks remain active.'
            : this.strategyId === 'over2' && config.flashMode === 'PAIRED'
                ? 'SEVEN 7 Sniper is connected to the selected live market. Waiting for an actual tick digit from 3 to 6; no prediction or history warm-up is used.'
                : this.strategyId === 'parity' && this.riskNamespace === 'hybrid-even-odd'
                    ? 'Money Loader started. Each fresh live digit selects its matching one-tick parity; a confirmed loss switches the next entry to the opposite side.'
                    : 'Background scanner started for the selected account. Waiting for a Deriv-verified market and strategy-specific live signal.';
        this.scanner.start(this.send);
        this.startExecutionClock();
        this.publish();
        return { started: true, reason: this.lastReason };
    }

    /** Explicitly acknowledge a consecutive-loss stop. Daily PnL, daily stop-loss,
     * target-profit, balance, portfolio and one-contract guards remain unchanged. */
    resetConsecutiveLossLock(accountType: 'demo' | 'real', config: StrategyBotConfig): { reset: boolean; reason: string } {
        if (accountType !== this.accountType) return { reset: false, reason: 'Selected account type does not match this Deriv session.' };
        if (!this.connected || !this.portfolioReady) return { reset: false, reason: 'Reconnect and reconcile the Deriv portfolio before resetting the loss lock.' };
        if (this.active || this.pending || this.activeContract || this.pairedContracts.size) return { reset: false, reason: 'Stop is unavailable while an order or contract is being processed.' };
        if (!Number.isFinite(config.stake) || config.stake < 0.35 || this.balance === null || this.balance < config.stake) return { reset: false, reason: 'Configured stake must be at least 0.35 and within the available balance.' };
        if ((config.maxDailyLoss !== undefined && (!Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0)) || (config.maxDailyProfit !== undefined && (!Number.isFinite(config.maxDailyProfit) || config.maxDailyProfit <= 0)) || (config.maxConsecutiveLosses !== undefined && (!Number.isInteger(config.maxConsecutiveLosses) || config.maxConsecutiveLosses < 1 || config.maxConsecutiveLosses > 1000))) return { reset: false, reason: 'Risk settings are invalid.' };
        this.rollRiskDay();
        this.config = { ...config };
        if (config.maxDailyProfit !== undefined && this.dailyNet >= config.maxDailyProfit) return { reset: false, reason: 'Loss lock was not reset because the recorded session profit target has already been reached.' };
        this.risk = new CapitalEfficiencyGuardian({ ...(config.maxDailyLoss !== undefined ? { maxDailyLoss: config.maxDailyLoss } : {}), ...(config.maxConsecutiveLosses !== undefined ? { maxConsecutiveLosses: config.maxConsecutiveLosses } : {}), maxSimultaneousExposure: this.strategyId === 'over2' && config.flashMode === 'PAIRED' ? 2 : 1, minimumBalance: 0.01 });
        this.dailyResults.forEach(pnl => { this.risk.opened(); this.risk.settled(pnl); });
        this.risk.restoreConsecutiveLosses(0);
        const remainingRisk = this.risk.canOpen(config.stake, this.balance);
        if (!remainingRisk.allowed) return { reset: false, reason: 'Loss lock was not reset because another risk limit still blocks trading: ' + remainingRisk.reason };
        this.consecutiveLosses = 0;
        this.persistedLossStreak = 0;
        this.persistDailyResults();
        this.lastReason = 'Consecutive-loss lock acknowledged and reset. Daily PnL history and daily stop-loss remain active; start separately to resume after fresh market checks.';
        this.phase = 'STOPPED';
        this.publish();
        return { reset: true, reason: this.lastReason };
    }

    stop(reason = 'Bot stopped. Any open contract will continue to settle normally.'): void {
        this.active = false;
        this.stopExecutionClock();
        if (this.strategyId !== 'over2' || this.riskNamespace === 'sniper-direct') this.scanner.stop(this.send);
        if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
        if (this.pending?.buyRequestId || this.pending?.buyRequestIds?.size) this.phase = 'BUYING';
        else if (this.pending) {
            this.forgetProposalSubscriptions(this.pending);
            this.pending = null;
            this.phase = this.activeContract ? 'OPEN_CONTRACT' : (this.connected ? 'STOPPED' : 'OFFLINE');
        } else if (this.activeContract || this.pairedContracts.size) this.phase = 'OPEN_CONTRACT';
        else this.phase = this.connected ? 'STOPPED' : 'OFFLINE';
        this.lastReason = reason;
        this.publish();
    }

    handleMessage(data: any): void {
        if (!data) return;
        if (this.phase === 'REQUESTING_QUOTES' && this.pending && Date.now() - this.pending.createdAt >= (this.sniperParity ? DIAMOND_PROPOSAL_TIMEOUT_MS : this.strategyId === 'over2' ? FLASH_PROPOSAL_RESPONSE_TIMEOUT_MS : this.strategyId === 'parity' ? PARITY_PROPOSAL_RESPONSE_TIMEOUT_MS : PROPOSAL_RESPONSE_TIMEOUT_MS)) {
            this.expirePendingProposals();
        }
        if (data.msg_type === 'balance' && data.balance) {
            const value = Number(data.balance.balance ?? data.balance.amount);
            if (Number.isFinite(value)) {
                this.balance = value;
                if (typeof data.balance.currency === 'string') this.currency = data.balance.currency;
            }
        }

        if (data.msg_type === 'portfolio') {
            const contracts = data.portfolio?.contracts;
            if (Array.isArray(contracts)) {
                this.portfolioReady = contracts.length === 0;
                if (contracts.length) {
                    this.active = false;
                    this.scanner.stop(this.send);
                    this.pending = null;
                    this.lastReason = 'Existing open contract(s) detected. This bot will not trade until the account portfolio is clear.';
                    this.phase = 'WAITING_FOR_PORTFOLIO';
                } else {
                    this.lastReason = `${this.accountType.toUpperCase()} portfolio reconciled: zero open contracts.`;
                    if (this.phase === 'WAITING_FOR_PORTFOLIO') this.phase = 'STOPPED';
                }
            } else {
                this.portfolioReady = false;
                this.lastReason = 'Portfolio response was incomplete; trading remains blocked.';
            }
        }

        const scan = this.scanner.handleMessage(data, this.send);
        if (data.msg_type === 'tick' && scan !== null) {
            const tick = data.tick || {};
            const quote = Number(tick.quote), pip = Number(tick.pip_size);
            const scannedTick = this.scanner.getSamples(String(tick.symbol || '')).slice(-1)[0];
            const digit = Number.isInteger(scannedTick?.digit) ? scannedTick.digit
                : Number.isInteger(pip) && pip >= 0 && pip <= 10 && Number.isFinite(quote)
                    ? Number(quote.toFixed(pip).replace('.', '').slice(-1)) : undefined;
            const integrity = this.integrity.observeTick({ symbol: String(tick.symbol || ''), quote, epoch: Number(tick.epoch), ...(digit !== undefined ? { digit } : {}) });
            if (!integrity.accepted) {
                this.lastReason = 'Trade Integrity rejected a duplicate, stale or invalid live tick: ' + integrity.reason;
                this.publish();
                return;
            }
            // Anomaly flags are diagnostic only. They never predict a digit or add a scan barrier.
            this.lastLiveTickAt = Date.now();
            if ((this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') && digit !== undefined) {
                const symbol = String(tick.symbol || '');
                const epoch = Number(tick.epoch);
                const prior = this.liveDigitStreaks.get(symbol);
                const count = prior && prior.digit === digit && epoch > prior.epoch ? prior.count + 1 : 1;
                this.liveDigitStreaks.set(symbol, { digit, count, epoch });
            }
            // Flash Python receives bounded shadow telemetry asynchronously. It cannot
            // gate, delay, authorize, or submit a Deriv proposal or purchase.
            const tickSymbol = String(data.tick?.symbol ?? '');
            if (this.strategyId === 'over2' && tickSymbol && tickSymbol === this.selectedMarket) {
                this.observeFlashPythonInBackground(tickSymbol);
            }
            // Money Loader routes from this exact accepted Deriv tick. A loss locks
            // the opposite parity for one recovery entry; a win returns control to the
            // next live digit. Never change the chosen side while a quote/order is pending.
            // Money Loader parity is selected from each market's bounded historical parity sample,
            // not from the latest digit. The proposal path below requires a strict >50% share.
            // The final pre-buy gate below requires a fresh, tick-aligned Deriv quote.
        }
        // Historical, discovery and contract-availability responses never authorize an entry.
        if (data.msg_type === 'tick' && scan !== null && this.active) this.tryRequestProposal(
            this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' || (this.strategyId === 'parity' && (this.riskNamespace === 'hybrid-even-odd' || this.sniperParity))
                ? String(data.tick?.symbol ?? '') : undefined);

        if (data.error && this.pending) {
            const requestId = Number(data.req_id);
            if (this.pending.buyRequestIds?.has(requestId)) { this.pending.buyResponses ??= new Set(); this.pending.buyResponses.add(requestId); this.pending.pairFailed = true; this.active = false; this.lastReason = 'One paired purchase was rejected by Deriv. The other leg will be reconciled; no retry will be attempted.'; if ([...this.pending.buyRequestIds.keys()].every(id => this.pending!.buyResponses!.has(id))) this.finishPairedBuyResponses(); this.publish(); return; }
            if (this.pending.buyRequestId === requestId) {
                this.forgetProposalSubscriptions(this.pending);
                this.pending = null;
                if (this.config?.manualEntryOnly) {
                    this.active = false;
                    this.scanner.stop(this.send);
                }
                this.phase = this.active ? 'SCANNING' : 'STOPPED';
                this.lastReason = String(data.error.message || 'Deriv rejected the buy request. No retry will be attempted.');
            } else if (this.phase === 'REQUESTING_QUOTES' && this.pending.requestIds.has(requestId)) {
                this.pending.received.add(requestId);
                this.lastReason = String(data.error.message || 'Deriv rejected a strategy proposal.');
                if (this.allProposalsReceived()) {
                    if (!this.active) { this.forgetProposalSubscriptions(this.pending); this.pending = null; this.phase = 'STOPPED'; this.lastReason = 'Stopped before proposal completion. No purchase was submitted.'; }
                    else this.finishProposalEvaluation();
                }
            }
        }

        if (data.msg_type === 'proposal' && this.pending && this.phase === 'REQUESTING_QUOTES') {
            const requestId = Number(data.req_id);
            const contractType = this.pending.requestIds.get(requestId);
            if (contractType) {
                this.pending.received.add(requestId);
                if (data.subscription?.id) this.pending.subscriptionIds.add(String(data.subscription.id));
                if (data.proposal?.id) {
                    const echo = data.echo_req || {};
                    const receivedQuote: StrategyQuote = {
                        ...data.proposal,
                        streamed: Boolean(data.subscription?.id),
                        contract_type: echo.contract_type,
                        underlying_symbol: echo.underlying_symbol,
                        barrier: echo.barrier,
                        barrier2: echo.barrier2,
                        duration: echo.duration,
                        duration_unit: echo.duration_unit,
                    };
                    const integrityCheck = this.integrity.validateProposal(receivedQuote, {
                        symbol: this.pending.symbol,
                        contractType,
                        ...(this.pending.signalEpoch !== undefined ? { signalEpoch: this.pending.signalEpoch, maxSpotDriftSeconds: 2 } : {}),
                    });
                    if (!integrityCheck.valid) {
                        this.lastReason = 'Trade Integrity discarded the proposal: ' + integrityCheck.reason;
                    } else if ((this.strategyId === 'diffx' && (contractType !== 'DIGITDIFF' || Number(echo.barrier) !== 3 || Number(echo.duration) !== 1 || echo.duration_unit !== 't' || echo.barrier2 !== undefined)) || (this.strategyId === 'apex' && (contractType !== 'DIGITOVER' || Number(echo.barrier) !== 3 || Number(echo.duration) !== 1 || echo.duration_unit !== 't' || echo.barrier2 !== undefined)) || (this.strategyId === 'lite' && (contractType !== 'DIGITUNDER' || Number(echo.barrier) !== 8 || Number(echo.duration) !== 1 || echo.duration_unit !== 't' || echo.barrier2 !== undefined))) {
                        this.lastReason = 'Deriv returned a mismatched Diffx, Apex or Lite contract proposal. That quote is discarded.';
                    } else if (this.strategyId === 'differs9' && (contractType !== 'DIGITDIFF' || Number(echo.barrier) !== 9 || Number(echo.duration) !== 1 || echo.duration_unit !== 't' || echo.barrier2 !== undefined)) {
                        this.lastReason = 'Deriv returned a mismatched Diamond DIGITDIFF barrier 9 proposal. That quote is discarded.';
                    } else if (this.strategyId === 'over2' && (this.pending.config.flashMode === 'AUTO' || this.pending.config.flashMode === 'PAIRED') && ((contractType === 'DIGITOVER' && (Number(echo.barrier) !== 2 || echo.barrier2 !== undefined)) || (contractType === 'DIGITUNDER' && (Number(echo.barrier) !== (this.pending.config.flashMode === 'PAIRED' ? 7 : 8) || echo.barrier2 !== undefined)) || ((contractType === 'DIGITEVEN' || contractType === 'DIGITODD') && (echo.barrier !== undefined || echo.barrier2 !== undefined)))) {
                        this.lastReason = 'Deriv returned an unexpected Flash contract or barrier. That quote is discarded.';
                    } else if (this.strategyId === 'over2' && this.pending.config.flashMode === 'MANUAL' && (String(echo.contract_type) !== contractType || Number(echo.barrier) !== this.pending.flashBarrier || contractType !== (this.pending.flashDirection === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER'))) {
                        this.lastReason = 'Deriv returned an Over/Under proposal with a mismatched direction or barrier. That quote is discarded.';
                    } else {
                        this.pending.quotes[contractType] = receivedQuote;
                    }
                } else {
                    this.lastReason = 'Deriv returned no proposal ID for ' + contractType + '.';
                }
                if (this.allProposalsReceived()) {
                    if (!this.active) { this.forgetProposalSubscriptions(this.pending); this.pending = null; this.phase = 'STOPPED'; this.lastReason = 'Stopped before proposal completion. No purchase was submitted.'; }
                    else this.finishProposalEvaluation();
                }
            }
        }

        if (data.msg_type === 'buy' && this.phase === 'BUYING' && this.pending?.buyRequestIds?.has(Number(data.req_id))) { const reqId=Number(data.req_id); const type=this.pending.buyRequestIds.get(reqId)!; this.pending.buyResponses??=new Set(); this.pending.buyResponses.add(reqId); if(data.buy?.contract_id){const id=String(data.buy.contract_id);const candidate=this.pending.pairCandidates?.get(type);if(candidate){this.pairedContracts.set(id,{id,symbol:candidate.symbol,contractType:type+(type==='DIGITOVER'?' > 2':' < 7')});this.risk.opened();this.send({proposal_open_contract:1,contract_id:data.buy.contract_id,subscribe:1});}else{this.pending.pairFailed=true;this.active=false;}}else{this.pending.pairFailed=true;this.active=false;this.lastReason='A paired buy response had no contract ID. Portfolio reconciliation is required; no retry will be attempted.';}if([...this.pending.buyRequestIds.keys()].every(id=>this.pending!.buyResponses!.has(id)))this.finishPairedBuyResponses();this.publish();return; }
        if (data.msg_type === 'buy' && this.phase === 'BUYING' && this.pending && Number(data.req_id) === this.pending.buyRequestId) {
            if (!data.buy?.contract_id) {
                this.forgetProposalSubscriptions(this.pending);
                this.pending = null;
                this.active = false;
                this.scanner.stop(this.send);
                this.portfolioReady = false;
                this.phase = 'WAITING_FOR_PORTFOLIO';
                this.send({ portfolio: 1, req_id: ++this.requestSequence });
                this.lastReason = 'Buy response had no contract ID. No retry will be attempted; portfolio reconciliation is required before restarting.';
            } else {
                const id = String(data.buy.contract_id);
                const candidate = this.pending.candidate;
                if (!candidate) {
                    this.pending = null;
                    this.active = false;
                    this.scanner.stop(this.send);
                    this.phase = 'STOPPED';
                    this.lastReason = 'Internal candidate reconciliation failed after buy acknowledgement. Stop and reconcile the portfolio.';
                } else {
                    this.forgetProposalSubscriptions(this.pending);
                    this.activeContract = { id, symbol: candidate.symbol, stake: candidate.stake, contractType: candidate.strategyId === 'diffx' ? 'DIGITDIFF barrier 3' : candidate.strategyId === 'apex' ? 'DIGITOVER barrier 3' : candidate.strategyId === 'lite' ? 'DIGITUNDER barrier 8' : candidate.strategyId === 'over2' && (candidate.contractType === 'DIGITOVER' || candidate.contractType === 'DIGITUNDER') ? candidate.contractType + ' ' + (candidate.contractType === 'DIGITOVER' ? '>' : '<') + ' ' + candidate.digitBarrier : candidate.contractType };
                    this.risk.opened();
                    this.pending = null;
                    this.phase = 'OPEN_CONTRACT';
                    this.lastReason = `One ${this.accountType.toUpperCase()} contract opened. Waiting for Deriv settlement.`;
                    this.send({ proposal_open_contract: 1, contract_id: data.buy.contract_id, subscribe: 1 });
                }
            }
        }

        if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract && this.pairedContracts.has(String(data.proposal_open_contract.contract_id))) { if(this.pending?.buyRequestIds&&this.pending.buyResponses?.size!==this.pending.buyRequestIds.size&&data.proposal_open_contract.is_sold){this.pending.earlySettlements??=new Map();this.pending.earlySettlements.set(String(data.proposal_open_contract.contract_id),data.proposal_open_contract);this.publish();return;} const pair=this.pairedContracts.get(String(data.proposal_open_contract.contract_id))!;if(data.subscription?.id)pair.subscriptionId=String(data.subscription.id);if(data.proposal_open_contract.is_sold)this.settlePaired(data.proposal_open_contract); }
        if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract &&
            this.activeContract && String(data.proposal_open_contract.contract_id) === this.activeContract.id) {
            if (data.subscription?.id) this.activeContract.subscriptionId = String(data.subscription.id);
            if (data.proposal_open_contract.is_sold) this.settle(data.proposal_open_contract);
        }

        this.publish();
    }

    /** A lightweight one-second scheduler keeps eligible execution moving even between tick callbacks. */
    private startExecutionClock(): void {
        this.stopExecutionClock();
        this.executionTimer = setInterval(() => {
            if (!this.active) {
                this.stopExecutionClock();
                return;
            }
            // Watchdog discovery and availability requests even when Deriv's socket
            // becomes silent; request-level timeouts must not depend on another tick.
            this.scanner.watchdog(this.send);
            // A lost BUY acknowledgement is an uncertain execution, not a failed trade.
            // Never retry it: stop entries and reconcile the authenticated broker portfolio.
            if (this.phase === 'BUYING' && this.pending?.buyRequestId !== undefined &&
                !this.pending.buyRequestIds && this.pending.buyRequestedAt !== undefined &&
                Date.now() - this.pending.buyRequestedAt >= BUY_RESPONSE_TIMEOUT_MS) {
                this.forgetProposalSubscriptions(this.pending);
                this.pending = null;
                this.active = false;
                this.scanner.stop(this.send);
                this.portfolioReady = false;
                this.phase = 'WAITING_FOR_PORTFOLIO';
                this.lastReason = 'Deriv did not acknowledge the BUY request within 10 seconds. Execution is uncertain, so no retry was sent. Checking the broker portfolio before allowing another trade.';
                this.send({ balance: 1, subscribe: 1, req_id: ++this.requestSequence });
                this.send({ portfolio: 1, req_id: ++this.requestSequence });
                this.stopExecutionClock();
                this.publish();
                return;
            }
            if (!this.scanner.isActive && this.riskNamespace === 'hybrid-even-odd') {
                // A discovery retry cycle is not a session-ending condition for Hybrid.
                // Restart the read-only scanner and continue waiting for fresh verified feeds.
                this.scanner.start(this.send);
                this.lastReason = 'Market discovery refreshed. Waiting for live ticks and verified one-tick EVEN/ODD quotes.';
                this.publish();
                return;
            }
            if (!this.scanner.isActive) {
                this.active = false;
                this.stopExecutionClock();
                const failedMarket = this.scanner.snapshot().find(item => item.reason);
                this.phase = 'STOPPED';
                this.lastReason = failedMarket?.reason || 'Deriv market discovery stopped after bounded retries. Reconnect and restart; no order was sent.';
                this.publish();
                return;
            }
            // Count the entire search cycle, including proposal waits. Only an accepted
            // trade pauses the scan clock; transient phase changes cannot reset the deadline.
            if (this.phase === 'BUYING' || this.phase === 'OPEN_CONTRACT') {
                this.unqualifiedScanElapsedMs = 0;
            } else {
                this.unqualifiedScanElapsedMs += EXECUTION_PULSE_MS;
                if (this.riskNamespace !== 'hybrid-even-odd' && this.strategyId !== 'rise-fall' && this.strategyId !== 'diffx' && this.strategyId !== 'apex' && this.strategyId !== 'lite' && this.unqualifiedScanElapsedMs >= MAX_UNQUALIFIED_SCAN_MS) {
                    this.active = false;
                    this.scanner.stop(this.send);
                    this.stopExecutionClock();
                    this.phase = this.activeContract || this.pairedContracts.size ? 'OPEN_CONTRACT' : 'STOPPED';
                    this.lastReason = 'No qualified, executable signal appeared within the 60-second scan window. Bot paused safely; no trade was forced. Review the market or restart to begin a fresh bounded scan.';
                    this.publish();
                    return;
                }
            }
        }, EXECUTION_PULSE_MS);
    }

    private stopExecutionClock(): void {
        if (this.executionTimer) clearInterval(this.executionTimer);
        this.executionTimer = null;
    }

    private reject(reason: string): { started: false; reason: string } {
        this.lastReason = reason;
        this.publish();
        return { started: false, reason };
    }

    private allProposalsReceived(): boolean {
        return !!this.pending && [...this.pending.requestIds.keys()].every(id => this.pending!.received.has(id));
    }

    private toEngineConfig(symbol: string, config: StrategyBotConfig) {
        return {
            symbol,
            stake: config.stake,
            currency: this.currency,
            barriers: config.barriers,
            flashMode: config.flashMode,
            flashDirection: config.flashDirection,
            flashBarrier: config.flashBarrier,
            durationTicks: config.durationTicks,
            directionMode: config.directionMode,
        };
    }

    private tryRequestProposal(liveSymbol?: string): void {
        if (!this.active || !this.config || !this.portfolioReady || this.pending || this.activeContract || this.pairedContracts.size) return;
        const parityLiveDigitBot = this.strategyId === 'parity' && this.riskNamespace === 'hybrid-even-odd';
        const moneyLoaderParityBot = this.strategyId === 'parity' && this.moneyLoaderParity;
        const digitTriggerBot = this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' || parityLiveDigitBot || moneyLoaderParityBot || (this.strategyId === 'parity' && this.sniperParity);
        if (digitTriggerBot && !liveSymbol) return;
        if ((this.sniperParity || this.strategyId === 'apex') && Date.now() < this.nextEntryAllowedAt) {
            this.phase = 'SCANNING';
            this.lastReason = this.strategyId === 'apex' ? 'Apex recovery cooldown active for three seconds after the last loss.' : 'Diamond risk cooldown active after settlement. Waiting before a new independent live signal.';
            return;
        }
        // Flash AI is tick-driven and already deduplicates each confirmed candle signal;
        // pending/open-contract guards prevent overlap. Do not add an artificial 500ms
        // post-proposal delay to its next eligible live signal.
        const instantFlashUnder8 = this.strategyId === 'over2' && this.config.flashMode === 'MANUAL' && this.config.flashDirection === 'UNDER' && this.config.flashBarrier === 8;
        if (!this.sniperParity && this.strategyId !== 'rise-fall' && !instantFlashUnder8 && Date.now() - this.lastProposalAt < (this.riskNamespace === 'hybrid-even-odd' ? HYBRID_ENTRY_COOLDOWN_MS : COOLDOWN_MS)) return;
        const allMarkets = this.scanner.snapshot();
        let moneyLoaderSelectedSymbol: string | null = null;
        // Score every subscribed index from a fixed 60-tick window. Weak, tied,
        // stale or unsupported markets are skipped; the strongest fresh market wins.
        if (moneyLoaderParityBot && liveSymbol) {
            const nowSeconds = Date.now() / 1000;
            const rankedMarkets = allMarkets
                .filter(item => item.connection === 'SUBSCRIBED')
                .map(item => {
                    const samples = this.scanner.getSamples(item.symbol).slice(-60);
                    const decision = selectMoneyLoaderParity(samples);
                    const latest = samples[samples.length - 1];
                    const age = latest ? nowSeconds - latest.epoch : Infinity;
                    const recoveryRate = this.parityRecoveryContract === 'DIGITEVEN'
                        ? decision.evenRate : this.parityRecoveryContract === 'DIGITODD'
                            ? decision.oddRate : decision.dominantRate;
                    const contract = this.parityRecoveryContract && recoveryRate > 0.46
                        ? this.parityRecoveryContract : decision.contract;
                    const selectedRate = contract === 'DIGITEVEN' ? decision.evenRate
                        : contract === 'DIGITODD' ? decision.oddRate : 0;
                    return { item, samples, decision, latest, age, contract, selectedRate };
                })
                .filter(candidate => candidate.decision.status === 'READY' &&
                    candidate.contract !== null && candidate.selectedRate > 0.46 &&
                    candidate.age >= -2 && candidate.age <= 2 &&
                    candidate.item.availableContracts.includes(candidate.contract))
                .sort((a, b) => b.selectedRate - a.selectedRate ||
                    (b.latest?.epoch ?? 0) - (a.latest?.epoch ?? 0) ||
                    b.item.sampleCount - a.item.sampleCount);
            const strongest = rankedMarkets[0];
            if (!strongest) {
                this.phase = 'SCANNING';
                const current = allMarkets.find(item => item.symbol === liveSymbol);
                const currentDecision = current ? selectMoneyLoaderParity(this.scanner.getSamples(liveSymbol).slice(-60)) : null;
                this.lastReason = currentDecision?.reason
                    ? liveSymbol + ': ' + currentDecision.reason + ' Switching to another available volatility index.'
                    : 'Scanning all 13 Deriv volatility indices for a fresh parity edge above 46%. Weak markets are skipped.';
                return;
            }
            moneyLoaderSelectedSymbol = strongest.item.symbol;
            this.parityContract = strongest.contract!;
            this.selectedContractType = this.parityContract;
            this.selectedMarket = strongest.item.symbol;
        }
        // Flash Over/Under uses a bounded live-digit window for fast barrier selection.
        const minimumSamples = moneyLoaderParityBot ? 30 : parityLiveDigitBot || this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' ? 1 : this.strategyId === 'over2' ? FLASH_OVER_UNDER_MINIMUM_TICKS : this.strategyId === 'rise-fall' ? RISE_FALL_CANDLE_WARMUP_SAMPLES : this.sniperParity ? DIAMOND_MINIMUM_SAMPLES : MINIMUM_SAMPLES;
        const requiredManualContract = this.strategyId === 'over2' && this.config.flashMode === 'MANUAL' ? (this.config.flashDirection === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER') : this.strategyId === 'over2' && this.config.flashMode === 'PAIRED' ? 'PAIRED' : undefined;
        const markets = allMarkets
            .filter(item => (!this.preferredMarket || item.symbol === this.preferredMarket) &&
                (!digitTriggerBot || (moneyLoaderParityBot ? item.symbol === moneyLoaderSelectedSymbol : item.symbol === liveSymbol)) &&
                item.connection === 'SUBSCRIBED' && item.sampleCount >= minimumSamples &&
                marketHasRequiredContracts(this.strategyId, item.availableContracts, this.parityContract, requiredManualContract))
            .sort((a, b) => b.sampleCount - a.sampleCount);
        const market = markets.length ? markets[this.marketCursor % markets.length] : undefined;
        if (market) this.marketCursor = (this.marketCursor + 1) % markets.length;
        if (!market) {
            const verified = allMarkets.filter(item => marketHasRequiredContracts(this.strategyId, item.availableContracts, this.parityContract, requiredManualContract));
            const checked = allMarkets.filter(item => item.connection !== 'DISCOVERING' && item.connection !== 'OFFLINE').length;
            const bestSamples = allMarkets.reduce((best, item) => Math.max(best, item.sampleCount), 0);
            this.phase = 'SCANNING';
            if (!checked) this.lastReason = 'Discovering active Deriv volatility markets and checking this strategy’s contract types.';
            else if (this.strategyId === 'rise-fall' && this.preferredMarket) {
                const selected = allMarkets.find(item => item.symbol === this.preferredMarket);
                const detail = selected?.rejectedContracts.map(item => item.contractType + ': ' + item.reason).join(' ');
                this.lastReason = detail
                    ? this.preferredMarket + ' contract check: ' + detail
                    : this.preferredMarket + ': waiting for Deriv to verify at least one CALL/PUT contract and its tick duration.';
            } else if (requiredManualContract && this.preferredMarket && allMarkets.some(item => item.symbol === this.preferredMarket && item.connection === 'SUBSCRIBED')) {
                this.lastReason = this.preferredMarket + ': Deriv has not verified the selected manual ' + (requiredManualContract === 'DIGITOVER' ? 'Over' : 'Under') + ' contract for one tick. No substitute contract will be purchased.';
            } else if (!verified.length) this.lastReason = 'Deriv has not confirmed an eligible contract on the checked markets. Unsupported contracts are skipped; no order is sent.';
            else this.lastReason = `Contract availability is confirmed on ${verified.length} market(s). Waiting for the next fresh strategy entry digit; current history: ${bestSamples} ticks.`;
            return;
        }
        const samples = this.scanner.getSamples(market.symbol);
        // Repetition, digit recognition and AI ranking are published by the single
        // background-intelligence coordinator. They are advisory only and must not
        // run a second time here or delay the authenticated quote/execution path.
        if (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') {
            const latest = samples[samples.length - 1];
            const ageSeconds = latest ? Date.now() / 1000 - latest.epoch : Infinity;
            if (!latest || !Number.isInteger(latest.digit) || ageSeconds < -2 || ageSeconds > 2) {
                this.phase = 'SCANNING'; this.lastReason = market.symbol + ': waiting for a fresh live final digit.'; return;
            }
            const liveStreak = this.liveDigitStreaks.get(market.symbol);
            const liveTickAligned = Boolean(liveStreak && liveStreak.digit === latest.digit && liveStreak.epoch === latest.epoch);
            const triggered = this.strategyId === 'diffx' ? Boolean(liveTickAligned && liveStreak && liveStreak.count >= 2)
                : this.strategyId === 'apex' ? liveTickAligned && latest.digit === 5 : liveTickAligned && (latest.digit === 8 || latest.digit === 9);
            if (!triggered) {
                this.phase = 'SCANNING';
                this.lastReason = this.strategyId === 'diffx' ? 'Diffx is waiting for two consecutive identical live final digits.' : this.strategyId === 'apex' ? 'Apex is waiting for the exact live trigger digit 5.' : 'Lite is waiting for a fresh live final digit 8 or 9.';
                return;
            }
            const signalKey = market.symbol + ':' + latest.epoch + ':' + latest.digit + ':' + this.strategyId;
            if (signalKey === this.lastDigitBotSignalKey) return;
            this.lastDigitBotSignalKey = signalKey;
            this.selectedContractType = this.strategyId === 'diffx' ? 'DIGITDIFF barrier 3' : this.strategyId === 'apex' ? 'DIGITOVER barrier 3' : 'DIGITUNDER barrier 8';
            this.lastReason = this.strategyId === 'diffx' ? 'Repeated live digit confirmed. Requesting a fresh one-tick DIGITDIFF barrier 3 quote.' : this.strategyId === 'apex' ? 'Exact live trigger digit 5 confirmed. Requesting a fresh one-tick DIGITOVER barrier 3 quote.' : 'Live trigger digit 8 or 9 confirmed. Requesting a fresh one-tick DIGITUNDER barrier 8 quote.';
        }
        if (this.strategyId === 'rise-fall') {
            const latest = samples[samples.length - 1];
            const ageSeconds = latest ? Date.now() / 1000 - latest.epoch : Infinity;
            if (!latest || ageSeconds < -2 || ageSeconds > 2) {
                this.phase = 'SCANNING';
                this.lastReason = market.symbol + ': waiting for a fresh live tick before evaluating CALL/PUT.';
                return;
            }
            const candle = analyzeCandlestickIntelligence(samples);
            const manualDirection = this.config.directionMode === 'CALL' || this.config.directionMode === 'PUT' ? this.config.directionMode : null;
            if ((!manualDirection && (!candle.ready || candle.direction === 'NEUTRAL')) ||
                (manualDirection && !latest)) {
                this.phase = 'SCANNING';
                this.lastReason = manualDirection
                    ? 'Manual ' + manualDirection + ' selected. Waiting for one fresh live tick before requesting its Deriv quote.'
                    : 'Quantum AI is waiting for the next fresh five-tick candle with a clear direction.';
                return;
            }
            // AUTO always follows the latest fresh five-tick candle. Do not pin
            // the next entry to the opposite side after a loss: that stale
            // recovery lock can leave a healthy live scanner waiting indefinitely.
            const direction = manualDirection ?? candle.direction;
            const signalKey = market.symbol + ':' + latest.epoch + ':' + direction;
            if (signalKey === this.lastRiseFallSignalKey) return;
            this.lastRiseFallSignalKey = signalKey;
            this.selectedContractType = direction;
            this.lastReason = 'Fresh live-tick ' + direction + ' manual entry confirmed. Requesting the configured Deriv quote.';
        }
        let flashPrediction: FlashLivePrediction | undefined;
        if (this.strategyId === 'over2') {
            const latest = samples[samples.length - 1];
            const ageSeconds = latest ? Date.now() / 1000 - latest.epoch : Infinity;
            if (!latest || ageSeconds < -2 || ageSeconds > 2) {
                this.phase = 'SCANNING';
                this.lastReason = market.symbol + ': waiting for a fresh live tick; stale ticks cannot initiate Over/Under trades.';
                return;
            }
            if (this.config.flashMode === 'PAIRED') {
                if (!isSniperEntryDigit(latest.digit)) {
                    this.phase = 'SCANNING';
                    this.lastReason = 'Waiting for the next actual live tick digit 3, 4, 5 or 6 on ' + market.symbol + '. No prediction or history warm-up is used.';
                    return;
                }
            }
            else {
                const direction = this.config.flashMode === 'MANUAL' ? this.config.flashDirection! : 'UNDER';
                const barrier = this.config.flashMode === 'MANUAL' ? this.config.flashBarrier! : 8;
                if (this.config.flashMode === 'MANUAL') {
                    flashPrediction = { direction, barrier };
                }

            }
            const signalKey = market.symbol + ':' + latest.epoch + ':' + latest.digit + ':' + (flashPrediction?.direction || this.config.flashMode || 'AUTO');
            if (signalKey === this.lastSniperSignalKey) return;
            this.lastSniperSignalKey = signalKey;
            this.selectedContractType = this.config.flashMode === 'PAIRED' ? 'PAIRED OVER 2 / UNDER 7' : this.config.flashMode === 'AUTO' ? 'AUTO' : (flashPrediction!.direction === 'OVER' ? 'DIGITOVER > ' : 'DIGITUNDER < ') + flashPrediction!.barrier;
            this.lastReason = this.config.flashMode === 'PAIRED' ? 'SIGNAL FOUND. Validating both fresh one-tick quotes for one combined stake.' : this.config.flashMode === 'AUTO' ? 'Entry confirmation found. Requesting fresh one-tick quotes.' : 'Manual ' + flashPrediction!.direction + ' ' + flashPrediction!.barrier + ' entry confirmed. Checking its fresh one-tick quote.';
        }
        if (this.strategyId === 'flash-combo') {
            const flashSniper = this.evaluateHybridAnalysis(samples);
            if (!flashSniper.sniper.entryReady) {
                this.phase = 'SCANNING';
                this.lastReason = 'Flash AI sniper is standing aside: ' + flashSniper.sniper.reason;
                return;
            }
        }
        const isSniperParity = this.strategyId === 'differs9' && this.sniperParity;
        if (isSniperParity) {
            const latest = samples[samples.length - 1];
            if (latest.digit !== 9) {
                this.phase = 'SCANNING';
                this.lastReason = 'Diamond is waiting for the exact live entry digit 9. No other digit can trigger a purchase.';
                return;
            }
            const signalKey = market.symbol + ':' + latest.epoch + ':DIFFERS_9';
            if (signalKey === this.lastSniperSignalKey) return;
            this.lastSniperSignalKey = signalKey;
            this.selectedContractType = 'DIGITDIFF barrier 9';
            this.lastReason = 'ENTRY 9 CONFIRMED. Requesting one fresh one-tick DIGITDIFF quote with barrier 9.';
        }
        // Diamond's sole entry trigger is a verified live digit 9.
        const martingaleLossCount = this.riskNamespace === 'hybrid-even-odd' ? this.sessionMartingaleLosses : this.consecutiveLosses;
        const martingaleStep = this.config.martingale
            ? Math.min(martingaleLossCount, Math.max(0, Math.min(this.config.maxConsecutiveLosses ?? 4, 4) - 1))
            : 0;
        // Apply the cent-rounded helper only to Hybrid. Preserve every other bot's
        // pre-existing progression and stake precision unchanged.
        const progressedStake = this.strategyId === 'parity' && !this.sniperParity
            ? calculateMartingaleStake(this.config.stake, this.riskNamespace === 'hybrid-even-odd' ? this.sessionMartingaleLosses : this.consecutiveLosses, this.config.martingale === true, this.config.maxConsecutiveLosses ?? 3)
            : this.config.stake * Math.pow(1.5, martingaleStep);
        // For Flash Under 7, cap recovery progression to the remaining configured
        // daily-loss budget instead of stopping early when a full 1.5x step is too large.
        // If even the capped amount is below the minimum stake, the normal risk gate stops safely.
        const remainingFlashLossBudget = this.strategyId === 'over2' && this.config.flashMode === 'MANUAL' &&
            this.config.flashDirection === 'UNDER' && this.config.flashBarrier === 7 && this.config.maxDailyLoss !== undefined
            ? Math.floor((this.config.maxDailyLoss + this.dailyNet + 1e-9) * 100) / 100
            : Infinity;
        let totalTradeStake = Math.min(progressedStake, remainingFlashLossBudget);
        if (this.config.maxDailyLoss !== undefined) {
            // Keep the run active after an individual loss by reducing the next
            // stake to the remaining configured loss budget, rather than blocking
            // a full-size stake and leaving the bot appearing permanently idle.
            totalTradeStake = capStakeToRemainingDailyLoss(totalTradeStake, this.config.maxDailyLoss, this.dailyNet);
        }
        if (this.strategyId === 'apex') {
            const recoveryStake = this.config.stake * Math.pow(2, Math.min(this.apexRecoveryLevel, 3));
            totalTradeStake = Math.min(recoveryStake, (this.balance ?? 0) / 25);
            if (this.balance !== null && this.balance <= this.botSessionStartBalance * 0.4) { this.active = false; this.scanner.stop(this.send); this.phase = 'STOPPED'; this.lastReason = 'Apex 40% starting-balance floor reached. New purchases are blocked.'; return; }
        } else if (this.strategyId === 'lite') {
            const recoveryStake = this.liteLastLostStake > 0 ? this.liteLastLostStake * 2 + this.config.stake : this.config.stake;
            totalTradeStake = Math.min(recoveryStake, (this.balance ?? 0) / 25);
        }
        if ((digitTriggerBot || this.config.maxDailyLoss !== undefined) && totalTradeStake < 0.35) {
            this.active = false; this.scanner.stop(this.send); this.phase = 'STOPPED';
            this.lastReason = 'The remaining daily-loss budget or balance-based stake cap is below Deriv minimum stake 0.35. Trading stopped safely without exceeding the configured loss limit.';
            return;
        }
        const tradeConfig = { ...this.config, stake: this.strategyId === 'over2' && this.config.flashMode === 'PAIRED' ? totalTradeStake / 2 : totalTradeStake };
        const pairLegStakes = new Map<StrategyContractType, number>(); if (this.strategyId === 'over2' && this.config.flashMode === 'PAIRED') { const minor = Math.round(totalTradeStake * 100); pairLegStakes.set('DIGITOVER', Math.ceil(minor / 2) / 100); pairLegStakes.set('DIGITUNDER', Math.floor(minor / 2) / 100); }
        const engineConfig = this.toEngineConfig(market.symbol, tradeConfig);
        let requests: Record<string, unknown>[];
        try {
            requests = this.strategyId === 'over2' && this.config.flashMode === 'PAIRED' ? (['DIGITOVER','DIGITUNDER'] as const).flatMap(type => buildStrategyProposalRequests('over2', { ...engineConfig, stake: pairLegStakes.get(type)!, flashMode: 'PAIRED' }).filter(request => request.contract_type === type)) : this.strategyId === 'over2' ? buildStrategyProposalRequests('over2', { ...engineConfig, flashMode: this.config.flashMode, ...(flashPrediction ? { flashDirection: flashPrediction.direction, flashBarrier: flashPrediction.barrier } : {}) })
                : buildStrategyProposalRequests(this.strategyId, engineConfig);
            if (this.strategyId === 'parity' && parityLiveDigitBot) {
                requests = requests.filter(request => request.contract_type === this.parityContract && market.availableContracts.includes(String(request.contract_type)));
                if (requests.length !== 1) {
                    this.phase = 'SCANNING';
                    this.lastReason = market.symbol + ': waiting for Deriv to verify the live-digit-selected ' + this.parityContract + ' one-tick contract. No substitute side will be purchased.';
                    return;
                }
            }
            if (this.strategyId === 'over2') {
                // Only request contract types Deriv verified for this exact market.
                // AUTO still compares every supported leg; MANUAL requires its chosen leg.
                requests = requests.filter(request => market.availableContracts.includes(String(request.contract_type)));
                if (!requests.length) {
                    this.phase = 'SCANNING';
                    this.lastReason = this.config.flashMode === 'MANUAL'
                        ? 'The selected manual contract is not available on this market. Scanning continues without submitting an order.'
                        : 'No supported Flash one-tick contracts are available on this market. Scanning continues.';
                    return;
                }
            }
            if (this.strategyId === 'rise-fall') {
                const signalDirection = this.selectedContractType;
                requests = requests.filter(request => request.contract_type === signalDirection);
                if (signalDirection && !market.availableContracts.includes(signalDirection)) {
                    if (this.config.manualEntryOnly) {
                        this.active = false;
                        this.scanner.stop(this.send);
                        this.phase = 'STOPPED';
                        this.lastReason = market.symbol + ': Deriv has not verified manual ' + signalDirection + ' for this duration. Manual entry stopped; no order was sent.';
                    } else {
                        this.phase = 'SCANNING';
                        this.lastReason = market.symbol + ': Deriv has not verified ' + signalDirection + ' for this duration. Waiting for a fresh candle matching an available direction; no order was sent.';
                    }
                    return;
                }
                if (!signalDirection) {
                    throw new Error('Quantum AI has no selected CALL/PUT direction. No order was submitted.');
                }
                if (requests.length !== 1 || !market.availableContracts.includes(signalDirection) ||
                    Number(requests[0].duration) !== (this.config.durationTicks ?? 5) || requests[0].duration_unit !== 't') {
                    throw new Error('Quantum AI direction lock: the selected CALL/PUT contract must be Deriv-verified and match the configured tick duration. No order was submitted.');
                }
            }
            if (this.strategyId === 'differs9' && this.sniperParity) {
                requests = requests.filter(request => request.contract_type === 'DIGITDIFF' && Number(request.barrier) === 9);
                if (requests.length !== 1 || !market.availableContracts.includes('DIGITDIFF')) throw new Error('Diamond firewall: one verified DIGITDIFF barrier 9 quote is required.');
            } else if (this.strategyId === 'parity' && this.parityContract !== 'BOTH') {
                requests = requests.filter(request => request.contract_type === this.parityContract);
                if (requests.length !== 1) throw new Error('Parity contract firewall: only the configured parity contract may be requested.');
            }
            if (this.strategyId === 'over2') {
                const expected = requests.map(request => String(request.contract_type));
                const allowed = this.config.flashMode === 'AUTO' ? ['DIGITOVER','DIGITUNDER','DIGITEVEN','DIGITODD'] : this.config.flashMode === 'PAIRED' ? ['DIGITOVER','DIGITUNDER'] : [flashPrediction?.direction === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER'];
                const valid = requests.every(request => allowed.includes(String(request.contract_type)) &&
                    Number(request.duration) === 1 && request.duration_unit === 't' &&
                    (request.contract_type === 'DIGITOVER'
                        ? Number(request.barrier) === (this.config.flashMode === 'AUTO' || this.config.flashMode === 'PAIRED' ? 2 : flashPrediction?.barrier) && !('barrier2' in request)
                        : request.contract_type === 'DIGITUNDER'
                            ? Number(request.barrier) === (this.config.flashMode === 'AUTO' ? 8 : this.config.flashMode === 'PAIRED' ? 7 : flashPrediction?.barrier) && !('barrier2' in request)
                            : (request.contract_type === 'DIGITEVEN' || request.contract_type === 'DIGITODD') && !('barrier' in request) && !('barrier2' in request)));
                if (!expected.length || expected.some(type => !allowed.includes(type)) || !valid) throw new Error('Flash AI safety lock: only the configured Deriv-verified one-tick Flash contracts and fixed barriers are permitted.');
            }
            // Flash Combo is isolated to Volatility 10 (1s) and its four fixed contracts.
            if (this.strategyId === 'flash-combo') {
                const expected = ['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'];
                const actual = requests.map(request => String(request.contract_type));
                const barriersValid = requests.every(request =>
                    request.contract_type === 'DIGITOVER' ? String(request.barrier) === '2' && !('barrier2' in request) :
                    request.contract_type === 'DIGITUNDER' ? String(request.barrier) === '8' && !('barrier2' in request) :
                    !('barrier' in request) && !('barrier2' in request));
                if (actual.length !== expected.length || expected.some(type => !actual.includes(type)) ||
                    requests.some(request => Number(request.duration) !== 1 || request.duration_unit !== 't') || !barriersValid || market.symbol !== '1HZ10V') {
                    throw new Error('Flash AI safety lock: only one-tick Over 2, Under 8, CALL and PUT proposals on 1HZ10V are permitted.');
                }
            }
            // Hard isolation: Rise/Fall may only ever request CALL and PUT.
            // Never allow a digit contract or an Over 2 barrier into this session.
            if (this.strategyId === 'differs9' && this.sniperParity && (requests.length !== 1 || String(requests[0]?.contract_type) !== 'DIGITDIFF' || Number(requests[0]?.barrier) !== 9 || Number(requests[0]?.duration) !== 1 || requests[0]?.duration_unit !== 't')) {
                throw new Error('Diamond safety lock: only one-tick DIGITDIFF barrier 9 proposals are permitted.');
            }
            if (this.strategyId === 'parity') {
                // Diamond evaluates both fresh one-tick parity quotes before the
                // chronological holdout engine selects the single eligible side.
                // Other parity modes remain restricted to their configured leg.
                const expected = this.parityContract === 'BOTH'
                    ? ['DIGITEVEN', 'DIGITODD']
                    : [this.parityContract];
                const actual = requests.map(request => String(request.contract_type));
                if (actual.length !== expected.length || expected.some(type => !actual.includes(type)) || requests.some(request => Number(request.duration) !== 1 || request.duration_unit !== 't' || 'barrier' in request || 'barrier2' in request)) throw new Error('Even/Odd safety lock: only the configured one-tick, barrier-free parity contracts are permitted.');
            }
            if (this.strategyId === 'rise-fall') {
                const actual = requests.map(request => String(request.contract_type));
                if (actual.length !== 1 || actual[0] !== this.selectedContractType ||
                    Number(requests[0].duration) !== (this.config.durationTicks ?? 5) || requests[0].duration_unit !== 't' ||
                    'barrier' in requests[0] || 'barrier2' in requests[0]) {
                    throw new Error('Quantum AI safety lock: exactly one candle-confirmed, barrier-free CALL or PUT proposal matching the configured tick duration is permitted.');
                }
            }
        } catch (error) {
            this.active = false;
            this.scanner.stop(this.send);
            this.phase = 'STOPPED';
            this.lastReason = error instanceof Error ? error.message : 'Strategy proposal configuration is invalid.';
            return;
        }
        const requestIds = new Map<number, StrategyContractType>();
        const outboundRequests: Record<string, unknown>[] = [];
        requests.forEach((request, index) => {
            const contractType = String(request.contract_type) as StrategyContractType;
            const reqId = ++this.requestSequence;
            requestIds.set(reqId, contractType);
            outboundRequests.push({ ...request, req_id: reqId });
        });
        const proposalSignalTick = samples[samples.length - 1];
        this.pending = {
            symbol: market.symbol, samples, config: tradeConfig, requestIds, received: new Set(),
            quotes: {}, subscriptionIds: new Set(), createdAt: Date.now(),
            ...(this.strategyId === 'over2' && flashPrediction ? { flashDirection: flashPrediction.direction, flashBarrier: flashPrediction.barrier } : {}),
            ...(this.strategyId === 'over2' && this.config.flashMode === 'PAIRED' ? { pairLegStakes } : {}),
            ...((isSniperParity || this.strategyId === 'over2' || this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' || parityLiveDigitBot) && proposalSignalTick ? {
                signalDigit: proposalSignalTick.digit,
                signalEpoch: proposalSignalTick.epoch,
            } : {}),
            ...(parityLiveDigitBot ? { parityContract: this.parityContract as 'DIGITEVEN' | 'DIGITODD' } : {}),
        };
        this.lastProposalAt = Date.now();
        this.selectedMarket = market.symbol;
        if (this.proposalTimeout) clearTimeout(this.proposalTimeout);
        this.proposalTimeout = setTimeout(() => this.expirePendingProposals(), this.sniperParity ? DIAMOND_PROPOSAL_TIMEOUT_MS : this.strategyId === 'over2' ? FLASH_PROPOSAL_RESPONSE_TIMEOUT_MS : this.strategyId === 'parity' ? PARITY_PROPOSAL_RESPONSE_TIMEOUT_MS : PROPOSAL_RESPONSE_TIMEOUT_MS);
        this.phase = 'REQUESTING_QUOTES';
        this.lastReason = 'Checking live executable quotes for the selected strategy.';
        const sent = outboundRequests.every(request => this.send(request));
        if (!sent) {
            if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
            this.forgetProposalSubscriptions(this.pending);
            this.pending = null;
            this.phase = 'SCANNING';
            this.lastReason = 'Proposal request could not be sent. No purchase was submitted.';
        }
    }

    private expirePendingProposals(): void {
        const pending = this.pending;
        if (!pending || this.phase !== 'REQUESTING_QUOTES') return;
        if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
        const missing = [...pending.requestIds.entries()]
            .filter(([id]) => !pending.received.has(id))
            .map(([, type]) => type);
        this.forgetProposalSubscriptions(pending);
        this.pending = null;
        if (this.config?.manualEntryOnly) {
            this.active = false;
            this.scanner.stop(this.send);
        }
        this.phase = this.active ? 'SCANNING' : 'STOPPED';
        this.lastReason = `Deriv proposal timed out after ${this.sniperParity ? '8' : this.strategyId === 'over2' ? '5' : this.strategyId === 'parity' ? '2' : Math.round(PROPOSAL_RESPONSE_TIMEOUT_MS / 1000)} seconds for ${missing.join(' and ') || 'an unknown contract'}. No purchase was sent; ${this.config?.manualEntryOnly ? 'manual entry stopped.' : 'scanning will continue.'}`;
        this.publish();
    }

    private finishProposalEvaluation(): void {
        if (!this.pending || !this.config) return;
        if (this.strategyId === 'over2' && this.pending.config.flashMode === 'PAIRED') { this.finishPairedProposalEvaluation(); return; }
        if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
        const pending = this.pending;
        const latestSamples = this.scanner.getSamples(pending.symbol);
        // Other strategy families retain the generic regime re-check. Parity
        // relies on its own holdout evidence and fresh streamed proposals.
        if (this.strategyId !== 'parity' && this.strategyId !== 'differs9' && this.strategyId !== 'flash-combo' && this.strategyId !== 'over2' && this.strategyId !== 'diffx' && this.strategyId !== 'apex' && this.strategyId !== 'lite') {
            const regimeGate = evaluateMarketRegimeEntryGate(toRegimeTicks(latestSamples));
            if (!regimeGate.allowed) {
                this.lastReason = 'Market Regime Intelligence changed before purchase; no contract was bought. ' + regimeGate.reason;
                this.forgetProposalSubscriptions(pending);
                this.pending = null;
                this.phase = this.active ? 'SCANNING' : 'STOPPED';
                this.publish();
                return;
            }
        }
        const latestSample = latestSamples[latestSamples.length - 1];
        const latestAgeSeconds = latestSample ? Date.now() / 1000 - latestSample.epoch : Infinity;
        if (!latestSample || !Number.isInteger(latestSample.digit) || latestAgeSeconds < -2 || latestAgeSeconds > (this.sniperParity && this.strategyId === 'differs9' ? DIAMOND_QUOTE_FRESHNESS_SECONDS : 5)) {
            this.lastReason = 'Latest market tick is missing or stale; discarding this quote pair and continuing the scan.';
            this.forgetProposalSubscriptions(pending);
            this.pending = null;
            this.phase = this.active ? 'SCANNING' : 'STOPPED';
            this.publish();
            return;
        }
        if (this.strategyId === 'parity' && this.riskNamespace === 'hybrid-even-odd') {
            const originalSignal = pending.samples[pending.samples.length - 1];
            const selectedParity = pending.parityContract;
            const selectedQuote = selectedParity ? pending.quotes[selectedParity] : undefined;
            const quoteSpot = Number(selectedQuote?.spot_time);
            const parityWindow = latestSamples.slice(-60);
            const evenRate = parityWindow.length ? parityWindow.filter(sample => sample.digit % 2 === 0).length / parityWindow.length : 0;
            const selectedRate = selectedParity === 'DIGITEVEN' ? evenRate : 1 - evenRate;
            // A newer genuine tick may arrive while Deriv returns the proposal.
            // Accept forward movement of at most two seconds; never require the
            // original tick to remain the latest sample.
            const signalStillFresh = Boolean(originalSignal && latestSample &&
                Number.isInteger(latestSample.digit) &&
                latestSample.epoch >= originalSignal.epoch &&
                latestSample.epoch - originalSignal.epoch <= 2 &&
                Date.now() / 1000 - latestSample.epoch >= -2 &&
                Date.now() / 1000 - latestSample.epoch <= 2);
            const digitMatchesSelection = parityWindow.length >= 30 && selectedRate > (this.moneyLoaderParity ? 0.46 : 0.5);
            const quoteMatchesSignal = Number.isFinite(quoteSpot) && pending.signalEpoch !== undefined &&
                Math.abs(quoteSpot - pending.signalEpoch) <= 2 && Math.abs(Date.now() / 1000 - quoteSpot) <= 2;
            if (!selectedParity || !selectedQuote?.id || selectedQuote.streamed !== true || !signalStillFresh || !digitMatchesSelection || !quoteMatchesSignal ||
                Number(selectedQuote.duration) !== 1 || selectedQuote.duration_unit !== 't' || selectedQuote.barrier !== undefined || selectedQuote.barrier2 !== undefined) {
                this.lastReason = 'Money Loader final check rejected a stale tick, wrong parity or mismatched one-tick Deriv quote. No purchase was sent.';
                this.forgetProposalSubscriptions(pending);
                this.pending = null;
                this.phase = this.active ? 'SCANNING' : 'STOPPED';
                this.publish();
                return;
            }
        }
        let evaluation = evaluateStrategyEngine(
            this.strategyId,
            pending.samples,
            pending.quotes,
            {
                ...this.toEngineConfig(pending.symbol, pending.config),
                ...(this.strategyId === 'over2' || this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' ? { flashMode: pending.config.flashMode, flashDirection: pending.flashDirection, flashBarrier: pending.flashBarrier, diagnosticEvidenceOnly: true } : {}),
                ...(this.strategyId === 'differs9' && this.sniperParity ? { allowedContracts: ['DIGITDIFF'] as const, diagnosticEvidenceOnly: true } : this.strategyId === 'parity' && pending.parityContract ? { allowedContracts: [pending.parityContract] as const, diagnosticEvidenceOnly: true } : this.strategyId === 'rise-fall' && this.riseFallNextDirection ? { allowedContracts: [this.riseFallNextDirection] as const } : {}),
            },
        );
        if (this.strategyId === 'differs9' && this.sniperParity) {
            const selected = evaluation.candidate;
            evaluation = { ...evaluation, candidate: selected?.contractType === 'DIGITDIFF' && selected.digitBarrier === 9 ? selected : null,
                reason: selected?.contractType === 'DIGITDIFF' && selected.digitBarrier === 9
                    ? 'Diamond selected the fixed DIGITDIFF barrier 9 contract after the exact live entry digit 9.'
                    : 'Diamond is standing aside because the DIGITDIFF barrier 9 quote did not pass validation.' };
        }
        const candidate = evaluation.candidate;
        if ((this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') && candidate) {
            const original = pending.samples[pending.samples.length - 1];
            const quoteType: StrategyContractType = this.strategyId === 'diffx' ? 'DIGITDIFF' : this.strategyId === 'apex' ? 'DIGITOVER' : 'DIGITUNDER';
            const quote = pending.quotes[quoteType];
            const spot = Number(quote?.spot_time);
            const signalFresh = Boolean(original && latestSample && original.epoch === pending.signalEpoch && latestSample.epoch === original.epoch && latestSample.digit === pending.signalDigit && Date.now() / 1000 - original.epoch >= -2 && Date.now() / 1000 - original.epoch <= 2);
            const liveStreak = this.liveDigitStreaks.get(pending.symbol);
            const expectedDigit = this.strategyId === 'apex' ? pending.signalDigit === 5 && Boolean(liveStreak && liveStreak.digit === 5 && liveStreak.epoch === pending.signalEpoch) : this.strategyId === 'lite' ? (pending.signalDigit === 8 || pending.signalDigit === 9) && Boolean(liveStreak && liveStreak.digit === pending.signalDigit && liveStreak.epoch === pending.signalEpoch) : Number.isInteger(pending.signalDigit) && Boolean(liveStreak && liveStreak.digit === pending.signalDigit && liveStreak.count >= 2 && liveStreak.epoch === pending.signalEpoch);
            const barrier = this.strategyId === 'diffx' ? 3 : this.strategyId === 'apex' ? 3 : 8;
            if (!signalFresh || !expectedDigit || !quote?.id || quote.streamed !== true || !Number.isFinite(spot) || pending.signalEpoch === undefined || Math.abs(spot - pending.signalEpoch) > 2 || Math.abs(Date.now() / 1000 - spot) > 2 || Number(quote.barrier) !== barrier || Number(quote.duration) !== 1 || quote.duration_unit !== 't') {
                this.lastReason = 'Digit bot final execution check rejected a stale or mismatched trigger/quote. No purchase was sent.';
                this.forgetProposalSubscriptions(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED'; this.publish(); return;
            }
        }
        if (this.strategyId === 'over2' && candidate) {
            const flashQuote = pending.quotes[candidate.contractType];
            const quoteSpotTime = Number(flashQuote?.spot_time);
            const quoteAgeSeconds = Date.now() / 1000 - quoteSpotTime;
            const latestAgeSeconds = latestSample ? Date.now() / 1000 - latestSample.epoch : Infinity;
            const signalStillFresh = Boolean(latestSample && pending.signalEpoch !== undefined && latestSample.epoch >= pending.signalEpoch && latestSample.epoch - pending.signalEpoch <= 2);
            const predictionStillMatches = pending.config.flashMode === 'AUTO'
                ? (candidate.contractType === 'DIGITOVER' ? candidate.digitBarrier === 2 && pending.signalDigit === 0 : candidate.contractType === 'DIGITUNDER' ? candidate.digitBarrier === 8 && pending.signalDigit === 1 : candidate.contractType === 'DIGITEVEN' || candidate.contractType === 'DIGITODD')
                : candidate.contractType === (pending.flashDirection === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER') && candidate.digitBarrier === pending.flashBarrier && (pending.flashDirection !== 'UNDER' || pending.flashBarrier !== 8 || pending.signalDigit === 9);
            if (!latestSample || !signalStillFresh || !predictionStillMatches || latestAgeSeconds < -2 || latestAgeSeconds > 2 || !Number.isFinite(quoteSpotTime) || pending.signalEpoch === undefined || Math.abs(quoteSpotTime - pending.signalEpoch) > 2 || quoteAgeSeconds < -2 || quoteAgeSeconds > 2) {
                this.lastReason = 'Flash final check failed: entry confirmation, selected contract or tick-aligned Deriv quote is stale or mismatched. No purchase was sent.';
                this.forgetProposalSubscriptions(pending);
                this.pending = null;
                this.phase = this.active ? 'SCANNING' : 'STOPPED';
                this.publish();
                return;
            }
            this.lastReason = pending.config.flashMode === 'AUTO' ? 'Flash selected ' + candidate.contractType + ' after comparing all four fresh quotes; entry confirmation and quote timestamps are aligned.' : 'Flash live prediction ' + pending.flashDirection + ' ' + pending.flashBarrier + ' and its fresh one-tick Deriv quote are tick-aligned; final account-risk checks are next.';
        }
        if (this.strategyId === 'flash-combo' && candidate) {
            const currentSamples = this.scanner.getSamples(pending.symbol);
            const originalSignal = pending.samples[pending.samples.length - 1];
            const latestSignal = currentSamples[currentSamples.length - 1];
            const finalFlashSniper = this.evaluateHybridAnalysis(currentSamples);
            if (!latestSignal || !originalSignal || latestSignal.epoch !== originalSignal.epoch ||
                latestSignal.digit !== originalSignal.digit || !finalFlashSniper.sniper.entryReady) {
                this.lastReason = 'Flash AI final Sniper check failed: live signal changed or the market/timing filter is no longer ready. Proposal discarded; no purchase sent.';
                this.forgetProposalSubscriptions(pending);
                this.pending = null;
                this.phase = this.active ? 'SCANNING' : 'STOPPED';
                this.publish();
                return;
            }
        }
        if (candidate && this.strategyId === 'differs9' && this.sniperParity) {
            const quote = pending.quotes.DIGITDIFF;
            const quotedSpotTime = Number(quote?.spot_time);
            const quoteAgeSeconds = Date.now() / 1000 - quotedSpotTime;
            const latestTickFresh = latestAgeSeconds >= -2 && latestAgeSeconds <= 2;
            const signalAgeSeconds = pending.signalEpoch === undefined ? Infinity : Date.now() / 1000 - pending.signalEpoch;
            const signalTickFresh = signalAgeSeconds >= -2 && signalAgeSeconds <= 2;
            const quoteMatchesSignal = Number.isFinite(quotedSpotTime) && pending.signalEpoch !== undefined && Math.abs(quotedSpotTime - pending.signalEpoch) <= 2;
            const sameEntrySignal = latestSample?.digit === 9 && pending.signalDigit === 9 && latestSample.epoch === pending.signalEpoch;
            if (!sameEntrySignal || !signalTickFresh || !latestTickFresh || !quoteMatchesSignal || !quote?.id || quote.streamed !== true || Number(quote.barrier) !== 9 || quoteAgeSeconds < -2 || quoteAgeSeconds > 2) {
                this.lastReason = 'Diamond guard: the exact live entry digit 9 and its fresh one-tick DIGITDIFF barrier 9 quote must remain aligned. No trade was sent.';
                this.forgetProposalSubscriptions(pending); this.pending = null;
                this.phase = this.active ? 'SCANNING' : 'STOPPED'; this.publish(); return;
            }
            this.lastReason = 'Entry digit 9 confirmed; fresh one-tick DIGITDIFF barrier 9 quote is tick-aligned. Final account-risk checks are next.';
        }
        // Final pre-buy contract firewall, independent of UI routing.
        if (candidate && (candidate.strategyId !== this.strategyId ||
            (this.strategyId === 'over2' && (candidate.durationTicks !== 1 || candidate.barriers !== undefined || (pending.config.flashMode === 'AUTO' ? (!['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'].includes(candidate.contractType) || (candidate.contractType === 'DIGITOVER' && candidate.digitBarrier !== 2) || (candidate.contractType === 'DIGITUNDER' && candidate.digitBarrier !== 8)) : ((candidate.contractType !== 'DIGITOVER' && candidate.contractType !== 'DIGITUNDER') || candidate.digitBarrier !== pending.flashBarrier || candidate.contractType !== (pending.flashDirection === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER'))))) ||
            (this.strategyId === 'flash-combo' && (candidate.symbol !== '1HZ10V' || candidate.durationTicks !== 1 ||
                !['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'].includes(candidate.contractType))) ||
            (this.strategyId === 'differs9' && (candidate.contractType !== 'DIGITDIFF' || candidate.digitBarrier !== 9 || candidate.durationTicks !== 1 || candidate.barriers !== undefined)) ||
            (this.strategyId === 'diffx' && (candidate.contractType !== 'DIGITDIFF' || candidate.digitBarrier !== 3 || candidate.durationTicks !== 1 || candidate.barriers !== undefined)) ||
            (this.strategyId === 'apex' && (candidate.contractType !== 'DIGITOVER' || candidate.digitBarrier !== 3 || candidate.durationTicks !== 1 || candidate.barriers !== undefined)) ||
            (this.strategyId === 'lite' && (candidate.contractType !== 'DIGITUNDER' || candidate.digitBarrier !== 8 || candidate.durationTicks !== 1 || candidate.barriers !== undefined)) ||
            (this.strategyId === 'parity' && (!['DIGITEVEN', 'DIGITODD'].includes(candidate.contractType) || (pending.parityContract !== undefined && candidate.contractType !== pending.parityContract) || candidate.durationTicks !== 1 || candidate.barriers !== undefined)) ||
            (this.strategyId === 'rise-fall' &&
                (candidate.contractType !== 'CALL' && candidate.contractType !== 'PUT' ||
                 candidate.durationTicks !== (pending.config.durationTicks ?? 5) || candidate.barriers !== undefined)))) {
            this.lastReason = 'Strategy contract firewall blocked a mismatched contract. No purchase was sent.';
            this.active = false;
            this.scanner.stop(this.send);
            this.forgetProposalSubscriptions(pending);
            this.pending = null;
            this.phase = 'STOPPED';
            return;
        }
        if (!candidate) {
            const reasons = evaluation.rejected.map(item => item.contractType + ': ' + item.reason).join(' · ');
            this.lastReason = reasons || evaluation.reason;
            this.forgetProposalSubscriptions(pending);
            this.pending = null;
            if (this.config.manualEntryOnly) {
                this.active = false;
                this.scanner.stop(this.send);
            }
            this.phase = this.active ? 'SCANNING' : 'STOPPED';
            return;
        }
        if (this.config.maxDailyProfit !== undefined && (this.riskNamespace === 'hybrid-even-odd' ? this.sessionNet : this.dailyNet) >= this.config.maxDailyProfit) {
            this.active = false;
            this.scanner.stop(this.send);
            this.lastReason = 'Target profit reached. New purchases are blocked for this session.';
            this.forgetProposalSubscriptions(pending);
            this.pending = null;
            this.phase = 'STOPPED';
            return;
        }
        const risk = this.risk.canOpen(candidate.stake, this.balance ?? 0);
        if (!risk.allowed) {
            this.forgetProposalSubscriptions(pending);
            this.pending = null;
            if (this.riskNamespace === 'hybrid-even-odd') {
                // Keep Hybrid running and scanning; do not send a BUY when the
                // persisted daily-loss budget cannot safely cover this stake.
                this.phase = 'SCANNING';
                this.lastReason = 'Daily-loss protection is holding this signal: ' + risk.reason + ' Reduce the stake or wait for the next risk day.';
            } else {
                this.active = false;
                this.scanner.stop(this.send);
                this.lastReason = 'Capital protection stopped the bot: ' + risk.reason;
                this.phase = 'STOPPED';
            }
            this.publish();
            return;
        }
        if (candidate.askPrice > (this.balance ?? 0)) {
            this.active = false;
            this.scanner.stop(this.send);
            this.lastReason = `${this.accountType.toUpperCase()} balance is insufficient for the validated proposal. Bot stopped; review the stake and balance.`;
            this.forgetProposalSubscriptions(pending);
            this.pending = null;
            this.phase = 'STOPPED';
            return;
        }
        const claim = { accountId: this.accountId, accountType: this.accountType, botId: this.strategyId + ':' + this.riskNamespace, symbol: candidate.symbol, contractType: candidate.contractType, barrier: candidate.digitBarrier, duration: candidate.durationTicks, ...(pending.signalEpoch !== undefined ? { signalEpoch: pending.signalEpoch } : { proposalId: candidate.proposalId }) };
        if (!this.integrity.claimPurchases([claim])) {
            this.forgetProposalSubscriptions(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED';
            this.lastReason = 'Trade Integrity blocked a duplicate purchase claim for this signal.'; this.publish(); return;
        }
        const reqId = ++this.requestSequence;
        this.selectedContractType = candidate.strategyId === 'differs9' ? 'DIGITDIFF barrier 9' : candidate.strategyId === 'diffx' ? 'DIGITDIFF barrier 3' : candidate.strategyId === 'apex' ? 'DIGITOVER barrier 3' : candidate.strategyId === 'lite' ? 'DIGITUNDER barrier 8' : candidate.strategyId === 'over2' ? candidate.contractType + ' ' + (candidate.contractType === 'DIGITOVER' ? '>' : '<') + ' ' + candidate.digitBarrier : candidate.contractType;
        pending.candidate = candidate;
        pending.buyRequestId = reqId;
        pending.buyRequestedAt = Date.now();
        this.phase = 'BUYING';
        this.lastReason = `${candidate.contractType}${candidate.strategyId === 'differs9' ? ' barrier 9' : candidate.strategyId === 'over2' ? ' barrier ' + candidate.digitBarrier : ''} fresh Deriv proposal and account-risk checks passed. Submitting one ${this.accountType.toUpperCase()} buy.`;
        if (!this.send(buildStrategyBuyRequest(candidate, reqId))) {
            this.forgetProposalSubscriptions(pending);
            this.phase = this.active ? 'SCANNING' : 'STOPPED';
            this.lastReason = 'Buy request could not be sent. No retry will be attempted for this signal.';
            this.pending = null;
        }
    }

    private finishPairedProposalEvaluation(): void { const pending=this.pending;const totalConfig=this.config;if(!pending||!totalConfig||pending.signalDigit===undefined||pending.signalEpoch===undefined)return;const samples=this.scanner.getSamples(pending.symbol);const latest=samples[samples.length-1];const now=Date.now()/1000;
        if(!latest||!isSniperEntryDigit(pending.signalDigit)||latest.epoch!==pending.signalEpoch||latest.digit!==pending.signalDigit||now-pending.signalEpoch < -2||now-pending.signalEpoch>2||now-latest.epoch < -2||now-latest.epoch>2){this.discardPairedProposal('Signal changed or became stale before both contracts could be purchased. No purchase was sent.');return;}
        const types:Array<'DIGITOVER'|'DIGITUNDER'>=['DIGITOVER','DIGITUNDER'];const candidates=new Map<StrategyContractType,StrategyTradeCandidate>();for(const type of types){const quote=pending.quotes[type];const barrier=type==='DIGITOVER'?2:7;const spot=Number(quote?.spot_time);if(!quote?.id||quote.streamed!==true||quote.contract_type!==type||quote.underlying_symbol!==pending.symbol||Number(quote.barrier)!==barrier||quote.barrier2!==undefined||!Number.isFinite(spot)||spot!==pending.signalEpoch||Math.abs(now-spot)>2){this.discardPairedProposal('Both fresh quotes must match this signal, market and fixed barriers. No purchase was sent.');return;}const stake=pending.pairLegStakes?.get(type)??pending.config.stake;const ev=evaluateStrategyEngine('over2',pending.samples,{[type]:quote},{...this.toEngineConfig(pending.symbol,{...pending.config,stake}),flashMode:'PAIRED',allowedContracts:[type],diagnosticEvidenceOnly:true});if(!ev.candidate||ev.candidate.digitBarrier!==barrier||ev.candidate.durationTicks!==1){this.discardPairedProposal('A contract quote failed Deriv price, payout or one-tick validation. Neither contract was purchased.');return;}candidates.set(type,ev.candidate);}
        const expectedTotal=[...(pending.pairLegStakes?.values() ?? [])].reduce((sum,amount)=>sum+amount,0) || totalConfig.stake;const totalCost=[...candidates.values()].reduce((s,x)=>s+x.askPrice,0);if(candidates.size!==2||Math.abs(totalCost-expectedTotal)>0.000001||totalCost>(this.balance??0)){this.discardPairedProposal('Combined contract cost does not equal the single configured stake or exceeds available balance. No purchase was sent.');return;}const risk=this.risk.canOpen(expectedTotal,this.balance??0);if(!risk.allowed){this.active=false;this.scanner.stop(this.send);this.discardPairedProposal('Capital protection stopped the paired trade: '+risk.reason);return;}
        const claims = types.map(type => { const candidate = candidates.get(type)!; return { accountId: this.accountId, accountType: this.accountType, botId: this.strategyId + ':' + this.riskNamespace, symbol: candidate.symbol, contractType: candidate.contractType, barrier: candidate.digitBarrier, duration: candidate.durationTicks, signalEpoch: pending.signalEpoch, proposalId: candidate.proposalId }; });
        if (!this.integrity.claimPurchases(claims)) { this.discardPairedProposal('Trade Integrity blocked a duplicate paired purchase claim. No BUY was sent.'); return; }
        const ids=new Map<number,StrategyContractType>();const buys:Record<string,unknown>[]=[];for(const type of types){const req_id=++this.requestSequence;ids.set(req_id,type);buys.push(buildStrategyBuyRequest(candidates.get(type)!,req_id));}pending.buyRequestIds=ids;pending.buyResponses=new Set();pending.pairCandidates=candidates;pending.pairFailed=false;pending.candidate=candidates.get('DIGITOVER');this.lastExecutionLatencyMs=Math.max(0,Date.now()-pending.createdAt);this.phase='BUYING';this.lastReason='SIGNAL FOUND. Both quotes validated; submitting Over 2 + Under 7 concurrently. Signal-to-buy request: '+this.lastExecutionLatencyMs+' ms.';for(let i=0;i<buys.length;i++)if(!this.send(buys[i])){pending.pairFailed=true;this.active=false;for(let j=i;j<buys.length;j++)pending.buyResponses.add(Number(buys[j].req_id));this.lastReason='A paired buy request could not be sent. Any sent leg will be reconciled; no retry will be attempted.';break;}if(pending.pairFailed&&pending.buyResponses.size===pending.buyRequestIds.size)this.finishPairedBuyResponses();this.publish(); }
    private discardPairedProposal(reason:string):void{if(this.pending)this.forgetProposalSubscriptions(this.pending);this.pending=null;this.phase=this.active?'SCANNING':'STOPPED';this.lastReason=reason;this.publish();}
    private finishPairedBuyResponses():void{const pending=this.pending;if(!pending?.buyRequestIds||!pending.buyResponses||[...pending.buyRequestIds.keys()].some(id=>!pending.buyResponses!.has(id)))return;this.forgetProposalSubscriptions(pending);this.pending=null;const accepted=[...this.pairedContracts.keys()];const early=pending.earlySettlements;this.pairedRound={remaining:new Set(accepted),net:0,failed:Boolean(pending.pairFailed)||accepted.length!==2};if(accepted.length!==2){this.active=false;this.scanner.stop(this.send);this.portfolioReady=false;this.send({portfolio:1,req_id:++this.requestSequence});this.lastReason=accepted.length?'Only one leg of the paired signal was accepted. It will settle normally; new trading is locked until reconciliation.':'Neither paired purchase was confirmed. Portfolio reconciliation is required before restarting.';}else this.lastReason='Both one-tick contracts were accepted from the single combined stake. Waiting for both settlements.';this.phase=accepted.length?'OPEN_CONTRACT':'WAITING_FOR_PORTFOLIO';early?.forEach(x=>this.settlePaired(x));}
    private settlePaired(contract:any):void{const id=String(contract.contract_id);const active=this.pairedContracts.get(id);if(!active||!this.pairedRound)return;const pnl=Number(contract.profit);if(!Number.isFinite(pnl)){this.active=false;this.phase='STOPPED';this.lastReason='Paired contract settlement omitted valid profit. Trading halted for reconciliation.';return;}const status=String(contract.status||(pnl>0?'won':pnl<0?'lost':'flat')).toLowerCase();this.risk.settled(pnl);this.pairedRound.net+=pnl;this.pairedRound.remaining.delete(id);this.dailyResults.push(pnl);this.dailyNet+=pnl;this.persistDailyResults();this.completedTrades++;this.history=[{contractId:id,contractType:active.contractType,pnl,status,symbol:active.symbol},...this.history].slice(0,50);if(active.subscriptionId)this.send({forget:active.subscriptionId});this.pairedContracts.delete(id);if(this.pairedRound.remaining.size){this.lastReason='One contract settled. Waiting for the other leg so the combined signal result can be reconciled.';return;}const net=this.pairedRound.net;const failed=this.pairedRound.failed;this.pairedRound=null;this.consecutiveLosses=net<0?this.consecutiveLosses+1:0;this.risk.restoreConsecutiveLosses(this.consecutiveLosses);this.persistedLossStreak=this.consecutiveLosses;this.persistDailyResults();if(failed||(this.config?.maxConsecutiveLosses!==undefined&&this.consecutiveLosses>=this.config.maxConsecutiveLosses)||(this.config?.maxDailyLoss!==undefined&&this.dailyNet<=-Math.abs(this.config.maxDailyLoss))||(this.config?.maxDailyProfit!==undefined&&this.dailyNet>=this.config.maxDailyProfit)){this.active=false;this.scanner.stop(this.send);this.lastReason=failed?'Partial paired execution reconciled. Trading remains stopped.':'Paired signal settled; configured account risk limit reached. Trading stopped.';}else this.lastReason='Both contracts settled. Combined signal result: '+(net>=0?'+':'-')+this.currency+' '+Math.abs(net).toFixed(2)+'. Waiting for a new independent signal.';this.phase=this.active?'SCANNING':'STOPPED';this.publish();}
    private forgetProposalSubscriptions(pending: PendingProposal): void {
        pending.subscriptionIds.forEach(id => this.send({ forget: id }));
        pending.subscriptionIds.clear();
    }

    private settle(contract: any): void {
        const active = this.activeContract;
        if (!active) return;
        const pnl = Number(contract.profit);
        if (!Number.isFinite(pnl)) {
            this.active = false;
            this.phase = 'STOPPED';
            this.lastReason = 'Settlement message omitted a valid profit value. Bot halted for manual reconciliation.';
            return;
        }
        const status = String(contract.status || (pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'flat')).toLowerCase();
        if (this.sniperParity) {
            this.nextEntryAllowedAt = Date.now() + (pnl < 0 ? 30_000 : pnl > 0 ? 2_000 : 10_000);
            this.persistCooldown();
        }
        this.rollRiskDay();
        this.risk.settled(pnl);
        if (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') {
            this.botSessionTrades += 1;
            this.botSessionNet += pnl;
            this.botSessionResults.push(pnl);
            if (this.strategyId === 'apex') {
                this.apexRecoveryLevel = pnl < 0 ? Math.min(3, this.apexRecoveryLevel + 1) : 0;
                if (pnl < 0) this.nextEntryAllowedAt = Date.now() + 3000;
                if (this.botSessionStartBalance + this.botSessionNet <= this.botSessionStartBalance * 0.4) { this.active = false; this.lastReason = 'Apex 40% starting-balance floor reached. New purchases are blocked.'; }
            }
            if (this.strategyId === 'lite') {
                this.liteLastLostStake = pnl < 0 ? (active.stake ?? this.config?.stake ?? 0.35) : 0;
                if (this.botSessionTrades >= 10) {
                    this.active = false; this.liteCooldownUntil = Date.now() + 60_000;
                    try { if (typeof window !== 'undefined') window.sessionStorage.setItem(this.liteCooldownStorageKey(), String(this.liteCooldownUntil)); } catch { /* Session cooldown remains active in memory. */ }
                    this.lastReason = 'Lite completed its 10-trade session. Trading is paused for a 60-second cooldown; restart manually afterward.';
                }
            }
        }
        if (active.subscriptionId) this.send({ forget: active.subscriptionId });
        this.dailyResults.push(pnl);
        this.dailyNet += pnl;
        if (this.riskNamespace === 'hybrid-even-odd') {
            this.sessionResults.push(pnl);
            this.sessionNet += pnl;
        }
        this.consecutiveLosses = pnl < 0 ? this.consecutiveLosses + 1 : 0;
        if (this.strategyId === 'apex' && this.consecutiveLosses >= 3) { this.active = false; this.lastReason = 'Apex stopped after three consecutive losses. Review the account before starting a new session.'; }
        if (this.riskNamespace === 'hybrid-even-odd') {
            this.sessionMartingaleLosses = pnl < 0 ? this.sessionMartingaleLosses + 1 : 0;
            if (this.strategyId === 'parity') {
                // The recovery side is switched only after Deriv confirms a loss.
                // A win or flat result clears the override so the next live digit decides.
                this.parityRecoveryContract = pnl < 0
                    ? (active.contractType === 'DIGITEVEN' ? 'DIGITODD' : 'DIGITEVEN')
                    : null;
                if (this.parityRecoveryContract) this.parityContract = this.parityRecoveryContract;
                else this.parityContract = 'BOTH';
            }
        }
        this.persistedLossStreak = this.consecutiveLosses;
        this.persistDailyResults();
        this.completedTrades += 1;
        this.history = [{
            contractId: active.id, contractType: active.contractType, pnl, status, symbol: active.symbol,
        }, ...this.history].slice(0, 50);
        if (this.strategyId === 'rise-fall') {
            // Let the next fresh live candle choose the next AUTO direction.
            this.riseFallNextDirection = null;
            try { if (typeof window !== 'undefined') window.localStorage.removeItem(this.riseFallDirectionStorageKey()); } catch { /* Fresh analysis remains available in memory. */ }
        }
        this.activeContract = null;
        if (this.strategyId === 'rise-fall' && this.config?.manualEntryOnly) {
            this.active = false;
            this.scanner.stop(this.send);
            this.phase = 'STOPPED';
            this.lastReason = 'Manual ' + active.contractType + ' settled as ' + status.toUpperCase() + '. One-shot entry complete; choose CALL or PUT to place another manual trade.';
            this.publish();
            return;
        }
        if (this.strategyId === 'apex' && this.botSessionStartBalance + this.botSessionNet <= this.botSessionStartBalance * 0.4) {
            this.active = false;
            this.lastReason = 'Apex 40% starting-balance floor reached. New purchases are blocked.';
        } else if (this.strategyId === 'lite' && this.botSessionTrades >= 10) {
            this.active = false;
            this.lastReason = 'Lite completed its 10-trade session. Trading is paused for a 60-second cooldown; restart manually afterward.';
        } else if (this.riskNamespace !== 'hybrid-even-odd' && this.config?.maxConsecutiveLosses !== undefined && this.consecutiveLosses >= this.config.maxConsecutiveLosses) {
            this.active = false;
            this.lastReason = 'Consecutive-loss limit reached. New purchases are blocked.';
        } else if (this.config?.maxDailyLoss !== undefined && this.dailyNet <= -Math.abs(this.config.maxDailyLoss)) {
            if (this.riskNamespace === 'hybrid-even-odd') {
                // Keep the authenticated live market feed alive for visibility and recovery.
                // The final pre-buy CapitalEfficiencyGuardian gate blocks every new BUY.
                this.lastReason = 'Daily-loss limit reached. Hybrid is keeping the live market feed connected, but new purchases are blocked until the next risk day.';
            } else {
                this.active = false;
                this.lastReason = 'Maximum daily loss reached. New purchases are blocked.';
            }
        } else if (this.config?.maxDailyProfit !== undefined &&
            (this.riskNamespace === 'hybrid-even-odd' ? this.sessionNet : this.dailyNet) >= this.config.maxDailyProfit) {
            this.active = false;
            this.scanner.stop(this.send);
            this.lastReason = 'CONGRATULATIONS! SESSION COMPLETE — your target profit has been reached. The bot is stopped; press Start Bot manually when you are ready for a new session.';
        } else if (this.strategyId === 'apex' && pnl < 0) {
            const nextStake = Math.min((this.config?.stake ?? 0.35) * Math.pow(2, this.apexRecoveryLevel), (this.balance ?? 0) / 25);
            this.lastReason = `Apex loss confirmed. Recovery level ${this.apexRecoveryLevel}/3 is armed; next stake is capped at ${this.currency} ${nextStake.toFixed(2)} after the 3-second cooldown.`;
        } else if (this.strategyId === 'apex' && pnl > 0) {
            this.lastReason = 'Apex win confirmed. Recovery progression reset to the configured base stake; waiting for a fresh live digit 5.';
        } else if (this.strategyId === 'apex') {
            this.lastReason = 'Apex flat settlement. Recovery progression reset to the configured base stake; waiting for a fresh live digit 5.';
        } else if (this.strategyId === 'lite' && pnl < 0) {
            const nextStake = Math.min(this.liteLastLostStake * 2 + (this.config?.stake ?? 0.35), (this.balance ?? 0) / 25);
            this.lastReason = `Lite loss confirmed. Bounded recovery stake is ${this.currency} ${nextStake.toFixed(2)} (lost stake × 2 + base, capped at balance / 25).`;
        } else if (this.strategyId === 'lite' && pnl > 0) {
            this.lastReason = 'Lite win confirmed. Recovery reset to the base stake; waiting for a fresh live digit 8 or 9.';
        } else if (this.strategyId === 'lite') {
            this.lastReason = 'Lite flat settlement. Recovery reset to the base stake; waiting for a fresh live digit 8 or 9.';
        } else if (this.strategyId === 'diffx') {
            this.lastReason = pnl < 0 ? 'Diffx loss confirmed. Fixed stake retained; waiting for two new consecutive matching live digits.' : 'Diffx settlement confirmed. Fixed stake retained; waiting for a new repeated live digit.';
        } else if (this.strategyId === 'rise-fall' && pnl < 0) {
            this.lastReason = 'Loss confirmed. Risk limits remain active; AUTO is evaluating the next fresh five-tick candle.';
        } else if (this.strategyId === 'rise-fall' && pnl > 0) {
            this.lastReason = 'Win confirmed. AUTO is waiting for the next fresh five-tick candle and a new validated Deriv quote.';
        } else if (this.strategyId === 'rise-fall') {
            this.lastReason = 'Flat settlement. AUTO is waiting for a fresh five-tick candle and a new validated Deriv quote.';
        } else if (this.sniperParity && pnl < 0) {
            this.lastReason = 'Loss recorded. Revenge trading blocked for 30 seconds; fixed stake only, then a fresh market-regime and live-tick check.';
        } else if (this.sniperParity && pnl > 0) {
            this.lastReason = 'Win recorded. Fixed stake retained; a fresh independently validated signal may enter after a 2-second pacing pause.';
        } else if (this.sniperParity) {
            this.lastReason = 'Flat settlement recorded. Waiting 10 seconds before a fresh independent signal.';
        } else {
            this.lastReason = this.config?.martingale
                ? 'Contract settled. The optional 1.5× progression is bounded by the consecutive-loss limit; waiting for the next validated opportunity.'
                : 'Contract settled. Fixed stake retained; waiting for the next independently validated opportunity.';
        }
        if (!this.active) {
            this.stopExecutionClock();
            if (this.strategyId !== 'over2') this.scanner.stop(this.send);
        }
        this.phase = this.active ? 'SCANNING' : 'STOPPED';
        this.publish();
    }

    private dayKey(): string { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); }

    private storageKey(): string { return 'seven7-strategy-risk:' + this.accountId + ':' + this.riskNamespace; }

    private cooldownStorageKey(): string { return this.storageKey() + ':cooldown'; }

    private liteCooldownStorageKey(): string { return this.storageKey() + ':lite-session-cooldown'; }

    private restoreLiteCooldown(): void {
        if (this.strategyId !== 'lite') return;
        try {
            if (typeof window === 'undefined') return;
            const until = Number(window.sessionStorage.getItem(this.liteCooldownStorageKey()));
            if (Number.isFinite(until) && until > Date.now()) this.liteCooldownUntil = until;
            else window.sessionStorage.removeItem(this.liteCooldownStorageKey());
        } catch { /* In-memory cooldown remains active for this tab. */ }
    }

    private riseFallDirectionStorageKey(): string { return 'seven7-flash-ai-direction:' + this.accountId; }

    private restoreRiseFallDirection(): void {
        if (this.strategyId !== 'rise-fall') return;
        // Discard stale pre-AUTO recovery direction saved by older dashboard builds.
        this.riseFallNextDirection = null;
        try { if (typeof window !== 'undefined') window.localStorage.removeItem(this.riseFallDirectionStorageKey()); } catch { /* Fresh market analysis remains available. */ }
    }

    private persistRiseFallDirection(): void {
        if (this.strategyId !== 'rise-fall' || !this.riseFallNextDirection) return;
        try {
            if (typeof window !== 'undefined') window.localStorage.setItem(this.riseFallDirectionStorageKey(), this.riseFallNextDirection);
        } catch { /* Direction remains active for the current session. */ }
    }

    private restoreCooldown(): void {
        if (!this.sniperParity) return;
        try {
            if (typeof sessionStorage === 'undefined') return;
            const until = Number(sessionStorage.getItem(this.cooldownStorageKey()));
            if (Number.isFinite(until) && until > Date.now()) this.nextEntryAllowedAt = until;
            else sessionStorage.removeItem(this.cooldownStorageKey());
        } catch { /* In-memory cooldown remains active for this session. */ }
    }

    private persistCooldown(): void {
        if (!this.sniperParity) return;
        try {
            if (typeof sessionStorage === 'undefined') return;
            if (this.nextEntryAllowedAt > Date.now()) sessionStorage.setItem(this.cooldownStorageKey(), String(this.nextEntryAllowedAt));
            else sessionStorage.removeItem(this.cooldownStorageKey());
        } catch { /* In-memory cooldown remains active for this session. */ }
    }

    private restoreDailyResults(): void {
        this.riskDayKey = this.dayKey();
        try {
            if (typeof window === 'undefined') return;
            const key = this.storageKey();
            // localStorage survives tab closure, browser swipes and dashboard remounts.
            // Migrate the earlier tab-scoped session record when it is the only copy.
            const raw = window.localStorage.getItem(key) || window.sessionStorage.getItem(key);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (parsed?.day === this.riskDayKey && Array.isArray(parsed.results)) {
                this.dailyResults = parsed.results.map(Number).filter(Number.isFinite);
                this.dailyNet = this.dailyResults.reduce((sum, pnl) => sum + pnl, 0);
                this.completedTrades = this.dailyResults.length;
                this.persistedLossStreak = Number.isInteger(parsed.consecutiveLosses) && parsed.consecutiveLosses >= 0 && parsed.consecutiveLosses <= 1000 ? parsed.consecutiveLosses : null;
                this.consecutiveLosses = this.persistedLossStreak ?? this.trailingLosses();
                window.localStorage.setItem(key, JSON.stringify({ day: this.riskDayKey, results: this.dailyResults, consecutiveLosses: this.consecutiveLosses }));
            }
        } catch { /* Keep in-memory counters safe if browser storage is unavailable. */ }
    }

    private persistDailyResults(): void {
        const serialized = JSON.stringify({ day: this.riskDayKey, results: this.dailyResults, consecutiveLosses: this.consecutiveLosses });
        try {
            if (typeof window !== 'undefined') window.localStorage.setItem(this.storageKey(), serialized);
        } catch { /* Local persistence may be blocked; live risk checks remain active. */ }
        try {
            if (typeof window !== 'undefined') window.sessionStorage.setItem(this.storageKey(), serialized);
        } catch { /* Session storage is a compatibility fallback only. */ }
    }

    private rollRiskDay(): void {
        const today = this.dayKey();
        if (today === this.riskDayKey) return;
        this.riskDayKey = today;
        this.dailyResults = [];
        this.dailyNet = 0;
        this.consecutiveLosses = 0;
        this.persistedLossStreak = 0;
        if (this.config) {
            this.risk = new CapitalEfficiencyGuardian({ ...(this.config.maxDailyLoss !== undefined ? { maxDailyLoss: this.config.maxDailyLoss } : {}), ...(this.config.maxConsecutiveLosses !== undefined ? { maxConsecutiveLosses: this.config.maxConsecutiveLosses } : {}), maxSimultaneousExposure: this.strategyId === 'over2' && this.config.flashMode === 'PAIRED' ? 2 : 1, minimumBalance: 0.01 });
            if (this.activeContract) this.risk.opened();
            this.pairedContracts.forEach(() => this.risk.opened());
        }
        this.persistDailyResults();
    }

    private trailingLosses(): number {
        let count = 0;
        for (let i = this.dailyResults.length - 1; i >= 0 && this.dailyResults[i] < 0; i--) count++;
        return count;
    }
    /** Build hidden Hybrid AI diagnostics from the same verified scanner feed.
     * Only accepted live tick messages can make the Sniper layer live-ready.
     */
    private evaluateHybridAnalysis(samples: TickSample[]): HybridAIAnalysisSnapshot {
        const latest = samples[samples.length - 1];
        const previous = samples[samples.length - 2];
        const isFlashComboTrigger = this.strategyId === 'flash-combo' &&
            latest !== undefined && (latest.digit === 2 || latest.digit === 8) &&
            previous?.digit !== latest.digit;
        return evaluateHybridAIBackground(samples, {
            connected: this.connected,
            portfolioReady: this.portfolioReady,
            liveTick: this.active && Date.now() - this.lastLiveTickAt <= 3000,
            selectedDigit: isFlashComboTrigger ? latest!.digit : null,
        });
    }

    /** Shared-feed ticks bypass the authenticated socket's message handler, so
     * forward accepted selected-market ticks into the same proposal lifecycle.
     * The scanner has already enforced freshness, quote precision and ordering.
     */
    private handleSharedScannerLiveTick(symbol: string, tick: TickSample): void {
        const hybridParity = this.strategyId === 'parity' && this.riskNamespace === 'hybrid-even-odd';
        const flashObserver = this.strategyId === 'over2' && this.riskNamespace === 'flash-ai-under8';
        if (!hybridParity && !flashObserver) return;
        if (flashObserver) {
            this.publish();
            if (symbol !== this.selectedMarket) return;
        }
        const integrity = this.integrity.observeTick({ symbol, quote: tick.quote, epoch: tick.epoch, digit: tick.digit });
        if (!integrity.accepted) {
            this.lastReason = 'Trade Integrity rejected a shared live tick: ' + integrity.reason;
            this.publish();
            return;
        }
        this.lastLiveTickAt = Date.now();
        if (this.active) {
            if (flashObserver) this.observeFlashPythonInBackground(symbol);
            this.tryRequestProposal();
        }
        this.publish();
    }

    private observeFlashPythonInBackground(symbol: string): void {
        // A manual stop disables both execution and new shadow-observer submissions.
        if (!this.active || this.flashPythonObservationInFlight || this.strategyId !== 'over2') return;
        const ticks = this.scanner.getSamples(symbol)
            .filter(sample => Number.isFinite(sample.quote) && Number.isFinite(sample.epoch) &&
                Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9)
            .slice(-120);
        if (ticks.length < 30) return;
        const now = Date.now();
        const newSamples = ticks.length - this.flashPythonLastObservedCount;
        if (this.flashPythonLastObservedCount > 0 && newSamples < 10 && now - this.flashPythonLastObservedAt < 5000) return;

        this.flashPythonLastObservedCount = ticks.length;
        this.flashPythonLastObservedAt = now;
        this.flashPythonObservationInFlight = true;
        const payload = {
            strategy_id: 'flash-ai-under7',
            account_type: this.accountType,
            symbol,
            contract_type: 'DIGITUNDER',
            currency: this.currency,
            stake: this.config?.stake ?? 0.35,
            ticks,
        };
        // Intentionally do not await: Python availability/latency must never affect live execution.
        void fetch('/api/flash-ai/python-shadow', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(2500),
        }).catch(() => undefined).finally(() => {
            this.flashPythonObservationInFlight = false;
        });
    }

    private publish(): void {
        const snapshots = this.scanner.snapshot();
        const minimum = this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' ? 2 : this.strategyId === 'over2' ? FLASH_OVER_UNDER_MINIMUM_TICKS : this.strategyId === 'rise-fall' ? RISE_FALL_CANDLE_WARMUP_SAMPLES : this.sniperParity ? DIAMOND_MINIMUM_SAMPLES : MINIMUM_SAMPLES;
        const readyMarkets = snapshots.filter(item => item.connection === 'SUBSCRIBED' &&
            item.sampleCount >= minimum && marketHasRequiredContracts(this.strategyId, item.availableContracts, this.parityContract));
        const diagnosticMarket = this.moneyLoaderParity
            ? snapshots.find(item => item.symbol === this.selectedMarket && item.connection === 'SUBSCRIBED') ||
                snapshots.filter(item => item.connection === 'SUBSCRIBED').sort((a, b) => (b.latestEpoch ?? 0) - (a.latestEpoch ?? 0))[0]
            : this.strategyId === 'parity'
                ? snapshots.filter(item => item.connection === 'SUBSCRIBED').sort((a, b) => (b.latestEpoch ?? 0) - (a.latestEpoch ?? 0))[0] || snapshots.find(item => item.symbol === this.selectedMarket)
                : snapshots.find(item => item.symbol === this.selectedMarket) || snapshots.find(item => item.connection === 'SUBSCRIBED');
        const diagnosticSamples = diagnosticMarket ? this.scanner.getSamples(diagnosticMarket.symbol) : [];
        // Money Loader's digit recognition, picker, repetition, AI and decision
        // diagnostics use a bounded rolling slice so analysis never grows forever.
        const backgroundSamples = this.moneyLoaderParity ? diagnosticSamples.slice(-120) : diagnosticSamples;
        const marketPrices = snapshots.map(item => ({ symbol: item.symbol, latestQuote: item.latestQuote, connection: item.connection }));
        const backgroundLayers = evaluateBackgroundLayers({
            connected: this.connected, portfolioReady: this.portfolioReady,
            selectedMarket: diagnosticMarket?.symbol ?? null,
            availableContracts: diagnosticMarket?.availableContracts ?? [],
            requiredContracts: this.strategyId === 'parity' && this.parityContract !== 'BOTH' ? [this.parityContract] : CONTRACTS[this.strategyId],
            latestEpoch: diagnosticMarket?.latestEpoch ?? null,
            samples: backgroundSamples, minimumSamples: minimum,
            includeSniperEngines: true,
            diamondParity: this.strategyId === 'parity' && this.sniperParity,
            parityQuoteCount: Object.keys(this.pending?.quotes ?? {}).filter(type => type === 'DIGITEVEN' || type === 'DIGITODD').length,
            parityTickQuoteAligned: Boolean(this.pending?.signalEpoch !== undefined && (['DIGITEVEN', 'DIGITODD'] as const).every(type => { const quote = this.pending?.quotes[type]; return Boolean(quote?.id && quote.streamed === true && Math.abs(Number(quote.spot_time) - this.pending!.signalEpoch!) <= 2); })),
            parityEdgeCleared: Boolean(this.pending?.candidate?.evidence.eligibleForProposal && this.pending.candidate.conservativeExpectedNet > 0),
            proposalFresh: Boolean(this.pending && Object.keys(this.pending.quotes).length),
            proposalEdgeCleared: Boolean(this.pending?.candidate),
            riskAllowed: Boolean(this.config && this.balance !== null && this.risk.canOpen(this.config.stake, this.balance).allowed),
        });
        this.onUpdate({
            active: this.active,
            connected: this.connected,
            portfolioReady: this.portfolioReady,
            balance: this.balance,
            currency: this.currency,
            phase: this.phase,
            sampleCount: snapshots.reduce((max, item) => Math.max(max, item.sampleCount), 0),
            latestDigit: diagnosticSamples.length ? diagnosticSamples[diagnosticSamples.length - 1].digit : null,
            latestParity: diagnosticSamples.length ? (diagnosticSamples[diagnosticSamples.length - 1].digit % 2 === 0 ? 'EVEN' : 'ODD') : null,
            eligibleMarkets: readyMarkets.length,
            marketScan: {
                candidates: snapshots.length,
                discovered: snapshots.filter(item => item.connection !== 'DISCOVERING' && item.connection !== 'OFFLINE').length,
                contractVerified: snapshots.filter(item => marketHasRequiredContracts(this.strategyId, item.availableContracts, this.parityContract)).length,
                dataReady: readyMarkets.length,
                unavailable: snapshots.filter(item => item.connection === 'UNAVAILABLE').length,
            },
            selectedMarket: this.selectedMarket,
            selectedContractType: this.activeContract?.contractType ?? (this.pairedContracts.size ? 'PAIRED OVER 2 / UNDER 7' : this.selectedContractType),
            nextContractDirection: this.strategyId === 'rise-fall' ? this.riseFallNextDirection : null,
            openContractId: this.activeContract?.id ?? this.pairedContracts.keys().next().value ?? null,
            openContractIds: this.activeContract ? [this.activeContract.id] : [...this.pairedContracts.keys()],
            executionLatencyMs: this.lastExecutionLatencyMs,
            completedTrades: this.riskNamespace === 'hybrid-even-odd' ? this.sessionResults.length : (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionTrades : this.completedTrades,
            wins: this.riskNamespace === 'hybrid-even-odd' ? this.sessionResults.filter(pnl => pnl > 0).length : (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionResults.filter(pnl => pnl > 0).length : undefined,
            losses: this.riskNamespace === 'hybrid-even-odd' ? this.sessionResults.filter(pnl => pnl < 0).length : (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionResults.filter(pnl => pnl < 0).length : undefined,
            consecutiveLosses: this.consecutiveLosses,
            dailyNet: this.riskNamespace === 'hybrid-even-odd' ? this.sessionNet : (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionNet : this.dailyNet,
            lastReason: this.lastReason,
            history: [...this.history],
            marketPrices,
            backgroundLayers,
            ...runBackgroundIntelligence(backgroundSamples, {
                strategyId: this.strategyId,
                connected: this.connected,
                portfolioReady: this.portfolioReady,
                liveTick: this.active && Date.now() - this.lastLiveTickAt <= 3000,
                selectedDigit: null,
                diamondParity: this.strategyId === 'parity' && this.sniperParity,
                hybridAnalysis: this.evaluateHybridAnalysis(backgroundSamples),
            }),
        });
    }

    getSnapshot(): StrategyBotSnapshot {
        const snapshots = this.scanner.snapshot();
        const flashImmediateUnder8 = this.strategyId === 'over2' && this.config?.flashMode === 'MANUAL' && this.config.flashDirection === 'UNDER' && this.config.flashBarrier === 8;
        const minimum = this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite' ? 2 : flashImmediateUnder8 ? 1 : this.strategyId === 'over2' ? 120 : this.strategyId === 'rise-fall' ? RISE_FALL_CANDLE_WARMUP_SAMPLES : this.sniperParity ? DIAMOND_MINIMUM_SAMPLES : MINIMUM_SAMPLES;
        const readyMarkets = snapshots.filter(item => item.connection === 'SUBSCRIBED' &&
            item.sampleCount >= minimum && marketHasRequiredContracts(this.strategyId, item.availableContracts, this.parityContract));
        const diagnosticMarket = this.strategyId === 'parity'
            ? snapshots.filter(item => item.connection === 'SUBSCRIBED').sort((a, b) => (b.latestEpoch ?? 0) - (a.latestEpoch ?? 0))[0] || snapshots.find(item => item.symbol === this.selectedMarket)
            : snapshots.find(item => item.symbol === this.selectedMarket) || snapshots.find(item => item.connection === 'SUBSCRIBED');
        const diagnosticSamples = diagnosticMarket ? this.scanner.getSamples(diagnosticMarket.symbol) : [];
        const marketPrices = snapshots.map(item => ({ symbol: item.symbol, latestQuote: item.latestQuote, connection: item.connection }));
        const backgroundLayers = evaluateBackgroundLayers({
            connected: this.connected, portfolioReady: this.portfolioReady,
            selectedMarket: diagnosticMarket?.symbol ?? null,
            availableContracts: diagnosticMarket?.availableContracts ?? [],
            requiredContracts: this.strategyId === 'parity' && this.parityContract !== 'BOTH' ? [this.parityContract] : CONTRACTS[this.strategyId],
            latestEpoch: diagnosticMarket?.latestEpoch ?? null,
            samples: diagnosticSamples, minimumSamples: minimum,
            includeSniperEngines: true,
            diamondParity: this.strategyId === 'parity' && this.sniperParity,
            parityQuoteCount: Object.keys(this.pending?.quotes ?? {}).filter(type => type === 'DIGITEVEN' || type === 'DIGITODD').length,
            parityTickQuoteAligned: Boolean(this.pending && diagnosticSamples.length && (['DIGITEVEN', 'DIGITODD'] as const).every(type => { const quote = this.pending?.quotes[type]; return Boolean(quote?.id && quote.streamed === true && Number(quote.spot_time) === diagnosticSamples[diagnosticSamples.length - 1].epoch); })),
            parityEdgeCleared: Boolean(this.pending?.candidate?.evidence.eligibleForProposal && this.pending.candidate.conservativeExpectedNet > 0),
            proposalFresh: Boolean(this.pending && Object.keys(this.pending.quotes).length),
            proposalEdgeCleared: Boolean(this.pending?.candidate),
            riskAllowed: Boolean(this.config && this.balance !== null && this.risk.canOpen(this.config.stake, this.balance).allowed),
        });
        return {
            active: this.active, connected: this.connected, portfolioReady: this.portfolioReady,
            balance: this.balance, currency: this.currency, phase: this.phase,
            sampleCount: snapshots.reduce((max, item) => Math.max(max, item.sampleCount), 0),
            latestDigit: diagnosticSamples.length ? diagnosticSamples[diagnosticSamples.length - 1].digit : null,
            latestParity: diagnosticSamples.length ? (diagnosticSamples[diagnosticSamples.length - 1].digit % 2 === 0 ? 'EVEN' : 'ODD') : null,
            eligibleMarkets: readyMarkets.length,
            marketScan: {
                candidates: snapshots.length,
                discovered: snapshots.filter(item => item.connection !== 'DISCOVERING' && item.connection !== 'OFFLINE').length,
                contractVerified: snapshots.filter(item => marketHasRequiredContracts(this.strategyId, item.availableContracts, this.parityContract)).length,
                dataReady: readyMarkets.length,
                unavailable: snapshots.filter(item => item.connection === 'UNAVAILABLE').length,
            },
            selectedMarket: this.selectedMarket, selectedContractType: this.activeContract?.contractType ?? (this.pairedContracts.size ? 'PAIRED OVER 2 / UNDER 7' : this.selectedContractType),
            nextContractDirection: this.strategyId === 'rise-fall' ? this.riseFallNextDirection : null,
            openContractId: this.activeContract?.id ?? this.pairedContracts.keys().next().value ?? null,
            openContractIds: this.activeContract ? [this.activeContract.id] : [...this.pairedContracts.keys()],
            executionLatencyMs: this.lastExecutionLatencyMs,
            completedTrades: (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionTrades : this.completedTrades,
            wins: (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionResults.filter(pnl => pnl > 0).length : (this.riskNamespace === 'hybrid-even-odd' ? this.sessionResults : this.dailyResults).filter(pnl => pnl > 0).length,
            losses: (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionResults.filter(pnl => pnl < 0).length : (this.riskNamespace === 'hybrid-even-odd' ? this.sessionResults : this.dailyResults).filter(pnl => pnl < 0).length,
            consecutiveLosses: this.consecutiveLosses,
            dailyNet: this.riskNamespace === 'hybrid-even-odd' ? this.sessionNet : (this.strategyId === 'diffx' || this.strategyId === 'apex' || this.strategyId === 'lite') ? this.botSessionNet : this.dailyNet,
            lastReason: this.lastReason, history: [...this.history], marketPrices,
            backgroundLayers,
            ...runBackgroundIntelligence(diagnosticSamples, {
                strategyId: this.strategyId,
                connected: this.connected,
                portfolioReady: this.portfolioReady,
                liveTick: this.active && Date.now() - this.lastLiveTickAt <= 3000,
                selectedDigit: null,
                diamondParity: this.strategyId === 'parity' && this.sniperParity,
                hybridAnalysis: this.evaluateHybridAnalysis(diagnosticSamples),
            }),
        };
    }
}
