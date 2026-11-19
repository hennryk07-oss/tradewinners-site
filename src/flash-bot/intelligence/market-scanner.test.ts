import { VolatilityMarketScanner } from './market-scanner';
import { DEFAULT_MARKET_REGISTRY } from './market-registry';

describe('Deriv volatility market scanner', () => {
  test('maintains exactly 13 configured candidate markets', () => {
    expect(DEFAULT_MARKET_REGISTRY).toHaveLength(13);
    expect(new VolatilityMarketScanner().snapshot()).toHaveLength(13);
  });

  test('verifies active symbols and DIGITOVER support before subscribing', () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    expect(discovery).toBeDefined();
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 2 }, { underlying_symbol: 'R_25', pip_size: 2 }],
    }, send);
    const contractRequests = sent.filter(item => item.contracts_for);
    expect(contractRequests).toHaveLength(2);
    contractRequests.forEach((request, index) => scanner.handleMessage({
      msg_type: 'contracts_for', req_id: request.req_id,
      contracts_for: { available: index === 0 ? [{ contract_type: 'DIGITOVER', barriers: 1 }] : [{ contract_type: 'CALL', barriers: 1 }] },
    }, send));
    expect(sent.filter(item => item.ticks).map(item => item.ticks)).toEqual(['R_10']);
    expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.connection).toBe('UNAVAILABLE');
  });

  test('keeps independent histories and selects a validated 3–9 opportunity', () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: DEFAULT_MARKET_REGISTRY.map(item => ({ underlying_symbol: item.symbol, pip_size: 2 })),
    }, send);
    sent.filter(item => item.contracts_for).forEach(request => scanner.handleMessage({
      msg_type: 'contracts_for', req_id: request.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', barriers: 1 }] },
    }, send));
    expect(sent.filter(item => item.ticks)).toHaveLength(13);

    let opportunity: any;
    for (let index = 0; index < 1400; index++) {
      const digit = 3 + (index % 7);
      const update = scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 1, pip_size: 2 },
      }, send);
      if (update?.opportunity) opportunity = update.opportunity;
    }
    expect(opportunity).toBeDefined();
    expect(opportunity.symbol).toBe('R_10');
    expect(opportunity.digit).toBeGreaterThanOrEqual(3);
    expect(opportunity.digit).toBeLessThanOrEqual(9);
    expect(opportunity.evidence[1].validated || opportunity.evidence[2].validated).toBe(true);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.sampleCount).toBe(1400);
    expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.sampleCount).toBe(0);
  });
});
