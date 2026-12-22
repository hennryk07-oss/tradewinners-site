import { calculateMartingaleStake, capStakeToRemainingDailyLoss, selectMoneyLoaderParityMarket, StrategyBotSession } from './strategy-bot-session';

function createSocket() {
    const sent: Record<string, unknown>[] = [];
    const socket = {
        readyState: 1,
        send: (raw: string) => sent.push(JSON.parse(raw)),
    } as unknown as WebSocket;
    return { socket, sent };
}


describe('Money Loader bounded parity market selection', () => {
    const now = 1_800_000_000;
    const samples = (evenCount: number) => Array.from({ length: 60 }, (_, index) => ({
        digit: index < evenCount ? 2 : 3,
        epoch: now - 59 + index,
        quote: 100 + index / 100,
    }));

    it('selects the strongest fresh Deriv-verified parity market from the 13-market scan', () => {
        const markets = [
            { symbol: 'R_10', connection: 'SUBSCRIBED', sampleCount: 60, latestEpoch: now, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
            { symbol: 'R_25', connection: 'SUBSCRIBED', sampleCount: 60, latestEpoch: now, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
            { symbol: 'R_50', connection: 'UNAVAILABLE', sampleCount: 60, latestEpoch: now, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
        ];
        const result = selectMoneyLoaderParityMarket(markets, symbol => symbol === 'R_10' ? samples(39) : samples(34), null, now);
        expect(result).toMatchObject({ symbol: 'R_10', contractType: 'DIGITEVEN', observedRate: 0.65 });
    });

    it('keeps the opposite-parity recovery lock and skips markets where that side is not above 46%', () => {
        const markets = [
            { symbol: 'R_10', connection: 'SUBSCRIBED', sampleCount: 60, latestEpoch: now, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
            { symbol: 'R_25', connection: 'SUBSCRIBED', sampleCount: 60, latestEpoch: now, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
        ];
        const result = selectMoneyLoaderParityMarket(markets, symbol => symbol === 'R_10' ? samples(32) : samples(31), 'DIGITODD', now);
        expect(result).toMatchObject({ symbol: 'R_25', contractType: 'DIGITODD' });
        expect(result?.observedRate).toBeCloseTo(29 / 60, 12);
    });

    it('stands aside when the recovery side is at or below 46%, or when the tick is stale', () => {
        const markets = [
            { symbol: 'R_10', connection: 'SUBSCRIBED', sampleCount: 60, latestEpoch: now, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
            { symbol: 'R_25', connection: 'SUBSCRIBED', sampleCount: 60, latestEpoch: now - 10, availableContracts: ['DIGITEVEN', 'DIGITODD'] },
        ];
        expect(selectMoneyLoaderParityMarket(markets, () => samples(33), 'DIGITODD', now)).toBeNull();
    });
});

describe('Remaining daily-loss stake cap', () => {
    it('reduces the next stake after a loss instead of blocking the whole session', () => {
        expect(capStakeToRemainingDailyLoss(2.89, 5, -2.89)).toBe(2.11);
        expect(capStakeToRemainingDailyLoss(0.35, 5, -4.8)).toBe(0.2);
        expect(capStakeToRemainingDailyLoss(2.89, undefined, -2.89)).toBe(2.89);
    });
});

describe('Hybrid 1.5× Martingale stake progression', () => {
    it('stays at base stake when manually disabled', () => {
        expect(calculateMartingaleStake(2, 2, false, 3)).toBe(2);
        expect(calculateMartingaleStake(0.355, 2, false, 3)).toBe(0.355);
    });

    it('increases only after confirmed losses and rounds stakes to cents', () => {
        expect(calculateMartingaleStake(2, 0, true, 3)).toBe(2);
        expect(calculateMartingaleStake(2, 1, true, 3)).toBe(3);
        expect(calculateMartingaleStake(2, 2, true, 3)).toBe(4.5);
    });

    it('caps progression before the configured consecutive-loss stop', () => {
        expect(calculateMartingaleStake(2, 8, true, 2)).toBe(3);
        expect(calculateMartingaleStake(0.35, 1, true, 3)).toBe(0.53);
    });
});

const config = {
    stake: 0.35,
    currency: 'USD',
    maxDailyLoss: 5,
    maxConsecutiveLosses: 3,
};

const makeStableRiseFallPrices = (): number[] => {
    let seed = 4;
    const prices = [100];
    const moves = [-3, -2, -1, 1, 2, 3];
    for (let i = 0; i < 994; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        prices.push(Number((prices[prices.length - 1] + moves[seed % moves.length] * 0.01).toFixed(2)));
    }
    [1, 2, 1, 2, 1].forEach(move => prices.push(Number((prices[prices.length - 1] + move * 0.01).toFixed(2))));
    return prices;
};


describe('Hybrid run-scoped Martingale and live-feed risk handling', () => {
    it('resets only the new run Martingale progression when stake settings are changed and Start is pressed', () => {
        const { socket } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined,
            'CR-DEMO-HYBRID-MARTINGALE-RESET', 'demo', 'BOTH', false,
            { riskNamespace: 'hybrid-even-odd', sharedFeed: null });
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        (session as any).sessionMartingaleLosses = 2;
        expect(session.start('demo', { stake: 1.25, currency: 'USD', maxDailyLoss: 30, martingale: true }).started).toBe(true);
        expect((session as any).sessionMartingaleLosses).toBe(0);
        expect((session as any).config.stake).toBe(1.25);
        session.stop();
    });

    it('keeps Hybrid scanning and connected after the daily-loss limit while blocking further risk', () => {
        const { socket } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined,
            'CR-DEMO-HYBRID-DAILY-LOSS-FEED', 'demo', 'BOTH', false,
            { riskNamespace: 'hybrid-even-odd', sharedFeed: null });
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { stake: 0.35, currency: 'USD', maxDailyLoss: 0.35, martingale: true }).started).toBe(true);
        (session as any).activeContract = { id: 'hybrid-loss-1', symbol: 'R_100', contractType: 'DIGITEVEN' };
        (session as any).risk.opened();
        (session as any).settle({ contract_id: 'hybrid-loss-1', profit: -0.35, status: 'lost' });
        const snapshot = session.getSnapshot();
        expect(snapshot.active).toBe(true);
        expect(snapshot.phase).toBe('SCANNING');
        expect(snapshot.connected).toBe(true);
        expect(snapshot.lastReason).toMatch(/keeping the live market feed connected/i);
        expect((session as any).sessionMartingaleLosses).toBe(1);
        expect((session as any).risk.canOpen(0.35, 100).allowed).toBe(false);
        session.stop();
    });

    it('Money Loader keeps a valid quote when a newer live tick arrives during the proposal round-trip', () => {
        jest.useFakeTimers();
        const now = Math.floor(Date.now() / 1000);
        jest.setSystemTime(now * 1000);
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined,
            'CR-DEMO-MONEY-LOADER-TICK-ADVANCE', 'demo', 'BOTH', false, {
                marketSymbols: ['R_100'], loadHistory: false, autoSelectMarket: true,
                moneyLoaderParity: true, riskNamespace: 'hybrid-even-odd', sharedFeed: null,
            });
        try {
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);

            const discovery = sent.find(item => item.active_symbols === 'full');
            session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
                active_symbols: [{ underlying_symbol: 'R_100', pip: 0.01 }] });
            const availability = sent.find(item => item.contracts_for === 'R_100');
            session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
                contracts_for: { available: [
                    { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
                    { contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '10t' },
                ] } });

            const historyRequest = sent.find(item => item.ticks_history === 'R_100');
            const prices = Array.from({ length: 59 }, (_, index) =>
                Number((100 + ((index % 2) === 0 ? 0.02 : 0.03)).toFixed(2)));
            session.handleMessage({ msg_type: 'history', req_id: historyRequest?.req_id, pip_size: 2,
                history: { prices, times: prices.map((_, index) => now - 59 + index) } });
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'money-loader-entry-ticks' },
                tick: { symbol: 'R_100', quote: 100.02, epoch: now, pip_size: 2 } });

            const proposal = sent.find(item => item.proposal === 1);
            expect(proposal?.contract_type).toBe('DIGITEVEN');
            expect(proposal?.duration).toBe(1);
            expect(proposal?.duration_unit).toBe('t');

            // A genuine next tick arrives before Deriv responds to the original quote.
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'money-loader-entry-ticks' },
                tick: { symbol: 'R_100', quote: 100.04, epoch: now + 1, pip_size: 2 } });
            session.handleMessage({ msg_type: 'proposal', req_id: proposal?.req_id,
                subscription: { id: 'money-loader-even-proposal' },
                proposal: { id: 'money-loader-even-id', ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
                echo_req: { contract_type: 'DIGITEVEN', underlying_symbol: 'R_100', duration: 1, duration_unit: 't' } });

            expect(sent.filter(item => 'buy' in item)).toHaveLength(1);
            expect(sent.find(item => 'buy' in item)?.buy).toBe('money-loader-even-id');
            expect(session.getSnapshot().phase).toBe('BUYING');
            session.stop();
        } finally {
            jest.useRealTimers();
        }
    });

});


