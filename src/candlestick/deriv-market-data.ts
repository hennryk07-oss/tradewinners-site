import type { Candle, CandleTimeframe, DerivActiveSymbol, MarketConnectionStatus } from './types';

const DEFAULT_APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
const SOCKET_URL = `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(DEFAULT_APP_ID)}`;

type Listener = {
    onStatus?: (status: MarketConnectionStatus, message?: string) => void;
    onSymbols?: (symbols: DerivActiveSymbol[]) => void;
    onCandles?: (candles: Candle[]) => void;
    onError?: (message: string) => void;
};

type DerivMessage = {
    msg_type?: string;
    error?: { message?: string; code?: string };
    active_symbols?: DerivActiveSymbol[];
    candles?: Array<{ epoch: number; open: number | string; high: number | string; low: number | string; close: number | string }>;
    subscription?: { id?: string };
};

export class DerivMarketDataClient {
    private socket: WebSocket | null = null;
    private requestId = 1;
    private candleSubscriptionId: string | null = null;
    private listeners: Listener;
    private disposed = false;

    constructor(listeners: Listener) {
        this.listeners = listeners;
    }

    connect() {
        if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) return;
        this.disposed = false;
        this.listeners.onStatus?.('connecting', 'Connecting to Deriv public market data…');
        const socket = new WebSocket(SOCKET_URL);
        this.socket = socket;
        socket.onopen = () => {
            if (this.disposed) return socket.close();
            this.listeners.onStatus?.('connected', 'Connected to Deriv public market data.');
            this.send({ active_symbols: 'brief', product_type: 'basic', req_id: this.nextId() });
        };
        socket.onmessage = event => this.handleMessage(event.data);
        socket.onerror = () => {
            this.listeners.onStatus?.('error', 'Deriv market-data connection error.');
        };
        socket.onclose = () => {
            this.candleSubscriptionId = null;
            if (!this.disposed) this.listeners.onStatus?.('disconnected', 'Deriv market-data connection closed.');
        };
    }

    requestCandles(symbol: string, granularity: CandleTimeframe, count = 300) {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
            this.listeners.onError?.('Connect to Deriv before requesting candles.');
            return;
        }
        this.unsubscribeCandles();
        this.send({
            ticks_history: symbol,
            adjust_start_time: 1,
            count,
            end: 'latest',
            granularity,
            style: 'candles',
            subscribe: 1,
            req_id: this.nextId(),
        });
    }

    disconnect() {
        this.disposed = true;
        this.unsubscribeCandles();
        this.socket?.close();
        this.socket = null;
        this.listeners.onStatus?.('disconnected', 'Disconnected.');
    }

    private unsubscribeCandles() {
        if (this.candleSubscriptionId && this.socket?.readyState === WebSocket.OPEN) {
            this.send({ forget: this.candleSubscriptionId, req_id: this.nextId() });
        }
        this.candleSubscriptionId = null;
    }

    private send(payload: Record<string, unknown>) {
        if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(payload));
    }

    private nextId() {
        return this.requestId++;
    }

    private handleMessage(raw: unknown) {
        let message: DerivMessage;
        try {
            message = JSON.parse(String(raw)) as DerivMessage;
        } catch {
            this.listeners.onError?.('Received an unreadable response from Deriv.');
            return;
        }
        if (message.error) {
            const detail = message.error.message || message.error.code || 'Unknown Deriv API error';
            this.listeners.onError?.(detail);
            return;
        }
        if (message.active_symbols) {
            const symbols = message.active_symbols
                .filter(item => Boolean(item.symbol && item.display_name))
                .sort((a, b) => a.display_name.localeCompare(b.display_name));
            this.listeners.onSymbols?.(symbols);
        }
        if (message.candles) {
            const candles = message.candles
                .map(item => ({
                    epoch: Number(item.epoch),
                    open: Number(item.open),
                    high: Number(item.high),
                    low: Number(item.low),
                    close: Number(item.close),
                }))
                .filter(item => [item.epoch, item.open, item.high, item.low, item.close].every(Number.isFinite))
                .sort((a, b) => a.epoch - b.epoch);
            this.listeners.onCandles?.(candles);
            if (message.subscription?.id) this.candleSubscriptionId = message.subscription.id;
        }
    }
}
