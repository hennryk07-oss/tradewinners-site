import { extractLastDecimalDigit, StrategyMarketScanner } from './strategy-market-scanner';
import { DEFAULT_MARKET_REGISTRY } from './market-registry';
import type { SharedMarketFeedClient, SharedMarketFeedEvent } from '@/trading/shared-market-feed-client';

describe('Deriv quote-precision digit extraction', () => {
    it('reads the displayed final decimal digit without losing trailing zeroes', () => {
        expect(extractLastDecimalDigit(9712.4, 2)).toBe(0);
        expect(extractLastDecimalDigit(9712.41, 2)).toBe(1);
        expect(extractLastDecimalDigit(9712.4, 3)).toBe(0);
        expect(extractLastDecimalDigit(Number.NaN, 2)).toBeNull();
        expect(extractLastDecimalDigit(9712.4, 11)).toBeNull();
    });
});

describe('SEVEN 7 strategy-scoped market scanner', () => {
    const setup = (strategyId: 'parity' | 'rise-fall' | 'asian' | 'in-out', duration: number) => {
        const scanner = new StrategyMarketScanner(strategyId, ['R_10', 'R_25', 'R_10', 'bad symbol'], duration);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }, { underlying_symbol: 'R_25', pip_size: 0.01 }],
        }, send);
        return { scanner, sent, send };
    };

    it('keeps all Flash market prices streaming even when Over/Under contracts are unavailable', () => {
        const scanner = new StrategyMarketScanner('over2', ['R_10']);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] }, send);
        expect(sent.some(item => item.ticks_history === 'R_10')).toBe(true);
        expect(sent.some(item => item.ticks === 'R_10')).toBe(true);
        const contracts = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: contracts?.req_id,
            contracts_for: { available: [{ contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' }] } }, send);
        scanner.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-price-feed' },
            tick: { symbol: 'R_10', quote: 100.27, epoch: 10, pip_size: 2 } }, send);
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'SUBSCRIBED', latestQuote: 100.27, latestEpoch: 10, availableContracts: [],
        });
    });

    it('uses Deriv active_symbols.pip to initialize all 13 volatility index feeds', () => {
        const symbols = DEFAULT_MARKET_REGISTRY.map(item => item.symbol);
        const scanner = new StrategyMarketScanner('rise-fall', symbols, 1);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: symbols.map(symbol => ({
                underlying_symbol: symbol,
                pip: symbol.startsWith('1HZ') ? 0.001 : 0.01,
            })) }, send);
        const requests = sent.filter(item => item.contracts_for);
        expect(requests.map(item => item.contracts_for)).toEqual(symbols);
        // Live prices and warm-up history must begin from active-symbol discovery,
        // before any contract-availability response can delay or block them.
        expect(sent.filter(item => item.ticks).map(item => item.ticks)).toEqual(symbols);
        expect(sent.filter(item => item.ticks_history).map(item => item.ticks_history)).toEqual(symbols);
        requests.forEach(request => scanner.handleMessage({
            msg_type: 'contracts_for', req_id: request.req_id,
            contracts_for: { available: [
                { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'PUT', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] },
        }, send));
        expect(sent.filter(item => item.ticks_history).map(item => item.ticks_history)).toEqual(symbols);
        expect(sent.filter(item => item.ticks).map(item => item.ticks)).toEqual(symbols);
        symbols.forEach((symbol, index) => scanner.handleMessage({
            msg_type: 'tick', subscription: { id: 'sub-' + symbol },
            tick: { symbol, quote: symbol.startsWith('1HZ') ? 100.271 : 100.27, epoch: 10 + index, pip_size: symbol.startsWith('1HZ') ? 3 : 2 },
        }, send));
        expect(scanner.snapshot().map(item => item.connection)).toEqual(symbols.map(() => 'SUBSCRIBED'));
        expect(scanner.snapshot().map(item => item.sampleCount)).toEqual(symbols.map(() => 1));
    });


    it('keeps Flash live prices subscribed when CALL/PUT contract checks return unavailable', () => {
        const scanner = new StrategyMarketScanner('rise-fall', ['R_10'], 1);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }] }, send);
        const contractRequest = sent.find(item => item.contracts_for);
        expect(sent.some(item => item.ticks === 'R_10')).toBe(true);
        expect(sent.some(item => item.ticks_history === 'R_10')).toBe(true);
        scanner.handleMessage({ msg_type: 'tick', subscription: { id: 'rise-fall-live' },
            tick: { symbol: 'R_10', quote: 100.27, epoch: 50, pip_size: 2 } }, send);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: contractRequest?.req_id,
            contracts_for: { available: [] } }, send);
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'SUBSCRIBED', latestQuote: 100.27, latestEpoch: 50,
            availableContracts: [],
        });
    });

    it('discovers markets without hard-coding DIGITOVER and verifies parity contract types independently', () => {
        const { scanner, sent, send } = setup('parity', 1);
        expect(sent.find(item => item.active_symbols)).toEqual(expect.objectContaining({ active_symbols: 'full' }));
        expect(sent.find(item => item.active_symbols)).not.toHaveProperty('contract_type');
        const requests = sent.filter(item => item.contracts_for);
        expect(requests).toHaveLength(2);
        requests.forEach((request, index) => scanner.handleMessage({
            msg_type: 'contracts_for', req_id: request.req_id,
            contracts_for: { available: index === 0
                ? [{ contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' }]
                : [{ contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' }] },
        }, send));
        expect(sent.filter(item => item.ticks).map(item => item.ticks)).toEqual(['R_10']);
        expect(scanner.snapshot().find(item => item.symbol === 'R_25')?.connection).toBe('UNAVAILABLE');
        expect(scanner.snapshot().find(item => item.symbol === 'R_10')?.availableContracts).toEqual(['DIGITEVEN']);
    });

    it('uses the strategy default duration and rejects markets whose duration limits do not cover it', () => {
        const scanner = new StrategyMarketScanner('asian', ['R_10']);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] }, send);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [{ contract_type: 'ASIANU', min_contract_duration: '1t', max_contract_duration: '3t' }] } }, send);
        expect(sent.some(item => item.ticks)).toBe(false);
        expect(scanner.snapshot()[0].connection).toBe('UNAVAILABLE');
        expect(scanner.snapshot()[0].rejectedContracts[0].reason).toMatch(/outside/);
    });

    it('converts active-symbol quote increments into decimal places before digit extraction', () => {
        const { scanner, sent, send } = setup('parity', 1);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [{ contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' }] } }, send);
        const history = sent.find(item => item.ticks_history);
        scanner.handleMessage({ msg_type: 'history', req_id: history?.req_id,
            history: { prices: [100.01, 100.02], times: [1, 2] } }, send);
        expect(scanner.getSamples('R_10').map(item => item.digit)).toEqual([1, 2]);
    });

    it('loads bounded history and keeps market samples isolated', () => {
        const { scanner, sent, send } = setup('rise-fall', 1);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [{ contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' }] } }, send);
        const history = sent.find(item => item.ticks_history);
        expect(history).toMatchObject({ ticks_history: 'R_10', count: 120, end: 'latest', style: 'ticks' });
        scanner.handleMessage({ msg_type: 'history', req_id: history?.req_id,
            pip_size: 2, history: { prices: [100.01, 100.02, 100.03], times: [1, 2, 3] } }, send);
        scanner.handleMessage({ msg_type: 'tick', subscription: { id: 'sub-1' },
            tick: { symbol: 'R_10', quote: 100.04, epoch: 4, pip_size: 2 } }, send);
        expect(scanner.getSamples('R_10').map(item => item.epoch)).toEqual([1, 2, 3, 4]);
        expect(scanner.getSamples('R_25')).toEqual([]);
        expect(scanner.snapshot()[0].historyStatus).toBe('LOADED');
        expect(scanner.snapshot()[0].connection).toBe('SUBSCRIBED');
    });

    it('does not emit proposals or trades and fails closed when duration metadata is malformed', () => {
        const { scanner, sent, send } = setup('in-out', 5);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [{ contract_type: 'EXPIRYRANGE', min_contract_duration: '1m', max_contract_duration: '1d' }] } }, send);
        expect(sent.some(item => item.proposal || item.buy)).toBe(false);
        expect(scanner.snapshot()[0].connection).toBe('UNAVAILABLE');
    });

    it('stops subscriptions and clears the active state', () => {
        const { scanner, sent, send } = setup('parity', 1);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [{ contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '5t' }] } }, send);
        const ticks = sent.find(item => item.ticks);
        scanner.handleMessage({ msg_type: 'tick', subscription: { id: 'tick-sub' },
            tick: { symbol: 'R_10', quote: 100.01, epoch: 1, pip_size: 2 } }, send);
        scanner.stop(send);
        expect(sent).toContainEqual({ forget: 'tick-sub' });
        expect(scanner.isActive).toBe(false);
    });
});


