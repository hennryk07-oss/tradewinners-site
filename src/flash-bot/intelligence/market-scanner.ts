import type { TickSample } from '../engine';
import { CentralTickDataStore } from '@/trading/central-tick-intelligence';
import { type SharedMarketFeedClient, type SharedMarketFeedEvent } from '@/trading/shared-market-feed-client';
// Live entry eligibility requires validated evidence and a fresh 3–9 candidate tick.
import { analyzeRegime, evaluateDurationOutOfSample, type DurationEvidence, type MarketRegime } from './analytics';
import { selectSmartTraderCandidate } from './smart-trader-layered-engine';
export { selectSmartTraderCandidate } from './smart-trader-layered-engine';
import { DEFAULT_MARKET_REGISTRY, normalizeMarketRegistry, type MarketDefinition } from './market-registry';
import { parseTickDuration } from './strategy-market-availability';
import { runBackgroundDigitProcessor, type BackgroundDigitProcessorSnapshot } from './background-digit-processor';
import { evaluateSmartTraderBackgroundLayers, type SmartTraderLayer } from './smart-trader-background-layers';

export type MarketConnection = 'DISCOVERING' | 'VERIFYING' | 'SUBSCRIBED' | 'UNAVAILABLE' | 'OFFLINE';
export type HistoryStatus = 'NOT_REQUESTED' | 'PENDING' | 'LOADED' | 'FAILED' | 'TIMED_OUT';
export type MarketSnapshot = {
  symbol: string;
  label: string;
  connection: MarketConnection;
  latestQuote: number | null;
  lastDigit: number | null;
  latestEpoch: number;
  score: number;
  regime: MarketRegime;
  evidence: Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence> | null;
  underEvidence: DurationEvidence | null;
  selected: boolean;
  sampleCount: number;
  historicalCount: number;
  historyStatus: HistoryStatus;
  historyError: string | null;
  contractSupported: boolean;
  underRecoverySupported?: boolean;
  contractCheckComplete: boolean;
  digitIntelligence: BackgroundDigitProcessorSnapshot | null;
  backgroundLayers: SmartTraderLayer[] | null;
};
export type ApprovedOpportunity = {
  symbol: string;
  digit: 3 | 4 | 5 | 6 | 7 | 8 | 9;
  quote: number;
  epoch: number;
  score: number;
  contractType: 'DIGITOVER';
  barrier: 2 | 3;
};
export type ApprovedRecoveryOpportunity = { symbol: string; digit: number; quote: number; epoch: number; score: number; contractType: 'DIGITUNDER'; barrier: 7 };
export type ScannerUpdate = { markets: MarketSnapshot[]; opportunity?: ApprovedOpportunity; underOpportunity?: ApprovedRecoveryOpportunity; recoveryOpportunity?: ApprovedRecoveryOpportunity };

type Send = (payload: Record<string, unknown>) => boolean;
type MarketState = {
  definition: MarketDefinition;
  connection: MarketConnection;
  samples: TickSample[];
  historicalCount: number;
  historyStatus: HistoryStatus;
  historyError: string | null;
  historyRequestedAt: number | null;
  latestQuote: number | null;
  lastDigit: number | null;
  latestEpoch: number;
  score: number;
  regime: MarketRegime;
  evidence: Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence> | null;
  underEvidence: DurationEvidence | null;
  contractSupported: boolean;
  underRecoverySupported: boolean;
  contractCheckComplete: boolean;
  digitIntelligence: BackgroundDigitProcessorSnapshot | null;
  backgroundLayers: SmartTraderLayer[] | null;
  emittedTickKey: string;
  emittedRecoveryTickKey: string;
  lastLiveTickKey: string | null;
  lastLiveTickAt: number | null;
  subscriptionId?: string;
  tickSubscribeRequested: boolean;
  pipSize?: number | null;
};

const HISTORY_LIMIT = 1500;
const HISTORICAL_TICK_WINDOW = HISTORY_LIMIT;

// active_symbols.pip_size is a quote increment (for example 0.01), not
// necessarily a decimal-place count. Convert it before formatting quotes.
function decimalPlacesFromStep(step: unknown): number | null {
  const value = Number(step);
  if (!Number.isFinite(value) || value <= 0) return null;
  const [coefficient, exponentText] = value.toString().toLowerCase().split('e');
  const fractionLength = (coefficient.split('.')[1] || '').length;
  const exponent = exponentText ? Number(exponentText) : 0;
  const places = Math.max(0, fractionLength - exponent);
  return Number.isInteger(places) && places <= 10 ? places : null;
}

