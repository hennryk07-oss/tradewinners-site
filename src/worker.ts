interface AIMessage { role: 'system' | 'user'; content: string }
interface AIResult { response?: string; choices?: Array<{ message?: { content?: string } }> }
interface AIService { run(model: string, input: { messages: AIMessage[]; max_tokens?: number }): Promise<AIResult | string> }
interface Env { ASSETS: { fetch(request: Request): Promise<Response> }; AI?: AIService }
const DERIV_API = 'https://api.derivws.com';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

type Candle={epoch:number;open:number;high:number;low:number;close:number};
type Strategy='RISE_FALL'|'EVEN_ODD';
const ema=(values:number[],period:number)=>{const k=2/(period+1);let value=values[0]??0;for(let i=1;i<values.length;i++)value=values[i]*k+value*(1-k);return value;};
function indicators(candles:Candle[]){
 const closes=candles.map(c=>c.close);
 const macdSeries=closes.map((_,i)=>ema(closes.slice(0,i+1),12)-ema(closes.slice(0,i+1),26));
 const macd=macdSeries[macdSeries.length-1]??0,macd_signal=ema(macdSeries.slice(-9),9);
 let gains=0,losses=0;
 for(let i=Math.max(1,closes.length-14);i<closes.length;i++){const d=closes[i]-closes[i-1];if(d>0)gains+=d;else losses-=d;}
 const avgGain=gains/14,avgLoss=losses/14,rsi=avgLoss===0?(avgGain===0?50:100):100-(100/(1+avgGain/avgLoss));
 const recent=candles.slice(-14),bopValues=recent.map(c=>c.high===c.low?0:(c.close-c.open)/(c.high-c.low));
 const bop=bopValues.reduce((a,b)=>a+b,0)/Math.max(1,bopValues.length);
 return {macd,macd_signal,rsi,bop};
}
async function analyzeDerivMarket(env:Env,input:{symbol:string;granularity:number;strategy:Strategy;parityChoice:'AUTO'|'DIGITEVEN'|'DIGITODD';candles:Candle[];lastDigits:number[]}){
 const evenCount=input.lastDigits.filter(d=>d%2===0).length,oddCount=input.lastDigits.length-evenCount;
 const evenRate=input.lastDigits.length?evenCount/input.lastDigits.length:0,oddRate=input.lastDigits.length?oddCount/input.lastDigits.length:0;
 const metrics=indicators(input.candles);
 if(input.strategy==='EVEN_ODD'){
  const edge=Math.abs(evenRate-oddRate),z=edge*Math.sqrt(input.lastDigits.length);
  let contract_type:'DIGITEVEN'|'DIGITODD'|null=null;
  if(input.lastDigits.length>=60&&edge>=0.04&&z>=1.0){
   if(input.parityChoice==='AUTO')contract_type=evenRate>oddRate?'DIGITEVEN':'DIGITODD';
   else if(input.parityChoice==='DIGITEVEN'&&evenRate>oddRate)contract_type='DIGITEVEN';
   else if(input.parityChoice==='DIGITODD'&&oddRate>evenRate)contract_type='DIGITODD';
  }
  return {direction:'SIDEWAYS' as const,contract_type,confidence:Math.min(0.99,Math.max(0,z/5)),should_trade:!!contract_type,reason:contract_type?'Last-digit sample: even '+(evenRate*100).toFixed(1)+'%, odd '+(oddRate*100).toFixed(1)+'%; '+input.lastDigits.length+' observations, z-score '+z.toFixed(2)+'. Historical frequency is not a guarantee.':'Collecting at least 60 digits; then checking for a 4% parity difference and z-score of at least 1.0.',digit_even_rate:evenRate,digit_odd_rate:oddRate,indicators:metrics};
 }
 if(!env.AI)throw new Error('Sarah AI is not enabled for this deployment.');
 const system='You are Sarah, a cautious technical analyst. Analyze OHLC candles and calculated MACD, MACD signal, RSI(14), and Balance of Power (BOP). Use all indicators. Return ONLY JSON with direction (RISE|FALL|SIDEWAYS), confidence (0 to 1), should_trade (boolean), reason. RISE is bullish; FALL is bearish. Do not confuse candle direction with last-digit parity. Never invent data or guarantee profit. Prefer SIDEWAYS when indicators conflict or evidence is weak.';
 const user=JSON.stringify({symbol:input.symbol,granularity_seconds:input.granularity,candles:input.candles.slice(-80),indicators:metrics,indicator_interpretation:{macd_bullish:metrics.macd>metrics.macd_signal,rsi_bullish_zone:metrics.rsi>=52&&metrics.rsi<=70,rsi_bearish_zone:metrics.rsi>=30&&metrics.rsi<=48,bop_bullish:metrics.bop>0.15,bop_bearish:metrics.bop< -0.15}});
 const result=await env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast',{messages:[{role:'system',content:system},{role:'user',content:user}],max_tokens:900});
 const raw=typeof result==='string'?result:typeof result?.response==='string'?result.response:result?.choices?.[0]?.message?.content;
 if(typeof raw!=='string')throw new Error('Sarah AI returned an empty analysis.');
 const match=raw.match(/\{[\s\S]*\}/);if(!match)throw new Error('Sarah AI returned invalid JSON.');
 const parsed=JSON.parse(match[0]) as {direction?:string;confidence?:number;should_trade?:boolean;reason?:string};
 const direction=['RISE','FALL','SIDEWAYS'].includes(String(parsed.direction))?parsed.direction as 'RISE'|'FALL'|'SIDEWAYS':'SIDEWAYS';
 const confidence=Math.max(0,Math.min(1,Number(parsed.confidence)||0));
 const bull=metrics.macd>metrics.macd_signal&&metrics.rsi>=52&&metrics.rsi<=70&&metrics.bop>0.15;
 const bear=metrics.macd<metrics.macd_signal&&metrics.rsi>=30&&metrics.rsi<=48&&metrics.bop< -0.15;
 const aligned=(direction==='RISE'&&bull||direction==='FALL'&&bear)&&parsed.should_trade===true;
 const contract_type=aligned&&confidence>=0.70?(direction==='RISE'?'CALL':'PUT'):null;
 const should_trade=contract_type!==null;
 const reason=(typeof parsed.reason==='string'?parsed.reason.slice(0,400):'No clear technical signal.')+' MACD '+metrics.macd.toFixed(6)+' / signal '+metrics.macd_signal.toFixed(6)+', RSI '+metrics.rsi.toFixed(1)+', BOP '+metrics.bop.toFixed(3)+'. '+(should_trade?'AI and indicator filters align.':'No trade: confidence or indicator alignment is insufficient.');
 return {direction,contract_type,confidence,should_trade,reason,digit_even_rate:evenRate,digit_odd_rate:oddRate,indicators:metrics};
}

