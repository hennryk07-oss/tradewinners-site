import { describe, expect, it, jest } from '@jest/globals';
import { checkInternalEngine, summarizePlatformHealth } from './platform-health';

describe('SEVEN 7 background platform health', () => {
  it('reports operational only when every dependency is verified online', () => {
    expect(summarizePlatformHealth({
      worker: 'online',
      trading_db: 'online',
      python_engine: 'online',
      parity_engine: 'online',
    }).status).toBe('operational');
  });

  it('reports degraded when a dependency is not configured or degraded', () => {
    expect(summarizePlatformHealth({ worker: 'online', python_engine: 'degraded' }).status).toBe('degraded');
    expect(summarizePlatformHealth({ worker: 'online', parity_engine: 'not_configured' }).status).toBe('degraded');
  });

  it('reports offline when a dependency check fails', () => {
    expect(summarizePlatformHealth({ worker: 'online', trading_db: 'offline' }).status).toBe('offline');
  });

  it('verifies a healthy service response', async () => {
    const fetcher = jest.fn(async () => new Response(JSON.stringify({ status: 'healthy' }), { status: 200 }));
    await expect(checkInternalEngine(fetcher, 'https://python-engine/health')).resolves.toBe('online');
  });

  it('does not mark invalid, oversized or failing service responses healthy', async () => {
    await expect(checkInternalEngine(async () => new Response('not-json'), 'https://python-engine/health')).resolves.toBe('offline');
    await expect(checkInternalEngine(async () => new Response('x'.repeat(8001)), 'https://python-engine/health')).resolves.toBe('degraded');
    await expect(checkInternalEngine(async () => new Response('unavailable', { status: 503 }), 'https://python-engine/health')).resolves.toBe('offline');
    await expect(checkInternalEngine(async () => { throw new Error('connection failed'); }, 'https://python-engine/health')).resolves.toBe('offline');
  });
});