function availableContracts(response: any): any[] {
  const value = response?.contracts_for?.available ?? response?.contracts_for ?? response?.available;
  return Array.isArray(value) ? value : [];
}

/**
 * Deriv-backed market scanner. Registry symbols are candidates, never trusted:
 * active_symbols confirms a market for analysis; contracts_for separately
 * confirms whether the fixed strategy may trade it. Each market owns its own state.
 */
export class VolatilityMarketScanner {
  private registry: MarketDefinition[];
  private markets = new Map<string, MarketState>();
  private contractsRequests = new Map<number, string>();
  private contractsTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private historyRequests = new Map<number, string>();
  private requestSequence = 50000;
  private activeSymbolsRequestId: number | null = null;
  private activeSymbolsTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private sendCallback: Send | null = null;
  private selectedSymbol: string | null = null;
  private updateListener: ((update: ScannerUpdate) => void) | null = null;
  private readonly tickStore = new CentralTickDataStore(HISTORY_LIMIT);
  private analysisQueue: string[] = [];
  private queuedAnalysis = new Set<string>();
  private analysisQueueTimer: ReturnType<typeof setTimeout> | null = null;
  private marketCooldowns = new Map<string, number>();
  private readonly sharedFeed: SharedMarketFeedClient | null;
  private readonly unsubscribeSharedFeed = new Map<string, () => void>();

  constructor(
    registry: MarketDefinition[] = DEFAULT_MARKET_REGISTRY,
    private readonly barrier: 2 | 3 = 3,
    private readonly requiredDuration: 1 = 1,
    options: { sharedFeed?: SharedMarketFeedClient | null } = {},
  ) {
    this.sharedFeed = options.sharedFeed ?? null;
    if (!Number.isInteger(barrier) || barrier < 0 || barrier > 9) throw new Error('Digit Over barrier must be an integer from 0 to 9.');
    this.registry = normalizeMarketRegistry(registry);
    this.resetMarkets();
  }

  private resetMarkets(): void {
    this.tickStore.clear();
    this.analysisQueue = [];
    this.queuedAnalysis.clear();
    if (this.analysisQueueTimer !== null) clearTimeout(this.analysisQueueTimer);
    this.analysisQueueTimer = null;
    this.markets.clear();
    this.registry.forEach(definition => this.markets.set(definition.symbol, {
      definition, connection: 'OFFLINE', samples: [], historicalCount: 0, historyStatus: 'NOT_REQUESTED', historyError: null, historyRequestedAt: null, latestQuote: null, lastDigit: null,
      latestEpoch: 0, score: 0, regime: 'INSUFFICIENT', evidence: null, underEvidence: null,
      contractSupported: false, underRecoverySupported: false, contractCheckComplete: false, digitIntelligence: null, backgroundLayers: null,
      emittedTickKey: '', emittedRecoveryTickKey: '', lastLiveTickKey: null, lastLiveTickAt: null,
      tickSubscribeRequested: false, pipSize: null,
    }));
  }

  setUpdateListener(listener: ((update: ScannerUpdate) => void) | null): void {
    this.updateListener = listener;
  }

  start(send: Send): void {
    this.stop(send);
    this.resetMarkets();
    this.active = true;
    this.sendCallback = send;
    this.activeSymbolsRequestId = ++this.requestSequence;
    this.markets.forEach(market => { market.connection = 'DISCOVERING'; });
    if (!send({ active_symbols: 'full', req_id: this.activeSymbolsRequestId })) {
      this.active = false;
      this.markets.forEach(market => { market.connection = 'OFFLINE'; });
    } else {
      this.activeSymbolsTimer = setTimeout(() => {
        if (!this.active || this.activeSymbolsRequestId === null) return;
        this.activeSymbolsRequestId = null;
        this.activeSymbolsTimer = null;
        this.markets.forEach(market => { market.connection = 'UNAVAILABLE'; });
        this.updateListener?.(this.buildUpdate());
      }, 15000);
    }
  }

