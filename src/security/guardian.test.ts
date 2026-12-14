/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';
import { securityGuardianApi } from './guardian';

describe('SEVEN 7 Security Guardian API', () => {
  const url = new URL('https://seven7platform.site/api/security/guardian');
  it('keeps status private unless the owner session is verified', async () => {
    const response = await securityGuardianApi(new Request(url), { TRADING_DB: { prepare: () => { throw new Error('must not query'); } } } as never, url, false);
    expect(response?.status).toBe(401);
  });
  it('rejects methods other than GET', async () => {
    const response = await securityGuardianApi(new Request(url, { method: 'POST' }), { TRADING_DB: { prepare: () => { throw new Error('must not query'); } } } as never, url, true);
    expect(response?.status).toBe(405);
  });
});
