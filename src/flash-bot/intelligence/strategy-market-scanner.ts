import type { TickSample } from '../engine';
import { STRATEGY_REGISTRY, type StrategyId } from './strategy-registry';
import { checkStrategyContractAvailability } from './strategy-market-availability';
import { CentralTickDataStore, extractFinalDigit, type TickQuality } from '@/trading/central-tick-intelligence';
import { sharedMarketFeed, type SharedMarketFeedClient, type SharedMarketFeedEvent } from '@/trading/shared-market-feed-client';

export type StrategyMarketConnection = 'DISCOVERING' | 'VERIFYING' | 'SUBSCRIBED' | 'UNAVAILABLE' | 'OFFLINE';
export type StrategyMarketSnapshot = {
    strategyId: StrategyId;
    symbol: string;
    connection: StrategyMarketConnection;
    sampleCount: number;
    latestQuote: number | null;
    latestEpoch: number | null;
    availableContracts: string[];
    rejectedContracts: { contractType: string; reason: string }[];
    historyStatus: 'NOT_REQUESTED' | 'PENDING' | 'LOADED' | 'FAILED';
    reason: string | null;
};

type Send = (payload: Record<string, unknown>) => boolean;
type MarketState = {
    symbol: string;
    connection: StrategyMarketConnection;
    samples: TickSample[];
    latestQuote: number | null;
    latestEpoch: number | null;
    pipSize: number | null;
    subscriptionId?: string;
    availableContracts: string[];
    rejectedContracts: { contractType: string; reason: string }[];
    historyStatus: StrategyMarketSnapshot['historyStatus'];
    historyRequestedAt: number | null;
    subscriptionRequestedAt: number | null;
    subscriptionAttempts: number;
    reason: string | null;
};

// Fetch a short bounded history; Flash's live-digit selector can start from 30 ticks.
// Live streaming continues in the background and never waits for a 1,000-tick gate.
// Other strategies retain the original history window; Flash uses a shorter warm-up.
const HISTORY_COUNT = 120;
const FLASH_HISTORY_COUNT = 60;
const HISTORY_TIMEOUT_MS = 20000;
const DISCOVERY_TIMEOUT_MS = 8000;
const CONTRACT_AVAILABILITY_TIMEOUT_MS = 8000;
const MAX_SCAN_REQUEST_ATTEMPTS = 3;
const MAX_SAMPLES = 1200;

// active_symbols.pip_size is the minimum quote increment (for example 0.01),
// while tick/history pip_size is the decimal-place count (for example 2).
/** Extract the last displayed decimal digit using Deriv's quote precision. */
export function extractLastDecimalDigit(quote: number, decimalPlaces: number): number | null {
    return extractFinalDigit(quote, decimalPlaces);
}

function decimalPlacesFromStep(step: unknown): number | null {
    const value = Number(step);
    if (!Number.isFinite(value) || value <= 0) return null;
    const [coefficient, exponentText] = value.toString().toLowerCase().split('e');
    const fractionLength = (coefficient.split('.')[1] || '').length;
    const exponent = exponentText ? Number(exponentText) : 0;
    const places = Math.max(0, fractionLength - exponent);
    return Number.isInteger(places) && places <= 10 ? places : null;
}

/**
 * Background Fetching Engine.
 * Strategy-scoped Deriv market feed. It discovers the enabled volatility markets,
 * verifies exact contract types, loads bounded tick history and streams live ticks.
 * It only collects market evidence: it never requests proposals, buys contracts,
 * or emits trade signals. Its telemetry is consumed by the private strategy session.
 */
