import { classicBotContractGuardApi } from './classic-bot-contract-guard';

describe('Classic Bot backend contract guard', () => {
  const accountId = 'CR123456';
  const now = () => Math.floor(Date.now() / 1000);
  const makeRequest = (overrides: Record<string, unknown> = {}) => new Request('https://seven7platform.site/api/classic-bot/guard', {
    method: 'POST',
    headers: {
      Origin: 'https://seven7platform.site',
      Authorization: 'Bearer test-deriv-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      action: 'proposal', account_id: accountId, symbol: '1HZ10V',
      contract_type: 'DIGITOVER', barrier: 2, signal_epoch: now(), ...overrides,
    }),
  });
  const makeEnv = () => ({
    TRADING_DB: {
      prepare: jest.fn(() => ({
        bind: jest.fn(() => ({ run: jest.fn().mockResolvedValue({ success: true }) })),
      })),
    },
  });
  const verify = jest.fn(async (_request: Request, id: string) => ({ account_id: id }));

  it('accepts and journals a fresh Digit Over 2 proposal', async () => {
    const env = makeEnv();
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    const response = await classicBotContractGuardApi(makeRequest(), env, url, verify);
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({ accepted: true, contract_type: 'DIGITOVER', barrier: 2 });
    expect(env.TRADING_DB.prepare).toHaveBeenCalled();
    expect(verify).toHaveBeenCalled();
  });

  it('rejects DIGITUNDER, every other barrier, and every other contract type', async () => {
    const url = new URL('https://seven7platform.site/api/classic-bot/guard');
    for (const overrides of [
      { contract_type: 'DIGITUNDER', barrier: 2 },
      { contract_type: 'DIGITOVER', barrier: 1 },
      { contract_type: 'DIGITOVER', barrier: 3 },
      { contract_type: 'DIGITMATCH', barrier: 2 },
      { contract_type: 'CALL', barrier: 2 },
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
