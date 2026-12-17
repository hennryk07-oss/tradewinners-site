import { StrategyMarketScanner } from './strategy-market-scanner';
import type { SharedMarketFeedEvent } from '@/trading/shared-market-feed-client';

describe('StrategyMarketScanner shared market feed integration', () => {
    it('starts public price subscriptions before authenticated market discovery completes', () => {
        const listeners = new Map<string, (event: SharedMarketFeedEvent) => void>();
        const sharedFeed = {
            subscribe: jest.fn((symbol: string, listener: (event: SharedMarketFeedEvent) => void) => {
                listeners.set(symbol, listener);
                return () => listeners.delete(symbol);
            }),
        };
        const scanner = new StrategyMarketScanner('parity', ['R_10', '1HZ10V'], 1, {
            sharedFeed: sharedFeed as any,
        });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);

        expect(sharedFeed.subscribe).toHaveBeenCalledTimes(2);
        expect(listeners.has('R_10')).toBe(true);
        expect(listeners.has('1HZ10V')).toBe(true);
        expect(scanner.snapshot().every(item => item.connection === 'VERIFYING')).toBe(true);

        const now = Math.floor(Date.now() / 1000);
        listeners.get('1HZ10V')!({
            type: 'tick', symbol: '1HZ10V', status: 'live',
            tick: { quote: 100.09, epoch: now, pip_size: 2, digit: 9, sequence: 1 },
        });
        expect(scanner.snapshot().find(item => item.symbol === '1HZ10V')).toMatchObject({
            connection: 'SUBSCRIBED', latestQuote: 100.09, latestEpoch: now,
        });

        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [
                { underlying_symbol: 'R_10', pip: 0.01 },
                { underlying_symbol: '1HZ10V', pip: 0.01 },
            ],
        }, send);
        expect(sharedFeed.subscribe).toHaveBeenCalledTimes(2);
        expect(scanner.snapshot().find(item => item.symbol === '1HZ10V')).toMatchObject({
            connection: 'SUBSCRIBED', latestQuote: 100.09,
        });
        scanner.stop(send);
    });

    it('uses one shared tick subscription and never treats historical warm-up as a live entry cursor', () => {
        const listeners = new Map<string, (event: SharedMarketFeedEvent) => void>();
        const sharedFeed = {
            subscribe: jest.fn((symbol: string, listener: (event: SharedMarketFeedEvent) => void) => {
                listeners.set(symbol, listener);
                return () => listeners.delete(symbol);
            }),
        };
        const scanner = new StrategyMarketScanner('parity', ['R_10'], 1, {
            sharedFeed: sharedFeed as any,
        });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols',
            req_id: discovery?.req_id,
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
            latestQuote: null,
            latestEpoch: null,
            sampleCount: 1,
            historyStatus: 'LOADED',
        });

        emit({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.02, epoch: now, pip_size: 2, digit: 2, sequence: 2 },
        });
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'SUBSCRIBED',
            latestQuote: 100.02,
            latestEpoch: now,
            sampleCount: 2,
        });

        scanner.stop(send);
        expect(listeners.has('R_10')).toBe(false);
    });

    it('marks the market unavailable when the shared stream reaches its bounded error state', () => {
        let listener: ((event: SharedMarketFeedEvent) => void) | undefined;
        const sharedFeed = {
            subscribe: (_symbol: string, callback: (event: SharedMarketFeedEvent) => void) => {
                listener = callback;
                return () => undefined;
            },
        };
        const scanner = new StrategyMarketScanner('parity', ['R_10'], 1, { sharedFeed: sharedFeed as any });
        const sent: Record<string, unknown>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols);
        scanner.handleMessage({
            msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }],
        }, send);
        listener?.({ type: 'status', symbol: 'R_10', status: 'error', reason: 'bounded retries exhausted' });
        expect(scanner.snapshot()[0]).toMatchObject({
            connection: 'UNAVAILABLE',
            reason: 'bounded retries exhausted',
        });
        scanner.stop(send);
    });
});
