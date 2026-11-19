interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const DERIV_API = 'https://api.derivws.com';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isPaymentApi = url.pathname.startsWith('/api/payment-agent') || url.pathname.startsWith('/api/payment-agents') || url.pathname.startsWith('/api/wallet');
    if (!isPaymentApi) {
      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      // Avoid stale HTML/JS/CSS references across deployments. An older entry
      // bundle can otherwise request an async chunk removed by the latest build.
      if (url.pathname === '/' || url.pathname.endsWith('.html') || /\.(?:js|mjs|css)$/.test(url.pathname)) {
        headers.set('cache-control', 'no-store, no-cache, must-revalidate');
        headers.set('cdn-cache-control', 'no-store');
      }
      return new Response(assetResponse.body, { status: assetResponse.status, statusText: assetResponse.statusText, headers });
    }

    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return json({ error: 'Connect your Deriv account with payment permission to continue.' }, 401);
    }

    let endpoint: string;
    let method: 'GET' | 'POST' = 'GET';
    let body: unknown;

    if (request.method === 'GET') {
      if (url.pathname === '/api/payment-agent-statistics') {
        endpoint = '/payment-agents/v1/agent-statistics';
      } else if (url.pathname === '/api/payment-agents') {
        const currency = (url.searchParams.get('currency') || 'USD').toUpperCase();
        const country = (url.searchParams.get('country') || 'ke').toLowerCase();
        const page = Math.max(1, Math.min(100, Number(url.searchParams.get('page') || 1)));
        const perPage = Math.max(1, Math.min(50, Number(url.searchParams.get('per_page') || 50)));
        if (!/^[A-Z_]{1,18}$/.test(currency) || !/^[a-z]{2}$/.test(country)) {
          return json({ error: 'Invalid currency or country filter.' }, 400);
        }
        endpoint = `/payment-agents/v1/agents?currency=${encodeURIComponent(currency)}&country=${encodeURIComponent(country)}&page=${page}&per_page=${perPage}`;
      } else if (url.pathname === '/api/wallets') {
        endpoint = '/wallet/v1/wallets?conversion_currency=USD';
      } else if (url.pathname === '/api/wallet-transactions') {
        const walletType = url.searchParams.get('wallet_type') || 'main';
        if (!/^[a-z_]{1,30}$/.test(walletType)) return json({ error: 'Invalid wallet type.' }, 400);
        endpoint = `/wallet/v1/transactions/${encodeURIComponent(walletType)}?per_page=100`;
      } else {
        const withdrawalMatch = url.pathname.match(/^\/api\/payment-agent-withdrawals\/([\w-]{1,128})$/);
        if (!withdrawalMatch) {
          const agentMatch = url.pathname.match(/^\/api\/payment-agents\/([0-9]+)$/);
          if (!agentMatch) return json({ error: 'Unknown payment endpoint.' }, 404);
          endpoint = `/payment-agents/v1/agents/${agentMatch[1]}`;
        } else {
          endpoint = `/payment-agents/v1/withdraw/${withdrawalMatch[1]}`;
        }
      }
    } else if (request.method === 'POST') {
      method = 'POST';
      if (url.pathname !== '/api/payment-agent-withdrawal-code' && url.pathname !== '/api/payment-agent-withdraw') {
        return json({ error: 'Method not allowed for this payment endpoint.' }, 405);
      }
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Invalid JSON request body.' }, 400);
      }
      const data = (body as { data?: Record<string, unknown> })?.data;
      if (!data || typeof data !== 'object' || !Number.isInteger(Number(data.agent_id)) || Number(data.agent_id) < 1 ||
          typeof data.amount !== 'string' || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,18})?$/.test(data.amount) ||
          typeof data.currency !== 'string' || !/^[A-Z_]{1,18}$/.test(data.currency)) {
        return json({ error: 'Invalid agent, amount or currency.' }, 400);
      }
      if (url.pathname === '/api/payment-agent-withdrawal-code') {
        endpoint = '/payment-agents/v1/withdraw/verification_code';
      } else {
        if (typeof data.verification_code !== 'string' || !/^[0-9]{6}$/.test(data.verification_code)) {
          return json({ error: 'Enter the 6-digit Deriv verification code.' }, 400);
        }
        if (typeof data.request_id !== 'string' || !/^[\w-]{1,128}$/.test(data.request_id)) {
          return json({ error: 'A valid unique request ID is required.' }, 400);
        }
        endpoint = '/payment-agents/v1/withdraw';
      }
    } else {
      return json({ error: 'Method not allowed.' }, 405);
    }

    try {
      const upstream = await fetch(`${DERIV_API}${endpoint}`, {
        method,
        headers: {
          Authorization: authorization,
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      });
      const responseBody = await upstream.text();
      return new Response(responseBody, {
        status: upstream.status,
        headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
      });
    } catch {
      return json({ error: 'Deriv services are temporarily unavailable. Please try again.' }, 502);
    }
  },
};
