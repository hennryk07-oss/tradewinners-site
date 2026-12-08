import {
    authorizeFlashBotMatchEntry,
    createFlashBotSessionState,
    settleFlashBotTrade,
    startFlashBotSession,
    stopFlashBotSession,
} from './session-controller';

const settled = (contractId: string, signalId: string, digit = 4, entryTickEpoch = 100) => ({
    contractId, signalId, digit, profit: -0.35, settledAt: 200,
    entryTickEpoch, result: 'LOSS' as const,
});

describe('SEVEN 7 FLASH BOT session controller', () => {
    it('starts a clean session and retains old session history', () => {
        const old = { ...createFlashBotSessionState(), history: [settled('old-contract', 'old-signal')] };
        const next = startFlashBotSession(old, 5, 'session-2');
        expect(next.status).toBe('RUNNING');
        expect(next.completedTrades).toBe(0);
        expect(next.realizedProfit).toBe(0);
        expect(next.wins).toBe(0);
        expect(next.losses).toBe(0);
        expect(next.history).toHaveLength(1);
    });

    it('allows Digit Match only and rejects odd/even contract types and digits 0/1', () => {
        const state = startFlashBotSession(createFlashBotSessionState(), 5, 'session-1');
        const base = { signalId: 'signal-0001', tickEpoch: 101, hasOpenContract: false };
        expect(authorizeFlashBotMatchEntry(state, { ...base, contractType: 'DIGITODD', digit: 3 }).allowed).toBe(false);
        expect(authorizeFlashBotMatchEntry(state, { ...base, contractType: 'DIGITMATCH', digit: 0 }).allowed).toBe(false);
        expect(authorizeFlashBotMatchEntry(state, { ...base, contractType: 'DIGITMATCH', digit: 1 }).allowed).toBe(false);
        for (let digit = 2; digit <= 9; digit++) {
            expect(authorizeFlashBotMatchEntry(state, { ...base, contractType: 'DIGITMATCH', digit }).allowed).toBe(true);
        }
    });

    it('blocks duplicate signals, consecutive same-tick entries and open-contract overlap', () => {
        const started = startFlashBotSession(createFlashBotSessionState(), 5, 'session-1');
        const after = settleFlashBotTrade(started, settled('contract-1', 'signal-0001', 4, 100));
        expect(authorizeFlashBotMatchEntry(after, {
            contractType: 'DIGITMATCH', digit: 5, signalId: 'signal-0002', tickEpoch: 201, hasOpenContract: false,
        }).allowed).toBe(false);
        expect(authorizeFlashBotMatchEntry(after, {
            contractType: 'DIGITMATCH', digit: 5, signalId: 'signal-0001', tickEpoch: 101, hasOpenContract: false,
        }).allowed).toBe(false);
        expect(authorizeFlashBotMatchEntry(after, {
            contractType: 'DIGITMATCH', digit: 5, signalId: 'signal-0002', tickEpoch: 201, hasOpenContract: true,
        }).allowed).toBe(false);
        expect(authorizeFlashBotMatchEntry(after, {
            contractType: 'DIGITMATCH', digit: 5, signalId: 'signal-0002', tickEpoch: 201, hasOpenContract: false,
        }).allowed).toBe(true);
    });

    it('stops automatically at the configured 1–5 completed-trade limit and never auto-restarts', () => {
        let state = startFlashBotSession(createFlashBotSessionState(), 2, 'session-1');
        state = settleFlashBotTrade(state, settled('contract-1', 'signal-0001', 4, 100));
        expect(state.status).toBe('RUNNING');
        state = settleFlashBotTrade(state, settled('contract-2', 'signal-0002', 5, 101));
        expect(state.status).toBe('COMPLETED');
        expect(state.completedTrades).toBe(2);
        expect(authorizeFlashBotMatchEntry(state, {
            contractType: 'DIGITMATCH', digit: 6, signalId: 'signal-0003', tickEpoch: 102, hasOpenContract: false,
        }).allowed).toBe(false);
        expect(state.status).toBe('COMPLETED');
    });

    it('does not count duplicate settlements twice', () => {
        const started = startFlashBotSession(createFlashBotSessionState(), 5, 'session-1');
        const first = settleFlashBotTrade(started, settled('contract-1', 'signal-0001'));
        const duplicate = settleFlashBotTrade(first, settled('contract-1', 'signal-0001'));
        expect(duplicate.completedTrades).toBe(1);
        expect(duplicate.losses).toBe(1);
        expect(duplicate.realizedProfit).toBe(-0.35);
    });

    it('Stop prevents new entries but leaves open-contract monitoring to the caller', () => {
        const started = startFlashBotSession(createFlashBotSessionState(), 5, 'session-1');
        const stopped = stopFlashBotSession(started);
        expect(stopped.status).toBe('STOPPED');
        expect(authorizeFlashBotMatchEntry(stopped, {
            contractType: 'DIGITMATCH', digit: 4, signalId: 'signal-0001', tickEpoch: 101, hasOpenContract: false,
        }).allowed).toBe(false);
    });

    it('rejects session limits outside 1–5', () => {
        expect(() => startFlashBotSession(createFlashBotSessionState(), 0, 's-1')).toThrow();
        expect(() => startFlashBotSession(createFlashBotSessionState(), 6, 's-1')).toThrow();
    });
});