export class StrategyMarketScanner {
    private readonly strategyId: StrategyId;
    private readonly durationTicks: number;
    private readonly symbols: string[];
    private readonly markets = new Map<string, MarketState>();
    private readonly tickData = new CentralTickDataStore(MAX_SAMPLES);
    private readonly contractRequests = new Map<number, string>();
    private readonly historyRequests = new Map<number, string>();
    private requestSequence = 70000;
    private discoveryRequestId: number | null = null;
    private discoveryRequestedAt = 0;
    private discoveryAttempts = 0;
    private readonly contractRequestStartedAt = new Map<number, number>();
    private readonly contractAttempts = new Map<string, number>();
    private active = false;
    private readonly loadHistory: boolean;
    private readonly historyCount: number;
    private readonly sharedFeed: SharedMarketFeedClient | null;
    private readonly onLiveTick?: (symbol: string, tick: TickSample) => void;
    private readonly unsubscribeSharedFeed = new Map<string, () => void>();

    constructor(strategyId: StrategyId, symbols: string[], durationTicks = STRATEGY_REGISTRY[strategyId].defaultDurationTicks, options: { loadHistory?: boolean; historyCount?: number; sharedFeed?: SharedMarketFeedClient | null; onLiveTick?: (symbol: string, tick: TickSample) => void } = {}) {
        if (!Number.isInteger(durationTicks) || durationTicks < 1) throw new Error('Strategy duration must be a positive whole number of ticks.');
        this.strategyId = strategyId;
        this.durationTicks = durationTicks;
        this.loadHistory = options.loadHistory !== false;
        this.historyCount = Number.isInteger(options.historyCount) ? Math.max(60, Math.min(MAX_SAMPLES, Number(options.historyCount))) : HISTORY_COUNT;
        this.sharedFeed = options.sharedFeed === undefined ? null : options.sharedFeed;
        this.onLiveTick = options.onLiveTick;
        this.symbols = [...new Set(symbols.map(symbol => symbol.trim()).filter(symbol => /^[A-Z0-9_]+$/.test(symbol)))].slice(0, 13);
        this.symbols.forEach(symbol => this.markets.set(symbol, {
            symbol, connection: 'OFFLINE', samples: [], latestQuote: null, latestEpoch: null, pipSize: null,
            availableContracts: [], rejectedContracts: [], historyStatus: 'NOT_REQUESTED', historyRequestedAt: null,
            subscriptionRequestedAt: null, subscriptionAttempts: 0, reason: null,
        }));
    }

    start(send: Send): void {
        this.stop(send);
        this.markets.forEach(market => {
            market.connection = 'DISCOVERING';
            market.samples = [];
            this.tickData.clear(market.symbol);
            market.latestQuote = null;
            market.latestEpoch = null;
            market.availableContracts = [];
            market.rejectedContracts = [];
            market.historyStatus = 'NOT_REQUESTED';
            market.historyRequestedAt = null;
            market.subscriptionRequestedAt = null;
            market.subscriptionAttempts = 0;
            market.reason = null;
        });
        this.active = true;
        this.discoveryAttempts = 0;
        this.contractAttempts.clear();
        this.contractRequestStartedAt.clear();
        // Start read-only public price streams immediately. Live prices must not
        // wait for authenticated active_symbols / contracts_for responses.
        // Contract discovery remains on the authenticated socket and is still
        // required separately before any proposal or purchase can be made.
        if (this.sharedFeed) {
            this.markets.forEach(market => {
                market.connection = 'VERIFYING';
                market.reason = 'Connecting to the shared live price stream while Deriv contract discovery runs.';
                this.subscribeSharedFeed(market.symbol, market);
            });
        }
        this.requestDiscovery(send, Date.now());
    }

    private requestDiscovery(send: Send, now: number): void {
        this.discoveryAttempts += 1;
        this.discoveryRequestId = ++this.requestSequence;
        this.discoveryRequestedAt = now;
        if (!send({ active_symbols: 'full', req_id: this.discoveryRequestId })) {
            this.discoveryRequestId = null;
            this.active = false;
            this.markets.forEach(market => {
                market.connection = 'OFFLINE';
                market.reason = 'Could not send Deriv market discovery request.';
            });
        }
    }

