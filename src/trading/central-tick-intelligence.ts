import type { TickSample } from '../flash-bot/engine';

/** Extract the final displayed digit using Deriv's authoritative decimal-place precision. */
export function extractFinalDigit(quote: number, decimalPlaces: number): number | null {
    if (!Number.isFinite(quote) || !Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 10) return null;
    const normalized = quote.toFixed(decimalPlaces);
    const digits = normalized.replace(/\\D/g, '');
    return digits.length ? Number(digits[digits.length - 1]) : null;
}

export type TickQuality = {
    accepted: boolean;
    reason: 'accepted' | 'duplicate' | 'out_of_order' | 'invalid';
    latestEpoch: number | null;
    sampleCount: number;
};

type SymbolBuffer = {
    samples: TickSample[];
    keys: Set<string>;
    latestEpoch: number | null;
    duplicateCount: number;
    outOfOrderCount: number;
};

/**
 * Shared bounded tick/digit store used by background market consumers.
 * It stores verified observations only; it never creates signals or orders.
 * Historical batches may be merged behind the live cursor, while live events
 * must be monotonic and unique for each symbol.
 */
export class CentralTickDataStore {
    private readonly bySymbol = new Map<string, SymbolBuffer>();

    constructor(private readonly maxSamplesPerSymbol = 1200) {
        if (!Number.isInteger(maxSamplesPerSymbol) || maxSamplesPerSymbol < 1 || maxSamplesPerSymbol > 10000) {
            throw new Error('Tick history capacity must be between 1 and 10000.');
        }
    }

    private buffer(symbol: string): SymbolBuffer {
        let value = this.bySymbol.get(symbol);
        if (!value) {
            value = { samples: [], keys: new Set(), latestEpoch: null, duplicateCount: 0, outOfOrderCount: 0 };
            this.bySymbol.set(symbol, value);
        }
        return value;
    }

    private valid(sample: TickSample): boolean {
        return Number.isFinite(sample.quote) && Number.isSafeInteger(sample.epoch) && sample.epoch >= 0 &&
            Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9;
    }

    private key(sample: TickSample): string {
        return String(sample.epoch) + ':' + String(sample.quote);
    }

    private trim(buffer: SymbolBuffer): void {
        if (buffer.samples.length <= this.maxSamplesPerSymbol) return;
        buffer.samples = buffer.samples.slice(-this.maxSamplesPerSymbol);
        buffer.keys = new Set(buffer.samples.map(sample => this.key(sample)));
    }

    ingestHistory(symbol: string, incoming: TickSample[]): TickQuality {
        if (!/^[A-Z0-9_]{2,30}$/.test(symbol) || !Array.isArray(incoming)) {
            return { accepted: false, reason: 'invalid', latestEpoch: null, sampleCount: 0 };
        }
        const buffer = this.buffer(symbol);
        let accepted = false;
        for (const sample of incoming) {
            if (!this.valid(sample)) continue;
            const key = this.key(sample);
            if (buffer.keys.has(key)) {
                buffer.duplicateCount += 1;
                continue;
            }
            buffer.keys.add(key);
            buffer.samples.push({ ...sample });
            accepted = true;
        }
        buffer.samples.sort((a, b) => a.epoch - b.epoch);
        this.trim(buffer);
        buffer.latestEpoch = buffer.samples.length ? buffer.samples[buffer.samples.length - 1].epoch : null;
        return { accepted, reason: accepted ? 'accepted' : 'duplicate', latestEpoch: buffer.latestEpoch, sampleCount: buffer.samples.length };
    }

    ingestLive(symbol: string, sample: TickSample): TickQuality {
        if (!/^[A-Z0-9_]{2,30}$/.test(symbol) || !this.valid(sample)) {
            return { accepted: false, reason: 'invalid', latestEpoch: this.bySymbol.get(symbol)?.latestEpoch ?? null, sampleCount: this.bySymbol.get(symbol)?.samples.length ?? 0 };
        }
        const buffer = this.buffer(symbol);
        const key = this.key(sample);
        if (buffer.keys.has(key)) {
            buffer.duplicateCount += 1;
            return { accepted: false, reason: 'duplicate', latestEpoch: buffer.latestEpoch, sampleCount: buffer.samples.length };
        }
        if (buffer.latestEpoch !== null && sample.epoch < buffer.latestEpoch) {
            buffer.outOfOrderCount += 1;
            return { accepted: false, reason: 'out_of_order', latestEpoch: buffer.latestEpoch, sampleCount: buffer.samples.length };
        }
        buffer.keys.add(key);
        buffer.samples.push({ ...sample });
        buffer.latestEpoch = sample.epoch;
        this.trim(buffer);
        return { accepted: true, reason: 'accepted', latestEpoch: buffer.latestEpoch, sampleCount: buffer.samples.length };
    }

    history(symbol: string): TickSample[] {
        return (this.bySymbol.get(symbol)?.samples ?? []).map(sample => ({ ...sample }));
    }

    latest(symbol: string): TickSample | null {
        const samples = this.bySymbol.get(symbol)?.samples;
        return samples?.length ? { ...samples[samples.length - 1] } : null;
    }

    diagnostics(symbol: string): { sampleCount: number; latestEpoch: number | null; duplicateCount: number; outOfOrderCount: number } {
        const buffer = this.bySymbol.get(symbol);
        return {
            sampleCount: buffer?.samples.length ?? 0,
            latestEpoch: buffer?.latestEpoch ?? null,
            duplicateCount: buffer?.duplicateCount ?? 0,
            outOfOrderCount: buffer?.outOfOrderCount ?? 0,
        };
    }

    isFresh(symbol: string, nowEpochSeconds: number, maxAgeSeconds = 10): boolean {
        const latest = this.latest(symbol);
        return !!latest && Number.isFinite(nowEpochSeconds) && Number.isFinite(maxAgeSeconds) &&
            maxAgeSeconds >= 0 && latest.epoch <= nowEpochSeconds && nowEpochSeconds - latest.epoch <= maxAgeSeconds;
    }

    clear(symbol?: string): void {
        if (symbol) this.bySymbol.delete(symbol);
        else this.bySymbol.clear();
    }
}
