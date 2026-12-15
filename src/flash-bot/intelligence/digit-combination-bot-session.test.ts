import { DigitComboBotSession } from './digit-combination-bot-session';
import { DIGIT_COMBO_LEGS, type DigitComboStrategyId } from './digit-combination-engine';

describe('SEVEN 7 digit-combination demo session', () => {
    const config = { stake: 0.35, currency: 'USD', maxDailyLoss: 5, maxConsecutiveLosses: 3 };
    const setup = (allowPurchases = false, strategyId: DigitComboStrategyId = 'over2-under7', accountId = 'VRTC123456', accountType: 'demo' | 'real' = 'demo') => {
        const sent: Record<string, unknown>[] = [];
        const socket = {
            readyState: 1,
            send: (raw: string) => sent.push(JSON.parse(raw)),
        } as unknown as WebSocket;
        const updates: any[] = [];
        const session = new DigitComboBotSession(strategyId, socket, snapshot => updates.push(snapshot), accountId, allowPurchases, accountType);
        return { session, sent, updates };
    };

    const prepareProposalRequests = (session: DigitComboBotSession, sent: Record<string, unknown>[], digit = 0, strategyId: DigitComboStrategyId = 'over2-under7', accountType: 'demo' | 'real' = 'demo') => {
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start(accountType, config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: DIGIT_COMBO_LEGS[strategyId].map(leg => ({
                contract_type: leg.contractType, min_contract_duration: '1t', max_contract_duration: '10t',
            })) } });
        const history = sent.find(item => item.ticks_history);
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id,
            history: { prices: Array(120).fill(Number((100 + digit / 100).toFixed(2))), times: Array.from({ length: 120 }, (_, i) => now - 120 + i) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'ticks-sub' },
            tick: { symbol: 'R_10', quote: Number((100 + digit / 100).toFixed(2)), epoch: now, pip_size: 2 } });
        return { now, proposals: sent.filter(item => item.proposal === 1) };
    };

    const sendWinningProposals = (session: DigitComboBotSession, now: number, proposals: Record<string, unknown>[], strategyId: DigitComboStrategyId) => {
        expect(proposals).toHaveLength(strategyId === 'over2-under7' ? 1 : 2);
        proposals.forEach((request, index) => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'proposal-sub-' + index },
            proposal: { id: 'proposal-' + index, ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: request.underlying_symbol, barrier: request.barrier, duration: request.duration },
        }));
    };

    it('allows a real account to start only after balance and empty-portfolio reconciliation', () => {
        const { session, sent } = setup(false, 'over2-under7', 'CR-REAL-ACCOUNT', 'real');
        session.setConnected(true);
        const blocked = session.start('real', config);
        expect(blocked.started).toBe(false);
        expect(blocked.reason).toMatch(/portfolio/i);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        const result = session.start('real', config);
        expect(result.started).toBe(true);
        expect(sent.some(item => item.active_symbols === 'full')).toBe(true);
        expect(sent.some(item => item.proposal || item.buy)).toBe(false);
        session.stop();
    });

    it('blocks a start request whose account type differs from the authenticated WebSocket', () => {
        const { session, sent } = setup(false, 'over2-under7', 'VRTC-DEMO-ONLY', 'demo');
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        const result = session.start('real', config);
        expect(result.started).toBe(false);
        expect(result.reason).toMatch(/does not match the authenticated Deriv WebSocket/i);
        expect(sent.some(item => item.proposal || item.buy)).toBe(false);
        session.stop();
    });
    it('requests only Over 1 on a fresh live digit 0 without waiting for the 100-tick holdout', () => {
        const digit = 0;
        const { session, sent } = setup(true, 'over2-under7', 'VRTC-HYBRID-ENTRY-' + digit);
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols);
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'ticks-sub' },
            tick: { symbol: 'R_10', quote: Number((100 + digit / 100).toFixed(2)), epoch: now, pip_size: 2 } });
        const requests = sent.filter(item => item.proposal === 1);
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({
            contract_type: 'DIGITOVER', barrier: '1', duration: 2, duration_unit: 't',
        });
        expect(session.getSnapshot().phase).toBe('REQUESTING_QUOTES');
        session.handleMessage({
            msg_type: 'proposal', req_id: requests[0].req_id, subscription: { id: 'over2-proposal-sub' },
            proposal: { id: 'hybrid-over1-fresh-proposal', ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30, duration: 2 },
            echo_req: { contract_type: 'DIGITOVER', underlying_symbol: 'R_10', barrier: '1', duration: 2 },
        });
        const buy = sent.find(item => item.buy);
        expect(buy).toBeDefined();
        expect(buy?.buy).toBe('hybrid-over1-fresh-proposal');
        session.stop();
    });

    it('does not request a Hybrid Over 1 proposal unless the live cursor is digit 0', () => {
        const { session, sent } = setup(true, 'over2-under7');
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols);
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [{ contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' }] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'ticks-sub' },
            tick: { symbol: 'R_10', quote: 100.02, epoch: now, pip_size: 2 } });
        expect(sent.some(item => item.proposal === 1 || item.buy)).toBe(false);
        session.stop();
    });

    it('switches to Under 7 after an Over 1 loss and returns to Over 1 after an Under 7 win', () => {
        jest.useFakeTimers();
        const { session, sent } = setup(true, 'over2-under7', 'VRTC-HYBRID-SWITCH');
        try {
            const now = Math.floor(Date.now() / 1000);
            session.setConnected(true);
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);
            const discovery = sent.find(item => item.active_symbols === 'full');
            session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: 'R_10', pip: 0.01 }] });
            const availability = sent.find(item => item.contracts_for);
            session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'tick-sub' }, tick: { symbol: 'R_10', quote: 100, epoch: now, pip_size: 2 } });
            let proposal = sent.filter(item => item.proposal === 1).slice(-1)[0]!;
            expect(proposal).toMatchObject({ contract_type: 'DIGITOVER', barrier: '1', duration: 2 });
            session.handleMessage({ msg_type: 'proposal', req_id: proposal.req_id, subscription: { id: 'over1-sub' }, proposal: { id: 'over1-proposal', ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 }, echo_req: { contract_type: 'DIGITOVER', underlying_symbol: 'R_10', barrier: '1', duration: 2 } });
            let buy = sent.find(item => item.buy);
            session.handleMessage({ msg_type: 'buy', req_id: buy?.req_id, buy: { contract_id: 501 } });
            session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'contract-501' }, proposal_open_contract: { contract_id: 501, is_sold: 1, profit: -0.35, status: 'lost' } });
            expect(session.getSnapshot().lastReason).toMatch(/Under 7.*entry digit 8/i);
            jest.advanceTimersByTime(501);
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'tick-sub' }, tick: { symbol: 'R_10', quote: 100.08, epoch: now + 1, pip_size: 2 } });
            proposal = sent.filter(item => item.proposal === 1).slice(-1)[0]!;
            expect(proposal).toMatchObject({ contract_type: 'DIGITUNDER', barrier: '7', duration: 2 });
            session.handleMessage({ msg_type: 'proposal', req_id: proposal.req_id, subscription: { id: 'under7-sub' }, proposal: { id: 'under7-proposal', ask_price: 0.35, payout: 0.7, spot_time: now + 1, valid_to: now + 30 }, echo_req: { contract_type: 'DIGITUNDER', underlying_symbol: 'R_10', barrier: '7', duration: 2 } });
            buy = sent.filter(item => item.buy).slice(-1)[0]!;
            session.handleMessage({ msg_type: 'buy', req_id: buy.req_id, buy: { contract_id: 502 } });
            session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'contract-502' }, proposal_open_contract: { contract_id: 502, is_sold: 1, profit: 0.35, status: 'won' } });
            expect(session.getSnapshot().lastReason).toMatch(/Over 1.*entry digit 0/i);
        } finally { session.stop(); jest.useRealTimers(); }
    });
    it('requires a connected account and a reconciled empty portfolio before scanning', () => {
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



    it('keeps purchases locked by default until external execution validation is completed', () => {
        const { session, sent } = setup();
        const { now, proposals } = prepareProposalRequests(session, sent);
        sendWinningProposals(session, now, proposals, 'over2-under7');
        expect(sent.some(item => item.buy)).toBe(false);
        expect(session.getSnapshot().lastReason).toMatch(/automated purchases are locked/i);
    });

    it.each([
        ['over2-under7', 0],
        ['over5-under5', 9],
        ['over3-under8', 9],
        ['even-under7', 0],
        ['odd-over1', 9],
    ] as Array<[DigitComboStrategyId, number]>)(
        '%s completes proposal, demo purchase and settlement with its own contract legs',
        (strategyId, digit) => {
            const { session, sent, updates } = setup(true, strategyId, 'VRTC-TEST-' + strategyId + '-' + digit);
            const { now, proposals } = prepareProposalRequests(session, sent, digit, strategyId);
            sendWinningProposals(session, now, proposals, strategyId);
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
        },
    );
    it.each([
        ['over2-under7', 0],
        ['over5-under5', 9],
        ['over3-under8', 9],
        ['even-under7', 0],
        ['odd-over1', 9],
    ] as Array<[DigitComboStrategyId, number]>)(
        '%s completes proposal, real purchase and settlement on a real-account session',
        (strategyId, digit) => {
            const { session, sent, updates } = setup(true, strategyId, 'CR-REAL-' + strategyId, 'real');
            const { now, proposals } = prepareProposalRequests(session, sent, digit, strategyId, 'real');
            sendWinningProposals(session, now, proposals, strategyId);
            const buy = sent.find(item => item.buy);
            expect(buy).toBeDefined();
            session.handleMessage({ msg_type: 'buy', req_id: buy?.req_id, buy: { contract_id: 98765 } });
            expect(sent.some(item => item.proposal_open_contract === 1 && item.contract_id === 98765)).toBe(true);
            session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'real-contract-sub' },
                proposal_open_contract: { contract_id: 98765, is_sold: 1, profit: 0.35, status: 'won' } });
            expect(session.getSnapshot().completedTrades).toBe(1);
            expect(session.getSnapshot().history[0]).toMatchObject({ contractId: '98765', status: 'won', pnl: 0.35 });
            expect(updates[updates.length - 1]?.phase).toBe('SCANNING');
        },
    );


    it('pauses a silent or unqualified scan after 60 seconds instead of analyzing forever', () => {
        jest.useFakeTimers();
        const { session, sent } = setup(true, 'over2-under7');
        try {
            session.setConnected(true);
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);
            jest.advanceTimersByTime(30_000);
            (session as any).phase = 'REQUESTING_QUOTES';
            jest.advanceTimersByTime(30_000);
            expect(session.getSnapshot().active).toBe(false);
            expect(session.getSnapshot().phase).toBe('STOPPED');
            expect(session.getSnapshot().lastReason).toMatch(/60-second scan window/i);
            expect(sent.some(item => item.buy)).toBe(false);
        } finally {
            session.stop();
            jest.useRealTimers();
        }
    });

});
