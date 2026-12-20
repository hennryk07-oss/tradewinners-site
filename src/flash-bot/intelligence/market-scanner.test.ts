import { VolatilityMarketScanner, selectSmartTraderCandidate } from './market-scanner';
import { DEFAULT_MARKET_REGISTRY } from './market-registry';

describe('Smart Trader candidate decision engine', () => {
  const evidence = (lowerBound: number, validated = true, validationWinRate = 0.8) => ({
    duration: 1 as const, trainObservations: 60, validationObservations: 20,
    testObservations: 20, testWins: 16, trainWinRate: 0.8,
    validationWinRate, testWinRate: 0.8, lowerBound, validated,
  });

  test('ranks only validated candidates 3–9 and selects the strongest evidence', () => {
    const ranked = selectSmartTraderCandidate({
      3: evidence(0.61), 4: evidence(0.66), 5: evidence(0.64),
      6: evidence(0.72, true, 0.95), 7: evidence(0.60), 8: evidence(0.68), 9: evidence(0.69),
    });
    expect(ranked?.digit).toBe(6);
    expect(ranked?.evidence.lowerBound).toBe(0.72);
  });

  test('does not switch to a weaker validation candidate because another candidate won the test set', () => {
    const ranked = selectSmartTraderCandidate({
      3: evidence(0.35, false, 0.95),
      4: evidence(0.72, true, 0.75),
      5: evidence(0.64, true, 0.7),
    });
    expect(ranked).toBeNull();
  });

  test('returns no candidate when all 3–9 evidence is unvalidated', () => {
    const ranked = selectSmartTraderCandidate({
      3: evidence(0.7, false), 4: evidence(0.7, false), 5: evidence(0.7, false),
      6: evidence(0.7, false), 7: evidence(0.7, false), 8: evidence(0.7, false), 9: evidence(0.7, false),
    });
    expect(ranked).toBeNull();
  });

  test('never selects a digit outside 3–9 even if an extra out-of-range key is present', () => {
    const input = {
      2: evidence(0.99, true, 1),
      3: evidence(0.58, true, 0.75), 4: evidence(0.60, true, 0.8), 5: evidence(0.62, true, 0.85),
      6: evidence(0.64, true, 0.9), 7: evidence(0.66, true, 0.92), 8: evidence(0.68, true, 0.95), 9: evidence(0.70, true, 1),
    } as any;
    expect(selectSmartTraderCandidate(input)?.digit).toBe(9);
  });
});