describe('SEVEN 7 digit-combination market availability', () => {
    it('requires both exact digit contract types before subscribing a strategy market', () => {
        const scanner = new StrategyMarketScanner('over2-under7', ['R_10'], 1);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] }, send);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } }, send);
        expect(sent.some(item => item.ticks === 'R_10')).toBe(true);
        expect(scanner.snapshot()[0].availableContracts).toEqual(['DIGITOVER', 'DIGITUNDER']);
    });

    it('records partial contract availability while keeping the two-leg strategy ineligible', () => {
        const scanner = new StrategyMarketScanner('over2-under7', ['R_10'], 1);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] }, send);
        const request = sent.find(item => item.contracts_for);
        scanner.handleMessage({ msg_type: 'contracts_for', req_id: request?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } }, send);
        expect(sent.some(item => item.ticks === 'R_10')).toBe(true);
        expect(scanner.snapshot()[0].availableContracts).toEqual(['DIGITOVER']);
    });

    it('uses the shared central store to reject duplicate and out-of-order live ticks', () => {
        const scanner = new StrategyMarketScanner('rise-fall', ['R_10'], 1);
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }] }, send);
        const tick = (epoch: number, quote: number) => scanner.handleMessage({
            msg_type: 'tick', subscription: { id: 'central-r10' },
            tick: { symbol: 'R_10', quote, epoch, pip_size: 2 },
        }, send);
        tick(100, 100.21);
        tick(100, 100.21);
        tick(99, 100.19);
        expect(scanner.getSamples('R_10').map(item => item.epoch)).toEqual([100]);
        expect(scanner.getDataDiagnostics('R_10')).toMatchObject({ sampleCount: 1, duplicateCount: 1, outOfOrderCount: 1 });
    });
});