  stop(send?: Send): void {
    this.active = false;
    this.sendCallback = null;
    if (this.analysisQueueTimer !== null) clearTimeout(this.analysisQueueTimer);
    this.analysisQueueTimer = null;
    this.analysisQueue = [];
    this.queuedAnalysis.clear();
    this.contractsTimers.forEach(timer => clearTimeout(timer));
    this.contractsTimers.clear();
    this.contractsRequests.clear();
    this.historyRequests.clear();
    for (const unsubscribe of this.unsubscribeSharedFeed.values()) unsubscribe();
    this.unsubscribeSharedFeed.clear();
    this.activeSymbolsRequestId = null;
    if (this.activeSymbolsTimer !== null) clearTimeout(this.activeSymbolsTimer);
    this.activeSymbolsTimer = null;
    if (send) {
      // Also clears subscriptions whose first tick has not yet supplied an ID.
      if (!this.sharedFeed) send({ forget_all: 'ticks' });
      this.markets.forEach(market => {
        if (market.subscriptionId) send({ forget: market.subscriptionId });
      });
    }
    this.markets.forEach(market => {
      market.subscriptionId = undefined;
      market.tickSubscribeRequested = false;
      if (market.connection !== 'UNAVAILABLE') market.connection = 'OFFLINE';
      market.score = 0;
      market.regime = 'INSUFFICIENT';
    });
    this.selectedSymbol = null;
    this.marketCooldowns.clear();
  }

  /** Temporarily exclude a just-traded index so the scanner can rotate to other qualified markets. */
  cooldown(symbol: string, durationMs = 1000): void {
    if (!this.markets.has(symbol) || !Number.isFinite(durationMs) || durationMs <= 0) return;
    this.marketCooldowns.set(symbol, Date.now() + durationMs);
  }

  private isCoolingDown(symbol: string): boolean {
    const until = this.marketCooldowns.get(symbol) || 0;
    if (until <= Date.now()) { this.marketCooldowns.delete(symbol); return false; }
    return true;
  }

  /** Fallback path uses the already-authenticated Deriv socket and does not open another connection. */
  private startDirectMarketFeed(market: MarketState, send: Send): void {
    const symbol = market.definition.symbol;
    if (market.historyStatus === 'NOT_REQUESTED' || market.historyStatus === 'FAILED' || market.historyStatus === 'TIMED_OUT') {
      const historyReqId = ++this.requestSequence;
      this.historyRequests.set(historyReqId, symbol);
      market.historyStatus = 'PENDING';
      // Keep the fallback reason visible until a fresh live tick proves recovery.
      market.historyRequestedAt = Date.now();
      if (!send({ ticks_history: symbol, count: HISTORICAL_TICK_WINDOW, end: 'latest', style: 'ticks', req_id: historyReqId })) {
        this.historyRequests.delete(historyReqId);
        market.historyStatus = 'FAILED';
        market.historyRequestedAt = null;
        market.historyError = 'Historical warm-up could not be requested; live ticks will continue.';
      }
    }
    if (!market.tickSubscribeRequested) {
      market.tickSubscribeRequested = true;
      const subscribed = send({ ticks: symbol, subscribe: 1 });
      market.connection = subscribed ? 'VERIFYING' : 'UNAVAILABLE';
      if (!subscribed) market.tickSubscribeRequested = false;
    }
  }

  /** Start every market independently; a failed shared feed falls back to the account socket. */
  private startMarketFeed(market: MarketState, send: Send): void {
    const symbol = market.definition.symbol;
    if (!this.sharedFeed) {
      this.startDirectMarketFeed(market, send);
      return;
    }
    if (this.unsubscribeSharedFeed.has(symbol)) return;
    market.historyStatus = 'PENDING';
    market.historyError = null;
    market.historyRequestedAt = Date.now();
    market.tickSubscribeRequested = true;
    try {
      const unsubscribe = this.sharedFeed.subscribe(symbol, event => this.handleSharedFeedEvent(event));
      this.unsubscribeSharedFeed.set(symbol, unsubscribe);
    } catch (error) {
      market.historyStatus = 'NOT_REQUESTED';
      market.historyRequestedAt = null;
      market.tickSubscribeRequested = false;
      market.historyError = (error instanceof Error ? error.message : 'Shared Deriv feed could not start.') + ' Falling back to the authenticated Deriv stream.';
      this.startDirectMarketFeed(market, send);
    }
  }

  private ingestSamples(market: MarketState, incoming: TickSample[], source: 'history' | 'live' = 'history'): boolean {
    const symbol = market.definition.symbol;
    let accepted = false;
    if (source === 'live') {
      for (const sample of incoming) {
        if (this.tickStore.ingestLive(symbol, sample).accepted) accepted = true;
      }
    } else {
      accepted = this.tickStore.ingestHistory(symbol, incoming).accepted;
    }
    if (!accepted) return false;
    market.samples = this.tickStore.history(symbol);
    const latest = market.samples[market.samples.length - 1];
    if (!latest) return false;
    market.latestQuote = Number(latest.quote);
    market.lastDigit = latest.digit;
    market.latestEpoch = latest.epoch;
    this.scheduleAnalysis(symbol);
    return true;
  }

