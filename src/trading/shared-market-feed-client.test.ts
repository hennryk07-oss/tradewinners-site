import { SharedMarketFeedClient } from './shared-market-feed-client';

class MockSocket {
    readyState = 0;
    onopen: ((event: unknown) => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    open(): void { this.readyState = 1; this.onopen?.({}); }
    message(value: unknown): void { this.onmessage?.({ data: JSON.stringify(value) }); }
    close(): void { this.readyState = 3; this.onclose?.({}); }
}

describe('SharedMarketFeedClient', () => {
    it('shares one WebSocket per symbol and fans validated ticks out to independent bot listeners', () => {
        const sockets: MockSocket[] = [];
        const client = new SharedMarketFeedClient(
            () => { const socket = new MockSocket(); sockets.push(socket); return socket; },
            symbol => 'wss://example.test/api/deriv/live-ticks?symbol=' + symbol,
        );
        const first = jest.fn();
        const second = jest.fn();
        const unsubscribeFirst = client.subscribe('R_10', first);
        const unsubscribeSecond = client.subscribe('R_10', second);
        expect(sockets).toHaveLength(1);

        sockets[0].open();
        sockets[0].message({
            type: 'snapshot', symbol: 'R_10', status: 'live',
            ticks: [{ quote: 100.01, epoch: 100, pip_size: 2, digit: 1, sequence: 1 }],
        });
        expect(first).toHaveBeenCalledWith(expect.objectContaining({ type: 'history', symbol: 'R_10' }));
        expect(second).toHaveBeenCalledWith(expect.objectContaining({ type: 'history', symbol: 'R_10' }));

        sockets[0].message({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.02, epoch: 101, pip_size: 2, digit: 2, sequence: 2 },
        });
        expect(first).toHaveBeenCalledWith(expect.objectContaining({ type: 'tick', tick: expect.objectContaining({ digit: 2 }) }));
        expect(second).toHaveBeenCalledWith(expect.objectContaining({ type: 'tick', tick: expect.objectContaining({ digit: 2 }) }));
        expect(client.getSnapshot('R_10')?.sequence).toBe(2);

        const tickCallCount = first.mock.calls.filter(([event]) => event.type === 'tick').length;
        sockets[0].message({
            type: 'tick', symbol: 'R_10', status: 'live',
            tick: { quote: 100.03, epoch: 102, pip_size: 2, digit: 2, sequence: 3 },
        });
        expect(first.mock.calls.filter(([event]) => event.type === 'tick')).toHaveLength(tickCallCount);

        unsubscribeFirst();
        expect(sockets[0].readyState).toBe(1);
        unsubscribeSecond();
        expect(sockets[0].readyState).toBe(3);
        expect(client.getTrackedSymbols()).toEqual([]);
    });

    it('reconnects a half-open socket when live ticks become stale', () => {
        jest.useFakeTimers();
        try {
            const sockets: MockSocket[] = [];
            const client = new SharedMarketFeedClient(
                () => { const socket = new MockSocket(); sockets.push(socket); return socket; },
                symbol => 'wss://example.test/api/deriv/live-ticks?symbol=' + symbol,
            );
            const listener = jest.fn();
            const unsubscribe = client.subscribe('R_25', listener);
            sockets[0].open();

            jest.advanceTimersByTime(15_000);
            expect(sockets[0].readyState).toBe(3);
            expect(listener).toHaveBeenCalledWith(expect.objectContaining({
                type: 'status',
                symbol: 'R_25',
                status: 'reconnecting',
                reason: expect.stringContaining('No live Deriv tick received'),
            }));

            jest.advanceTimersByTime(500);
            expect(sockets).toHaveLength(2);
            sockets[1].open();
            sockets[1].message({
                type: 'tick', symbol: 'R_25', status: 'live',
                tick: { quote: 100.04, epoch: 101, pip_size: 2, digit: 4, sequence: 1 },
            });
            expect(client.getSnapshot('R_25')?.sequence).toBe(1);
            unsubscribe();
        } finally {
            jest.useRealTimers();
        }
    });

    it('retains the full 1500-tick candidate-validation window per market', () => {
        const sockets: MockSocket[] = [];
        const client = new SharedMarketFeedClient(
            () => { const socket = new MockSocket(); sockets.push(socket); return socket; },
            symbol => 'wss://example.test/api/deriv/live-ticks?symbol=' + symbol,
        );
        const listener = jest.fn();
        const unsubscribe = client.subscribe('R_100', listener);
        sockets[0].open();
        const ticks = Array.from({ length: 1500 }, (_, index) => {
            const digit = index % 10;
            return { quote: 100 + digit / 100, epoch: index + 1, pip_size: 2, digit, sequence: index + 1 };
        });
        sockets[0].message({ type: 'snapshot', symbol: 'R_100', status: 'live', ticks });
        expect(client.getSnapshot('R_100')?.ticks).toHaveLength(1500);
        expect(client.getSnapshot('R_100')?.ticks[0].sequence).toBe(1);
        expect(client.getSnapshot('R_100')?.ticks[1499].sequence).toBe(1500);
        unsubscribe();
    });

    it('rejects unsupported markets before opening a socket', () => {
        const client = new SharedMarketFeedClient(() => new MockSocket(), () => 'wss://example.test/feed');
        expect(() => client.subscribe('BTCUSD', () => undefined)).toThrow(/supported Deriv market/);
        expect(client.getTrackedSymbols()).toEqual([]);
    });
});
