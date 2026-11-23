export type MarketDefinition = { symbol: string; label: string; enabled: boolean };

/**
 * Candidate registry only. A symbol is never subscribed or traded until it is
 * returned by active_symbols and contracts_for confirms the selected strategy's required contract types.
 * Users can later override this registry from the intelligence settings UI.
 */
export const DEFAULT_MARKET_REGISTRY: MarketDefinition[] = [
  { symbol: 'R_10', label: 'Volatility 10', enabled: true },
  { symbol: 'R_25', label: 'Volatility 25', enabled: true },
  { symbol: 'R_50', label: 'Volatility 50', enabled: true },
  { symbol: 'R_75', label: 'Volatility 75', enabled: true },
  { symbol: 'R_100', label: 'Volatility 100', enabled: true },
  { symbol: '1HZ10V', label: 'Volatility 10 (1s)', enabled: true },
  { symbol: '1HZ15V', label: 'Volatility 15 (1s)', enabled: true },
  { symbol: '1HZ25V', label: 'Volatility 25 (1s)', enabled: true },
  { symbol: '1HZ30V', label: 'Volatility 30 (1s)', enabled: true },
  { symbol: '1HZ50V', label: 'Volatility 50 (1s)', enabled: true },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s)', enabled: true },
  { symbol: '1HZ90V', label: 'Volatility 90 (1s)', enabled: true },
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', enabled: true },
];

export function normalizeMarketRegistry(registry: MarketDefinition[] = DEFAULT_MARKET_REGISTRY): MarketDefinition[] {
  const unique = new Map<string, MarketDefinition>();
  registry.filter(item => item.enabled && item.symbol.trim()).forEach(item => {
    unique.set(item.symbol, { ...item, symbol: item.symbol.trim() });
  });
  return [...unique.values()].slice(0, 13);
}