export default {
 async fetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/ai/market-analysis') {
   if(request.method!=='POST')return json({error:'Method not allowed.'},405);
   const contentLength=Number(request.headers.get('content-length')||0);if(contentLength>40000)return json({error:'Market analysis request is too large.'},413);
   let body:Record<string,unknown>;try{body=await request.json() as Record<string,unknown>;}catch{return json({error:'Invalid JSON request.'},400);}
   const symbol=typeof body.symbol==='string'?body.symbol:'',granularity=Number(body.granularity),strategy=body.strategy,parityChoice=body.parityChoice;
   const candles=Array.isArray(body.candles)?body.candles.slice(-100):[],lastDigits=Array.isArray(body.lastDigits)?body.lastDigits.slice(-500).map(Number):[];
   if(!/^[A-Za-z0-9_]{2,30}$/.test(symbol)||![60,300,900,3600].includes(granularity)||!['RISE_FALL','EVEN_ODD'].includes(String(strategy))||!['AUTO','DIGITEVEN','DIGITODD'].includes(String(parityChoice))||candles.length<35||(strategy==='EVEN_ODD'&&lastDigits.length<60)||lastDigits.some(d=>!Number.isInteger(d)||d<0||d>9))return json({error:'Insufficient or invalid candle and digit data.'},400);
   const cleanCandles=candles.map((c:any)=>({epoch:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)}));
   if(cleanCandles.some(c=>Object.values(c).some(v=>!Number.isFinite(v))||c.high<c.low||c.high<Math.max(c.open,c.close)||c.low>Math.min(c.open,c.close)))return json({error:'Invalid candle values.'},400);
   try{const analysis=await analyzeDerivMarket(env,{symbol,granularity,strategy:strategy as Strategy,parityChoice:parityChoice as 'AUTO'|'DIGITEVEN'|'DIGITODD',candles:cleanCandles,lastDigits});return json({ok:true,analysis});}
   catch(error){return json({error:error instanceof Error?error.message:'Sarah AI analysis failed.'},502);}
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