  private handleSharedFeedEvent(event: SharedMarketFeedEvent): void {
    if (!this.active) return;
    const market = this.markets.get(event.symbol);
    if (!market) return;
    if (event.type === 'status') {
      if (event.status === 'error' || event.status === 'stopped') {
        const unsubscribe = this.unsubscribeSharedFeed.get(event.symbol);
        unsubscribe?.();
        this.unsubscribeSharedFeed.delete(event.symbol);
        market.connection = 'VERIFYING';
        market.historyStatus = 'NOT_REQUESTED';
        market.historyRequestedAt = null;
        market.tickSubscribeRequested = false;
        market.historyError = (event.reason || 'Shared Deriv feed stopped.') + ' Switching to the authenticated Deriv stream.';
        if (this.sendCallback) this.startDirectMarketFeed(market, this.sendCallback);
      } else if (event.status === 'connecting' || event.status === 'reconnecting') {
        if (market.connection !== 'UNAVAILABLE') market.connection = 'VERIFYING';
      }
      this.updateListener?.(this.buildUpdate());
      return;
    }
    if (event.type === 'history') {
      const historical = event.ticks.map(tick => ({
        quote: tick.quote, epoch: tick.epoch, digit: tick.digit,
      }));
      const latest = event.ticks[event.ticks.length - 1];
      if (latest) market.pipSize = latest.pip_size;
      market.historicalCount = historical.length;
      market.historyStatus = historical.length ? 'LOADED' : 'FAILED';
      market.historyRequestedAt = null;
      market.historyError = historical.length ? null : 'Shared Deriv feed did not provide a historical warm-up window.';
      if (historical.length) this.ingestSamples(market, historical, 'history');
      // History is used for analysis only. It cannot populate lastLiveTickKey.
      this.updateListener?.(this.buildUpdate());
      return;
    }
    const tick = event.tick;
    const ageMs = Date.now() - tick.epoch * 1000;
    if (ageMs < -1000 || ageMs > 2000) {
      market.connection = 'VERIFYING';
      market.historyError = 'Shared tick is stale or from the future; waiting for a fresh live tick.';
      return;
    }
    const digits = tick.quote.toFixed(tick.pip_size).replace(/\D/g, '');
    const digit = digits.length ? Number(digits[digits.length - 1]) : -1;
    if (!Number.isInteger(digit) || digit < 0 || digit > 9 || digit !== tick.digit) return;
    market.pipSize = tick.pip_size;
    market.connection = 'SUBSCRIBED';
    if (!this.ingestSamples(market, [{ quote: tick.quote, epoch: tick.epoch, digit }], 'live')) return;
    market.lastLiveTickKey = `${tick.epoch}:${tick.quote}`;
    market.lastLiveTickAt = Date.now();
    market.historyError = null;
    this.updateListener?.(this.buildUpdate());
  }

  /** Bounded, coalescing background queue: one pending analysis task per market. */
  private scheduleAnalysis(symbol: string): void {
    if (!this.queuedAnalysis.has(symbol)) {
      this.queuedAnalysis.add(symbol);
      this.analysisQueue.push(symbol);
    }
    if (this.analysisQueueTimer === null) {
      this.analysisQueueTimer = setTimeout(() => this.runNextAnalysis(), 0);
    }
  }

