type D1Statement={bind(...v:unknown[]):D1Statement;first<T>():Promise<T|null>;run():Promise<unknown>;all<T>():Promise<{results?:T[]}>};
import { getSeven7MemberId } from '../seven7/member-api';
type Env={TRADING_DB:{prepare(sql:string):D1Statement};SEVEN7_SESSION_SECRET?:string;SMART_TRADER_OWNER_ACCESS_CODE?:string;DARAJA_ENV?:string;DARAJA_CONSUMER_KEY?:string;DARAJA_CONSUMER_SECRET?:string;DARAJA_SHORTCODE?:string;DARAJA_PASSKEY?:string;DARAJA_TRANSACTION_TYPE?:string};
const PRICES:Record<string,number>={'smart-trader':30,'ai-digit-robot':30};
const json=(body:unknown,status=200,headers:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const cookie=(r:Request,name:string)=>(r.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||'';
const owner=(r:Request,e:Env)=>{const a=e.SMART_TRADER_OWNER_ACCESS_CODE||'',b=cookie(r,'diamond_owner_access');let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i%Math.max(1,a.length))||0)^(b.charCodeAt(i%Math.max(1,b.length))||0);return a.length>=32&&d===0};
const customer=(r:Request)=>{const v=cookie(r,'s7_customer_id');return /^[0-9a-f-]{36}$/i.test(v)?v:null};
const newId=()=>crypto.randomUUID();
const timestamp=()=>{const d=new Date();return d.getUTCFullYear()+String(d.getUTCMonth()+1).padStart(2,'0')+String(d.getUTCDate()).padStart(2,'0')+String(d.getUTCHours()).padStart(2,'0')+String(d.getUTCMinutes()).padStart(2,'0')+String(d.getUTCSeconds()).padStart(2,'0')};
const b64=(s:string)=>btoa(s);
async function darajaToken(e:Env){const base=e.DARAJA_ENV==='production'?'https://api.safaricom.co.ke':'https://sandbox.safaricom.co.ke';const auth=b64((e.DARAJA_CONSUMER_KEY||'')+':'+(e.DARAJA_CONSUMER_SECRET||''));const r=await fetch(base+'/oauth/v1/generate?grant_type=client_credentials',{headers:{Authorization:'Basic '+auth,Accept:'application/json'}});if(!r.ok)throw new Error('Daraja authentication failed');const d=await r.json() as {access_token?:string};if(!d.access_token)throw new Error('Daraja did not return an access token');return {base,token:d.access_token};}
function darajaConfigured(e:Env){return !!(e.DARAJA_CONSUMER_KEY&&e.DARAJA_CONSUMER_SECRET&&e.DARAJA_SHORTCODE&&e.DARAJA_PASSKEY);}
async function verifyStk(e:Env,checkoutId:string){const {base,token}=await darajaToken(e);const ts=timestamp(),short=e.DARAJA_SHORTCODE!,password=b64(short+e.DARAJA_PASSKEY!+ts);const r=await fetch(base+'/mpesa/stkpushquery/v1/query',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({BusinessShortCode:short,Password:password,Timestamp:ts,CheckoutRequestID:checkoutId})});if(!r.ok)throw new Error('Daraja STK status query failed');return await r.json() as Record<string,unknown>;}
async function reconcilePendingOrder(e:Env,checkout:string,callback?:Record<string,unknown>,force=false){
 const order=await e.TRADING_DB.prepare('SELECT order_id,status,amount_kes,bot_key,customer_id,last_query_at FROM seven7_bot_orders WHERE checkout_request_id=?').bind(checkout).first<{order_id:string;status:string;amount_kes:number;bot_key:string;customer_id:string;last_query_at:string|null}>();
 if(!order||order.status!=='pending')return;
 if(!force&&order.last_query_at&&Date.now()-Date.parse(order.last_query_at)<15000)return;
 await e.TRADING_DB.prepare('UPDATE seven7_bot_orders SET last_query_at=? WHERE order_id=? AND status=\'pending\'').bind(new Date().toISOString(),order.order_id).run();
 // A callback only wakes reconciliation. Daraja's STK Push Query response is authoritative.
 const query=await verifyStk(e,checkout);
 const code=String(query.ResultCode??'');
 if(code==='0'){
  const rawItems=callback?.CallbackMetadata&&typeof callback.CallbackMetadata==='object'?(callback.CallbackMetadata as Record<string,unknown>).Item:[];const metadata=Array.isArray(rawItems)?rawItems as Array<{Name?:string;Value?:unknown}>:[];
  const get=(name:string)=>metadata.find(x=>x.Name===name)?.Value;
  const callbackAmount=get('Amount');
  if(callbackAmount!==undefined&&Number(callbackAmount)!==order.amount_kes)return;
  const receipt=get('MpesaReceiptNumber');
  const now=new Date().toISOString();
  await e.TRADING_DB.prepare("UPDATE seven7_bot_orders SET status='paid',mpesa_receipt=?,result_code=?,result_description=?,updated_at=? WHERE order_id=? AND status='pending'").bind(receipt?String(receipt):null,code,String(query.ResultDesc||''),now,order.order_id).run();
  await e.TRADING_DB.prepare("INSERT INTO seven7_bot_entitlements(customer_id,bot_key,source_order_id,granted_by,granted_at) VALUES(?,?,?,'payment',?) ON CONFLICT(customer_id,bot_key) DO UPDATE SET source_order_id=excluded.source_order_id,granted_by='payment',granted_at=excluded.granted_at,revoked_at=NULL").bind(order.customer_id,order.bot_key,order.order_id,now).run();
 }else if(['1','1032','1037'].includes(code)){
  // Only definitive customer/payment failures close an order. Daraja's 4999
  // means the STK request is still processing and must remain pending.
  await e.TRADING_DB.prepare("UPDATE seven7_bot_orders SET status='failed',result_code=?,result_description=?,updated_at=? WHERE order_id=? AND status='pending'").bind(code,String(query.ResultDesc||''),new Date().toISOString(),order.order_id).run();
 }
}
async function updateOrderFromCallback(e:Env,body:Record<string,unknown>){
 const callback=body?.Body&&typeof body.Body==='object'?(body.Body as Record<string,unknown>).stkCallback as Record<string,unknown>|undefined:undefined;
 const checkout=callback?.CheckoutRequestID;if(typeof checkout!=='string'||checkout.length>128)return;
 await reconcilePendingOrder(e,checkout,callback,true);
}
export async function darajaLifetimeApi(r:Request,e:Env,u:URL):Promise<Response|null>{
 if(!u.pathname.startsWith('/api/bot-store/')&&!['/api/daraja/callback'].includes(u.pathname))return null;
 if(u.pathname==='/api/daraja/callback'){
  if(r.method!=='POST')return json({error:'Method not allowed'},405);
  try{const body=await r.json() as Record<string,unknown>;await updateOrderFromCallback(e,body);}catch{/* Daraja callback must not expose internal errors; order stays pending for reconciliation. */}
  return json({ResultCode:0,ResultDesc:'Accepted'});
 }
 const origin=r.headers.get('Origin');if((origin&&origin!==u.origin)||(r.method!=='GET'&&origin!==u.origin))return json({error:'Invalid request origin.'},403);
 if(u.pathname==='/api/bot-store/catalog'&&r.method==='GET'){
  const member=await getSeven7MemberId(r,e);if(!member)return json({error:'Sign in to your SEVEN 7 account before viewing purchases.'},401);
  const customerId=member.id;const settings=await e.TRADING_DB.prepare('SELECT kes_per_usd FROM seven7_payment_settings WHERE id=1').first<{kes_per_usd:number}>();
  const entitlements=await e.TRADING_DB.prepare('SELECT bot_key FROM seven7_bot_entitlements WHERE customer_id=? AND revoked_at IS NULL').bind(customerId).all<{bot_key:string}>();
  return json({prices:PRICES,customer_id:customerId,kes_per_usd:settings?.kes_per_usd??null,entitlements:(entitlements.results||[]).map(x=>x.bot_key),customer_ready:true,daraja_configured:darajaConfigured(e)});
 }
 if(u.pathname==='/api/bot-store/settings'&&r.method==='POST'){
  if(!owner(r,e))return json({error:'Administrator access required.'},401);
  const b=await r.json().catch(()=>null) as {kes_per_usd?:number}|null;const rate=Number(b?.kes_per_usd);
  if(!Number.isFinite(rate)||rate<1||rate>1000)return json({error:'Enter a valid KSh per USD exchange rate.'},400);
  await e.TRADING_DB.prepare('INSERT INTO seven7_payment_settings(id,kes_per_usd,updated_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET kes_per_usd=excluded.kes_per_usd,updated_at=excluded.updated_at').bind(rate,new Date().toISOString()).run();
  return json({ok:true,kes_per_usd:rate});
 }
 if(u.pathname==='/api/bot-store/admin-entitlement'&&r.method==='POST'){
  if(!owner(r,e))return json({error:'Administrator access required.'},401);
  const b=await r.json().catch(()=>null) as {customer_id?:string;bot?:string;action?:string}|null;
  if(!b||! /^[0-9a-f-]{36}$/i.test(b.customer_id||'')||!Object.prototype.hasOwnProperty.call(PRICES,b.bot||'')||!['grant','revoke'].includes(b.action||''))return json({error:'Valid customer, bot and grant/revoke action are required.'},400);
  if(b.action==='grant')await e.TRADING_DB.prepare("INSERT INTO seven7_bot_entitlements(customer_id,bot_key,granted_by,granted_at) VALUES(?,?,'admin',?) ON CONFLICT(customer_id,bot_key) DO UPDATE SET granted_by='admin',granted_at=excluded.granted_at,revoked_at=NULL").bind(b.customer_id,b.bot,new Date().toISOString()).run();
  else await e.TRADING_DB.prepare('UPDATE seven7_bot_entitlements SET revoked_at=? WHERE customer_id=? AND bot_key=?').bind(new Date().toISOString(),b.customer_id,b.bot).run();
  return json({ok:true});
 }
 if(u.pathname==='/api/bot-store/checkout'&&r.method==='POST'){
  const b=await r.json().catch(()=>null) as {bot?:string;phone?:string}|null;const bot=b?.bot||'',phone=(b?.phone||'').replace(/[\s+()-]/g,'');
  if(!Object.prototype.hasOwnProperty.call(PRICES,bot)||!/^254[17][0-9]{8}$/.test(phone))return json({error:'Select a paid bot and enter a valid Kenyan M-Pesa number (2547… or 2541…).'},400);
  if(owner(r,e))return json({authorized:true,bot});
  const member=await getSeven7MemberId(r,e);if(!member)return json({error:'Sign in to your SEVEN 7 account before checkout.'},401);const customerId=member.id;
  if(!darajaConfigured(e))return json({error:'M-Pesa checkout is not configured yet. Please contact Customer Care.'},503);
  const entitlement=await e.TRADING_DB.prepare('SELECT 1 AS ok FROM seven7_bot_entitlements WHERE customer_id=? AND bot_key=? AND revoked_at IS NULL').bind(customerId,bot).first<{ok:number}>();
  if(entitlement)return json({authorized:true,bot});
  const cfg=await e.TRADING_DB.prepare('SELECT kes_per_usd FROM seven7_payment_settings WHERE id=1').first<{kes_per_usd:number}>();
  if(!cfg||!Number.isFinite(cfg.kes_per_usd)||cfg.kes_per_usd<=0)return json({error:'Checkout exchange rate is not configured. Please try again later.'},503);
  const usd=PRICES[bot],kes=Math.ceil(usd*cfg.kes_per_usd),orderId=newId(),now=new Date().toISOString();
  await e.TRADING_DB.prepare("INSERT INTO seven7_bot_orders(order_id,customer_id,bot_key,amount_usd,fx_rate,amount_kes,phone_number,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'created',?,?)").bind(orderId,customerId,bot,usd,cfg.kes_per_usd,kes,phone,now,now).run();
  try{
   const {base,token}=await darajaToken(e),ts=timestamp(),short=e.DARAJA_SHORTCODE!,password=b64(short+e.DARAJA_PASSKEY!+ts);
   const response=await fetch(base+'/mpesa/stkpush/v1/processrequest',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({BusinessShortCode:short,Password:password,Timestamp:ts,TransactionType:e.DARAJA_TRANSACTION_TYPE||'CustomerPayBillOnline',Amount:kes,PartyA:phone,PartyB:short,PhoneNumber:phone,CallBackURL:u.origin+'/api/daraja/callback',AccountReference:('SEVEN7-'+bot).slice(0,12),TransactionDesc:'SEVEN 7'})});
   const data=await response.json() as Record<string,unknown>;
   if(!response.ok||String(data.ResponseCode??'')!=='0'||typeof data.CheckoutRequestID!=='string')throw new Error(String(data.errorMessage||data.ResponseDescription||'Safaricom did not accept the STK request.'));
   await e.TRADING_DB.prepare("UPDATE seven7_bot_orders SET status='pending',merchant_request_id=?,checkout_request_id=?,updated_at=? WHERE order_id=?").bind(String(data.MerchantRequestID||''),data.CheckoutRequestID,new Date().toISOString(),orderId).run();
   return json({ok:true,order_id:orderId,bot,amount_usd:usd,amount_kes:kes,fx_rate:cfg.kes_per_usd,status:'pending',customer_message:data.CustomerMessage||'Check your phone and enter your M-Pesa PIN to complete payment.'});
  }catch(err){await e.TRADING_DB.prepare("UPDATE seven7_bot_orders SET status='failed',result_description=?,updated_at=? WHERE order_id=?").bind(err instanceof Error?err.message:'STK initiation failed',new Date().toISOString(),orderId).run();return json({error:'Could not start the M-Pesa prompt. Please check the number and try again.'},502);}
 }
 if(u.pathname==='/api/bot-store/order'&&r.method==='GET'){
  const member=await getSeven7MemberId(r,e),id=u.searchParams.get('id');if(!member||!id)return json({error:'Order not found.'},404);const customerId=member.id;
  let row=await e.TRADING_DB.prepare('SELECT order_id,bot_key,amount_usd,amount_kes,status,mpesa_receipt,checkout_request_id,created_at FROM seven7_bot_orders WHERE order_id=? AND customer_id=?').bind(id,customerId).first<Record<string,unknown>>();
  if(!row)return json({error:'Order not found.'},404);
  if(row.status==='pending'&&typeof row.checkout_request_id==='string'){try{await reconcilePendingOrder(e,row.checkout_request_id);}catch{/* keep pending; customer can retry status check */}row=await e.TRADING_DB.prepare('SELECT order_id,bot_key,amount_usd,amount_kes,status,mpesa_receipt,created_at FROM seven7_bot_orders WHERE order_id=? AND customer_id=?').bind(id,customerId).first<Record<string,unknown>>();}
  return row?json(row):json({error:'Order not found.'},404);
 }
 return json({error:'Method not allowed.'},405);
}
