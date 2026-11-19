import type { TickSample } from '../engine';
import { analyzeRegime, evaluateDurationOutOfSample, isEligibleDigit, scoreMarket, type DurationEvidence, type MarketRegime } from './analytics';
import { DEFAULT_MARKET_REGISTRY, normalizeMarketRegistry, type MarketDefinition } from './market-registry';

export type MarketConnection = 'DISCOVERING' | 'VERIFYING' | 'SUBSCRIBED' | 'UNAVAILABLE' | 'OFFLINE';
export type MarketSnapshot = {
  symbol: string;
  label: string;
  connection: MarketConnection;
  latestQuote: number | null;
  lastDigit: number | null;
  score: number;
  regime: MarketRegime;
  selected: boolean;
  sampleCount: number;
  contractSupported: boolean;
};
export type ApprovedOpportunity = {
  symbol: string;
  digit: number;
  quote: number;
  epoch: number;
  score: number;
  evidence: Record<1 | 2, DurationEvidence>;
};
export type ScannerUpdate = { markets: MarketSnapshot[]; opportunity?: ApprovedOpportunity };

type Send = (payload: Record<string, unknown>) => boolean;
type MarketState = {
  definition: MarketDefinition;
  connection: MarketConnection;
  samples: TickSample[];
  latestQuote: number | null;
  lastDigit: number | null;
  latestEpoch: number;
  score: number;
  regime: MarketRegime;
  evidence: Record<1 | 2, DurationEvidence> | null;
  contractSupported: boolean;
  emittedEpoch: number;
  subscriptionId?: string;
  pipSize?: number | null;
};

const HISTORY_LIMIT = 2000;
const MINIMUM_SIGNAL_SCORE = 60;

function availableContracts(response: any): any[] {
  const value = response?.contracts_for?.available ?? response?.contracts_for ?? response?.available;
  return Array.isArray(value) ? value : [];
}

/**
 * Deriv-backed market scanner. Registry symbols are candidates, never trusted:
 * active_symbols and contracts_for must both confirm a market before ticks are
 * subscribed. Each market owns an independent history and signal state.
 */
export class VolatilityMarketScanner {
  private registry: MarketDefinition[];
  private markets = new Map<string, MarketState>();
  private contractsRequests = new Map<number, string>();
  private activeSymbolsRequest = 50000;
  private active = false;
  private selectedSymbol: string | null = null;

  constructor(registry: MarketDefinition[] = DEFAULT_MARKET_REGISTRY) {
    this.registry = normalizeMarketRegistry(registry);
    this.resetMarkets();
  }

  private resetMarkets(): void {
    this.markets.clear();
    this.registry.forEach(definition => this.markets.set(definition.symbol, {
      definition, connection: 'OFFLINE', samples: [], latestQuote: null, lastDigit: null,
      latestEpoch: 0, score: 0, regime: 'INSUFFICIENT', evidence: null,
      contractSupported: false, emittedEpoch: 0, pipSize: null,
    }));
  }

  start(send: Send): void {
    this.stop(send);
    this.resetMarkets();
    this.active = true;
    this.activeSymbolsRequest += 1;
    this.markets.forEach(market => { market.connection = 'DISCOVERING'; });
    if (!send({ active_symbols: 'full', contract_type: ['DIGITOVER'], req_id: this.activeSymbolsRequest })) {
      this.active = false;
      this.markets.forEach(market => { market.connection = 'OFFLINE'; });
    }
  }

  stop(send?: Send): void {
    this.active = false;
    this.contractsRequests.clear();
    if (send) this.markets.forEach(market => {
      if (market.subscriptionId) send({ forget: market.subscriptionId });
    });
    this.markets.forEach(market => {
      market.subscriptionId = undefined;
      if (market.connection !== 'UNAVAILABLE') market.connection = 'OFFLINE';
      market.score = 0;
      market.regime = 'INSUFFICIENT';
    });
    this.selectedSymbol = null;
  }

