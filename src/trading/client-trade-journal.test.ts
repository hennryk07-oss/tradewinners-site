import { recordSettledDerivTrade } from './client-trade-journal';

describe('recordSettledDerivTrade', () => {
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = jest.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch; });
  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it('writes the confirmed settlement and idempotent audit event without a BUY request', async () => {
    await recordSettledDerivTrade({
      accessToken: 'test-token', accountId: 'VRTC123456', accountType: 'demo',
      strategyId: 'spin-bot', contractId: '987654', contractType: 'DIGITEVEN',
      symbol: 'R_10', stake: 1, payout: 1.9, profit: 0.9, status: 'won',
      openedAt: '2026-12-03T07:00:00.000Z', settledAt: '2026-12-03T07:00:01.000Z',
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    const [tradeUrl, tradeRequest] = (global.fetch as jest.Mock).mock.calls[0];
    expect(tradeUrl).toBe('/api/trading/trades');
    expect(JSON.parse(tradeRequest.body)).toMatchObject({
      account_id: 'VRTC123456', strategy_id: 'spin-bot', contract_id: '987654',
      status: 'won', profit: 0.9,
    });
    const [eventUrl, eventRequest] = (global.fetch as jest.Mock).mock.calls[1];
    expect(eventUrl).toBe('/api/trading/events');
    expect(JSON.parse(eventRequest.body)).toMatchObject({
      event_id: 'settled-spin-bot-987654', event_type: 'contract_settled',
    });
  });

  it('does not throw when persistence is unavailable', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    await expect(recordSettledDerivTrade({
      accessToken: 'test-token', accountId: 'VRTC123456', accountType: 'demo',
      strategyId: 'ai-bot', contractId: '987655', contractType: 'DIGITUNDER',
      symbol: 'R_10', stake: 1, payout: 0, profit: -1, status: 'lost',
      openedAt: '2026-12-03T07:00:00.000Z', settledAt: '2026-12-03T07:00:01.000Z',
    })).resolves.toBeUndefined();
  });
});
