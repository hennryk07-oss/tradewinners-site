import { classicBotContractGuardApi } from './classic-bot-contract-guard';

describe('Classic Bot backend contract guard', () => {
  const OriginalResponse = globalThis.Response;
  class TestResponse {
    status: number;
    private body: string;
    constructor(body: string, init: { status?: number } = {}) { this.body = body; this.status = init.status ?? 200; }
    json() { return Promise.resolve(JSON.parse(this.body)); }
  }
  beforeAll(() => Object.defineProperty(globalThis, 'Response', { configurable: true, value: TestResponse }));
  afterAll(() => Object.defineProperty(globalThis, 'Response', { configurable: true, value: OriginalResponse }));
  const accountId = 'CR123456';
  const now = () => Math.floor(Date.now() / 1000);
  const makeRequest = (overrides: Record<string, unknown> = {}) => ({
    method: 'POST',
    headers: {
      get: (name: string) => ({ origin: 'https://seven7platform.site', authorization: 'Bearer test-deriv-token' } as Record<string, string>)[name.toLowerCase()] || null,
    },
    text: async () => JSON.stringify({ action: 'proposal', account_id: accountId, symbol: '1HZ10V', contract_type: 'DIGITDIFF', barrier: 1, signal_epoch: now(), ...overrides }),
  } as unknown as Request);
  const makeEnv = () => ({
    TRADING_DB: {
      prepare: jest.fn(() => ({
        bind: jest.fn(() => ({ run: jest.fn().mockResolvedValue({ success: true }) })),
      })),
    },
  });
  const verify = jest.fn(async (_request: Request, id: string) => ({ account_id: id, account_type: 'demo' as const, currency: 'USD' }));

  it('accepts and journals a fresh rotating Digit Differs proposal', async () => {
    const env = makeEnv();
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    const response = await classicBotContractGuardApi(makeRequest(), env, url, verify);
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({ accepted: true, contract_type: 'DIGITDIFF', barrier: 1 });
    expect(env.TRADING_DB.prepare).toHaveBeenCalled();
    expect(verify).toHaveBeenCalled();
  });

  it('accepts all rotating Differs entry barriers', async () => {
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    for (const barrier of [1, 4, 7]) {
      const response = await classicBotContractGuardApi(makeRequest({ barrier }), makeEnv(), url, verify);
      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject({ accepted: true, contract_type: 'DIGITDIFF', barrier });
    }
  });

  it('accepts Under 8 and Over 2 as recovery contracts', async () => {
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    for (const contract_type of ['DIGITUNDER', 'DIGITOVER']) {
      const response = await classicBotContractGuardApi(makeRequest({ contract_type, barrier: contract_type === 'DIGITUNDER' ? 8 : 2 }), makeEnv(), url, verify);
      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject({ accepted: true, contract_type, barrier: contract_type === 'DIGITUNDER' ? 8 : 2 });
    }
  });

  it('rejects DIGITUNDER, every other barrier, and every other contract type', async () => {
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    for (const overrides of [
      { contract_type: 'DIGITUNDER', barrier: 9 },
      { contract_type: 'DIGITUNDER', barrier: 4 },
      { contract_type: 'DIGITOVER', barrier: 6 },
      { contract_type: 'DIGITDIFF', barrier: 8 },
      { contract_type: 'DIGITDIFF', barrier: 10 },
      { contract_type: 'DIGITMATCH', barrier: 9 },
      { contract_type: 'CALL', barrier: 9 },
    ]) {
      const env = makeEnv();
      const response = await classicBotContractGuardApi(makeRequest(overrides), env, url, verify);
      expect(response?.status).toBe(400);
      expect(env.TRADING_DB.prepare).not.toHaveBeenCalled();
    }
  });

  it('requires a proposal ID and positive price before approving a buy', async () => {
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    const missing = await classicBotContractGuardApi(makeRequest({ action: 'buy' }), makeEnv(), url, verify);
    expect(missing?.status).toBe(400);
    const valid = await classicBotContractGuardApi(makeRequest({ action: 'buy', proposal_id: 'proposal-123', price: 0.35 }), makeEnv(), url, verify);
    expect(valid?.status).toBe(200);
  });

  it('rejects stale signals and unauthorized accounts', async () => {
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    const stale = await classicBotContractGuardApi(makeRequest({ signal_epoch: now() - 30 }), makeEnv(), url, verify);
    expect(stale?.status).toBe(400);
    const unauthorized = await classicBotContractGuardApi(makeRequest(), makeEnv(), url, async () => null);
    expect(unauthorized?.status).toBe(401);
  });
});
