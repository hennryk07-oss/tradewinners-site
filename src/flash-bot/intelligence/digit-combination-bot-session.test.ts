import { DigitComboBotSession } from './digit-combination-bot-session';

describe('SEVEN 7 digit-combination demo session', () => {
    const config = { stake: 0.35, currency: 'USD', maxDailyLoss: 5, maxConsecutiveLosses: 3 };
    const setup = (allowDemoPurchases = false) => {
        const sent: Record<string, unknown>[] = [];
        const socket = {
            readyState: 1,
            send: (raw: string) => sent.push(JSON.parse(raw)),
        } as unknown as WebSocket;
        const updates: any[] = [];
        const session = new DigitComboBotSession('over2-under7', socket, snapshot => updates.push(snapshot), 'VRTC123456', allowDemoPurchases);
        return { session, sent, updates };
    };

    const prepareProposalRequests = (session: DigitComboBotSession, sent: Record<string, unknown>[]) => {
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const history = sent.find(item => item.ticks_history);
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id,
            history: { prices: Array(1000).fill(100.09), times: Array.from({ length: 1000 }, (_, i) => now - 1000 + i) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'ticks-sub' },
            tick: { symbol: 'R_10', quote: 100.09, epoch: now, pip_size: 2 } });
        return { now, proposals: sent.filter(item => item.proposal === 1) };
    };

    const sendWinningProposalPair = (session: DigitComboBotSession, now: number, proposals: Record<string, unknown>[]) => {
        expect(proposals).toHaveLength(2);
        proposals.forEach((request, index) => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'proposal-sub-' + index },
            proposal: { id: 'proposal-' + index, ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: request.underlying_symbol, barrier: request.barrier },
        }));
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

    it('keeps purchases locked by default until real Deriv demo settlement validation is completed', () => {
        const { session, sent } = setup();
        const { now, proposals } = prepareProposalRequests(session, sent);
        sendWinningProposalPair(session, now, proposals);
        expect(sent.some(item => item.buy)).toBe(false);
        expect(session.getSnapshot().lastReason).toMatch(/purchases remain locked/i);
    });

    it('runs the complete proposal, buy and settlement state machine when the test harness explicitly enables purchases', () => {
        const { session, sent, updates } = setup(true);
        const { now, proposals } = prepareProposalRequests(session, sent);
        sendWinningProposalPair(session, now, proposals);
        const buy = sent.find(item => item.buy);
        expect(buy).toBeDefined();
        expect(buy?.buy).toMatch(/^proposal-/);
        session.handleMessage({ msg_type: 'buy', req_id: buy?.req_id, buy: { contract_id: 12345 } });
        expect(sent.some(item => item.proposal_open_contract === 1 && item.contract_id === 12345)).toBe(true);
        session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'contract-sub' },
            proposal_open_contract: { contract_id: 12345, is_sold: 1, profit: 0.35, status: 'won' } });
        expect(session.getSnapshot().completedTrades).toBe(1);
        expect(session.getSnapshot().history[0]).toMatchObject({ contractId: '12345', status: 'won', pnl: 0.35 });
        expect(updates[updates.length - 1]?.phase).toBe('SCANNING');
    });
});