  handleMessage(data: any, send: Send): ScannerUpdate | null {
    if (!this.active || !data) return null;
    if (data.error) {
      const failedSymbol = this.contractsRequests.get(Number(data.req_id));
      if (failedSymbol) {
        this.contractsRequests.delete(Number(data.req_id));
        const failedMarket = this.markets.get(failedSymbol);
        if (failedMarket) failedMarket.connection = 'UNAVAILABLE';
      } else if (Number(data.req_id) === this.activeSymbolsRequest) {
        this.markets.forEach(market => { market.connection = 'UNAVAILABLE'; });
      }
      return { markets: this.snapshot() };
    }
    if (data.msg_type === 'active_symbols' && Number(data.req_id) === this.activeSymbolsRequest) {
      // Deriv's current API uses underlying_symbol; retain symbol for legacy responses.
      const actual = new Map<string, any>((data.active_symbols || []).map((item: any) => [String(item.underlying_symbol ?? item.symbol ?? ''), item] as [string, any]));
      this.markets.forEach((market, symbol) => {
        const activeSymbol = actual.get(symbol);
        if (!activeSymbol) {
          market.connection = 'UNAVAILABLE';
          return;
        }
        const tickPipSize = Number(activeSymbol.pip_size);
        const pipText = activeSymbol.pip === undefined ? '' : String(activeSymbol.pip);
        market.pipSize = Number.isInteger(tickPipSize) && tickPipSize >= 0 ? tickPipSize : (pipText.includes('.') ? pipText.split('.')[1].length : null);
        market.connection = 'VERIFYING';
        const reqId = ++this.activeSymbolsRequest;
        this.contractsRequests.set(reqId, symbol);
        send({ contracts_for: symbol, req_id: reqId });
      });
      return { markets: this.snapshot() };
    }

    const contractSymbol = this.contractsRequests.get(Number(data.req_id));
    if (data.msg_type === 'contracts_for' && contractSymbol) {
      this.contractsRequests.delete(Number(data.req_id));
      const market = this.markets.get(contractSymbol);
      if (!market) return null;
      // contracts_for.barriers is a numeric barrier-count, not a list of
      // barrier values. Verify contract type here; the exact barrier=2 is
      // checked against the echoed proposal request before purchase.
      const supported = availableContracts(data).some(item =>
        item?.contract_type === 'DIGITOVER' && (!item.underlying_symbol || item.underlying_symbol === contractSymbol)
      );
      market.contractSupported = supported;
      if (!supported) {
        market.connection = 'UNAVAILABLE';
      } else if (!market.subscriptionId) {
        const subscribed = send({ ticks: contractSymbol, subscribe: 1 });
        market.connection = subscribed ? 'VERIFYING' : 'UNAVAILABLE';
      }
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

    market.samples = [...market.samples, { digit, epoch, quote }].slice(-HISTORY_LIMIT);
    market.latestQuote = quote;
    market.lastDigit = digit;
    market.latestEpoch = epoch;
    const regime = analyzeRegime(market.samples);
    const evidence = {
      1: evaluateDurationOutOfSample(market.samples, 1),
      2: evaluateDurationOutOfSample(market.samples, 2),
    };
    market.regime = regime.regime;
    market.evidence = evidence;
    market.score = scoreMarket(regime, [evidence[1], evidence[2]]);

    const candidates = [...this.markets.values()]
      .filter(item => item.connection === 'SUBSCRIBED' && item.lastDigit !== null &&
        isEligibleDigit(item.lastDigit) && item.regime === 'FAVOURABLE' &&
        item.score >= MINIMUM_SIGNAL_SCORE && item.evidence &&
        (item.evidence[1].validated || item.evidence[2].validated))
      .sort((a, b) => b.score - a.score || b.latestEpoch - a.latestEpoch);
    const best = candidates[0];
    let opportunity: ApprovedOpportunity | undefined;
    if (best) this.selectedSymbol = best.definition.symbol;
    if (best && best.emittedEpoch !== best.latestEpoch) {
      best.emittedEpoch = best.latestEpoch;
      opportunity = {
        symbol: best.definition.symbol,
        digit: Number(best.lastDigit),
        quote: Number(best.latestQuote),
        epoch: best.latestEpoch,
        score: best.score,
        evidence: best.evidence as Record<1 | 2, DurationEvidence>,
      };
    } else if (!best) {
      this.selectedSymbol = null;
    }
    return { markets: this.snapshot(), opportunity };
  }

  getEvidence(symbol: string): Record<1 | 2, DurationEvidence> | null {
    return this.markets.get(symbol)?.evidence ?? null;
  }

  snapshot(): MarketSnapshot[] {
    return [...this.markets.values()].map(market => ({
      symbol: market.definition.symbol,
      label: market.definition.label,
      connection: market.connection,
      latestQuote: market.latestQuote,
      lastDigit: market.lastDigit,
      score: market.score,
      regime: market.regime,
      selected: market.definition.symbol === this.selectedSymbol,
      sampleCount: market.samples.length,
      contractSupported: market.contractSupported,
    }));
  }

  get isActive(): boolean { return this.active; }
}
