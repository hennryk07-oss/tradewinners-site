import { StrategyBotSession } from './strategy-bot-session';

function createSocket() {
    const sent: Record<string, unknown>[] = [];
    const socket = {
        readyState: 1,
        send: (raw: string) => sent.push(JSON.parse(raw)),
    } as unknown as WebSocket;
    return { socket, sent };
}

const config = {
    stake: 0.35,
    currency: 'USD',
    maxDailyLoss: 5,
    maxConsecutiveLosses: 3,
};

describe('StrategyBotSession demo execution guard', () => {
    it('refuses real-account execution before any market subscription or purchase', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined, 'CR-DEMO-1');
        session.setConnected(true);
        const result = session.start('real', config);
        expect(result.started).toBe(false);
        expect(result.reason).toMatch(/demo-only/i);
        expect(sent.some(item => 'buy' in item)).toBe(false);
        expect(sent.some(item => 'active_symbols' in item)).toBe(false);
    });

    it('requires a successful empty portfolio reconciliation before scanning', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-2');
        session.setConnected(true);
        session.requestAccountSync();
        expect(sent.some(item => 'portfolio' in item)).toBe(true);
        const blocked = session.start('demo', config);
        expect(blocked.started).toBe(false);

        session.handleMessage({ msg_type: 'balance', balance: { balance: 10, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        const started = session.start('demo', config);
        expect(started.started).toBe(true);
        expect(sent.some(item => 'active_symbols' in item)).toBe(true);
        session.stop();
    });

    it('blocks when the account already has an open contract', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('asian', socket, () => undefined, 'CR-DEMO-3');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 10, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [{ contract_id: 123 }] } });
        const result = session.start('demo', config);
        expect(result.started).toBe(false);
        expect(result.reason).toMatch(/portfolio/i);
        expect(sent.some(item => 'active_symbols' in item)).toBe(false);
    });

    it('requires explicit ascending barriers before starting In / Out', () => {
        const { socket } = createSocket();
        const session = new StrategyBotSession('in-out', socket, () => undefined, 'CR-DEMO-4');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 10, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        const result = session.start('demo', config);
        expect(result.started).toBe(false);
        expect(result.reason).toMatch(/barrier/i);
    });
});