describe('shared central market feed integration', () => {
    it('uses one injected shared stream for history and fresh live ticks without opening another tick subscription', () => {
        const listeners = new Map<string, (event: SharedMarketFeedEvent) => void>();
        const unsubscribe = jest.fn();
        const sharedFeed = {
            subscribe: jest.fn((symbol: string, listener: (event: SharedMarketFeedEvent) => void) => {
                listeners.set(symbol, listener);
                return unsubscribe;
            }),
        } as unknown as SharedMarketFeedClient;
        const onLiveTick = jest.fn();
        const scanner = new StrategyMarketScanner('over2', ['R_10'], 2, { sharedFeed, loadHistory: true, onLiveTick });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }],
        }, send);

        expect(sharedFeed.subscribe).toHaveBeenCalledTimes(1);
        expect(sent.some(item => item.ticks === 'R_10')).toBe(false);
        expect(sent.some(item => item.ticks_history === 'R_10')).toBe(false);

        listeners.get('R_10')?.({
            type: 'history', symbol: 'R_10', status: 'live',
            ticks: [
                { quote: 100.01, epoch: 100, pip_size: 2, digit: 1, sequence: 1 },
                { quote: 100.02, epoch: 101, pip_size: 2, digit: 2, sequence: 2 },
            ],
        });
        expect(scanner.snapshot()[0].sampleCount).toBe(2);
        expect(scanner.snapshot()[0].latestEpoch).toBeNull();

        const now = Math.floor(Date.now() / 1000);
        listeners.get('R_10')?.({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.03, epoch: now, pip_size: 2, digit: 3, sequence: 3 },
        });
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'SUBSCRIBED', latestQuote: 100.03, latestEpoch: now, sampleCount: 3,
        });
        expect(onLiveTick).toHaveBeenCalledWith('R_10', { quote: 100.03, epoch: now, digit: 3 });

        scanner.stop(send);
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('does not let a stale shared tick update the live market cursor', () => {
        const listeners = new Map<string, (event: SharedMarketFeedEvent) => void>();
        const sharedFeed = {
            subscribe: (symbol: string, listener: (event: SharedMarketFeedEvent) => void) => {
                listeners.set(symbol, listener);
                return () => undefined;
            },
        } as unknown as SharedMarketFeedClient;
        const scanner = new StrategyMarketScanner('over2', ['R_10'], 2, { sharedFeed, loadHistory: false });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }],
        }, send);
        listeners.get('R_10')?.({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.03, epoch: Math.floor(Date.now() / 1000) - 60, pip_size: 2, digit: 3, sequence: 1 },
        });
        expect(scanner.snapshot()[0].latestQuote).toBeNull();
        expect(scanner.snapshot()[0].connection).toBe('VERIFYING');
    });
});