describe('StrategyBotSession account-mode execution guard', () => {
    it('starts the read-only 13-market price feed for Flash AI CALL/PUT while the bot is stopped', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-FLASH-FEED');
        session.setConnected(true);
        session.startMarketFeed();
        expect(sent).toContainEqual(expect.objectContaining({ active_symbols: 'full' }));
        expect(sent.some(item => item.ticks || item.ticks_history)).toBe(false);
        session.stop();
    });

    it('scans only Volatility 10 (1s) and requests the four fixed Flash AI contracts', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('flash-combo', socket, () => undefined, 'CR-DEMO-FLASH');
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [
            { underlying_symbol: '1HZ10V', pip_size: 0.01 },
            { underlying_symbol: 'R_10', pip_size: 0.01 },
            { underlying_symbol: '1HZ25V', pip_size: 0.01 },
        ] });
        const availability = sent.filter(item => item.contracts_for);
        expect(availability.map(item => item.contracts_for)).toEqual(['1HZ10V']);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability[0]?.req_id, contracts_for: { available: [
            { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'PUT', min_contract_duration: '1t', max_contract_duration: '10t' },
        ] } });
        let seed = 3;
        let price = 100;
        const prices = [price];
        const moves = [-3, -2, -1, 1, 2, 3];
        for (let index = 0; index < 119; index++) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            price = Number((price + moves[seed % moves.length] * 0.01).toFixed(2));
            prices.push(price);
        }
        prices[prices.length - 1] = Number((Math.floor(prices[prices.length - 2] * 10) / 10 + 0.01).toFixed(2));
        const liveTriggerQuote = Number((Math.floor(prices[prices.length - 1] * 10) / 10 + 0.02).toFixed(2));
        const history = sent.find(item => item.ticks_history);
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2, history: { prices, times: prices.map((_, i) => now - prices.length + i) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-ticks' }, tick: { symbol: '1HZ10V', quote: liveTriggerQuote, epoch: now, pip_size: 2 } });
        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT']);
        expect(proposals.find(item => item.contract_type === 'DIGITOVER')?.barrier).toBe('2');
        expect(proposals.find(item => item.contract_type === 'DIGITUNDER')?.barrier).toBe('8');
        expect(proposals.every(item => item.underlying_symbol === '1HZ10V' && item.duration === 1)).toBe(true);
        expect(sent.some(item => 'buy' in item)).toBe(false);
        session.stop();
    });

    it('Flash AUTO requests only Deriv-verified contract legs when a market supports a subset', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-FLASH-PARTIAL');
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, flashMode: 'AUTO' }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });

        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices: [100.10], times: [now - 1] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-partial-ticks' },
            tick: { symbol: '1HZ10V', quote: 100.11, epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITOVER', 'DIGITEVEN']);
        expect(proposals.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
        expect(proposals.some(item => item.contract_type === 'DIGITUNDER' || item.contract_type === 'DIGITODD')).toBe(false);
        expect(session.getSnapshot().phase).toBe('REQUESTING_QUOTES');
        session.stop();
    });

    it('AUTO can execute a valid Under 8 quote using the Under 8 barrier', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-FLASH-UNDER8');
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, flashMode: 'AUTO', flashBarrier: 2 }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices: [100.18], times: [now - 1] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-under8-ticks' },
            tick: { symbol: '1HZ10V', quote: 100.11, epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITUNDER']);
        expect(proposals[0]?.barrier).toBe('8');
        session.handleMessage({ msg_type: 'proposal', req_id: proposals[0].req_id,
            subscription: { id: 'flash-under8-proposal' },
            proposal: { id: 'flash-under8-id', ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: 'DIGITUNDER', underlying_symbol: '1HZ10V', barrier: '8' } });
        expect(sent.find(item => item.buy)?.buy).toBe('flash-under8-id');
        session.stop();
    });

    it.each(['demo', 'real'] as const)('manual Flash can execute its selected Under 7 one-tick contract on %s', accountType => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-' + accountType.toUpperCase() + '-FLASH-MANUAL-UNDER7', accountType);
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start(accountType, { ...config, flashMode: 'MANUAL', flashDirection: 'UNDER', flashBarrier: 7 }).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices: [100.18], times: [now - 1] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-manual-under7-ticks' },
            tick: { symbol: '1HZ10V', quote: 100.19, epoch: now, pip_size: 2 } });        const proposal = sent.find(item => item.proposal === 1);
        expect(proposal?.contract_type).toBe('DIGITUNDER');
        expect(proposal?.barrier).toBe('7');
        session.handleMessage({ msg_type: 'proposal', req_id: proposal?.req_id,
            subscription: { id: 'flash-manual-under7-proposal' },
            proposal: { id: 'flash-manual-under7-id', ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: 'DIGITUNDER', underlying_symbol: '1HZ10V', barrier: '7' } });
        expect(sent.find(item => item.buy)?.buy).toBe('flash-manual-under7-id');
        session.stop();
    });

    it('manual Flash waits for its selected contract instead of silently scanning another leg', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-FLASH-MANUAL-LEG');
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, flashMode: 'MANUAL', flashDirection: 'UNDER', flashBarrier: 7 }).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices: [100.18], times: [now - 1] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-manual-under-ticks' },
            tick: { symbol: '1HZ10V', quote: 100.18, epoch: now, pip_size: 2 } });
        expect(sent.some(item => item.proposal === 1)).toBe(false);
        expect(session.getSnapshot().lastReason).toMatch(/selected manual Under contract/i);
        session.stop();
    });

    it.each(['demo', 'real'] as const)('Flash AI Start and Stop controls remain functional on %s', accountType => {
        const { socket } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-' + accountType.toUpperCase() + '-FLASH-START-STOP', accountType);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });

        const started = session.start(accountType, { ...config, flashMode: 'MANUAL', flashDirection: 'UNDER', flashBarrier: 7 });
        expect(started.started).toBe(true);
        expect(session.getSnapshot().active).toBe(true);

        session.stop('Test STOP control.');
        expect(session.getSnapshot().active).toBe(false);
        expect(session.getSnapshot().phase).toBe('STOPPED');
    });

    it('keeps Flash AI session target enforcement but suppresses the obsolete warning text', () => {
        const { socket } = createSocket();
        const accountId = 'CR-DEMO-FLASH-TARGET-MESSAGE';
        const now = new Date();
        const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
        if (typeof window !== 'undefined') {
            window.localStorage.setItem('seven7-strategy-risk:' + accountId + ':over2', JSON.stringify({ day, results: [1], consecutiveLosses: 0 }));
        }
        const session = new StrategyBotSession('over2', socket, () => undefined, accountId);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });

        const started = session.start('demo', { ...config, maxDailyProfit: 1, flashMode: 'MANUAL', flashDirection: 'UNDER', flashBarrier: 7 });
        expect(started.started).toBe(false);
        expect(started.reason).toMatch(/recorded session profit.*take-profit target/i);
        expect(session.getSnapshot().lastReason).not.toContain('Previously recorded session profit');
    });

    it('allows a real account to start only after balance and empty-portfolio reconciliation', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined, 'CR-REAL-1', 'real');
        session.setConnected(true);
        const blocked = session.start('real', config);
        expect(blocked.started).toBe(false);
        expect(blocked.reason).toMatch(/portfolio/i);
        session.handleMessage({ msg_type: 'balance', balance: { balance: 10, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        const result = session.start('real', config);
        expect(result.started).toBe(true);
        expect(sent.some(item => 'buy' in item)).toBe(false);
        expect(sent.some(item => 'active_symbols' in item)).toBe(true);
        session.stop();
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

    it('keeps Quantum AI eligible when Deriv verifies only the signalled CALL direction', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-RF-CALL-ONLY');
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === 'R_10');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });

        const prices = makeStableRiseFallPrices();
        const history = sent.find(item => item.ticks_history === 'R_10');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices, times: prices.map((_, i) => now - prices.length + i) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'rise-fall-call-only' },
            tick: { symbol: 'R_10', quote: Number((prices[prices.length - 1] + 0.01).toFixed(2)), epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals).toHaveLength(1);
        expect(proposals[0].contract_type).toBe('CALL');
        expect(session.getSnapshot().active).toBe(true);
        expect(session.getSnapshot().marketScan?.contractVerified).toBe(1);
        session.stop();
    });

    it.each(['demo', 'real'] as const)('runs the Rise/Fall candle signal through fresh proposals, %s buy and settlement', accountType => {
        const { socket, sent } = createSocket();
        const updates: any[] = [];
        const session = new StrategyBotSession('rise-fall', socket, snapshot => updates.push(snapshot), 'CR-' + accountType.toUpperCase() + '-RF-FLOW', accountType);
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start(accountType, config).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'PUT', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const prices = makeStableRiseFallPrices();
        const history = sent.find(item => item.ticks_history);
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices, times: Array.from({ length: prices.length }, (_, i) => now - prices.length + i) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'rise-fall-ticks' },
            tick: { symbol: 'R_10', quote: Number((prices[prices.length - 1] + 0.01).toFixed(2)), epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['CALL']);
        expect(proposals.every(item => item.contract_type === 'CALL' || item.contract_type === 'PUT')).toBe(true);
        expect(proposals.some(item => ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'].includes(String(item.contract_type)))).toBe(false);
        proposals.forEach((request, index) => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'rise-fall-proposal-' + index },
            proposal: { id: 'rise-fall-' + request.contract_type, ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: 'R_10', duration: 5, duration_unit: 't' },
        }));

        const buy = sent.find(item => item.buy);
        expect(buy).toBeDefined();
        expect(buy?.buy).toBe('rise-fall-CALL');
        session.handleMessage({ msg_type: 'buy', req_id: buy?.req_id, buy: { contract_id: 45678 } });
        expect(sent.some(item => item.proposal_open_contract === 1 && item.contract_id === 45678)).toBe(true);
        session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'rise-fall-contract' },
            proposal_open_contract: { contract_id: 45678, is_sold: 1, profit: 0.35, status: 'won' } });
        expect(session.getSnapshot().completedTrades).toBe(1);
        expect(session.getSnapshot().history[0]).toMatchObject({ contractId: '45678', contractType: 'CALL', pnl: 0.35 });
        expect(updates[updates.length - 1]?.phase).toBe('SCANNING');
    });

    it('executes a user-clicked manual PUT once and stops after its broker-confirmed settlement', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-RF-MANUAL-ONE-SHOT');
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, directionMode: 'PUT', manualEntryOnly: true }).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'PUT', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const prices = makeStableRiseFallPrices();
        const history = sent.find(item => item.ticks_history);
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices, times: prices.map((_, i) => now - prices.length + i) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'rise-fall-manual-ticks' },
            tick: { symbol: 'R_10', quote: Number((prices[prices.length - 1] + 0.01).toFixed(2)), epoch: now, pip_size: 2 } });
        const proposal = sent.find(item => item.proposal === 1);
        expect(proposal?.contract_type).toBe('PUT');
        session.handleMessage({ msg_type: 'proposal', req_id: proposal?.req_id, subscription: { id: 'rise-fall-manual-proposal' },
            proposal: { id: 'rise-fall-manual-PUT', ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: 'PUT', underlying_symbol: 'R_10', duration: 5, duration_unit: 't' } });
        const buy = sent.find(item => item.buy);
        expect(buy?.buy).toBe('rise-fall-manual-PUT');
        session.handleMessage({ msg_type: 'buy', req_id: buy?.req_id, buy: { contract_id: 76543 } });
        session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'rise-fall-manual-contract' },
            proposal_open_contract: { contract_id: 76543, is_sold: 1, profit: 0.35, status: 'won' } });
        expect(session.getSnapshot().active).toBe(false);
        expect(session.getSnapshot().phase).toBe('STOPPED');
        expect(session.getSnapshot().history[0]).toMatchObject({ contractId: '76543', contractType: 'PUT', status: 'won' });
        expect(session.getSnapshot().lastReason).toMatch(/manual PUT settled as WON/i);
        session.stop();
    });

    it('locks and reconciles the portfolio when a BUY acknowledgement is lost instead of retrying', () => {
        jest.useFakeTimers();
        try {
            const { socket, sent } = createSocket();
            const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-UNCERTAIN-BUY');
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);

            const before = sent.filter(item => item.portfolio === 1).length;
            (session as any).pending = {
                symbol: 'R_10', samples: [], config, requestIds: new Map(), received: new Set(),
                quotes: {}, subscriptionIds: new Set(), createdAt: Date.now(),
                buyRequestId: 99001, buyRequestedAt: Date.now(),
            };
            (session as any).phase = 'BUYING';
            jest.advanceTimersByTime(10_500);

            expect(session.getSnapshot().active).toBe(false);
            expect(session.getSnapshot().phase).toBe('WAITING_FOR_PORTFOLIO');
            expect(session.getSnapshot().portfolioReady).toBe(false);
            expect(session.getSnapshot().lastReason).toMatch(/execution is uncertain.*no retry/i);
            expect(sent.filter(item => item.portfolio === 1).length).toBeGreaterThan(before);
            expect(sent.some(item => 'buy' in item)).toBe(false);

            // Only a fresh empty broker portfolio can unlock a subsequent manual Start.
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.getSnapshot().portfolioReady).toBe(true);
            expect(session.getSnapshot().active).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('keeps Quantum AI in AUTO after a confirmed loss and does not stop during a quiet signal window', () => {
        jest.useFakeTimers();
        try {
            const { socket, sent } = createSocket();
            const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-FLASH-LOSS-SWITCH');
            const now = Math.floor(Date.now() / 1000);
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);

            const discovery = sent.find(item => item.active_symbols === 'full');
            session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
                active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
            const availability = sent.find(item => item.contracts_for);
            session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
                contracts_for: { available: [
                    { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
                    { contract_type: 'PUT', min_contract_duration: '1t', max_contract_duration: '10t' },
                ] } });
            const prices = makeStableRiseFallPrices();
            const history = sent.find(item => item.ticks_history);
            session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
                history: { prices, times: Array.from({ length: prices.length }, (_, i) => now - prices.length + i) } });
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-loss-switch-ticks' },
                tick: { symbol: 'R_10', quote: Number((prices[prices.length - 1] + 0.01).toFixed(2)), epoch: now, pip_size: 2 } });

            const proposals = sent.filter(item => item.proposal === 1);
            proposals.forEach((request, index) => session.handleMessage({
                msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'flash-loss-proposal-' + index },
                proposal: { id: 'flash-loss-' + request.contract_type, ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
                echo_req: { contract_type: request.contract_type, underlying_symbol: 'R_10', duration: 5, duration_unit: 't' },
            }));
            const buy = sent.find(item => item.buy);
            expect(buy?.buy).toBe('flash-loss-CALL');
            session.handleMessage({ msg_type: 'buy', req_id: buy?.req_id, buy: { contract_id: 87654 } });
            session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'flash-loss-contract' },
                proposal_open_contract: { contract_id: 87654, is_sold: 1, profit: -0.35, status: 'lost' } });

            expect(session.getSnapshot().nextContractDirection).toBeNull();
            expect(session.getSnapshot().lastReason).toMatch(/AUTO is evaluating the next fresh five-tick candle/i);
            jest.advanceTimersByTime(61_000);
            expect(session.getSnapshot().active).toBe(true);
            expect(session.getSnapshot().phase).toBe('SCANNING');
            session.stop();
        } finally {
            jest.useRealTimers();
        }
    });

    it('times out a missing strategy proposal and resumes scanning instead of waiting forever', () => {
        jest.useFakeTimers();
        try {
            const { socket, sent } = createSocket();
            const updates: any[] = [];
            const session = new StrategyBotSession('rise-fall', socket, snapshot => updates.push(snapshot), 'CR-DEMO-PROPOSAL-TIMEOUT');
            const now = Math.floor(Date.now() / 1000);
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);
            const discovery = sent.find(item => item.active_symbols === 'full');
            session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
                active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
            const availability = sent.find(item => item.contracts_for);
            session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
                contracts_for: { available: [
                    { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
                    { contract_type: 'PUT', min_contract_duration: '1t', max_contract_duration: '10t' },
                ] } });
            const prices = makeStableRiseFallPrices();
            const history = sent.find(item => item.ticks_history);
            session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
                history: { prices, times: Array.from({ length: prices.length }, (_, i) => now - prices.length + i) } });
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'rise-fall-timeout-ticks' },
                tick: { symbol: 'R_10', quote: Number((prices[prices.length - 1] + 0.01).toFixed(2)), epoch: now, pip_size: 2 } });
            const proposals = sent.filter(item => item.proposal === 1);
            expect(proposals).toHaveLength(1);
            expect(proposals[0].contract_type).toBe('CALL');
            expect(session.getSnapshot().phase).toBe('REQUESTING_QUOTES');
            jest.advanceTimersByTime(10001);
            expect(session.getSnapshot().phase).toBe('SCANNING');
            expect(session.getSnapshot().lastReason).toMatch(/timed out.*CALL/i);
            expect(sent.some(item => 'buy' in item)).toBe(false);
            session.stop();
        } finally {
            jest.useRealTimers();
        }
    });
    it('executes only the parity side selected by the dedicated chronological holdout engine', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined, 'CR-DEMO-DIAMOND-EDGE', 'demo', 'BOTH', true);
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        const prices = Array.from({ length: 120 }, (_, index) => Number((100 + (index % 2) * 0.02).toFixed(2)));
        const history = sent.find(item => item.ticks_history);
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2,
            history: { prices, times: prices.map((_, index) => now - prices.length + index) } });
        // The latest cursor is ODD, but the untouched one-tick holdout supports EVEN; the dedicated engine must select only that side.
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'diamond-live-ticks' },
            tick: { symbol: 'R_10', quote: 100.01, epoch: now, pip_size: 2 } });
        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITEVEN', 'DIGITODD']);
        proposals.forEach((request, index) => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'diamond-proposal-' + index },
            proposal: { id: 'diamond-' + request.contract_type, ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: 'R_10', duration: 5, duration_unit: 't' },
        }));
        const buy = sent.find(item => item.buy);
        expect(buy?.buy).toBe('diamond-DIGITEVEN');
        expect(session.getSnapshot().phase).toBe('BUYING');
        session.stop();
    });

    it('requests paired Diamond quotes on the first fresh live tick without a 100-tick warm-up', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined, 'CR-DEMO-DIAMOND-FIRST-TICK', 'demo', 'BOTH', true);
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for);
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
        // One fresh live tick is enough to start the paired quote check. It is
        // not enough to buy: both streamed Deriv quotes and all final safeguards remain required.
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'diamond-first-tick' },
            tick: { symbol: 'R_10', quote: 100.01, epoch: now, pip_size: 2 } });
        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITEVEN', 'DIGITODD']);
        expect(proposals.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
        expect(sent.some(item => 'buy' in item)).toBe(false);
        expect(session.getSnapshot().active).toBe(true);
        expect(session.getSnapshot().phase).toBe('REQUESTING_QUOTES');
        session.stop();
    });

    it('stops with a clear reason after bounded silent market-discovery retries', () => {
        jest.useFakeTimers();
        try {
            const { socket } = createSocket();
            const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-FLASH-DISCOVERY-TIMEOUT');
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', { ...config, flashMode: 'AUTO' }).started).toBe(true);
            jest.advanceTimersByTime(24_500);
            expect(session.getSnapshot().active).toBe(false);
            expect(session.getSnapshot().phase).toBe('STOPPED');
            expect(session.getSnapshot().lastReason).toMatch(/market discovery timed out after 3 attempts/i);
            session.stop();
        } finally {
            jest.useRealTimers();
        }
    });

    it('continues Diamond scanning after proposal timeout and stops at the 60-second scan deadline', () => {
        jest.useFakeTimers();
        try {
            const { socket, sent } = createSocket();
            const session = new StrategyBotSession('parity', socket, () => undefined, 'CR-DEMO-DIAMOND', 'demo', 'BOTH', true);
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 10, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            expect(session.start('demo', config).started).toBe(true);
            const discovery = sent.find(item => item.active_symbols === 'full');
            const now = Math.floor(Date.now() / 1000);
            session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }] });
            const availability = sent.find(item => item.contracts_for === 'R_10');
            session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
                { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });
            const history = sent.find(item => item.ticks_history === 'R_10');
            session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2, history: { prices: [100.01], times: [now - 1] } });
            session.handleMessage({ msg_type: 'tick', subscription: { id: 'diamond-scan-ticks' }, tick: { symbol: 'R_10', quote: 100.01, epoch: now, pip_size: 2 } });

            jest.advanceTimersByTime(8_250);
            expect(session.getSnapshot().active).toBe(true);
            expect(session.getSnapshot().phase).toBe('SCANNING');
            expect(session.getSnapshot().lastReason).toMatch(/proposal timed out after 8 seconds.*scanning will continue/i);

            jest.advanceTimersByTime(45_250);
            expect(session.getSnapshot().active).toBe(true);
            expect(session.getSnapshot().phase).toBe('SCANNING');
            expect(sent.some(item => 'buy' in item)).toBe(false);

            jest.advanceTimersByTime(6_750);
            expect(session.getSnapshot().active).toBe(false);
            expect(session.getSnapshot().phase).toBe('STOPPED');
            expect(session.getSnapshot().lastReason).toMatch(/60-second scan window.*no trade was forced/i);
            session.stop();
        } finally {
            jest.useRealTimers();
        }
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

    it('direct Sniper subscribes only to its selected live market and never requests tick history', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-SNIPER', 'demo', 'BOTH', false, {
            marketSymbols: ['R_100'],
            loadHistory: false,
            riskNamespace: 'sniper-direct',
        });
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, stake: 0.35, flashMode: 'PAIRED' }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: 'R_100', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === 'R_100');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
            { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
        ] } });

        expect(sent.some(item => item.ticks_history)).toBe(false);
        expect(sent.some(item => item.ticks === 'R_100' && item.subscribe === 1)).toBe(true);
        expect(sent.some(item => item.contracts_for && item.contracts_for !== 'R_100')).toBe(false);

        session.handleMessage({ msg_type: 'tick', subscription: { id: 'sniper-live-ticks' }, tick: { symbol: 'R_100', quote: 100.12, epoch: now, pip_size: 2 } });
        expect(sent.filter(item => item.proposal === 1)).toHaveLength(0);
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'sniper-live-ticks' }, tick: { symbol: 'R_100', quote: 100.13, epoch: now + 1, pip_size: 2 } });
        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITOVER', 'DIGITUNDER']);
        expect(proposals.map(item => Number(item.barrier))).toEqual([2, 7]);
        session.stop();
        expect(sent.some(item => item.forget === 'sniper-live-ticks')).toBe(true);
    });

    it.each([3, 4, 5, 6])('executes Over 2 and Under 7 together from one split stake on trigger digit %i', digit => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-FLASH-PAIRED-' + digit);
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, stake: 0.35, flashMode: 'PAIRED' }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
            { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
        ] } });
        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2, history: { prices: [100.10 + digit / 100], times: [now - 1] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-paired-ticks' }, tick: { symbol: '1HZ10V', quote: 100.10 + digit / 100, epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITOVER', 'DIGITUNDER']);
        expect(proposals.map(item => Number(item.barrier))).toEqual([2, 7]);
        expect(proposals.map(item => Number(item.amount))).toEqual([0.18, 0.17]);
        expect(proposals.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
        expect(sent.filter(item => item.proposal === 1)).toHaveLength(2);

        proposals.forEach((request, index) => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'flash-paired-proposal-' + index },
            proposal: { id: 'flash-paired-' + request.contract_type, ask_price: request.amount, payout: Number(request.amount) * 1.8, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: '1HZ10V', barrier: request.barrier, duration: 1, duration_unit: 't' },
        }));

        const buys = sent.filter(item => 'buy' in item);
        expect(buys).toHaveLength(2);
        expect(buys.reduce((sum, item) => sum + Number(item.price), 0)).toBeCloseTo(0.35, 8);
        expect(session.getSnapshot().phase).toBe('BUYING');
        session.handleMessage({ msg_type: 'buy', req_id: buys[0].req_id, buy: { contract_id: 70001 } });
        session.handleMessage({ msg_type: 'buy', req_id: buys[1].req_id, buy: { contract_id: 70002 } });
        expect(session.getSnapshot().phase).toBe('OPEN_CONTRACT');
        expect(session.getSnapshot().openContractId).toBeTruthy();
        expect(sent.filter(item => item.proposal_open_contract === 1)).toHaveLength(2);
        session.handleMessage({ msg_type: 'proposal_open_contract', proposal_open_contract: { contract_id: 70001, is_sold: 1, profit: 0.10, status: 'won' } });
        expect(session.getSnapshot().phase).toBe('OPEN_CONTRACT');
        session.handleMessage({ msg_type: 'proposal_open_contract', proposal_open_contract: { contract_id: 70002, is_sold: 1, profit: -0.05, status: 'lost' } });
        expect(session.getSnapshot().completedTrades).toBe(2);
        expect(session.getSnapshot().dailyNet).toBeCloseTo(0.05, 8);
        expect(session.getSnapshot().phase).toBe('SCANNING');
        expect(session.getSnapshot().lastReason).toMatch(/combined signal result: \+USD 0\.05/i);
        session.stop();
    });

    it('deduplicates a qualifying tick and safely reconciles a one-leg buy rejection', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-SNIPER-PARTIAL', 'demo', 'BOTH', false, {
            marketSymbols: ['R_100'],            loadHistory: false,
            riskNamespace: 'sniper-direct',
        });
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, stake: 0.35, flashMode: 'PAIRED' }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: 'R_100', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === 'R_100');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
            { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
        ] } });
        const tick = { msg_type: 'tick', subscription: { id: 'sniper-partial-ticks' }, tick: { symbol: 'R_100', quote: 100.13, epoch: now, pip_size: 2 } };
        session.handleMessage(tick);
        session.handleMessage(tick);
        expect(sent.filter(item => item.proposal === 1)).toHaveLength(2);

        const proposals = sent.filter(item => item.proposal === 1);
        proposals.forEach((request, index) => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'sniper-partial-proposal-' + index },
            proposal: { id: 'sniper-partial-' + request.contract_type, ask_price: request.amount, payout: Number(request.amount) * 1.8, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: 'R_100', barrier: request.barrier, duration: 1, duration_unit: 't' },
        }));
        const buys = sent.filter(item => 'buy' in item);
        expect(buys).toHaveLength(2);
        session.handleMessage({ msg_type: 'buy', req_id: buys[0].req_id, buy: { contract_id: 81001 } });
        session.handleMessage({ msg_type: 'error', req_id: buys[1].req_id, error: { message: 'Second leg rejected by Deriv.' } });

        expect(session.getSnapshot().active).toBe(false);
        expect(session.getSnapshot().phase).toBe('OPEN_CONTRACT');
        expect(session.getSnapshot().openContractIds).toEqual(['81001']);
        expect(sent.filter(item => item.portfolio === 1).length).toBeGreaterThan(1);
        expect(sent.filter(item => 'buy' in item)).toHaveLength(2);

        session.handleMessage({ msg_type: 'proposal_open_contract', proposal_open_contract: { contract_id: 81001, is_sold: 1, profit: -0.18, status: 'lost' } });
        expect(session.getSnapshot().active).toBe(false);
        expect(session.getSnapshot().phase).toBe('STOPPED');
        expect(sent.filter(item => 'buy' in item)).toHaveLength(2);
        session.stop();
    });


    it.each([
        { total: 1, legs: [0.5, 0.5] },
        { total: 1.37, legs: [0.69, 0.68] },
        { total: 5.99, legs: [3, 2.99] },
    ])('splits a configurable Speed Bot total stake of $total into two cent-valid legs', ({ total, legs }) => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-SPEED-BOT-STAKE-' + total);
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, stake: total, maxDailyLoss: Math.max(config.maxDailyLoss, total), flashMode: 'PAIRED' }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
            { contract_type: 'DIGITOVER', min_contract_duration: '1t', max_contract_duration: '10t' },
            { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
        ] } });
        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2, history: { prices: [100.13], times: [now - 1] } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'speed-bot-paired-ticks' }, tick: { symbol: '1HZ10V', quote: 100.13, epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITOVER', 'DIGITUNDER']);
        expect(proposals.map(item => Number(item.barrier))).toEqual([2, 7]);
        expect(proposals.map(item => Number(item.amount))).toEqual(legs);
        expect(proposals.reduce((sum, item) => sum + Number(item.amount), 0)).toBeCloseTo(total, 8);
        expect(proposals.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
        session.stop();
    });

    it('manual Flash requests its selected one-tick quote without waiting on the unrelated digit selector', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('over2', socket, () => undefined, 'CR-DEMO-FLASH-DYNAMIC-DIGIT');
        const now = Math.floor(Date.now() / 1000);
        session.selectMarket('1HZ10V');
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', { ...config, flashMode: 'MANUAL', flashDirection: 'UNDER', flashBarrier: 8 }).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id, active_symbols: [{ underlying_symbol: '1HZ10V', pip_size: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === '1HZ10V');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id, contracts_for: { available: [
            { contract_type: 'DIGITUNDER', min_contract_duration: '1t', max_contract_duration: '10t' },
        ] } });
        const history = sent.find(item => item.ticks_history === '1HZ10V');
        session.handleMessage({ msg_type: 'history', req_id: history?.req_id, pip_size: 2, history: { prices: [100.18], times: [now - 1] } });

        session.handleMessage({ msg_type: 'tick', subscription: { id: 'flash-dynamic-entry-ticks' },
            tick: { symbol: '1HZ10V', quote: 100.19, epoch: now, pip_size: 2 } });
        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals).toHaveLength(1);
        expect(proposals[0]).toMatchObject({
            contract_type: 'DIGITUNDER',
            barrier: '8',
            duration: 1,
            duration_unit: 't',
            underlying_symbol: '1HZ10V',
        });
        expect(sent.some(item => 'buy' in item)).toBe(false);
        session.stop();
    });

    it('keeps an unqualified shared-strategy scan active after 60 seconds without buying', () => {
        jest.useFakeTimers();
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('rise-fall', socket, () => undefined, 'CR-DEMO-BOUNDED-SCAN');
        try {
            session.setConnected(true);
            session.requestAccountSync();
            session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
            session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
            // Keep the scanner healthy so this specifically exercises the elapsed scan interval.
            (session as any).scanner.watchdog = jest.fn();
            expect(session.start('demo', config).started).toBe(true);
            jest.advanceTimersByTime(30_000);
            (session as any).phase = 'REQUESTING_QUOTES';
            jest.advanceTimersByTime(30_000);
            expect(session.getSnapshot().active).toBe(true);
            expect(session.getSnapshot().phase).not.toBe('STOPPED');
            expect(sent.some(item => item.buy)).toBe(false);
        } finally {
            session.stop();
            jest.useRealTimers();
        }
    });


    it.each([
        { digit: 2, contractType: 'DIGITEVEN' },
        { digit: 3, contractType: 'DIGITODD' },
    ])('executes a genuine one-tick $contractType Demo proposal, purchase and settlement', ({ digit, contractType }) => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined,
            'CR-DEMO-HYBRID-' + contractType, 'demo', 'BOTH', false,
            { marketSymbols: ['R_100'], sharedFeed: null });
        const now = Math.floor(Date.now() / 1000);
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);

        const discovery = sent.find(item => item.active_symbols === 'full');
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_100', pip: 0.01 }] });
        const availability = sent.find(item => item.contracts_for === 'R_100');
        session.handleMessage({ msg_type: 'contracts_for', req_id: availability?.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] } });

        const historyRequest = sent.find(item => item.ticks_history === 'R_100');
        const prices = Array.from({ length: 120 }, (_, index) =>
            Number((100 + (index % 5) * 0.02 + (digit === 3 ? 0.01 : 0)).toFixed(2)));
        session.handleMessage({ msg_type: 'history', req_id: historyRequest?.req_id, pip_size: 2,
            history: { prices, times: prices.map((_, index) => now - 120 + index) } });
        session.handleMessage({ msg_type: 'tick', subscription: { id: 'hybrid-live-' + contractType },
            tick: { symbol: 'R_100', quote: Number((100.02 + (digit === 3 ? 0.01 : 0)).toFixed(2)), epoch: now, pip_size: 2 } });

        const proposals = sent.filter(item => item.proposal === 1);
        expect(proposals.map(item => item.contract_type)).toEqual(['DIGITEVEN', 'DIGITODD']);
        expect(proposals.every(item => item.duration === 1 && item.duration_unit === 't' &&
            !('barrier' in item) && !('barrier2' in item))).toBe(true);
        proposals.forEach(request => session.handleMessage({
            msg_type: 'proposal', req_id: request.req_id, subscription: { id: 'hybrid-quote-' + request.contract_type },
            proposal: { id: 'hybrid-' + request.contract_type, ask_price: 0.35, payout: 0.7, spot_time: now, valid_to: now + 30 },
            echo_req: { contract_type: request.contract_type, underlying_symbol: 'R_100', duration: 1, duration_unit: 't' },
        }));

        const buys = sent.filter(item => 'buy' in item);
        expect(buys).toHaveLength(1);
        expect(buys[0].buy).toBe('hybrid-' + contractType);
        expect(session.getSnapshot().phase).toBe('BUYING');
        session.handleMessage({ msg_type: 'buy', req_id: buys[0].req_id, buy: { contract_id: 92000 + digit } });
        expect(session.getSnapshot().phase).toBe('OPEN_CONTRACT');
        session.handleMessage({ msg_type: 'proposal_open_contract', subscription: { id: 'hybrid-settlement' },
            proposal_open_contract: { contract_id: 92000 + digit, is_sold: 1, profit: 0.34, status: 'won' } });
        expect(session.getSnapshot().completedTrades).toBe(1);
        expect(session.getSnapshot().history[0].contractType).toBe(contractType);
        expect(session.getSnapshot().phase).toBe('SCANNING');
        expect(sent.some(item => item.contract_type === 'DIGITOVER' || item.contract_type === 'DIGITUNDER')).toBe(false);
        session.stop();
    });

    it('discovers all 13 volatility indices for Hybrid in the background over one authenticated socket', () => {
        const { socket, sent } = createSocket();
        const session = new StrategyBotSession('parity', socket, () => undefined,
            'CR-DEMO-HYBRID-13-MARKETS', 'demo', 'BOTH', false, { sharedFeed: null });
        session.setConnected(true);
        session.requestAccountSync();
        session.handleMessage({ msg_type: 'balance', balance: { balance: 100, currency: 'USD' } });
        session.handleMessage({ msg_type: 'portfolio', portfolio: { contracts: [] } });
        expect(session.start('demo', config).started).toBe(true);
        const discovery = sent.find(item => item.active_symbols === 'full');
        const symbols = ['R_10', 'R_25', 'R_50', 'R_75', 'R_100', '1HZ10V', '1HZ15V',
            '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V'];
        session.handleMessage({ msg_type: 'active_symbols', req_id: discovery?.req_id,
            active_symbols: symbols.map(underlying_symbol => ({ underlying_symbol, pip: 0.01 })) });
        const availabilityRequests = sent.filter(item => typeof item.contracts_for === 'string');
        expect(availabilityRequests.map(item => item.contracts_for)).toEqual(symbols);
        availabilityRequests.forEach(request => session.handleMessage({
            msg_type: 'contracts_for', req_id: request.req_id,
            contracts_for: { available: [
                { contract_type: 'DIGITEVEN', min_contract_duration: '1t', max_contract_duration: '10t' },
                { contract_type: 'DIGITODD', min_contract_duration: '1t', max_contract_duration: '10t' },
            ] },
        }));
        expect(sent.filter(item => item.ticks_history).map(item => item.ticks_history)).toEqual(symbols);
        expect(sent.filter(item => item.ticks && item.subscribe === 1).map(item => item.ticks)).toEqual(symbols);
        session.stop();
    });

});