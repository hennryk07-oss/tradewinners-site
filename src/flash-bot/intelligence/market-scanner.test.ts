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
    expect(discovery).not.toHaveProperty('contract_type');
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }, { underlying_symbol: 'R_25', pip_size: 0.01 }],
    }, send);
    const contractRequests = sent.filter(item => item.contracts_for);
    expect(contractRequests).toHaveLength(2);
    contractRequests.forEach((request, index) => scanner.handleMessage({
      msg_type: 'contracts_for', req_id: request.req_id,
      contracts_for: { available: index === 0 ? [{ contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' }] : [{ contract_type: 'CALL', barriers: 1 }] },
    }, send));
    expect(sent.filter(item => item.ticks).map(item => item.ticks)).toEqual(['R_10', 'R_25']);
    expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.connection).toBe('VERIFYING');
    expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.contractSupported).toBe(false);
    scanner.stop(send);
    expect(sent).toContainEqual({ forget_all: 'ticks' });
  });

  test('keeps independent histories and emits only after background statistical qualification', async () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: DEFAULT_MARKET_REGISTRY.map(item => ({ underlying_symbol: item.symbol, pip_size: 0.01 })),
    }, send);
    sent.filter(item => item.contracts_for).forEach(request => scanner.handleMessage({
      msg_type: 'contracts_for', req_id: request.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send));
    expect(sent.filter(item => item.ticks)).toHaveLength(13);

    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    for (let index = 0; index < 1101; index++) {
      const digit = 3 + (index % 7);
      const update = scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 1, pip_size: 0.01 },
      }, send);
      if (update?.opportunity) opportunity = update.opportunity;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(opportunity).toBeDefined();
    expect(opportunity.symbol).toBe('R_10');
    expect(opportunity.digit).toBeGreaterThan(3);
    expect(opportunity.digit).toBeLessThanOrEqual(9);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.sampleCount).toBe(1000);
    const digitPipeline = scanner.snapshot().find(item => item.symbol === 'R_10')?.digitIntelligence;
    expect(digitPipeline?.processedSamples).toBe(1000);
    expect(digitPipeline?.digitRecognition.validSamples).toBe(1000);
    expect(digitPipeline?.digitPickerRanking).toHaveLength(10);
    expect(digitPipeline?.repetitionPatterns).toBeDefined();
    expect(digitPipeline?.targetSelection.walkForward.observations).toBeGreaterThan(0);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.evidence?.[2].validated).toBe(true);
    expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.sampleCount).toBe(0);
    scanner.stop(send);
  });

  test('requests and loads the latest 300 historical ticks for each verified market', async () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);
    const historyRequest = sent.find(item => item.ticks_history);
    expect(historyRequest).toMatchObject({ ticks_history: 'R_10', count: 300, end: 'latest', style: 'ticks' });
    const prices = Array.from({ length: 300 }, (_, index) => 100 + (3 + (index % 7)) / 100);
    const times = Array.from({ length: 300 }, (_, index) => index + 1);
    scanner.handleMessage({
      msg_type: 'history', req_id: historyRequest?.req_id, history: { prices, times },
    }, send);
    await new Promise(resolve => setTimeout(resolve, 0));
    const market = scanner.snapshot().find(item => item.symbol === 'R_10');
    expect(market?.historicalCount).toBe(300);
    expect(market?.historyStatus).toBe('LOADED');
    expect(market?.sampleCount).toBe(300);
    expect(market?.connection).toBe('VERIFYING');
  });


  test('converts active-symbol pip_size quote increments into decimal places', () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);
    const historyRequest = sent.find(item => item.ticks_history);
    scanner.handleMessage({
      msg_type: 'history', req_id: historyRequest?.req_id,
      pip_size: 2,
      history: { prices: [100.03, 100.07, 100.09], times: [1, 2, 3] },
    }, send);
    const update = scanner.handleMessage({
      msg_type: 'tick', tick: { symbol: 'R_10', quote: 100.08, epoch: 4 },
    }, send);
    expect(update?.markets.find(item => item.symbol === 'R_10')?.lastDigit).toBe(8);
  });

});


describe('historical warm-up fallback', () => {
  test('marks rejected history requests as failed while retaining live tick collection', () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({ msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }] } }, send);
    const historyRequest = sent.find(item => item.ticks_history);
    scanner.handleMessage({ msg_type: 'error', req_id: historyRequest?.req_id,
      error: { message: 'Historical data unavailable' } }, send);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.historyStatus).toBe('FAILED');
    scanner.handleMessage({ msg_type: 'tick',
      tick: { symbol: 'R_10', quote: 100.03, epoch: 1, pip_size: 0.01 } }, send);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.sampleCount).toBe(1);
  });
});


