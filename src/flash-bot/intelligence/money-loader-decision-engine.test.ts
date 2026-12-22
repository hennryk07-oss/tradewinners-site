import { selectMoneyLoaderParity } from './money-loader-decision-engine';
import type { TickSample } from '../engine';

const samples = (digits: number[]): TickSample[] => digits.map((digit, index) => ({
    digit, epoch: 1_800_000_000 + index, quote: 100 + index / 100,
}));

describe('Money Loader bounded parity decision selector', () => {
    it('selects the stronger parity from a recent 60-tick window', () => {
        const decision = selectMoneyLoaderParity(samples([
            ...Array(32).fill(2), ...Array(28).fill(3),
        ]));
        expect(decision.status).toBe('READY');
        expect(decision.contract).toBe('DIGITEVEN');
        expect(decision.evenRate).toBeCloseTo(32 / 60);
    });

    it('selects odd when odd is stronger and exceeds the requested 46% threshold', () => {
        const decision = selectMoneyLoaderParity(samples([
            ...Array(29).fill(2), ...Array(31).fill(3),
        ]));
        expect(decision.status).toBe('READY');
        expect(decision.contract).toBe('DIGITODD');
    });

    it('stands aside on a 50/50 tie rather than forcing a trade', () => {
        const decision = selectMoneyLoaderParity(samples([
            ...Array(30).fill(2), ...Array(30).fill(3),
        ]));
        expect(decision.status).toBe('TIED');
        expect(decision.contract).toBeNull();
    });

    it('does not decide before 30 valid samples and caps its window at 60', () => {
        expect(selectMoneyLoaderParity(samples(Array(29).fill(2))).status).toBe('WARMING_UP');
        const decision = selectMoneyLoaderParity(samples([
            ...Array(50).fill(2), ...Array(20).fill(3),
        ]));
        expect(decision.samples).toBe(60);
        expect(decision.contract).toBe('DIGITEVEN');
    });
});
