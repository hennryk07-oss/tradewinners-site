interface AIMessage { role: 'system' | 'user'; content: string }
interface AIResult { response?: string; choices?: Array<{ message?: { content?: string } }> }
interface AIService { run(model: string, input: { messages: AIMessage[]; max_tokens?: number }): Promise<AIResult | string> }
interface Env { ASSETS: { fetch(request: Request): Promise<Response> }; AI?: AIService }
const DERIV_API = 'https://api.derivws.com';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function analyzeDerivMarket(env: Env, input: { symbol: string; granularity: number; contractPreference: 'AUTO'|'DIGITEVEN'|'DIGITODD'; candles: Array<{epoch:number;open:number;high:number;low:number;close:number}>; lastDigits: number[] }) {
 if (!env.AI) throw new Error('Sarah AI is not enabled for this deployment.');
 const evenCount=input.lastDigits.filter(d=>d%2===0).length;
 const oddCount=input.lastDigits.length-evenCount;
 const evenRate=evenCount/input.lastDigits.length;
 const oddRate=oddCount/input.lastDigits.length;
 const system='You are Sarah, a cautious Deriv market analyst. Analyze the supplied OHLC candles for RISE, FALL, or SIDEWAYS direction. Explain uncertainty plainly. Do not claim that candle direction predicts the last digit. Even/Odd contracts are settled by the final price digit; assess them only from the separately supplied digit-frequency sample. Return ONLY valid JSON with keys direction (RISE|FALL|SIDEWAYS), confidence (0 to 1), should_trade (boolean), reason (short string). Do not invent data or guarantee profit. Prefer SIDEWAYS and should_trade=false when evidence is weak.';
 const user=JSON.stringify({symbol:input.symbol,granularity_seconds:input.granularity,candles:input.candles,last_digit_sample_size:input.lastDigits.length,even_rate:evenRate,odd_rate:oddRate,contract_preference:input.contractPreference});
 const result=await env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast',{messages:[{role:'system',content:system},{role:'user',content:user}],max_tokens:900});
 const raw=typeof result==='string'?result:typeof result?.response==='string'?result.response:result?.choices?.[0]?.message?.content;
 if(typeof raw!=='string')throw new Error('Sarah AI returned an empty analysis.');
 const match=raw.match(/\{[\s\S]*\}/);
 if(!match)throw new Error('Sarah AI returned an invalid analysis format.');
 const parsed=JSON.parse(match[0]) as {direction?:string;confidence?:number;should_trade?:boolean;reason?:string};
 const direction=['RISE','FALL','SIDEWAYS'].includes(String(parsed.direction))?parsed.direction as 'RISE'|'FALL'|'SIDEWAYS':'SIDEWAYS';
 const confidence=Math.max(0,Math.min(1,Number(parsed.confidence)||0));
 const parityEdge=Math.abs(evenRate-oddRate);
 const parityZScore=parityEdge*Math.sqrt(input.lastDigits.length);
 let contract_type: 'DIGITEVEN'|'DIGITODD'|null=null;
 if(input.lastDigits.length>=200 && parityEdge>=0.05 && parityZScore>=3){
  if(input.contractPreference==='DIGITEVEN' && evenRate>oddRate)contract_type='DIGITEVEN';
  else if(input.contractPreference==='DIGITODD' && oddRate>evenRate)contract_type='DIGITODD';
  else if(input.contractPreference==='AUTO')contract_type=evenRate>oddRate?'DIGITEVEN':'DIGITODD';
 }
 const should_trade=Boolean(parsed.should_trade)&&confidence>=0.70&&contract_type!==null&&input.lastDigits.length>=200;
 return {direction,contract_type,confidence,should_trade,reason:typeof parsed.reason==='string'?parsed.reason.slice(0,600):'Insufficient evidence for a reliable entry.',digit_even_rate:evenRate,digit_odd_rate:oddRate,parity_z_score:parityZScore};
}

export default {
 async fetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/ai/market-analysis') {
   if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
   const contentLength=Number(request.headers.get('content-length')||0);
   if(contentLength>24000)return json({error:'Market analysis request is too large.'},413);
   let body:Record<string,unknown>;
   try{body=await request.json() as Record<string,unknown>;}catch{return json({error:'Invalid JSON request.'},400);}
   const symbol=typeof body.symbol==='string'?body.symbol:'';
   const granularity=Number(body.granularity);
   const contractPreference=body.contractPreference;
   const candles=Array.isArray(body.candles)?body.candles.slice(-50):[];
   const lastDigits=Array.isArray(body.lastDigits)?body.lastDigits.slice(-500).map(Number):[];
   if(!/^[A-Za-z0-9_]{2,30}$/.test(symbol)||![60,300,900,3600].includes(granularity)||!['AUTO','DIGITEVEN','DIGITODD'].includes(String(contractPreference))||candles.length<12||lastDigits.length<100||lastDigits.some(d=>!Number.isInteger(d)||d<0||d>9))return json({error:'Insufficient or invalid candle and last-digit data.'},400);
   const cleanCandles=candles.map((c:any)=>({epoch:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)}));
   if(cleanCandles.some(c=>Object.values(c).some(v=>!Number.isFinite(v))))return json({error:'Invalid candle values.'},400);
   try{
    const analysis=await analyzeDerivMarket(env,{symbol,granularity,contractPreference:contractPreference as 'AUTO'|'DIGITEVEN'|'DIGITODD',candles:cleanCandles,lastDigits});
    return json({ok:true,analysis});
   }catch(error){return json({error:error instanceof Error?error.message:'Sarah AI analysis failed.'},502);}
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