describe('historical precision fallback', () => {
  test('uses pip_size from Deriv history response when active-symbol metadata omits it', async () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10' }] }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({ msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }] } }, send);
    const historyRequest = sent.find(item => item.ticks_history);
    const prices = Array.from({ length: 30 }, (_, index) => 100 + (3 + (index % 7)) / 100);
    const times = Array.from({ length: 30 }, (_, index) => index + 1);
    scanner.handleMessage({ msg_type: 'history', req_id: historyRequest?.req_id,
      pip_size: 2, history: { prices, times } }, send);
    await new Promise(resolve => setTimeout(resolve, 0));
    const market = scanner.snapshot().find(item => item.symbol === 'R_10');
    expect(market?.historicalCount).toBe(30);
    expect(market?.historyStatus).toBe('LOADED');
    expect(market?.sampleCount).toBe(30);
  });
});


describe('Smart Trader Over 3 scanner configuration', () => {
  test('does not emit an Over 3 opportunity before statistical evidence is ready', () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 2);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);
    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    const update = scanner.handleMessage({
      msg_type: 'tick',
      tick: { symbol: 'R_10', quote: 100.08, epoch: Math.floor(Date.now() / 1000), pip_size: 0.01 },
    }, send);
    expect(update?.opportunity).toBeUndefined();
    expect(opportunity).toBeUndefined();
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.sampleCount).toBe(1);
    scanner.stop(send);
  });

  test('rejects a market when Deriv only offers one-tick Digit Over contracts', () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 2);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '1t' }] },
    }, send);
    expect(sent.filter(item => item.ticks)).toHaveLength(1);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.connection).toBe('VERIFYING');
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.contractSupported).toBe(false);
  });


  test('subscribes all 13 active indices for AI analysis even when no index offers Over 3', () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 2);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: DEFAULT_MARKET_REGISTRY.map(item => ({ underlying_symbol: item.symbol, pip_size: 0.01 })),
    }, send);
    const contractRequests = sent.filter(item => item.contracts_for);
    expect(contractRequests).toHaveLength(13);
    expect(sent.filter(item => item.ticks)).toHaveLength(13);
    expect(sent.filter(item => item.ticks_history)).toHaveLength(13);
    contractRequests.forEach(request => scanner.handleMessage({
      msg_type: 'contracts_for', req_id: request.req_id,
      contracts_for: { available: [{ contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send));
    expect(scanner.snapshot()).toHaveLength(13);
    expect(scanner.snapshot().every(item => item.contractSupported === false)).toBe(true);
    expect(scanner.snapshot().every(item => item.connection === 'VERIFYING')).toBe(true);
  });

  test('requires a fresh Over 3 live digit and Deriv-confirmed two-tick contract before selecting a market', async () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 2);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [{ contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);

    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    // A losing digit (3) must never be emitted as an Over 3 entry.
    scanner.handleMessage({
      msg_type: 'tick', tick: { symbol: 'R_10', quote: 100.03, epoch: 1, pip_size: 0.01 },
    }, send);
    for (let index = 0; index < 1100; index++) {
      const digit = 4 + (index % 6);
      scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 2, pip_size: 0.01 },
      }, send);
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(opportunity).toBeDefined();
    expect(opportunity.symbol).toBe('R_10');
    expect(opportunity.digit).toBeGreaterThan(3);
  });
});


describe('Smart Trader one-tick directional decision selection', () => {
  test('selects Under 4 from fresh digits 0–3 when its one-tick holdout qualifies', async () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 1);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [
        { contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' },
        { contract_type: 'DIGITUNDER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' },
      ] },
    }, send);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.contractSupported).toBe(true);

    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    for (let index = 0; index < 1101; index++) {
      const digit = index % 4;
      const update = scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 1, pip_size: 0.01 },
      }, send);
      if (update?.opportunity) opportunity = update.opportunity;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(opportunity).toMatchObject({ contractType: 'DIGITUNDER', barrier: 4 });
    expect(opportunity.digit).toBeLessThan(4);
    expect(opportunity.evidence.duration).toBe(1);
    expect(opportunity.evidence.validated).toBe(true);
    const intelligence = scanner.snapshot().find(item => item.symbol === 'R_10')?.digitIntelligence;
    expect(intelligence?.repetitionPatterns).toBeDefined();
    expect(intelligence?.digitPickerRanking.length).toBe(10);
    scanner.stop(send);
  });

  test('selects Over 3 from fresh digits 4–9 when its one-tick holdout qualifies', async () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 1);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({
      msg_type: 'active_symbols', req_id: discovery?.req_id,
      active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
    }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({
      msg_type: 'contracts_for', req_id: contractRequest?.req_id,
      contracts_for: { available: [
        { contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' },
        { contract_type: 'DIGITUNDER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' },
      ] },
    }, send);
    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    for (let index = 0; index < 1101; index++) {
      const digit = 4 + (index % 6);
      const update = scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 1, pip_size: 0.01 },
      }, send);
      if (update?.opportunity) opportunity = update.opportunity;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(opportunity).toMatchObject({ contractType: 'DIGITOVER', barrier: 3 });
    expect(opportunity.digit).toBeGreaterThan(3);
    expect(opportunity.evidence.duration).toBe(1);
    expect(opportunity.evidence.validated).toBe(true);
    scanner.stop(send);
  });
});