    private requestContractAvailability(symbol: string, send: Send, now: number): void {
        const attempt = (this.contractAttempts.get(symbol) ?? 0) + 1;
        this.contractAttempts.set(symbol, attempt);
        const requestId = ++this.requestSequence;
        this.contractRequests.set(requestId, symbol);
        this.contractRequestStartedAt.set(requestId, now);
        const market = this.markets.get(symbol);
        if (market) {
            market.connection = market.connection === 'SUBSCRIBED' ? 'SUBSCRIBED' : 'VERIFYING';
            market.reason = 'Verifying Deriv contract availability (attempt ' + attempt + ' of ' + MAX_SCAN_REQUEST_ATTEMPTS + ').';
        }
        if (!send({ contracts_for: symbol, req_id: requestId })) {
            this.contractRequests.delete(requestId);
            this.contractRequestStartedAt.delete(requestId);
            if (market) {
                if (this.strategyId !== 'rise-fall') market.connection = 'UNAVAILABLE';
                market.reason = 'Could not send Deriv contract-availability request.';
            }
        }
    }

    /** Timeouts are checked by the session clock as well as on incoming messages,
     * so a silent WebSocket cannot leave the engine stuck in discovery forever. */
    watchdog(send: Send, now = Date.now()): void {
        if (!this.active) return;
        if (this.discoveryRequestId !== null && now - this.discoveryRequestedAt >= DISCOVERY_TIMEOUT_MS) {
            if (this.discoveryAttempts < MAX_SCAN_REQUEST_ATTEMPTS) {
                this.markets.forEach(market => { market.reason = 'Deriv market discovery timed out; retrying automatically.'; });
                this.requestDiscovery(send, now);
            } else {
                this.discoveryRequestId = null;
                this.active = false;
                this.markets.forEach(market => {
                    market.connection = 'UNAVAILABLE';
                    market.reason = 'Deriv market discovery timed out after ' + MAX_SCAN_REQUEST_ATTEMPTS + ' attempts. Reconnect Deriv and restart the bot.';
                });
                return;
            }
        }
        for (const market of this.markets.values()) {
            if (market.connection !== 'VERIFYING' || market.subscriptionRequestedAt === null ||
                now - market.subscriptionRequestedAt < DISCOVERY_TIMEOUT_MS) continue;
            if (this.sharedFeed) {
                market.connection = 'UNAVAILABLE';
                market.reason = 'Shared Deriv tick stream did not deliver a fresh tick before the deadline. Market skipped; no order was sent.';
                market.subscriptionRequestedAt = null;
                continue;
            }
            if (market.subscriptionAttempts < MAX_SCAN_REQUEST_ATTEMPTS &&
                send({ ticks: market.symbol, subscribe: 1 })) {
                market.subscriptionAttempts += 1;
                market.subscriptionRequestedAt = now;
                market.reason = 'Live tick stream did not respond; retrying subscription (' + market.subscriptionAttempts + ' of ' + MAX_SCAN_REQUEST_ATTEMPTS + ').';
            } else {
                market.connection = 'UNAVAILABLE';
                market.subscriptionRequestedAt = null;
                market.reason = 'Live tick stream did not respond after ' + MAX_SCAN_REQUEST_ATTEMPTS + ' attempts. Market skipped; no order was sent.';
            }
        }
        for (const [requestId, symbol] of [...this.contractRequests.entries()]) {
            const startedAt = this.contractRequestStartedAt.get(requestId) ?? now;
            if (now - startedAt < CONTRACT_AVAILABILITY_TIMEOUT_MS) continue;
            this.contractRequests.delete(requestId);
            this.contractRequestStartedAt.delete(requestId);
            const attempt = this.contractAttempts.get(symbol) ?? MAX_SCAN_REQUEST_ATTEMPTS;
            if (attempt < MAX_SCAN_REQUEST_ATTEMPTS) {
                this.requestContractAvailability(symbol, send, now);
            } else {
                const market = this.markets.get(symbol);
                if (market) {
                    if (this.strategyId !== 'rise-fall') market.connection = 'UNAVAILABLE';
                    market.availableContracts = [];
                    market.reason = 'Deriv contract availability timed out after ' + MAX_SCAN_REQUEST_ATTEMPTS + ' attempts. This market is skipped; no trade was sent.';
                }
            }
        }
    }

