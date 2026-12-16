import { extractFinalDigit } from './central-tick-intelligence';

export type SharedMarketFeedStatus = 'connecting' | 'live' | 'reconnecting' | 'error' | 'stopped';
export type SharedMarketTick = { quote: number; epoch: number; pip_size: number; digit: number; sequence: number };
export type SharedMarketFeedEvent =
    | { type: 'history'; symbol: string; ticks: SharedMarketTick[]; status: SharedMarketFeedStatus }
    | { type: 'tick'; symbol: string; tick: SharedMarketTick; status: 'live' }
    | { type: 'status'; symbol: string; status: SharedMarketFeedStatus; reason?: string };

type SocketLike = {
    readyState: number;
    onopen: ((event: unknown) => void) | null;
    onmessage: ((event: { data: unknown }) => void) | null;
    onclose: ((event: unknown) => void) | null;
    onerror: ((event: unknown) => void) | null;
    close(code?: number, reason?: string): void;
};
type Listener = (event: SharedMarketFeedEvent) => void;
type StreamState = {
    socket: SocketLike | null;
    listeners: Set<Listener>;
    snapshot: { ticks: SharedMarketTick[]; status: SharedMarketFeedStatus; sequence: number } | null;
    status: SharedMarketFeedStatus;
    reconnectAttempts: number;
    reconnectTimer: ReturnType<typeof setTimeout> | null;
    connectTimeout: ReturnType<typeof setTimeout> | null;
    watchdogTimer: ReturnType<typeof setInterval> | null;
    lastTickAt: number;
};

const ALLOWED_SYMBOL = /^(R_(10|25|50|75|100)|1HZ(10|15|25|30|50|75|90|100)V)$/;
const MAX_RECONNECT_ATTEMPTS = 5;
const MAX_HISTORY = 1500;
const STALE_TICK_TIMEOUT_MS = 15_000;
const WATCHDOG_INTERVAL_MS = 5_000;

export class SharedMarketFeedClient {
    private readonly streams = new Map<string, StreamState>();

    constructor(
        private readonly socketFactory: (url: string) => SocketLike = url => new WebSocket(url) as unknown as SocketLike,
        private readonly urlFactory: (symbol: string) => string = symbol => {
            const base = typeof location !== 'undefined' ? location.href : 'https://seven7platform.site/';
            const url = new URL('/api/deriv/live-ticks', base);
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
            url.searchParams.set('symbol', symbol);
            url.searchParams.set('action', 'subscribe');
            return url.toString();
        },
    ) {}

    subscribe(symbol: string, listener: Listener): () => void {
        if (!ALLOWED_SYMBOL.test(symbol) || typeof listener !== 'function') throw new Error('A supported Deriv market and listener are required.');
        let state = this.streams.get(symbol);
        if (!state) {
            state = { socket: null, listeners: new Set(), snapshot: null, status: 'connecting', reconnectAttempts: 0, reconnectTimer: null, connectTimeout: null, watchdogTimer: null, lastTickAt: 0 };
            this.streams.set(symbol, state);
        }
        state.listeners.add(listener);
        if (state.snapshot) {
            this.safeNotify(listener, { type: 'history', symbol, ticks: state.snapshot.ticks.map(tick => ({ ...tick })), status: state.snapshot.status });
        } else {
            this.safeNotify(listener, { type: 'status', symbol, status: state.status });
        }
        if (!state.socket && state.reconnectTimer === null) this.connect(symbol, state);
        return () => {
            const current = this.streams.get(symbol);
            if (current !== state) return;
            current.listeners.delete(listener);
            if (current.listeners.size) return;
            if (current.reconnectTimer !== null) clearTimeout(current.reconnectTimer);
            if (current.connectTimeout !== null) clearTimeout(current.connectTimeout);
            if (current.watchdogTimer !== null) clearInterval(current.watchdogTimer);
            current.reconnectTimer = null;
            current.connectTimeout = null;
            current.watchdogTimer = null;
            const socket = current.socket;
            current.socket = null;
            current.status = 'stopped';
            if (socket && socket.readyState < 2) {
                try { socket.close(1000, 'No active market consumers'); } catch { /* Ignore an already-closed socket. */ }
            }
            this.streams.delete(symbol);
        };
    }

