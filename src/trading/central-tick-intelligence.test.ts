import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CentralTickDataStore, extractFinalDigit } from './central-tick-intelligence';

const tick = (epoch: number, quote: number, digit: number) => ({ epoch, quote, digit });

describe('CentralTickDataStore', () => {
    it('keeps independent bounded histories per market', () => {
        const store = new CentralTickDataStore(2);
        store.ingestHistory('R_10', [tick(1, 1.1, 1), tick(2, 1.2, 2), tick(3, 1.3, 3)]);
        store.ingestHistory('R_25', [tick(1, 2.1, 1)]);
        expect(store.history('R_10').map(item => item.epoch)).toEqual([2, 3]);
        expect(store.history('R_25')).toHaveLength(1);
    });

    it('deduplicates history and live ticks using symbol-local tick identity', () => {
        const store = new CentralTickDataStore();
        store.ingestHistory('R_10', [tick(10, 100.21, 1)]);
        expect(store.ingestLive('R_10', tick(10, 100.21, 1)).reason).toBe('duplicate');
        expect(store.diagnostics('R_10').duplicateCount).toBe(1);
    });

    it('rejects out-of-order live ticks but permits late historical backfill', () => {
        const store = new CentralTickDataStore();
        store.ingestLive('R_10', tick(20, 100.2, 2));
        expect(store.ingestLive('R_10', tick(19, 100.1, 1)).reason).toBe('out_of_order');
        store.ingestHistory('R_10', [tick(18, 100.0, 0)]);
        expect(store.history('R_10').map(item => item.epoch)).toEqual([18, 20]);
        expect(store.diagnostics('R_10').outOfOrderCount).toBe(1);
    });

    it('rejects malformed ticks and reports freshness without inventing observations', () => {
        const store = new CentralTickDataStore();
        expect(store.ingestLive('R_10', tick(10, Number.NaN, 0)).reason).toBe('invalid');
        expect(store.isFresh('R_10', 10)).toBe(false);
        store.ingestLive('R_10', tick(10, 100.1, 1));
        expect(store.isFresh('R_10', 15, 5)).toBe(true);
        expect(store.isFresh('R_10', 16, 5)).toBe(false);
    });

    it('returns defensive copies and supports targeted cleanup', () => {
        const store = new CentralTickDataStore();
        store.ingestLive('R_10', tick(10, 100.1, 1));
        const copy = store.history('R_10');
        copy[0].digit = 9;
        expect(store.latest('R_10')?.digit).toBe(1);
        store.clear('R_10');
        expect(store.history('R_10')).toEqual([]);
    });
});


describe('central Deriv final-digit extraction', () => {
    it('preserves zero padding and uses the supplied decimal precision', () => {
        expect(extractFinalDigit(9712.4, 2)).toBe(0);
        expect(extractFinalDigit(9712.41, 2)).toBe(1);
        expect(extractFinalDigit(9712.4, 3)).toBe(0);
        expect(extractFinalDigit(987, 0)).toBe(7);
    });

    it('matches the shared Rust digit extraction fixtures', () => {
        const fixturePath = join(__dirname, '../../engine/rust-digit-core/fixtures/digit-parity.csv');
        const fixtures = readFileSync(fixturePath, 'utf8').trim().split(/\r?\n/);
        for (const line of fixtures) {
            const [quoteText, precisionText, expectedText] = line.split(',');
            expect(extractFinalDigit(Number(quoteText), Number(precisionText))).toBe(Number(expectedText));
        }
    });

    it('fails closed for invalid quote precision', () => {
        expect(extractFinalDigit(Number.NaN, 2)).toBeNull();
        expect(extractFinalDigit(1.23, -1)).toBeNull();
        expect(extractFinalDigit(1.23, 11)).toBeNull();
    });
});