    stop(send?: Send): void {
        this.active = false;
        this.discoveryRequestId = null;
        this.discoveryRequestedAt = 0;
        this.contractRequests.clear();
        this.contractRequestStartedAt.clear();
        this.contractAttempts.clear();
        this.historyRequests.clear();
        for (const unsubscribe of this.unsubscribeSharedFeed.values()) unsubscribe();
        this.unsubscribeSharedFeed.clear();
        this.markets.forEach(market => {
            if (send && market.subscriptionId) send({ forget: market.subscriptionId });
            market.subscriptionId = undefined;
            if (market.connection !== 'UNAVAILABLE') market.connection = 'OFFLINE';
        });
    }

    private ingest(market: MarketState, incoming: TickSample[], source: 'history' | 'live' = 'history'): TickQuality {
        let quality: TickQuality = { accepted: false, reason: 'invalid', latestEpoch: null, sampleCount: 0 };
        if (source === 'live') {
            incoming.forEach(sample => { quality = this.tickData.ingestLive(market.symbol, sample); });
        } else {
            quality = this.tickData.ingestHistory(market.symbol, incoming);
        }
        market.samples = this.tickData.history(market.symbol);
        return quality;
    }

    handleMessage(data: any, send: Send, now = Date.now()): StrategyMarketSnapshot[] | null {
        if (!this.active || !data) return null;

        for (const [requestId, symbol] of this.historyRequests) {
            const market = this.markets.get(symbol);
            if (market?.historyStatus === 'PENDING' && market.historyRequestedAt !== null && now - market.historyRequestedAt >= HISTORY_TIMEOUT_MS) {
                market.historyStatus = 'FAILED';
                market.historyRequestedAt = null;
                market.reason = 'Historical warm-up timed out; live ticks may still build the evidence window.';
                this.historyRequests.delete(requestId);
            }
        }

        if (data.error) {
            const requestId = Number(data.req_id);
            const historySymbol = this.historyRequests.get(requestId);
            if (historySymbol) {
                this.historyRequests.delete(requestId);
                const market = this.markets.get(historySymbol);
                if (market) {
                    market.historyStatus = 'FAILED';
                    market.historyRequestedAt = null;
                    market.reason = String(data.error.message || 'Deriv rejected historical tick data.');
                }
            }
            const contractSymbol = this.contractRequests.get(requestId);
            if (contractSymbol) {
                this.contractRequests.delete(requestId);
                this.contractRequestStartedAt.delete(requestId);
                const attempt = this.contractAttempts.get(contractSymbol) ?? MAX_SCAN_REQUEST_ATTEMPTS;
                if (attempt < MAX_SCAN_REQUEST_ATTEMPTS) {
                    this.requestContractAvailability(contractSymbol, send, now);
                } else {
                    const market = this.markets.get(contractSymbol);
                    if (market) {
                        if (this.strategyId !== 'rise-fall') market.connection = 'UNAVAILABLE';
                        market.availableContracts = [];
                        market.reason = String(data.error.message || 'Deriv rejected contract availability lookup.') + ' Market skipped after ' + MAX_SCAN_REQUEST_ATTEMPTS + ' attempts.';
                    }
                }
            }
            if (requestId === this.discoveryRequestId) {
                this.discoveryRequestId = null;
                if (this.discoveryAttempts < MAX_SCAN_REQUEST_ATTEMPTS) {
                    this.markets.forEach(market => { market.reason = 'Deriv market discovery failed; retrying automatically.'; });
                    this.requestDiscovery(send, now);
                } else {
                    this.active = false;
                    this.markets.forEach(market => {
                        market.connection = 'UNAVAILABLE';
                        market.reason = String(data.error.message || 'Deriv market discovery failed.') + ' Reconnect Deriv and restart the bot.';
                    });
                }
            }
            return this.snapshot();
        }

        if (data.msg_type === 'active_symbols' && Number(data.req_id) === this.discoveryRequestId) {
            this.discoveryRequestId = null;
            this.discoveryRequestedAt = 0;
            const activeSymbols = new Map<string, any>((data.active_symbols || []).map((item: any) =>
                [String(item.underlying_symbol ?? item.symbol ?? ''), item] as [string, any]));
            this.markets.forEach((market, symbol) => {
                const actual = activeSymbols.get(symbol);
                if (!actual) {
                    market.connection = 'UNAVAILABLE';
                    market.reason = 'Deriv did not return this underlying market as active.';
                    return;
                }
                // Deriv active_symbols publishes the quote increment as `pip` (for example 0.01).
                // `pip_size` is accepted as a compatibility alias, but is not the
                // authoritative active_symbols field. Convert the increment to decimals.
                market.pipSize = decimalPlacesFromStep(actual.pip ?? actual.pip_size);
                // Do not regress a market whose independent public stream has
                // already delivered a fresh live price while discovery ran.
                if (market.latestQuote === null) market.connection = 'VERIFYING';
                this.requestContractAvailability(symbol, send, now);
                if (this.sharedFeed) {
                    this.subscribeSharedFeed(symbol, market);
                } else if (this.strategyId === 'over2' || this.strategyId === 'rise-fall') {
                    // Compatibility mode for isolated scanner tests and callers that
                    // have not yet migrated to the shared public market stream.
                    if (this.loadHistory) {
                        const historyId = ++this.requestSequence;
                        this.historyRequests.set(historyId, symbol);
                        market.historyStatus = 'PENDING';
                        market.historyRequestedAt = now;
                        if (!send({ ticks_history: symbol, count: this.strategyId === 'rise-fall' ? this.historyCount : FLASH_HISTORY_COUNT, end: 'latest', style: 'ticks', req_id: historyId })) {
                            this.historyRequests.delete(historyId);
                            market.historyStatus = 'FAILED';
                            market.reason = 'Historical tick request failed; live price collection continues.';
                        }
                    }
                    if (!send({ ticks: symbol, subscribe: 1 })) {
                        market.connection = 'UNAVAILABLE';
                        market.reason = 'Could not subscribe to live market prices.';
                    } else {
                        market.subscriptionRequestedAt = now;
                        market.subscriptionAttempts = 1;
                    }
                }
            });
            return this.snapshot();
        }

        const contractSymbol = this.contractRequests.get(Number(data.req_id));
        if (data.msg_type === 'contracts_for' && contractSymbol) {
            this.contractRequests.delete(Number(data.req_id));
            this.contractRequestStartedAt.delete(Number(data.req_id));
            this.contractAttempts.delete(contractSymbol);
            const market = this.markets.get(contractSymbol);
            if (!market) return this.snapshot();
            const checks = checkStrategyContractAvailability(data, this.strategyId, this.durationTicks);
            market.availableContracts = checks.filter(item => item.available).map(item => item.contractType);
            market.rejectedContracts = checks.filter(item => !item.available).map(item => ({
                contractType: item.contractType, reason: item.reason,
            }));
            if (!market.availableContracts.length) {
                market.reason = market.rejectedContracts.map(item => `${item.contractType}: ${item.reason}`).join(' ');
                if (this.strategyId !== 'over2' && this.strategyId !== 'rise-fall') market.connection = 'UNAVAILABLE';
            } else if (market.pipSize === null) {
                market.reason = 'Deriv did not provide valid quote precision for digit extraction.';
                if (this.strategyId !== 'over2') market.connection = 'UNAVAILABLE';
            } else {
                market.reason = 'Required contract availability verified by Deriv.';
            }
            if (this.strategyId !== 'over2' && this.strategyId !== 'rise-fall') {
                if (market.connection === 'UNAVAILABLE') return this.snapshot();
                if (!this.sharedFeed) {
                    const historyId = ++this.requestSequence;
                    this.historyRequests.set(historyId, contractSymbol);
                    market.historyStatus = 'PENDING';
                    market.historyRequestedAt = now;
                    if (!send({ ticks_history: contractSymbol, count: this.historyCount, end: 'latest', style: 'ticks', req_id: historyId })) {
                        this.historyRequests.delete(historyId);
                        market.historyStatus = 'FAILED';
                        market.reason = 'Historical request could not be sent; live ticks can still build evidence.';
                    }
                    if (send({ ticks: contractSymbol, subscribe: 1 })) {
                        market.connection = 'VERIFYING';
                        market.subscriptionRequestedAt = now;
                        market.subscriptionAttempts = 1;
                    } else {
                        market.connection = 'UNAVAILABLE';
                        market.reason = 'Could not subscribe to live market ticks.';
                    }
                }
            }
            return this.snapshot();
        }

        const historySymbol = this.historyRequests.get(Number(data.req_id));
        if (data.msg_type === 'history' && historySymbol) {
            this.historyRequests.delete(Number(data.req_id));
            const market = this.markets.get(historySymbol);
            if (!market) return this.snapshot();
            market.historyRequestedAt = null;
            const prices = data.history?.prices;
            const times = data.history?.times;
            if (!Array.isArray(prices) || !Array.isArray(times) || prices.length !== times.length) {
                market.historyStatus = 'FAILED';
                market.reason = 'Deriv historical response had invalid prices/times arrays.';
                return this.snapshot();
            }
            const pipSize = Number.isInteger(Number(data.pip_size)) && data.pip_size !== undefined
                ? Number(data.pip_size) : market.pipSize;
            if (pipSize === null) {
                market.historyStatus = 'FAILED';
                market.reason = 'Quote precision is unavailable for historical digit extraction.';
                return this.snapshot();
            }
            const historical = prices.map((raw: unknown, index: number) => ({
                quote: Number(raw), epoch: Number(times[index]), digit: 0,
            })).filter((sample: TickSample) => Number.isFinite(sample.quote) && Number.isFinite(sample.epoch))
                .map((sample: TickSample) => ({ ...sample, digit: extractLastDecimalDigit(sample.quote, pipSize as number) ?? -1 }))
                .filter((sample: TickSample) => Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9);
            this.ingest(market, historical);
            market.historyStatus = historical.length ? 'LOADED' : 'FAILED';
            if (!historical.length) market.reason = 'Deriv returned no valid historical ticks.';
            return this.snapshot();
        }

        if (data.msg_type === 'tick' && data.tick?.symbol) {
            const market = this.markets.get(String(data.tick.symbol));
            if (!market || (market.connection !== 'VERIFYING' && market.connection !== 'SUBSCRIBED')) return null;
            if (data.subscription?.id) market.subscriptionId = String(data.subscription.id);
            market.subscriptionRequestedAt = null;
            market.subscriptionAttempts = 0;
            const quote = Number(data.tick.quote), epoch = Number(data.tick.epoch);
            const pipSize = Number.isInteger(Number(data.tick.pip_size)) && data.tick.pip_size !== undefined
                ? Number(data.tick.pip_size) : market.pipSize;
            if (!Number.isFinite(quote) || !Number.isFinite(epoch)) return null;
            if (pipSize === null) return this.snapshot();
            const digit = extractLastDecimalDigit(quote, pipSize);
            if (digit === null) return this.snapshot();
            const quality = this.ingest(market, [{ quote, epoch, digit }], 'live');
            if (!quality.accepted) return this.snapshot();
            market.latestQuote = quote;
            market.latestEpoch = epoch;
            market.connection = 'SUBSCRIBED';
            return this.snapshot();
        }
        return null;
    }