    getSnapshot(symbol: string): { ticks: SharedMarketTick[]; status: SharedMarketFeedStatus; sequence: number } | null {
        const snapshot = this.streams.get(symbol)?.snapshot;
        return snapshot ? { ...snapshot, ticks: snapshot.ticks.map(tick => ({ ...tick })) } : null;
    }

    getTrackedSymbols(): string[] {
        return [...this.streams.keys()];
    }

    closeAll(): void {
        for (const symbol of [...this.streams.keys()]) {
            const state = this.streams.get(symbol);
            if (!state) continue;
            state.listeners.clear();
            if (state.reconnectTimer !== null) clearTimeout(state.reconnectTimer);
            if (state.connectTimeout !== null) clearTimeout(state.connectTimeout);
            if (state.watchdogTimer !== null) clearInterval(state.watchdogTimer);
            state.reconnectTimer = null;
            state.connectTimeout = null;
            state.watchdogTimer = null;
            const socket = state.socket;
            state.socket = null;
            if (socket && socket.readyState < 2) {
                try { socket.close(1000, 'Shared market feed stopped'); } catch { /* Ignore closed sockets. */ }
            }
            this.streams.delete(symbol);
        }
    }

    private connect(symbol: string, state: StreamState): void {
        if (!state.listeners.size || this.streams.get(symbol) !== state) return;
        state.status = state.snapshot ? 'reconnecting' : 'connecting';
        this.notify(state, { type: 'status', symbol, status: state.status });
        let socket: SocketLike;
        try {
            socket = this.socketFactory(this.urlFactory(symbol));
        } catch {
            this.scheduleReconnect(symbol, state, 'Could not create the shared market WebSocket.');
            return;
        }
        state.socket = socket;
        state.connectTimeout = setTimeout(() => {
            if (this.streams.get(symbol) !== state || state.socket !== socket || socket.readyState !== 0) return;
            state.socket = null;
            try { socket.close(1000, 'Market feed connection timed out'); } catch { /* Reconnect below is bounded. */ }
            this.scheduleReconnect(symbol, state, 'Shared market feed connection timed out.');
        }, 8_000);
        socket.onopen = () => {
            if (this.streams.get(symbol) !== state || state.socket !== socket) return;
            if (state.connectTimeout !== null) clearTimeout(state.connectTimeout);
            state.connectTimeout = null;
            state.status = 'connecting';
            this.notify(state, { type: 'status', symbol, status: 'connecting' });
            this.startWatchdog(symbol, state, socket);
        };
        socket.onmessage = event => {
            if (this.streams.get(symbol) !== state || state.socket !== socket || typeof event.data !== 'string') return;
            let message: Record<string, unknown>;
            try { message = JSON.parse(event.data) as Record<string, unknown>; } catch { return; }
            this.handleMessage(symbol, state, message);
        };
        socket.onerror = () => {
            if (this.streams.get(symbol) !== state || state.socket !== socket) return;
            try { socket.close(); } catch { this.scheduleReconnect(symbol, state, 'Shared market WebSocket failed.'); }
        };
        socket.onclose = () => {
            if (this.streams.get(symbol) !== state || state.socket !== socket) return;
            state.socket = null;
            if (state.connectTimeout !== null) clearTimeout(state.connectTimeout);
            if (state.watchdogTimer !== null) clearInterval(state.watchdogTimer);
            state.connectTimeout = null;
            state.watchdogTimer = null;
            this.scheduleReconnect(symbol, state, 'Shared market feed disconnected.');
        };
    }

    /** Detect a half-open socket that stays connected but stops delivering live ticks. */
    private startWatchdog(symbol: string, state: StreamState, socket: SocketLike): void {
        if (state.watchdogTimer !== null) clearInterval(state.watchdogTimer);
        state.lastTickAt = Date.now();
        state.watchdogTimer = setInterval(() => {
            if (this.streams.get(symbol) !== state || state.socket !== socket || !state.listeners.size) return;
            if (Date.now() - state.lastTickAt < STALE_TICK_TIMEOUT_MS) return;
            if (state.watchdogTimer !== null) clearInterval(state.watchdogTimer);
            state.watchdogTimer = null;
            const reason = `No live Deriv tick received for ${Math.round(STALE_TICK_TIMEOUT_MS / 1000)} seconds; reconnecting the stale feed.`;
            state.status = 'reconnecting';
            this.notify(state, { type: 'status', symbol, status: 'reconnecting', reason });
            try {
                socket.close(4000, 'Stale market feed');
            } catch {
                if (state.socket === socket) state.socket = null;
                this.scheduleReconnect(symbol, state, reason);
            }
        }, WATCHDOG_INTERVAL_MS);
    }

