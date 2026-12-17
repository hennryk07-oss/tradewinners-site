import { VolatilityMarketScanner } from './market-scanner';
import { DEFAULT_MARKET_REGISTRY } from './market-registry';
import type { SharedMarketFeedEvent } from '@/trading/shared-market-feed-client';

describe('Smart Trader shared Deriv market feed', () => {
    it('reuses the shared symbol stream and keeps historical warm-up separate from live entry ticks', () => {
        const listeners = new Map<string, (event: SharedMarketFeedEvent) => void>();
        const sharedFeed = {
            subscribe: jest.fn((symbol: string, listener: (event: SharedMarketFeedEvent) => void) => {
                listeners.set(symbol, listener);
                return () => listeners.delete(symbol);
            }),
        };
        const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY.filter(x => x.symbol === 'R_10'), 3, 1, {
            sharedFeed: sharedFeed as any,
        });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }],
        }, send);

        expect(sharedFeed.subscribe).toHaveBeenCalledTimes(1);
        expect(sharedFeed.subscribe).toHaveBeenCalledWith('R_10', expect.any(Function));
        expect(sent.some(item => item.ticks === 'R_10')).toBe(false);
        expect(sent.some(item => item.ticks_history === 'R_10')).toBe(false);
        expect(sent.some(item => item.contracts_for === 'R_10')).toBe(true);

        const emit = listeners.get('R_10')!;
        const now = Math.floor(Date.now() / 1000);
        emit({
            type: 'history', symbol: 'R_10', status: 'live',
            ticks: [{ quote: 100.01, epoch: now - 1, pip_size: 2, digit: 1, sequence: 1 }],
        });
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'VERIFYING',
            historyStatus: 'LOADED',
            historicalCount: 1,
            lastDigit: 1,
        });

        emit({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.02, epoch: now, pip_size: 2, digit: 2, sequence: 2 },
        });
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'SUBSCRIBED',
            latestQuote: 100.02,
            lastDigit: 2,
            latestEpoch: now,
        });

        scanner.stop(send);
        expect(listeners.has('R_10')).toBe(false);
        expect(sent.some(item => item.forget_all === 'ticks')).toBe(false);
    });

    it('rejects stale shared live ticks and stops on a terminal feed error', () => {
        let listener: ((event: SharedMarketFeedEvent) => void) | undefined;
        const sharedFeed = {
            subscribe: (_symbol: string, callback: (event: SharedMarketFeedEvent) => void) => {
                listener = callback; return () => undefined;
            },
        };
        const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY.filter(x => x.symbol === 'R_10'), 3, 1, {
            sharedFeed: sharedFeed as any,
        });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }],
        }, send);
        listener?.({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.02, epoch: Math.floor(Date.now() / 1000) - 30, pip_size: 2, digit: 2, sequence: 1 },
        });
        expect(scanner.snapshot()[0]).toMatchObject({ connection: 'VERIFYING', lastDigit: null });
        listener?.({ type: 'status', symbol: 'R_10', status: 'error', reason: 'bounded retries exhausted' });
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'VERIFYING',
            historyStatus: 'PENDING',
        });
        expect(scanner.snapshot()[0].historyError).toContain('Switching to the authenticated Deriv stream.');
        expect(sent.some(item => item.ticks_history === 'R_10')).toBe(true);
        expect(sent.some(item => item.ticks === 'R_10' && item.subscribe === 1)).toBe(true);
        scanner.stop(send);
    });

    it('starts independent shared subscriptions for all 13 registered volatility indices', () => {
        const listeners = new Map<string, (event: SharedMarketFeedEvent) => void>();
        const sharedFeed = {
            subscribe: jest.fn((symbol: string, listener: (event: SharedMarketFeedEvent) => void) => {
                listeners.set(symbol, listener);
                return () => listeners.delete(symbol);
            }),
        };
        const scanner = new VolatilityMarketScanner(DEFAULT_MARKET_REGISTRY, 3, 1, { sharedFeed: sharedFeed as any });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: DEFAULT_MARKET_REGISTRY.map(item => ({ underlying_symbol: item.symbol, pip: 0.01 })),
        }, send);
        expect(sharedFeed.subscribe).toHaveBeenCalledTimes(13);
        expect(listeners.size).toBe(13);
        expect(new Set([...listeners.keys()])).toEqual(new Set(DEFAULT_MARKET_REGISTRY.map(item => item.symbol)));
        scanner.stop(send);
        expect(listeners.size).toBe(0);
    });
});