describe('Deriv volatility market scanner', () => {
  test('maintains exactly 13 configured candidate markets', () => {
    expect(DEFAULT_MARKET_REGISTRY).toHaveLength(13);
    expect(new VolatilityMarketScanner().snapshot()).toHaveLength(13);
  });

  test('releases a traded market quickly so the next fresh signal is not delayed by a multi-minute rotation', () => {
    jest.useFakeTimers();
    try {
      const scanner = new VolatilityMarketScanner();
      scanner.cooldown('R_10');
      expect((scanner as any).isCoolingDown('R_10')).toBe(true);
      jest.advanceTimersByTime(1001);
      expect((scanner as any).isCoolingDown('R_10')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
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

  test('keeps independent histories and evaluates candidate-conditioned out-of-sample edge for digits 3–9', async () => {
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
      const digit = 4 + (index % 6);
      const update = scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 1, pip_size: 0.01 },
      }, send);
      if (update?.opportunity) opportunity = update.opportunity;
    }
    const finalUpdate = scanner.handleMessage({
      msg_type: 'tick',
      tick: { symbol: 'R_10', quote: 100.02, epoch: 1102, pip_size: 0.01 },
    }, send);
    if (finalUpdate?.opportunity) opportunity = finalUpdate.opportunity;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(opportunity).toBeUndefined();
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.sampleCount).toBe(1102);
    const digitPipeline = scanner.snapshot().find(item => item.symbol === 'R_10')?.digitIntelligence;
    expect(digitPipeline?.processedSamples).toBe(1102);
    expect(digitPipeline?.digitRecognition.validSamples).toBe(1102);
    expect(digitPipeline?.digitPickerRanking).toHaveLength(10);
    expect(digitPipeline?.repetitionPatterns).toBeDefined();
    expect(digitPipeline?.targetSelection.walkForward.observations).toBeGreaterThan(0);
    const evidence = scanner.snapshot().find(item => item.symbol === 'R_10')?.evidence;
    expect(Object.keys(evidence || {}).map(Number).sort()).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(evidence?.[4].validated).toBe(true);
    expect(evidence).not.toHaveProperty('2');
    expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.sampleCount).toBe(0);
    scanner.stop(send);
  });

  test('requests and loads one bounded 1500-tick history window for candidate validation', async () => {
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
    expect(historyRequest).toMatchObject({ ticks_history: 'R_10', count: 1500, end: 'latest', style: 'ticks' });
    const prices = Array.from({ length: 1500 }, (_, index) => 100 + (3 + (index % 7)) / 100);
    const times = Array.from({ length: 1500 }, (_, index) => index + 1);
    scanner.handleMessage({
      msg_type: 'history', req_id: historyRequest?.req_id, history: { prices, times },
    }, send);
    await new Promise(resolve => setTimeout(resolve, 0));
    const market = scanner.snapshot().find(item => item.symbol === 'R_10');
    expect(market?.historicalCount).toBe(1500);
    expect(market?.historyStatus).toBe('LOADED');
    expect(market?.sampleCount).toBe(1500);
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


describe('scanner request ownership', () => {
  test('does not swallow unrelated Deriv proposal or purchase errors', () => {
    const scanner = new VolatilityMarketScanner();
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const update = scanner.handleMessage({
      msg_type: 'error', req_id: 987654,
      error: { message: 'Deriv proposal rejected' },
    }, send);
    expect(update).toBeNull();
    scanner.stop(send);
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


describe('Smart Trader 3–9 scanner configuration', () => {
  test('does not qualify a digit-2 tick as an entry candidate', () => {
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
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);
    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    const update = scanner.handleMessage({
      msg_type: 'tick',
      tick: { symbol: 'R_10', quote: 100.02, epoch: Math.floor(Date.now() / 1000), pip_size: 0.01 },
    }, send);
    expect(update?.opportunity).toBeUndefined();
    expect(opportunity).toBeUndefined();
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.sampleCount).toBe(1);
    scanner.stop(send);
  });

  test('accepts a market when Deriv offers one-tick Digit Over contracts', () => {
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
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '1t' }] },
    }, send);
    expect(sent.filter(item => item.ticks)).toHaveLength(1);
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.connection).toBe('VERIFYING');
    expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.contractSupported).toBe(true);
  });


  test('subscribes all 13 active indices for AI analysis even when no index offers Over 3', () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 1);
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

  test('requires candidate-conditioned evidence, a fresh 3–9 candidate and Deriv-confirmed one-tick contract', async () => {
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
      contracts_for: { available: [{ contract_type: 'DIGITOVER', barriers: 1, min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);

    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    // Candidate digit 3 is evaluated independently; it is not the Over 3 barrier.
    scanner.handleMessage({
      msg_type: 'tick', tick: { symbol: 'R_10', quote: 100.03, epoch: 1, pip_size: 0.01 },
    }, send);
    const candidateDigits = [4, 5, 6, 7, 8, 9];
    for (let index = 0; index < 1100; index++) {
      const position = index % 18;
      const digit = position % 3 === 0 ? candidateDigits[Math.floor(position / 3)] : 0;
      scanner.handleMessage({
        msg_type: 'tick',
        tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 2, pip_size: 0.01 },
      }, send);
    }
    // A fresh permitted candidate alone must not create an opportunity when
    // its candidate-conditioned one-tick holdout has no positive edge.
    const finalUpdate = scanner.handleMessage({
      msg_type: 'tick', tick: { symbol: 'R_10', quote: 100.04, epoch: 1103, pip_size: 0.01 },
    }, send);
    if (finalUpdate?.opportunity) opportunity = finalUpdate.opportunity;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(opportunity).toBeUndefined();
  });
});


