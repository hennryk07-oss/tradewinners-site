import {
    canPrimeBotTrade,
    loadPrimeBotRisk,
    persistPrimeBotRisk,
    recordPrimeBotSettlement,
} from './prime-bot-risk';

describe('Prime Bot persistent risk guard', () => {
    const createStorage = () => {
        const values = new Map<string, string>();
        return {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => { values.set(key, value); },
        };
    };

    it('persists settlement state across reloads', () => {
        const storage = createStorage();
        const first = recordPrimeBotSettlement(loadPrimeBotRisk(storage, 'CR-DEMO', '2026-11-19'), -0.35, '2026-11-19');
        persistPrimeBotRisk(storage, 'CR-DEMO', first);
        const restored = loadPrimeBotRisk(storage, 'CR-DEMO', '2026-11-19');
        expect(restored.dailyNet).toBe(-0.35);
        expect(restored.consecutiveLosses).toBe(1);
    });

    it('blocks after three consecutive losses and resets the streak after a win', () => {
        let state = loadPrimeBotRisk(createStorage(), 'CR-DEMO', '2026-11-19');
        state = recordPrimeBotSettlement(state, -0.35, '2026-11-19');
        state = recordPrimeBotSettlement(state, -0.35, '2026-11-19');
        state = recordPrimeBotSettlement(state, -0.35, '2026-11-19');
        expect(canPrimeBotTrade(state, 0.35).allowed).toBe(false);
        state = recordPrimeBotSettlement(state, 0.2, '2026-11-19');
        expect(state.consecutiveLosses).toBe(0);
    });

    it('blocks at the daily loss limit and resets on a new UTC day', () => {
        let state = loadPrimeBotRisk(createStorage(), 'CR-DEMO', '2026-11-19');
        state = recordPrimeBotSettlement(state, -5, '2026-11-19');
        expect(canPrimeBotTrade(state, 0.35).allowed).toBe(false);
        expect(loadPrimeBotRisk({ getItem: () => JSON.stringify(state), setItem: () => undefined }, 'CR-DEMO', '2026-11-20').dailyNet).toBe(0);
    });

    it('fails closed for invalid storage values', () => {
        const state = loadPrimeBotRisk({ getItem: () => '{bad', setItem: () => undefined }, 'CR-DEMO', '2026-11-19');
        expect(canPrimeBotTrade({ ...state, halted: true }, 0.35).allowed).toBe(false);
    });
});
