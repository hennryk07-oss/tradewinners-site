import { DEFAULT_MARKET_REGISTRY } from './market-registry';
import { VolatilityMarketScanner } from './market-scanner';

describe('Hybrid Under 7 market scanner entry filter', () => {
    const setup = () => {
        const sent: Record<string, any>[] = [];
        const send = (payload: Record<string, unknown>) => { sent.push(payload); return true; };
        const scanner = new VolatilityMarketScanner(
            DEFAULT_MARKET_REGISTRY.filter(item => item.symbol === 'R_10'),
            7,
            2,
            'DIGITUNDER',
            [8, 9],
        );
        scanner.start(send);
        const discovery = sent.find(item => item.active_symbols === 'full');
        scanner.handleMessage({
            msg_type: 'active_symbols',
            req_id: discovery?.req_id,
            active_symbols: [{ underlying_symbol: 'R_10', pip_size: 0.01 }],
        }, send);
        const availability = sent.find(item => item.contracts_for);
        scanner.handleMessage({
            msg_type: 'contracts_for',
            req_id: availability?.req_id,
            contracts_for: { available: [{
                contract_type: 'DIGITUNDER',
                min_contract_duration: '1t',
                max_contract_duration: '10t',
            }] },
        }, send);
        return { scanner, send };
    };

    it.each([8, 9])('emits a live opportunity only for configured Hybrid entry digit %s', digit => {
        const { scanner, send } = setup();
        try {
            const epoch = Math.floor(Date.now() / 1000);
            const update = scanner.handleMessage({
                msg_type: 'tick',
                tick: { symbol: 'R_10', quote: 100 + digit / 100, epoch, pip_size: 2 },
            }, send);
            expect(update?.opportunity).toMatchObject({ symbol: 'R_10', digit });
        } finally {
            scanner.stop(send);
        }
    });

    it('does not emit an Under 7 trade opportunity for digits outside 8 or 9', () => {
        const { scanner, send } = setup();
        try {
            const update = scanner.handleMessage({
                msg_type: 'tick',
                tick: { symbol: 'R_10', quote: 100.07, epoch: Math.floor(Date.now() / 1000), pip_size: 2 },
            }, send);
            expect(update?.opportunity).toBeUndefined();
        } finally {
            scanner.stop(send);
        }
    });
});
