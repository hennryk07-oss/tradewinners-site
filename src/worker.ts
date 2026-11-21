interface Env { ASSETS: { fetch(request: Request): Promise<Response> } }
const DERIV_API = 'https://api.derivws.com';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export default {
 async fetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/deriv/oauth/token') {
   if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
   if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
   let payload: { code?: unknown; clientId?: unknown; redirectUri?: unknown; codeVerifier?: unknown };
   try { payload = await request.json(); } catch { return json({ error: 'Invalid JSON request body.' }, 400); }
   const expectedRedirect = `${url.origin}/en/logged_inws.html`;
   if (payload.clientId !== '351cxvdGd2hNjSeFppaO4' || payload.redirectUri !== expectedRedirect ||
       typeof payload.code !== 'string' || payload.code.length < 8 || payload.code.length > 4096 ||
       typeof payload.codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(payload.codeVerifier)) {
    return json({ error: 'Invalid SmartTrader authorization exchange request.' }, 400);
   }
   const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: '351cxvdGd2hNjSeFppaO4',
    code: payload.code,
    code_verifier: payload.codeVerifier,
    redirect_uri: expectedRedirect,
   });
   try {
    const upstream = await fetch('https://auth.deriv.com/oauth2/token', {
     method: 'POST',
     headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
     body: form.toString(),
    });
    return new Response(await upstream.text(), {
     status: upstream.status,
     headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
    });
   } catch { return json({ error: 'Deriv authentication is temporarily unavailable. Please try again.' }, 502); }
  }
  const isPaymentApi = url.pathname.startsWith('/api/payment-agent') || url.pathname.startsWith('/api/payment-agents') || url.pathname.startsWith('/api/wallet');
  if (!isPaymentApi) {
   const response = await env.ASSETS.fetch(request), headers = new Headers(response.headers);
   if (url.pathname === '/' || url.pathname.endsWith('.html') || /\.(?:js|mjs|css)$/.test(url.pathname)) { headers.set('cache-control','no-store, no-cache, must-revalidate'); headers.set('cdn-cache-control','no-store'); }
   return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Connect your Deriv account with payment permission to continue.' }, 401);
  let endpoint: string, method: 'GET'|'POST' = 'GET', body: unknown;
  if (request.method === 'GET') {
   if (url.pathname === '/api/payment-agent-statistics') endpoint = '/payment-agents/v1/agent-statistics';
   else if (url.pathname === '/api/payment-agents') {
    const currency = (url.searchParams.get('currency') || 'USD').toUpperCase(), country = (url.searchParams.get('country') || 'ke').toLowerCase();
    const page = Math.max(1,Math.min(100,Number(url.searchParams.get('page')||1))), perPage = Math.max(1,Math.min(50,Number(url.searchParams.get('per_page')||50)));
    if (!/^[A-Z_]{1,18}$/.test(currency)||!/^[a-z]{2}$/.test(country)) return json({error:'Invalid currency or country filter.'},400);
    endpoint = `/payment-agents/v1/agents?currency=${encodeURIComponent(currency)}&country=${encodeURIComponent(country)}&page=${page}&per_page=${perPage}`;
   } else if (url.pathname === '/api/wallets') endpoint = '/wallet/v1/wallets?conversion_currency=USD';
   else if (url.pathname === '/api/wallet-transactions') {
    const type=url.searchParams.get('wallet_type')||'main'; if(!/^[a-z_]{1,30}$/.test(type)) return json({error:'Invalid wallet type.'},400);
    endpoint=`/wallet/v1/transactions/${encodeURIComponent(type)}?per_page=100`;
   } else {
    const withdrawal=url.pathname.match(/^\/api\/payment-agent-withdrawals\/([\w-]{1,128})$/);
    if(withdrawal) endpoint=`/payment-agents/v1/withdraw/${withdrawal[1]}`;
    else { const agent=url.pathname.match(/^\/api\/payment-agents\/([0-9]+)$/); if(!agent)return json({error:'Unknown payment endpoint.'},404); endpoint=`/payment-agents/v1/agents/${agent[1]}`; }
   }
  } else if(request.method==='POST') {
   method='POST'; if(url.pathname!=='/api/payment-agent-withdrawal-code'&&url.pathname!=='/api/payment-agent-withdraw')return json({error:'Method not allowed for this payment endpoint.'},405);
   try{body=await request.json();}catch{return json({error:'Invalid JSON request body.'},400);}
   const data=(body as {data?:Record<string,unknown>})?.data;
   if(!data||typeof data!=='object'||!Number.isInteger(Number(data.agent_id))||Number(data.agent_id)<1||typeof data.amount!=='string'||!/^(?:0|[1-9]\d{0,13})(?:\.\d{1,18})?$/.test(data.amount)||typeof data.currency!=='string'||!/^[A-Z_]{1,18}$/.test(data.currency))return json({error:'Invalid agent, amount or currency.'},400);
   if(url.pathname==='/api/payment-agent-withdrawal-code')endpoint='/payment-agents/v1/withdraw/verification_code';
   else {if(typeof data.verification_code!=='string'||!/^[0-9]{6}$/.test(data.verification_code))return json({error:'Enter the 6-digit Deriv verification code.'},400);if(typeof data.request_id!=='string'||!/^[\w-]{1,128}$/.test(data.request_id))return json({error:'A valid unique request ID is required.'},400);endpoint='/payment-agents/v1/withdraw';}
  } else return json({error:'Method not allowed.'},405);
  try {
   const upstream=await fetch(`${DERIV_API}${endpoint}`,{method,headers:{Authorization:authorization,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(body)}:{})});
   return new Response(await upstream.text(),{status:upstream.status,headers:{'content-type':upstream.headers.get('content-type')||'application/json','cache-control':'no-store'}});
  } catch{return json({error:'Deriv services are temporarily unavailable. Please try again.'},502);}
 }
};
