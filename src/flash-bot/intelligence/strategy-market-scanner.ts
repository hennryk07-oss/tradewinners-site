import type { TickSample } from '../engine';
import { STRATEGY_REGISTRY, type StrategyId } from './strategy-registry';
import { checkStrategyContractAvailability } from './strategy-market-availability';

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
    reason: string | null;
};

// Fetch a short bounded history; Flash's sniper engine can qualify from 30 ticks.
// Live streaming continues in the background and never waits for a 1,000-tick gate.
// Other strategies retain the original history window; Flash uses a shorter warm-up.
const HISTORY_COUNT = 120;
const FLASH_HISTORY_COUNT = 60;
const HISTORY_TIMEOUT_MS = 20000;
const MAX_SAMPLES = 1200;

// active_symbols.pip_size is the minimum quote increment (for example 0.01),
// while tick/history pip_size is the decimal-place count (for example 2).
/** Extract the last displayed decimal digit using Deriv's quote precision. */
export function extractLastDecimalDigit(quote: number, decimalPlaces: number): number | null {
    if (!Number.isFinite(quote) || !Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 10) return null;
    const digits = quote.toFixed(decimalPlaces).replace(/\D/g, '');
    return digits.length ? Number(digits[digits.length - 1]) : null;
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
    private readonly contractRequests = new Map<number, string>();
    private readonly historyRequests = new Map<number, string>();
    private requestSequence = 70000;
    private discoveryRequestId: number | null = null;
    private active = false;

    constructor(strategyId: StrategyId, symbols: string[], durationTicks = STRATEGY_REGISTRY[strategyId].defaultDurationTicks) {
        if (!Number.isInteger(durationTicks) || durationTicks < 1) throw new Error('Strategy duration must be a positive whole number of ticks.');
        this.strategyId = strategyId;
        this.durationTicks = durationTicks;
        this.symbols = [...new Set(symbols.map(symbol => symbol.trim()).filter(symbol => /^[A-Z0-9_]+$/.test(symbol)))].slice(0, 13);
        this.symbols.forEach(symbol => this.markets.set(symbol, {
            symbol, connection: 'OFFLINE', samples: [], latestQuote: null, latestEpoch: null, pipSize: null,
            availableContracts: [], rejectedContracts: [], historyStatus: 'NOT_REQUESTED', historyRequestedAt: null, reason: null,
        }));
    }

    start(send: Send): void {
        this.stop(send);
        this.markets.forEach(market => {
            market.connection = 'DISCOVERING';
            market.samples = [];
            market.latestQuote = null;
            market.latestEpoch = null;
            market.availableContracts = [];
            market.rejectedContracts = [];
            market.historyStatus = 'NOT_REQUESTED';
            market.historyRequestedAt = null;
            market.reason = null;
        });
        this.active = true;
        this.discoveryRequestId = ++this.requestSequence;
        if (!send({ active_symbols: 'full', req_id: this.discoveryRequestId })) {
            this.active = false;
            this.markets.forEach(market => {
                market.connection = 'OFFLINE';
                market.reason = 'Could not request Deriv active-symbol discovery.';
            });
        }
    }

    stop(send?: Send): void {
        this.active = false;
        this.discoveryRequestId = null;
        this.contractRequests.clear();
        this.historyRequests.clear();
        this.markets.forEach(market => {
            if (send && market.subscriptionId) send({ forget: market.subscriptionId });
            market.subscriptionId = undefined;
            if (market.connection !== 'UNAVAILABLE') market.connection = 'OFFLINE';
        });
    }

    private ingest(market: MarketState, incoming: TickSample[]): void {
        const unique = new Map<string, TickSample>();
        market.samples.forEach(sample => unique.set(`${sample.epoch}:${sample.quote}`, sample));
        incoming.forEach(sample => unique.set(`${sample.epoch}:${sample.quote}`, sample));
        market.samples = [...unique.values()].sort((a, b) => a.epoch - b.epoch).slice(-MAX_SAMPLES);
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
                const market = this.markets.get(contractSymbol);
                if (market) {
                    market.reason = String(data.error.message || 'Deriv rejected contract availability lookup.');
                    if (this.strategyId !== 'over2') market.connection = 'UNAVAILABLE';
                }
            }
            if (requestId === this.discoveryRequestId) {
                this.markets.forEach(market => {
                    market.connection = 'UNAVAILABLE';
                    market.reason = String(data.error.message || 'Deriv market discovery failed.');
                });
            }
            return this.snapshot();
        }

        if (data.msg_type === 'active_symbols' && Number(data.req_id) === this.discoveryRequestId) {
            const activeSymbols = new Map<string, any>((data.active_symbols || []).map((item: any) =>
                [String(item.underlying_symbol ?? item.symbol ?? ''), item] as [string, any]));
            this.markets.forEach((market, symbol) => {
                const actual = activeSymbols.get(symbol);
                if (!actual) {
                    market.connection = 'UNAVAILABLE';
                    market.reason = 'Deriv did not return this underlying market as active.';
                    return;
                }
                market.pipSize = decimalPlacesFromStep(actual.pip_size);
                market.connection = 'VERIFYING';
                const requestId = ++this.requestSequence;
                this.contractRequests.set(requestId, symbol);
                if (!send({ contracts_for: symbol, req_id: requestId })) {
                    this.contractRequests.delete(requestId);
                    market.reason = 'Could not verify contract availability; live price collection continues independently.';
                }
                if (this.strategyId === 'over2') {
                    // Background Fetching Engine: stream every active index for the dashboard,
                    // even when Digit Matches is unavailable on that market.
                    const historyId = ++this.requestSequence;
                    this.historyRequests.set(historyId, symbol);
                    market.historyStatus = 'PENDING';
                    market.historyRequestedAt = now;
                    if (!send({ ticks_history: symbol, count: this.strategyId === 'over2' ? FLASH_HISTORY_COUNT : HISTORY_COUNT, end: 'latest', style: 'ticks', req_id: historyId })) {
                        this.historyRequests.delete(historyId);
                        market.historyStatus = 'FAILED';
                        market.reason = 'Historical tick request failed; live price collection continues.';
                    }
                    if (!send({ ticks: symbol, subscribe: 1 })) {
                        market.connection = 'UNAVAILABLE';
                        market.reason = 'Could not subscribe to live market prices.';
                    }
                }
            });
            return this.snapshot();
        }

        const contractSymbol = this.contractRequests.get(Number(data.req_id));
        if (data.msg_type === 'contracts_for' && contractSymbol) {
            this.contractRequests.delete(Number(data.req_id));
            const market = this.markets.get(contractSymbol);
            if (!market) return this.snapshot();
            const checks = checkStrategyContractAvailability(data, this.strategyId, this.durationTicks);
            market.availableContracts = checks.filter(item => item.available).map(item => item.contractType);
            market.rejectedContracts = checks.filter(item => !item.available).map(item => ({
                contractType: item.contractType, reason: item.reason,
            }));
            if (!market.availableContracts.length) {
                market.reason = market.rejectedContracts.map(item => `${item.contractType}: ${item.reason}`).join(' ');
                if (this.strategyId !== 'over2') market.connection = 'UNAVAILABLE';
            } else if (market.pipSize === null) {
                market.reason = 'Deriv did not provide valid quote precision for digit extraction.';
                if (this.strategyId !== 'over2') market.connection = 'UNAVAILABLE';
            } else {
                market.reason = 'Required contract availability verified by Deriv.';
            }
            if (this.strategyId !== 'over2') {
                if (market.connection === 'UNAVAILABLE') return this.snapshot();
                const historyId = ++this.requestSequence;
                this.historyRequests.set(historyId, contractSymbol);
                market.historyStatus = 'PENDING';
                market.historyRequestedAt = now;
                if (!send({ ticks_history: contractSymbol, count: this.strategyId === 'over2' ? FLASH_HISTORY_COUNT : HISTORY_COUNT, end: 'latest', style: 'ticks', req_id: historyId })) {
                    this.historyRequests.delete(historyId);
                    market.historyStatus = 'FAILED';
                    market.reason = 'Historical request could not be sent; live ticks can still build evidence.';
                }
                if (send({ ticks: contractSymbol, subscribe: 1 })) {
                    market.connection = 'VERIFYING';
                } else {
                    market.connection = 'UNAVAILABLE';
                    market.reason = 'Could not subscribe to live market ticks.';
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
            const quote = Number(data.tick.quote), epoch = Number(data.tick.epoch);
            const pipSize = Number.isInteger(Number(data.tick.pip_size)) && data.tick.pip_size !== undefined
                ? Number(data.tick.pip_size) : market.pipSize;
            if (!Number.isFinite(quote) || !Number.isFinite(epoch)) return null;
            market.latestQuote = quote;
            market.latestEpoch = epoch;
            market.connection = 'SUBSCRIBED';
            if (pipSize === null) return this.snapshot();
            const digit = extractLastDecimalDigit(quote, pipSize);
            if (digit !== null) this.ingest(market, [{ quote, epoch, digit }]);
            return this.snapshot();
        }
        return null;
    }

    getSamples(symbol: string): TickSample[] {
        return (this.markets.get(symbol)?.samples ?? []).map(sample => ({ ...sample }));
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
