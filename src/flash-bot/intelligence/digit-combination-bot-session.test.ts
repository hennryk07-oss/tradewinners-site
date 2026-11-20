import { DigitComboBotSession } from './digit-combination-bot-session';

describe('SEVEN 7 digit-combination demo session', () => {
    const config = { stake: 0.35, currency: 'USD', maxDailyLoss: 5, maxConsecutiveLosses: 3 };
    const setup = () => {
        const sent: Record<string, unknown>[] = [];
        const socket = {
            readyState: 1,
            send: (raw: string) => sent.push(JSON.parse(raw)),
        } as unknown as WebSocket;
        const updates: any[] = [];
        const session = new DigitComboBotSession('over2-under7', socket, snapshot => updates.push(snapshot), 'VRTC123456');
        return { session, sent, updates };
    };

    it('blocks real-account execution before opening any market subscriptions', () => {
        const { session, sent } = setup();
        const result = session.start('real', config);
        expect(result.started).toBe(false);
        expect(result.reason).toMatch(/demo-only/i);
        expect(sent.some(item => item.active_symbols || item.proposal || item.buy)).toBe(false);
    });

    it('requires a connected demo account and a reconciled empty portfolio before scanning', () => {
        const { session, sent } = setup();
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        expect(session.start('demo', config).started).toBe(false);
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        expect(sent.some(item => item.active_symbols === 'full')).toBe(true);
        expect(sent.some(item => item.proposal || item.buy)).toBe(false);
    });

    it('keeps an existing open portfolio blocked', () => {
        const { session, sent } = setup();
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [{ contract_id: 123 }] } });
        expect(session.start('demo', config).started).toBe(false);
        expect(sent.some(item => item.active_symbols || item.proposal || item.buy)).toBe(false);
    });
});