describe('Smart Trader one-tick Over 3 candidate policy', () => {
  test('emits a fresh opportunity only when the statistically selected 3–9 candidate returns live', async () => {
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
      contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }] },
    }, send);

    const now = Math.floor(Date.now() / 1000);
    // Candidate 4 is frequent and is followed by 9 on the next tick,
    // producing independently validated one-tick Over 3 evidence. Other
    // candidate digits are followed by 0, so they should not outrank digit 4.
    const pattern = [
      4, 9, 4, 9, 4, 9, 4, 9,
      5, 0, 6, 0, 7, 0, 8, 0, 9, 0, 3, 0, 2, 0, 1, 0,
    ];
    const prices = Array.from({ length: 999 }, (_, index) => 100 + pattern[index % pattern.length] / 100);
    const times = prices.map((_, index) => now - prices.length + index);
    const historyRequest = sent.find(item => item.ticks_history);
    scanner.handleMessage({
      msg_type: 'history', req_id: historyRequest?.req_id,
      pip_size: 2, history: { prices, times },
    }, send);
    await new Promise(resolve => setTimeout(resolve, 0));
    // Volatility/regime telemetry may be neutral; it must not veto a candidate
    // that independently passed the candidate-conditioned holdout evidence.
    (scanner as any).markets.get('R_10').regime = 'NEUTRAL';

    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    const update = scanner.handleMessage({
      msg_type: 'tick',
      tick: { symbol: 'R_10', quote: 100.04, epoch: now, pip_size: 2 },
    }, send);
    if (update?.opportunity) opportunity = update.opportunity;
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(opportunity).toMatchObject({
      symbol: 'R_10', digit: 4, epoch: now,
      contractType: 'DIGITOVER', barrier: 3,
    });
    scanner.stop(send);
  });

  test('does not depend on a fixed digit-2 entry condition', async () => {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 1);
    const sent: Record<string, unknown>[] = [];
    const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
    scanner.start(send);
    const discovery = sent.find(item => item.active_symbols);
    scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] }, send);
    const contractRequest = sent.find(item => item.contracts_for);
    scanner.handleMessage({ msg_type: 'contracts_for', req_id: contractRequest?.req_id, contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }, { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' }] } }, send);
    let opportunity: any;
    scanner.setUpdateListener(update => { if (update.opportunity) opportunity = update.opportunity; });
    // Each candidate digit 3–9 is followed by two zero outcomes. This
    // deliberately creates negative candidate-conditioned one-tick Over 3
    // evidence instead of accidentally generating a winning sequence.
    const losingPattern = [3, 0, 0, 4, 0, 0, 5, 0, 0, 6, 0, 0, 7, 0, 0, 8, 0, 0, 9, 0, 0];
    for (let index = 0; index < 1100; index++) {
      const digit = losingPattern[index % losingPattern.length];
      scanner.handleMessage({ msg_type: 'tick', tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch: index + 1, pip_size: 0.01 } }, send);
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    // Each candidate digit is followed by two losing zero digits, so the
    // candidate-conditioned Over 3 holdout has no positive edge. The final
    // fresh 4 is not enough to bypass the evidence gate.
    expect(opportunity).toBeUndefined();
    const snapshot = scanner.snapshot().find(item => item.symbol === 'R_10');
    expect(snapshot?.evidence).not.toBeNull();
    expect(Object.values(snapshot?.evidence ?? {}).some(item => item.validated && item.lowerBound > 0.5)).toBe(false);
    expect(selectSmartTraderCandidate(snapshot?.evidence ?? null)).toBeNull();
    scanner.stop(send);
  });
});


describe('Lite Bot exact live trigger digits', () => {
  const evidence = {
    duration: 1 as const, trainObservations: 60, validationObservations: 20,
    testObservations: 20, testWins: 16, trainWinRate: 0.8,
    validationWinRate: 0.8, testWinRate: 0.8, lowerBound: 0.6, validated: true,
  };

  function readyScanner(digit: number) {
    const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 2, 1);
    const market = (scanner as any).markets.get('R_10');
    const quote = 100 + digit / 100;
    const epoch = Math.floor(Date.now() / 1000);
    market.connection = 'SUBSCRIBED';
    market.contractCheckComplete = true;
    market.contractSupported = true;
    market.underRecoverySupported = true;
    market.evidence = { 3: evidence };
    market.underEvidence = evidence;
    market.latestQuote = quote;
    market.lastDigit = digit;
    market.latestEpoch = epoch;
    market.lastLiveTickKey = epoch + ':' + quote;
    market.lastLiveTickAt = Date.now();
    return { scanner, market };
  }

  test('uses only live trigger digit 3 for one-tick Over 2', () => {
    const { scanner } = readyScanner(3);
    const update = (scanner as any).buildUpdate();
    expect(update.opportunity).toMatchObject({ digit: 3, contractType: 'DIGITOVER', barrier: 2 });
    expect(update.underOpportunity).toBeUndefined();
  });

  test('uses only live trigger digit 8 for direct Under 7 and recovery Under 7', () => {
    const { scanner } = readyScanner(8);
    const update = (scanner as any).buildUpdate();
    expect(update.opportunity).toBeUndefined();
    expect(update.underOpportunity).toMatchObject({ digit: 8, contractType: 'DIGITUNDER', barrier: 7 });
    expect(update.recoveryOpportunity).toEqual(update.underOpportunity);
  });

  test('does not emit an Over 2 or Under 7 entry for other live digits', () => {
    for (const digit of [2, 4, 6, 7, 9]) {
      const { scanner } = readyScanner(digit);
      const update = (scanner as any).buildUpdate();
      expect(update.opportunity).toBeUndefined();
      expect(update.underOpportunity).toBeUndefined();
    }
  });
});