  private runNextAnalysis(): void {
    this.analysisQueueTimer = null;
    if (!this.active) {
      this.analysisQueue = [];
      this.queuedAnalysis.clear();
      return;
    }
    const symbol = this.analysisQueue.shift();
    if (symbol) {
      this.queuedAnalysis.delete(symbol);
      const current = this.markets.get(symbol);
      if (current) {
        current.digitIntelligence = runBackgroundDigitProcessor(current.samples, {
          maxSamples: HISTORY_LIMIT, windowSize: 120, recentWindowSize: 50, targetCount: 2,
        });
        if (current.samples.length >= 100) {
          const regime = analyzeRegime(current.samples);
          const evidence = Object.fromEntries(
            ([3, 4, 5, 6, 7, 8, 9] as const).map(candidateDigit => [
              candidateDigit,
              evaluateDurationOutOfSample(current.samples, 1, this.barrier, 'DIGITOVER', candidateDigit),
            ]),
          ) as Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence>;
          const underEvidence = evaluateDurationOutOfSample(current.samples, 1, 7, 'DIGITUNDER');
          current.regime = regime.regime;
          current.evidence = evidence;
          current.underEvidence = underEvidence;
          // Rank by candidate-conditioned holdout evidence only. Regime/volatility is descriptive telemetry, not an entry veto.
          const validatedBounds = Object.values(evidence).filter(item => item.validated).map(item => item.lowerBound);
          current.score = validatedBounds.length ? Math.round(Math.max(...validatedBounds) * 100) : 0;
        }
        const selectedCandidate = selectSmartTraderCandidate(current.evidence);
        current.backgroundLayers = evaluateSmartTraderBackgroundLayers({
          symbol: current.definition.symbol,
          connection: current.connection,
          contractSupported: current.contractSupported,
          contractCheckComplete: current.contractCheckComplete,
          samples: current.samples,
          latestLiveTickAt: current.lastLiveTickAt,
          latestLiveDigit: current.lastDigit,
          evidence: current.evidence,
          regime: current.regime,
          selectedDigit: selectedCandidate?.digit ?? null,
          contractType: 'DIGITOVER',
          barrier: this.barrier,
          durationTicks: this.requiredDuration,
        });
        this.updateListener?.(this.buildUpdate());
      }
    }
    if (this.analysisQueue.length > 0 && this.analysisQueueTimer === null) {
      this.analysisQueueTimer = setTimeout(() => this.runNextAnalysis(), 0);
    }
  }

  private buildUpdate(): ScannerUpdate {
    // All 13 indices are considered independently. A descriptive volatility regime never vetoes a candidate;
    // candidate-conditioned holdout evidence, fresh ticks and Deriv contract support remain mandatory.
    // Lite Bot uses exact live entry triggers 3 for Over 2 and 8 for Under 7; Smart Trader retains its independent 3–9 candidate selector.
    const now = Date.now();
    const candidates = [...this.markets.values()]
      .filter(item => {
        const latestKey = item.latestQuote === null ? '' : `${item.latestEpoch}:${item.latestQuote}`;
        const selectedCandidate = this.barrier === 2 ? null : selectSmartTraderCandidate(item.evidence);
        const liteTriggerReady = this.barrier === 2 && item.lastDigit === 3 && item.evidence?.[3]?.validated === true;
        const smartTraderCandidateReady = this.barrier !== 2 && selectedCandidate !== null &&
          item.backgroundLayers?.some(entry => entry.id === 9 && entry.status === 'READY') === true &&
          item.lastDigit === selectedCandidate.digit;
        return item.connection === 'SUBSCRIBED' && item.contractCheckComplete && item.contractSupported &&
          (liteTriggerReady || smartTraderCandidateReady) &&
          item.lastLiveTickKey !== null && item.lastLiveTickKey === latestKey &&
          item.lastLiveTickAt !== null && now - item.lastLiveTickAt >= 0 &&
          now - item.lastLiveTickAt <= 2000 && !this.isCoolingDown(item.definition.symbol);
      })
      .sort((a, b) =>
        Number(b.lastLiveTickKey !== b.emittedTickKey) -
        Number(a.lastLiveTickKey !== a.emittedTickKey) ||
        b.latestEpoch - a.latestEpoch || b.score - a.score
      );
    const best = candidates[0];
    const selectedCandidate = best
      ? this.barrier === 2
        ? (best.evidence?.[3]?.validated ? { digit: 3 as const, evidence: best.evidence[3] } : null)
        : selectSmartTraderCandidate(best.evidence)
      : null;
    let opportunity: ApprovedOpportunity | undefined;
    let recoveryOpportunity: ApprovedRecoveryOpportunity | undefined;
    let underOpportunity: ApprovedRecoveryOpportunity | undefined;
    if (best) this.selectedSymbol = best.definition.symbol;
    if (best && selectedCandidate && best.lastLiveTickKey && best.emittedTickKey !== best.lastLiveTickKey) {
      best.emittedTickKey = best.lastLiveTickKey;
      opportunity = {
        symbol: best.definition.symbol,
        digit: selectedCandidate.digit,
        quote: Number(best.latestQuote),
        epoch: best.latestEpoch,
        score: selectedCandidate.evidence.lowerBound * 100,
        contractType: 'DIGITOVER',
        barrier: this.barrier,
      };
    } else if (!best) {
      this.selectedSymbol = null;
    }
    // Direct Under 7 entries and the single Under 7 recovery after a broker-confirmed
    // Over 2 loss both require a fresh digit-8 trigger, verified one-tick contract
    // support and validated Under 7 holdout evidence.
    if (this.barrier === 2) {
      const recoveryMarket = [...this.markets.values()]
        .filter(item => {
          const latestKey = item.latestQuote === null ? '' : `${item.latestEpoch}:${item.latestQuote}`;
          return item.connection === 'SUBSCRIBED' && item.contractCheckComplete &&
            item.underRecoverySupported && item.underEvidence?.validated === true &&
            item.lastDigit === 8 &&
            item.lastLiveTickKey !== null && item.lastLiveTickKey === latestKey &&
            item.lastLiveTickAt !== null && now - item.lastLiveTickAt >= 0 &&
            now - item.lastLiveTickAt <= 2000 &&
            item.emittedRecoveryTickKey !== item.lastLiveTickKey &&
            !this.isCoolingDown(item.definition.symbol);
        })
        .sort((a, b) => b.latestEpoch - a.latestEpoch || b.score - a.score)[0];
      if (recoveryMarket?.lastLiveTickKey && recoveryMarket.latestQuote !== null && recoveryMarket.lastDigit !== null) {
        recoveryMarket.emittedRecoveryTickKey = recoveryMarket.lastLiveTickKey;
        recoveryOpportunity = {
          symbol: recoveryMarket.definition.symbol,
          digit: recoveryMarket.lastDigit,
          quote: Number(recoveryMarket.latestQuote),
          epoch: recoveryMarket.latestEpoch,
          score: recoveryMarket.underEvidence?.lowerBound ? recoveryMarket.underEvidence.lowerBound * 100 : 0,
          contractType: 'DIGITUNDER',
          barrier: 7,
        };
      }
      underOpportunity = recoveryOpportunity;
    }
    return { markets: this.snapshot(), opportunity, underOpportunity, recoveryOpportunity };
  }

