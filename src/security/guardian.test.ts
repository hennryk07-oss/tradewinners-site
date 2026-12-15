/** @jest-environment node */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  checkApiGuardHealth,
  checkBotControllerHealth,
  checkBotSessionHealth,
  checkBindingHealth,
  checkExternalPythonRiskEngineHealth,
  checkHomepageHealth,
  checkTelegramBotHealth,
  securityGuardianApi,
} from './guardian';

describe('SEVEN 7 Security Guardian probes', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps Guardian status private unless the owner session is verified', async () => {
    const url = new URL('https://seven7platform.site/api/security/guardian');
    const response = await securityGuardianApi(
      new Request(url),
      { TRADING_DB: { prepare: () => { throw new Error('must not query'); } } } as never,
      url,
      false
    );
    expect(response?.status).toBe(401);
  });

  it('rejects methods other than GET', async () => {
    const url = new URL('https://seven7platform.site/api/security/guardian');
    const response = await securityGuardianApi(
      new Request(url, { method: 'POST' }),
      { TRADING_DB: { prepare: () => { throw new Error('must not query'); } } } as never,
      url,
      true
    );
    expect(response?.status).toBe(405);
  });

  it('checks the actual static homepage asset binding', async () => {
    const result = await checkHomepageHealth({
      fetch: async () => new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    });
    expect(result.status).toBe('online');
  });

  it('marks an unavailable homepage as offline', async () => {
    const result = await checkHomepageHealth({
      fetch: async () => new Response('unavailable', { status: 503 }),
    });
    expect(result.status).toBe('offline');
    expect(result.issue).toBe('HOMEPAGE_HTTP_ERROR');
  });

  it('runs an actual synthetic cross-origin check against the API guard', async () => {
    const result = await checkApiGuardHealth({} as never);
    expect(result.status).toBe('online');
    expect(result.details).toContain('rejected');
  });

  it('checks that the bot controller Durable Object responds to a read-only status request', async () => {
    const result = await checkBotControllerHealth({
      idFromName: () => 'guardian-probe',
      get: () => ({ fetch: async () => Response.json(null) }),
    });
    expect(result.status).toBe('online');
    expect(result.details).toContain('Individual user bot sessions are not enumerated');
  });

  it('reports a missing bot controller binding instead of assuming it is online', async () => {
    const result = await checkBotControllerHealth(undefined);
    expect(result.status).toBe('not_configured');
  });

  it('detects stale bot presence heartbeats without exposing account identifiers', async () => {
    const result = await checkBotSessionHealth({
      prepare: () => ({
        first: async () => ({ running: 3, fresh: 2 }),
      }),
    } as never);
    expect(result.status).toBe('degraded');
    expect(result.issue).toBe('BOT_HEARTBEAT_STALE');
    expect(result.details).toContain('1 bot presence record');
  });

  it('does not report a bot-session failure when no bot is running', async () => {
    const result = await checkBotSessionHealth({
      prepare: () => ({
        first: async () => ({ running: 0, fresh: null }),
      }),
    } as never);
    expect(result.status).toBe('not_configured');
    expect(result.issue).toBe('NO_ACTIVE_BOT_SESSIONS');
  });

  it('checks the Telegram Bot API with getMe without exposing the token', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({ ok: true, result: { username: 'SEVEN7_OfficialBot' } })
    );
    const result = await checkTelegramBotHealth('123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_123456789', 'webhook-secret');
    expect(result.status).toBe('online');
    expect(result.details).toContain('@SEVEN7_OfficialBot');
    expect(result.details).not.toContain('123456');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('reports Telegram API credential rejection', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({ ok: false, description: 'Unauthorized' }, { status: 401 }));
    const result = await checkTelegramBotHealth('123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_123456789', 'webhook-secret');
    expect(result.status).toBe('offline');
    expect(result.issue).toBe('TELEGRAM_BOT_API_REJECTED');
  });

  it('checks internal Python services with bounded health responses', async () => {
    const result = await checkBindingHealth({
      fetch: async () => Response.json({ status: 'healthy' }),
    }, 'python-engine');
    expect(result.status).toBe('online');
  });

  it('rejects an internal service response that does not report healthy', async () => {
    const result = await checkBindingHealth({
      fetch: async () => Response.json({ status: 'starting' }),
    }, 'python-engine');
    expect(result.status).toBe('degraded');
  });
  it('does not treat a missing external Python risk engine as deployed', async () => {
    const result = await checkExternalPythonRiskEngineHealth(undefined);
    expect(result.status).toBe('not_configured');
    expect(result.issue).toBe('PYTHON_RISK_ENGINE_URL_MISSING');
  });

  it('requires HTTPS for the external Python risk engine', async () => {
    const result = await checkExternalPythonRiskEngineHealth('http://engine.example');
    expect(result.status).toBe('degraded');
    expect(result.issue).toBe('PYTHON_RISK_ENGINE_URL_UNSAFE');
  });

  it('requires the external risk-gated BUY endpoint and unlocked API key', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({status:'healthy',python_buy_endpoint:true,execution_unlocked:false})
    );
    const result = await checkExternalPythonRiskEngineHealth('https://engine.example');
    expect(result.status).toBe('degraded');
    expect(result.issue).toBe('PYTHON_RISK_ENGINE_LOCKED');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

});