    private handleMessage(symbol: string, state: StreamState, message: Record<string, unknown>): void {
        if (message.symbol !== symbol) return;
        const type = message.type;
        if (type === 'snapshot' || type === 'history' || (!type && Array.isArray(message.ticks))) {
            const rawTicks = Array.isArray(message.ticks) ? message.ticks : [];
            const ticks = rawTicks.map(value => this.normalizeTick(value)).filter((value): value is SharedMarketTick => value !== null).slice(-MAX_HISTORY);
            const sequence = ticks[ticks.length - 1]?.sequence ?? 0;
            const status = this.parseStatus(message.status);
            state.snapshot = { ticks, status, sequence };
            state.status = status;
            this.notify(state, { type: 'history', symbol, ticks: ticks.map(tick => ({ ...tick })), status });
            this.notify(state, { type: 'status', symbol, status });
            return;
        }
        if (type === 'tick') {
            const tick = this.normalizeTick(message.tick);
            if (!tick) return;
            const previous = state.snapshot?.ticks[state.snapshot.ticks.length - 1];
            if (previous && (tick.sequence <= previous.sequence || tick.epoch < previous.epoch)) return;
            const ticks = [...(state.snapshot?.ticks ?? []), tick].slice(-MAX_HISTORY);
            state.snapshot = { ticks, status: 'live', sequence: tick.sequence };
            state.lastTickAt = Date.now();
            state.reconnectAttempts = 0;
            state.status = 'live';
            this.notify(state, { type: 'tick', symbol, tick: { ...tick }, status: 'live' });
            return;
        }
        if (type === 'status') {
            const status = this.parseStatus(message.status);
            state.status = status;
            this.notify(state, { type: 'status', symbol, status, ...(typeof message.reason === 'string' ? { reason: message.reason } : {}) });
        }
    }

    private normalizeTick(value: unknown): SharedMarketTick | null {
        if (!value || typeof value !== 'object') return null;
        const raw = value as Record<string, unknown>;
        const quote = Number(raw.quote);
        const epoch = Number(raw.epoch);
        const precision = Number(raw.pip_size);
        const digit = Number(raw.digit);
        const sequence = Number(raw.sequence);
        if (!Number.isFinite(quote) || quote <= 0 || !Number.isSafeInteger(epoch) || epoch <= 0 ||
            !Number.isInteger(precision) || precision < 0 || precision > 8 ||
            !Number.isInteger(digit) || digit < 0 || digit > 9 ||
            !Number.isSafeInteger(sequence) || sequence <= 0) return null;
        if (extractFinalDigit(quote, precision) !== digit) return null;
        return { quote, epoch, pip_size: precision, digit, sequence };
    }

    private parseStatus(value: unknown): SharedMarketFeedStatus {
        return value === 'live' || value === 'reconnecting' || value === 'error' || value === 'stopped' ? value : 'connecting';
    }

    private scheduleReconnect(symbol: string, state: StreamState, reason: string): void {
        if (this.streams.get(symbol) !== state || !state.listeners.size) return;
        state.status = 'reconnecting';
        this.notify(state, { type: 'status', symbol, status: 'reconnecting', reason });
        if (state.connectTimeout !== null) clearTimeout(state.connectTimeout);
        state.connectTimeout = null;
        if (state.reconnectTimer !== null) return;
        if (state.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
            state.status = 'error';
            this.notify(state, { type: 'status', symbol, status: 'error', reason: 'Shared market feed stopped after bounded reconnect attempts.' });
            return;
        }
        state.reconnectAttempts += 1;
        const delay = Math.min(8_000, 500 * (2 ** (state.reconnectAttempts - 1)));
        state.reconnectTimer = setTimeout(() => {
            state.reconnectTimer = null;
            this.connect(symbol, state);
        }, delay);
    }

    private notify(state: StreamState, event: SharedMarketFeedEvent): void {
        for (const listener of state.listeners) this.safeNotify(listener, event);
    }

    private safeNotify(listener: Listener, event: SharedMarketFeedEvent): void {
        try { listener(event); } catch { /* One bot listener must not break the shared feed for others. */ }
    }
}

export const sharedMarketFeed = new SharedMarketFeedClient();
