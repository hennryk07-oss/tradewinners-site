/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';
import { applyEdgeSecurityHeaders, edgeRateLimitCheck } from './edge-middleware';

describe('SEVEN 7 edge protection', () => {
  it('rejects cross-origin API mutations before reaching application routes', async () => {
    const response = await edgeRateLimitCheck(
      new Request('https://seven7platform.site/api/smart-trader/access', { method: 'POST', headers: { Origin: 'https://attacker.example' } }),
      {} as never,
      new URL('https://seven7platform.site/api/smart-trader/access')
    );
    expect(response?.status).toBe(403);
  });

  it('rejects oversized API writes', async () => {
    const response = await edgeRateLimitCheck(
      new Request('https://seven7platform.site/api/test', { method: 'POST', headers: { 'Content-Length': '2000000' } }),
      {} as never,
      new URL('https://seven7platform.site/api/test')
    );
    expect(response?.status).toBe(413);
  });

  it('adds baseline browser security headers without changing the response body', async () => {
    const response = applyEdgeSecurityHeaders(new Response('ok'), 'https://seven7platform.site/');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(response.headers.get('strict-transport-security')).toContain('max-age=');
    await expect(response.text()).resolves.toBe('ok');
  });

  it('does not add HSTS to non-HTTPS origins', () => {
    const response = applyEdgeSecurityHeaders(new Response('ok'), 'http://localhost:8787/');
    expect(response.headers.get('strict-transport-security')).toBeNull();
  });
});
