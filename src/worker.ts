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
    if (!url.pathname.startsWith('/api/payment-agent')) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return json({ error: 'Connect your Deriv account with payment permission to continue.' }, 401);
    }

    let endpoint: string;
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
    } else {
      const match = url.pathname.match(/^\/api\/payment-agents\/([0-9]+)$/);
      if (!match) return json({ error: 'Unknown payment-agent endpoint.' }, 404);
      endpoint = `/payment-agents/v1/agents/${match[1]}`;
    }

    try {
      const upstream = await fetch(`${DERIV_API}${endpoint}`, {
        method: 'GET',
        headers: { Authorization: authorization, Accept: 'application/json' },
      });
      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
      });
    } catch {
      return json({ error: 'Deriv Payment Agent service is temporarily unavailable. Please try again.' }, 502);
    }
  },
};