  handleMessage(data: any, send: Send): ScannerUpdate | null {
    if (!this.active || !data) return null;
    // A missing ticks_history response must not leave warm-up pending forever.
    // Live ticks continue to fill the rolling evidence window in fallback mode.
    this.markets.forEach(market => {
      if (market.historyStatus !== 'PENDING' || market.historyRequestedAt === null || Date.now() - market.historyRequestedAt < 15000) return;
      const symbol = market.definition.symbol;
      if (this.unsubscribeSharedFeed.has(symbol)) {
        // A shared-feed warm-up timeout must not strand the market. Release that
        // consumer and use the existing authenticated Deriv socket for this symbol.
        this.unsubscribeSharedFeed.get(symbol)?.();
        this.unsubscribeSharedFeed.delete(symbol);
        market.historyStatus = 'NOT_REQUESTED';
        market.historyRequestedAt = null;
        market.tickSubscribeRequested = false;
        market.historyError = 'Shared feed warm-up timed out; switching to the authenticated Deriv stream.';
        this.startDirectMarketFeed(market, send);
      } else {
        market.historyStatus = 'TIMED_OUT';
        market.historyRequestedAt = null;
        market.historyError = 'Historical warm-up timed out; continuing with fresh live ticks.';
      }
    });
    if (data.error) {
      const requestId = Number(data.req_id);
      const failedHistorySymbol = this.historyRequests.get(requestId);
      const failedSymbol = this.contractsRequests.get(requestId);
      const failedActiveSymbols = !failedHistorySymbol && !failedSymbol && requestId === this.activeSymbolsRequestId;
      // Do not consume proposal, BUY, portfolio or other terminal errors that belong
      // to the trading flow rather than this scanner's own outstanding requests.
      if (!failedHistorySymbol && !failedSymbol && !failedActiveSymbols) return null;
      if (failedHistorySymbol) {
        this.historyRequests.delete(Number(data.req_id));
        const historyMarket = this.markets.get(failedHistorySymbol);
        if (historyMarket) {
          historyMarket.historyStatus = 'FAILED';
          historyMarket.historyRequestedAt = null;
          historyMarket.historyError = String(data.error.message || 'Deriv rejected the historical tick request.');
        }
        // Historical warm-up is an enhancement, not a dependency: continue
        // collecting live ticks if Deriv cannot return history for a symbol.
      }
      // Request IDs share one counter, so a history request can also equal
      // activeSymbolsRequest. Route by the matched request map first; do not
      // misclassify a history error as an active-symbol discovery failure.
      if (failedSymbol) {
        const failedTimer = this.contractsTimers.get(Number(data.req_id));
        if (failedTimer) clearTimeout(failedTimer);
        this.contractsTimers.delete(Number(data.req_id));
        this.contractsRequests.delete(Number(data.req_id));
        const failedMarket = this.markets.get(failedSymbol);
        if (failedMarket) { failedMarket.contractSupported = false; failedMarket.contractCheckComplete = true; }
      } else if (failedActiveSymbols) {
        if (this.activeSymbolsTimer !== null) clearTimeout(this.activeSymbolsTimer);
        this.activeSymbolsTimer = null;
        this.activeSymbolsRequestId = null;
        this.markets.forEach(market => { market.connection = 'UNAVAILABLE'; });
      }
      return { markets: this.snapshot() };
    }
    if (data.msg_type === 'active_symbols' && Number(data.req_id) === this.activeSymbolsRequestId) {
      if (this.activeSymbolsTimer !== null) clearTimeout(this.activeSymbolsTimer);
      this.activeSymbolsTimer = null;
      this.activeSymbolsRequestId = null;
      // Deriv's current API uses underlying_symbol; retain symbol for legacy responses.
      const actual = new Map<string, any>((data.active_symbols || []).map((item: any) => [String(item.underlying_symbol ?? item.symbol ?? ''), item] as [string, any]));
      this.markets.forEach((market, symbol) => {
        const activeSymbol = actual.get(symbol);
        if (!activeSymbol) {
          market.connection = 'UNAVAILABLE';
          market.contractSupported = false;
          market.contractCheckComplete = true;
          return;
        }
        market.pipSize = decimalPlacesFromStep(activeSymbol.pip_size) ?? decimalPlacesFromStep(activeSymbol.pip);
        market.connection = 'VERIFYING';
        const reqId = ++this.requestSequence;
        this.contractsRequests.set(reqId, symbol);
        const timeout = setTimeout(() => {
          const pendingSymbol = this.contractsRequests.get(reqId);
          if (!pendingSymbol) return;
          this.contractsRequests.delete(reqId);
          this.contractsTimers.delete(reqId);
          const pendingMarket = this.markets.get(pendingSymbol);
          if (pendingMarket) { pendingMarket.contractSupported = false; pendingMarket.contractCheckComplete = true; }
          this.updateListener?.(this.buildUpdate());
        }, 15000);
        this.contractsTimers.set(reqId, timeout);
        if (!send({ contracts_for: symbol, req_id: reqId })) {
          clearTimeout(timeout);
          this.contractsTimers.delete(reqId);
          this.contractsRequests.delete(reqId);
          market.contractSupported = false;
          market.contractCheckComplete = true;
        }
        // AI analysis begins immediately; contract availability is a separate trade gate.
        this.startMarketFeed(market, send);
      });
      return { markets: this.snapshot() };
    }

    const historySymbol = this.historyRequests.get(Number(data.req_id));
    if (data.msg_type === 'history' && historySymbol) {
      this.historyRequests.delete(Number(data.req_id));
      const market = this.markets.get(historySymbol);
      if (!market) return { markets: this.snapshot() };
      market.historyRequestedAt = null;
      // Deriv supplies pip_size on the ticks_history response. Prefer the
      // verified market metadata, but fall back to the authoritative response
      // field when active_symbols did not include precision for this symbol.
      const responsePipSize = Number(data.pip_size);
      const historyPipSize = market.pipSize ?? (
        Number.isInteger(responsePipSize) && responsePipSize >= 0 ? responsePipSize : null
      );
      const prices = data.history?.prices;
      const times = data.history?.times;
      if (historyPipSize === null || !Array.isArray(prices) || !Array.isArray(times) || prices.length !== times.length) {
        market.historyStatus = 'FAILED';
        market.historyError = !Array.isArray(prices) || !Array.isArray(times)
          ? 'Deriv historical response is missing its prices or times array.'
          : prices.length !== times.length
            ? 'Deriv historical prices and times arrays have different lengths.'
            : 'Deriv did not provide a valid pip_size for historical digit extraction.';
        return { markets: this.snapshot() };
      }
      market.pipSize = historyPipSize;
      const historical: TickSample[] = prices.map((rawQuote: unknown, index: number) => {
        const quote = Number(rawQuote), epoch = Number(times[index]);
        const digits = Number.isFinite(quote) ? quote.toFixed(historyPipSize).replace(/\D/g, '') : '';
        return { quote, epoch, digit: digits.length ? Number(digits[digits.length - 1]) : -1 };
      }).filter((sample: TickSample) => Number.isFinite(sample.quote) && Number.isFinite(sample.epoch) && sample.digit >= 0 && sample.digit <= 9);
      market.historicalCount = historical.length;
      market.historyStatus = historical.length ? 'LOADED' : 'FAILED';
      market.historyError = historical.length ? null : 'Deriv returned an empty historical tick window.';
      this.ingestSamples(market, historical);
      return { markets: this.snapshot() };
    }

    const contractSymbol = this.contractsRequests.get(Number(data.req_id));
    if (data.msg_type === 'contracts_for' && contractSymbol) {
      const contractTimer = this.contractsTimers.get(Number(data.req_id));
      if (contractTimer) clearTimeout(contractTimer);
      this.contractsTimers.delete(Number(data.req_id));
      this.contractsRequests.delete(Number(data.req_id));
      const market = this.markets.get(contractSymbol);
      if (!market) return null;
      // Lite Bot verifies both one-tick digit directions because a loss may arm
      // one Under 7 recovery. Exact barriers and quote terms remain checked
      // against the live proposal echo before any purchase.
      const available = availableContracts(data);
      const supports = (contractType: 'DIGITOVER' | 'DIGITUNDER') => available.some(item => {
        if (item?.contract_type !== contractType || (item.underlying_symbol && item.underlying_symbol !== contractSymbol)) return false;
        const minTicks = parseTickDuration(item.min_contract_duration);
        const maxTicks = parseTickDuration(item.max_contract_duration);
        return minTicks !== null && maxTicks !== null &&
          minTicks <= this.requiredDuration && this.requiredDuration <= maxTicks;
      });
      market.contractSupported = supports('DIGITOVER');
      market.underRecoverySupported = supports('DIGITUNDER');
      market.contractCheckComplete = true;
      // Feed is already running independently of this contract-eligibility result.
      this.startMarketFeed(market, send);
      return { markets: this.snapshot() };
    }

    if (data.msg_type !== 'tick' || !data.tick?.symbol) return null;
    const symbol = String(data.tick.symbol);
    const market = this.markets.get(symbol);
    if (!market || (market.connection !== 'SUBSCRIBED' && market.connection !== 'VERIFYING')) return null;
    if (data.subscription?.id) market.subscriptionId = String(data.subscription.id);
    const quote = Number(data.tick.quote);
    const epoch = Number(data.tick.epoch);
    const tickPipSize = Number(data.tick.pip_size);
    const pipSize = Number.isInteger(tickPipSize) && tickPipSize >= 0 ? tickPipSize : market.pipSize;
    if (!Number.isFinite(quote) || !Number.isFinite(epoch) || pipSize === null || !Number.isInteger(pipSize)) return null;
    market.connection = 'SUBSCRIBED';
    const digits = quote.toFixed(pipSize).replace(/\D/g, '');
    const digit = digits.length ? Number(digits[digits.length - 1]) : -1;
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) return null;

