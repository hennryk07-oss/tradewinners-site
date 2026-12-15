import { runDiamondDiffers9Intelligence } from './diamond-differs9-intelligence';

const now = 1_800_000_000;
const sample = (digit: number, epoch: number) => ({ digit, epoch, quote: 100 + epoch / 100_000 });

describe('Diamond Differs 9 background intelligence', () => {
    it('recognizes only a fresh live 9 as the existing entry confirmation', () => {
        const result = runDiamondDiffers9Intelligence([sample(4, now - 1), sample(9, now)], now);
        expect(result.entryTriggerConfirmed).toBe(true);
        expect(result.tradeAuthorization).toBe(false);
        expect(result.layers.find(layer => layer.id === 'entry-confirmation')?.status).toBe('PASS');
    });

    it('does not treat a historical 9 or stale live 9 as a current confirmation', () => {
        expect(runDiamondDiffers9Intelligence([sample(9, now - 10), sample(3, now)], now).entryTriggerConfirmed).toBe(false);
        expect(runDiamondDiffers9Intelligence([sample(9, now - 10)], now).entryTriggerConfirmed).toBe(false);
    });

    it('keeps frequency and repetition descriptive rather than authorizing trades', () => {
        const result = runDiamondDiffers9Intelligence(Array.from({ length: 30 }, (_, i) => sample(i > 24 ? 9 : i % 10, now - 29 + i)), now);
        expect(result.nineOccurrences).toBe(5);
        expect(result.longestNineRun).toBe(5);
        expect(result.tradeAuthorization).toBe(false);
        expect(result.layers.find(layer => layer.id === 'nine-distribution')?.detail).toContain('descriptive only');
    });

    it('blocks malformed or duplicate/out-of-order tick evidence', () => {
        const malformed = { digit: 12, epoch: now, quote: 100 };
        const duplicate = sample(2, now);
        const result = runDiamondDiffers9Intelligence([sample(1, now + 1), duplicate, duplicate, malformed], now);
        expect(result.layers.find(layer => layer.id === 'tick-integrity')?.status).toBe('BLOCK');
        expect(result.layers.find(layer => layer.id === 'chronology-and-deduplication')?.status).toBe('BLOCK');
        expect(result.tradeAuthorization).toBe(false);
    });
});
