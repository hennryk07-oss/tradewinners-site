export type Candle = {
    epoch: number;
    open: number;
    high: number;
    low: number;
    close: number;
};

export type DerivActiveSymbol = {
    symbol: string;
    display_name: string;
    market: string;
    market_display_name: string;
    submarket: string;
    submarket_display_name: string;
    exchange_is_open?: number;
};

export type CandleTimeframe = 60 | 120 | 300 | 900 | 1800 | 3600;

export type MarketConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
