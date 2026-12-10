import { hasVipBotAccess } from './vip-bot-access';
type D1Statement = { bind(...values: unknown[]): D1Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{results?: T[]}>; run(): Promise<unknown> };
type AccessEnv = { TRADING_DB: { prepare(sql: string): D1Statement }; SMART_TRADER_OWNER_ACCESS_CODE?: string };
const COOKIE = 'diamond_customer_access';
const HOURS_14 = 14 * 60 * 60 * 1000;
const json = (body: unknown, status = 200, headers: Record<string,string> = {}) => new Response(JSON.stringify(body), {status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const cookie = (request: Request) => (request.headers.get('Cookie') || '').split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE+'='))?.slice(COOKIE.length+1) || '';
const digest = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(v=>v.toString(16).padStart(2,'0')).join('');
const randomCode = (bytes=10) => { const data=new Uint8Array(bytes); crypto.getRandomValues(data); return Array.from(data).map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase(); };
const owner = (request: Request, env: AccessEnv) => { const expected=env.SMART_TRADER_OWNER_ACCESS_CODE || ''; const supplied=(request.headers.get('Cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('diamond_owner_access='))?.slice('diamond_owner_access='.length)||''; let diff=expected.length^supplied.length; for(let i=0;i<Math.max(expected.length,supplied.length);i++) diff|=(expected.charCodeAt(i%Math.max(1,expected.length))||0)^(supplied.charCodeAt(i%Math.max(1,supplied.length))||0); return expected.length>=32 && diff===0; };
const sameOrigin = (request: Request, url: URL) => request.headers.get('Origin') === url.origin;
export async function hasSmartTraderCustomerAccess(request: Request, env: AccessEnv): Promise<boolean> {
 const token=cookie(request); if(!/^[a-f0-9]{64}$/i.test(token)) return false;
 const row=await env.TRADING_DB.prepare(`SELECT c.status,c.expires_at,s.expires_at AS session_expires FROM diamond_sessions s JOIN diamond_customers c ON c.id=s.customer_id WHERE s.token_hash=? LIMIT 1`).bind(await digest(token)).first<{status:string;expires_at:string|null;session_expires:string}>();
 const now=Date.now();
 if(!row || row.status!=='active' || !row.expires_at || Date.parse(row.expires_at)<=now || Date.parse(row.session_expires)<=now) return false;
 return true;
}
export async function hasSmartTraderAccess(request: Request, env: AccessEnv, ownerAccess: boolean): Promise<boolean> {
 return ownerAccess || await hasSmartTraderCustomerAccess(request,env) || await hasVipBotAccess(request,env,'smart-trader') || await hasVipBotAccess(request,env,'hybrid-ai');
}
export async function smartTraderCustomerAccessApi(request: Request, env: AccessEnv, url: URL, ownerAccess: boolean): Promise<Response|null> {
 const path=url.pathname;
 if(!path.startsWith('/api/smart-trader/customer-access')) return null;
 if(path==='/api/smart-trader/customer-access/status') {
  if(request.method!=='GET') return json({error:'Method not allowed.'},405);
  const token=cookie(request);
  if(!token) return json({authorized:false});
  const row=await env.TRADING_DB.prepare(`SELECT c.id,c.status,c.expires_at FROM diamond_sessions s JOIN diamond_customers c ON c.id=s.customer_id WHERE s.token_hash=? LIMIT 1`).bind(await digest(token)).first<{id:string;status:string;expires_at:string|null}>();
  if(!row || row.status!=='active' || !row.expires_at) return json({authorized:false});
  const remaining=Math.max(0,Date.parse(row.expires_at)-Date.now());
  if(remaining<=0) return json({authorized:false,expired:true,expires_at:row.expires_at,remaining_ms:0});
  return json({authorized:true,expires_at:row.expires_at,remaining_ms:remaining,warning:remaining<=60*60*1000});
 }
 if(path==='/api/smart-trader/customer-access/redeem') {
  if(request.method!=='POST') return json({error:'Method not allowed.'},405);
  if(!sameOrigin(request,url)) return json({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null) as {code?:unknown}|null;
  if(typeof body?.code!=='string' || !/^[A-F0-9]{20,40}$/.test(body.code.trim().toUpperCase())) return json({error:'Enter a valid customer access code.'},400);
  const invite=await env.TRADING_DB.prepare('SELECT id,customer_id,purpose,expires_at,used_at FROM diamond_invites WHERE code_hash=? LIMIT 1').bind(await digest(body.code.trim().toUpperCase())).first<{id:string;customer_id:string;purpose:string;expires_at:string;used_at:string|null}>();
  if(!invite || invite.used_at || Date.parse(invite.expires_at)<=Date.now()) return json({error:'This access code is invalid, expired, or already used. Contact the admin.'},401);
  const customer=await env.TRADING_DB.prepare('SELECT status,revoked_at FROM diamond_customers WHERE id=?').bind(invite.customer_id).first<{status:string;revoked_at:string|null}>();
  if(!customer || customer.revoked_at || customer.status==='suspended' || customer.status==='revoked') return json({error:'This customer access is not available. Contact the admin.'},403);
  const now=new Date(), expiry=new Date(now.getTime()+HOURS_14).toISOString(), token=randomCode(32), tokenHash=await digest(token);
  // Atomically claim the invitation. The earlier read is only for a friendly
  // response; this conditional UPDATE prevents two simultaneous redemptions
  // from both creating valid customer sessions.
  const claimed=await env.TRADING_DB.prepare(`UPDATE diamond_invites
   SET used_at=?
   WHERE id=? AND used_at IS NULL AND expires_at>?
    AND EXISTS (
     SELECT 1 FROM diamond_customers c
     WHERE c.id=diamond_invites.customer_id
      AND c.revoked_at IS NULL
      AND c.status NOT IN ('suspended','revoked')
    )
   RETURNING id`).bind(now.toISOString(),invite.id,now.toISOString()).first<{id:string}>();
  if(!claimed) return json({error:'This access code is invalid, expired, already used, or unavailable. Contact the admin.'},401);
  await env.TRADING_DB.prepare("UPDATE diamond_customers SET status='active',activated_at=COALESCE(activated_at,?),expires_at=? WHERE id=? AND revoked_at IS NULL AND status NOT IN ('suspended','revoked')").bind(now.toISOString(),expiry,invite.customer_id).run();
  await env.TRADING_DB.prepare('DELETE FROM diamond_sessions WHERE customer_id=?').bind(invite.customer_id).run();
  await env.TRADING_DB.prepare('INSERT INTO diamond_sessions(token_hash,customer_id,expires_at) VALUES(?,?,?)').bind(tokenHash,invite.customer_id,expiry).run();
  return json({ok:true,authorized:true,expires_at:expiry},200,{'set-cookie':COOKIE+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000'});
 }
 if(path==='/api/smart-trader/customer-access/logout') {
  if(request.method!=='POST') return json({error:'Method not allowed.'},405);
  if(!sameOrigin(request,url)) return json({error:'Invalid request origin.'},403);
  const token=cookie(request); if(token) await env.TRADING_DB.prepare('DELETE FROM diamond_sessions WHERE token_hash=?').bind(await digest(token)).run();
  return json({ok:true},200,{'set-cookie':COOKIE+'=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'});
 }
 if(path==='/api/smart-trader/customer-access/admin') {
  if(!ownerAccess) return json({error:'Owner access required.'},401);
  if(request.method==='GET') {
   const rows=await env.TRADING_DB.prepare("SELECT id,CASE WHEN status='active' AND expires_at IS NOT NULL AND expires_at<=? THEN 'expired' ELSE status END AS status,created_at,activated_at,expires_at FROM diamond_customers WHERE revoked_at IS NULL ORDER BY created_at DESC").bind(new Date().toISOString()).all();
   return json({customers:rows.results||[],limit:20});
  }
  if(request.method!=='POST') return json({error:'Method not allowed.'},405);
  if(!sameOrigin(request,url)) return json({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null) as {action?:unknown;customer_id?:unknown}|null;
  if(body?.action==='create') {
   const count=await env.TRADING_DB.prepare("SELECT COUNT(*) AS count FROM diamond_customers WHERE revoked_at IS NULL").first<{count:number}>();
   if(Number(count?.count||0)>=20) return json({error:'All 20 customer places are currently allocated.'},409);
   const id=crypto.randomUUID(), code=randomCode(12), expires=new Date(Date.now()+7*24*60*60*1000).toISOString();
   await env.TRADING_DB.prepare("INSERT INTO diamond_customers(id,status) VALUES(?,'pending')").bind(id).run();
   await env.TRADING_DB.prepare("INSERT INTO diamond_invites(id,code_hash,customer_id,purpose,expires_at) VALUES(?,?,?,'initial',?)").bind(crypto.randomUUID(),await digest(code),id,expires).run();
   return json({ok:true,customer_id:id,code,purpose:'initial',code_expires_at:expires});
  }
  if(body?.action==='renew' && typeof body.customer_id==='string') {
   const customerId=body.customer_id.trim();
   if(!/^[0-9a-f-]{36}$/i.test(customerId)) return json({error:'Enter a valid customer reference.'},400);
   let customer=await env.TRADING_DB.prepare('SELECT id,revoked_at,status FROM diamond_customers WHERE id=?').bind(customerId).first<{id:string;revoked_at:string|null;status:string}>();
   // Checkout/manual-entitlement customers use the shared s7_customer_id
   // reference. Older renewal records live in diamond_customers, so bridge
   // a verified store customer into that access ledger before issuing a code.
   if(!customer) {
    const linked=await env.TRADING_DB.prepare(`SELECT 1 AS ok
     WHERE EXISTS (SELECT 1 FROM seven7_bot_entitlements WHERE customer_id=?)
        OR EXISTS (SELECT 1 FROM seven7_bot_orders WHERE customer_id=?)
     LIMIT 1`).bind(customerId,customerId).first<{ok:number}>();
    if(!linked) return json({error:'Customer reference was not found. Check the reference or issue a new customer access record first.'},404);
    const count=await env.TRADING_DB.prepare("SELECT COUNT(*) AS count FROM diamond_customers WHERE revoked_at IS NULL").first<{count:number}>();
    if(Number(count?.count||0)>=20) return json({error:'All 20 customer places are currently allocated. Revoke an unused customer record before adding this customer.'},409);
    await env.TRADING_DB.prepare("INSERT INTO diamond_customers(id,status) VALUES(?,'pending')").bind(customerId).run();
    customer={id:customerId,revoked_at:null,status:'pending'};
   }
   if(customer.revoked_at || customer.status==='suspended' || customer.status==='revoked') return json({error:'This customer is suspended or revoked and cannot be renewed. Restore the customer record first.'},409);
   const code=randomCode(12), expires=new Date(Date.now()+7*24*60*60*1000).toISOString();
   await env.TRADING_DB.prepare("INSERT INTO diamond_invites(id,code_hash,customer_id,purpose,expires_at) VALUES(?,?,?,'renewal',?)").bind(crypto.randomUUID(),await digest(code),customer.id,expires).run();
   return json({ok:true,customer_id:customer.id,code,purpose:'renewal',code_expires_at:expires});
  }
  if(body?.action==='suspend' && typeof body.customer_id==='string') {
   await env.TRADING_DB.prepare("UPDATE diamond_customers SET status='suspended' WHERE id=? AND revoked_at IS NULL").bind(body.customer_id).run();
   await env.TRADING_DB.prepare('DELETE FROM diamond_sessions WHERE customer_id=?').bind(body.customer_id).run();
   return json({ok:true});
  }
  if(body?.action==='revoke' && typeof body.customer_id==='string') {
   await env.TRADING_DB.prepare("UPDATE diamond_customers SET status='revoked',revoked_at=? WHERE id=?").bind(new Date().toISOString(),body.customer_id).run();
   await env.TRADING_DB.prepare('DELETE FROM diamond_sessions WHERE customer_id=?').bind(body.customer_id).run();
   return json({ok:true});
  }
  return json({error:'Unsupported admin action.'},400);
 }
 return json({error:'Unknown customer access endpoint.'},404);
}