    private subscribeSharedFeed(symbol: string, market: MarketState): void {
        if (!this.sharedFeed || this.unsubscribeSharedFeed.has(symbol)) return;
        market.historyStatus = this.loadHistory ? 'PENDING' : 'NOT_REQUESTED';
        market.subscriptionRequestedAt = Date.now();
        try {
            const unsubscribe = this.sharedFeed.subscribe(symbol, event => this.handleSharedFeedEvent(event));
            this.unsubscribeSharedFeed.set(symbol, unsubscribe);
        } catch (error) {
            market.connection = 'UNAVAILABLE';
            market.historyStatus = 'FAILED';
            market.subscriptionRequestedAt = null;
            market.reason = error instanceof Error ? error.message : 'Could not subscribe to the shared Deriv tick stream.';
        }
    }

    private handleSharedFeedEvent(event: SharedMarketFeedEvent): void {
        if (!this.active) return;
        const market = this.markets.get(event.symbol);
        if (!market) return;
        if (event.type === 'status') {
            if (event.status === 'error' || event.status === 'stopped') {
                market.connection = 'UNAVAILABLE';
                market.reason = event.reason || 'Shared Deriv market feed stopped. Market skipped; no order was sent.';
                market.subscriptionRequestedAt = null;
            } else if (event.status === 'reconnecting' || event.status === 'connecting') {
                if (market.connection !== 'UNAVAILABLE') market.connection = 'VERIFYING';
                market.reason = event.reason || 'Waiting for the shared Deriv tick stream.';
            }
            return;
        }
        if (event.type === 'history') {
            const historical = event.ticks.map(tick => ({
                quote: tick.quote, epoch: tick.epoch, digit: tick.digit,
            }));
            if (this.loadHistory && historical.length) {
                this.ingest(market, historical);
                market.historyStatus = 'LOADED';
            } else if (this.loadHistory) {
                market.historyStatus = 'FAILED';
            }
            const latest = event.ticks[event.ticks.length - 1];
            if (latest) market.pipSize = latest.pip_size;
            // Historical warm-up is evidence only. It must never set the live
            // cursor or qualify a market for a fresh entry; wait for a live tick.
            if (event.status === 'error') {
                market.connection = 'UNAVAILABLE';
                market.reason = 'Shared Deriv market stream reported an error.';
            }
            return;
        }
        const tick = event.tick;
        const tickAgeSeconds = Math.floor(Date.now() / 1000) - tick.epoch;
        if (tickAgeSeconds < -1 || tickAgeSeconds > 5) {
            market.connection = 'VERIFYING';
            market.reason = 'Shared market tick is stale or from the future. Waiting for a fresh tick; no signal will be evaluated.';
            return;
        }
        const digit = extractLastDecimalDigit(tick.quote, tick.pip_size);
        if (digit === null || digit !== tick.digit) return;
        const quality = this.ingest(market, [{ quote: tick.quote, epoch: tick.epoch, digit }], 'live');
        if (!quality.accepted) return;
        market.latestQuote = tick.quote;
        market.latestEpoch = tick.epoch;
        market.pipSize = tick.pip_size;
        market.subscriptionRequestedAt = null;
        market.subscriptionAttempts = 0;
        market.connection = 'SUBSCRIBED';
        market.reason = null;
        // Notify the owning session only after the shared tick passes freshness,
        // digit-integrity and central-store ordering checks.
        this.onLiveTick?.(event.symbol, { quote: tick.quote, epoch: tick.epoch, digit });
    }

    getSamples(symbol: string): TickSample[] {
        return this.tickData.history(symbol);
    }

    getDataDiagnostics(symbol: string): ReturnType<CentralTickDataStore['diagnostics']> {
        return this.tickData.diagnostics(symbol);
    }

    snapshot(): StrategyMarketSnapshot[] {
        return [...this.markets.values()].map(market => ({
            strategyId: this.strategyId,
            symbol: market.symbol,
            connection: market.connection,
            sampleCount: market.samples.length,
            latestQuote: market.latestQuote,
            latestEpoch: market.latestEpoch,
            availableContracts: [...market.availableContracts],
            rejectedContracts: [...market.rejectedContracts],
            historyStatus: market.historyStatus,
            reason: market.reason,
        }));
    }

    get isActive(): boolean { return this.active; }
}