    if (!this.ingestSamples(market, [{ digit, epoch, quote }], 'live')) return null;
    market.lastLiveTickKey = `${epoch}:${quote}`;
    market.lastLiveTickAt = Date.now();
    const update = this.buildUpdate();
    this.updateListener?.(update);
    return update;
  }

  getEvidence(symbol: string): Record<3 | 4 | 5 | 6 | 7 | 8 | 9, DurationEvidence> | null {
    return this.markets.get(symbol)?.evidence ?? null;
  }

  /** Defensive copy for the hidden even/odd recovery analyser. */
  getSamples(symbol: string): TickSample[] {
    return this.tickStore.history(symbol);
  }

  snapshot(): MarketSnapshot[] {
    return [...this.markets.values()].map(market => ({
      symbol: market.definition.symbol,
      label: market.definition.label,
      connection: market.connection,
      latestQuote: market.latestQuote,
      lastDigit: market.lastDigit,
      latestEpoch: market.latestEpoch,
      score: market.score,
      regime: market.regime,
      evidence: market.evidence,
      underEvidence: market.underEvidence,
      selected: market.definition.symbol === this.selectedSymbol,
      sampleCount: market.samples.length,
      historicalCount: market.historicalCount,
      historyStatus: market.historyStatus,
      historyError: market.historyError,
      contractSupported: market.contractSupported,
      underRecoverySupported: market.underRecoverySupported,
      contractCheckComplete: market.contractCheckComplete,
      digitIntelligence: market.digitIntelligence,
      backgroundLayers: market.backgroundLayers,
    }));
  }

  get isActive(): boolean { return this.active; }
}
