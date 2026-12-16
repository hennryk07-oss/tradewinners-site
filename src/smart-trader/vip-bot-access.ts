type D1Stmt={bind(...v:unknown[]):D1Stmt;first<T>():Promise<T|null>;run():Promise<unknown>};
type Env={TRADING_DB:{prepare(sql:string):D1Stmt};SMART_TRADER_OWNER_ACCESS_CODE?:string};
const json=(body:unknown,status=200,headers:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const validBot=(v:unknown):v is string=>typeof v==="string"&&["smart-trader","ai-digit-robot"].includes(v);
const legacyCodeBot=(v:string)=>v==="smart-trader";
const digest=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)))).map(x=>x.toString(16).padStart(2,"0")).join("");
const randomHex=(n=32)=>{const a=new Uint8Array(n);crypto.getRandomValues(a);return Array.from(a).map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase()};
const cookie=(r:Request,name:string)=>(r.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="))?.slice(name.length+1)||"";
const owner=(r:Request,e:Env)=>{const a=e.SMART_TRADER_OWNER_ACCESS_CODE||"",b=cookie(r,"diamond_owner_access");let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i%Math.max(1,a.length))||0)^(b.charCodeAt(i%Math.max(1,b.length))||0);return a.length>=32&&d===0};
const sessionCookie=(bot:string)=>"seven7_vip_"+bot.replace(/-/g,"_");
const attemptIdentity=async(r:Request)=>digest((r.headers.get("CF-Connecting-IP")||"unknown")+"|"+(r.headers.get("User-Agent")||"unknown"));
export async function hasSmartTraderPaidAccess(r:Request,e:Env){if(owner(r,e))return true;const customerId=cookie(r,'s7_customer_id');if(!/^[0-9a-f-]{36}$/i.test(customerId))return false;const entitlement=await e.TRADING_DB.prepare("SELECT 1 AS ok FROM seven7_bot_entitlements WHERE customer_id=? AND bot_key='smart-trader' AND revoked_at IS NULL").bind(customerId).first<{ok:number}>();return !!entitlement}
export async function hasVipBotAccess(r:Request,e:Env,bot:string){if(owner(r,e))return true;const customerId=cookie(r,'s7_customer_id');if(/^[0-9a-f-]{36}$/i.test(customerId)){const entitlement=await e.TRADING_DB.prepare('SELECT 1 AS ok FROM seven7_bot_entitlements WHERE customer_id=? AND bot_key=? AND revoked_at IS NULL').bind(customerId,bot).first<{ok:number}>();if(entitlement)return true;}if(bot==='smart-trader')return false;const token=cookie(r,sessionCookie(bot));if(!/^[A-F0-9]{64}$/.test(token))return false;const row=await e.TRADING_DB.prepare("SELECT expires_at FROM vip_bot_sessions WHERE bot_key=? AND token_hash=?").bind(bot,await digest(token)).first<{expires_at:string}>();return !!row&&Date.parse(row.expires_at)>Date.now()}
export async function vipBotAccessApi(r:Request,e:Env,u:URL):Promise<Response|null>{
 if(u.pathname!=="/api/vip-bots/access")return null;
 if(r.headers.get("Origin")&&r.headers.get("Origin")!==u.origin)return json({error:"Invalid request origin."},403);
 const body=r.method==="POST"?await r.json().catch(()=>null) as Record<string,unknown>|null:null;
 const bot=r.method==="GET"?u.searchParams.get("bot"):body?.bot;
 if(!validBot(bot))return json({error:"Select a valid VIP bot."},400);
 if(r.method==="GET"){
  const authorized=await hasVipBotAccess(r,e,bot);
  if(authorized)return json({authorized:true,owner:owner(r,e),locked:false,attemptsUsed:0,attemptsRemaining:3});
  const identity=await attemptIdentity(r);
  const attempts=await e.TRADING_DB.prepare("SELECT failed_attempts,locked FROM vip_bot_attempts WHERE bot_key=? AND identity_hash=?").bind(bot,identity).first<{failed_attempts:number;locked:number}>();
  const used=attempts?.failed_attempts||0;
  return json({authorized:false,owner:false,locked:attempts?.locked===1||used>=3,attemptsUsed:used,attemptsRemaining:Math.max(0,3-used)});
 }
 if(r.method!=="POST")return json({error:"Method not allowed."},405);
 if(r.headers.get("Origin")!==u.origin)return json({error:"Invalid request origin."},403);
 if(!legacyCodeBot(bot))return json({error:"This bot uses individual lifetime checkout, not legacy access codes."},400);
 if(body?.action==="generate"){
  if(!owner(r,e))return json({error:"Administrator access required."},401);
  const code="S7-"+randomHex(16);
  await e.TRADING_DB.prepare("INSERT INTO vip_bot_codes(bot_key,code_hash,created_at) VALUES(?,?,?) ON CONFLICT(bot_key) DO UPDATE SET code_hash=excluded.code_hash,created_at=excluded.created_at").bind(bot,await digest(code),new Date().toISOString()).run();
  await e.TRADING_DB.prepare("DELETE FROM vip_bot_sessions WHERE bot_key=?").bind(bot).run();
  await e.TRADING_DB.prepare("DELETE FROM vip_bot_attempts WHERE bot_key=?").bind(bot).run();
  return json({ok:true,bot,code,message:"Copy this code now. It is shown only once; generating another will replace it."});
 }
 if(body?.action==="redeem"){
  if(typeof body.code!=="string"||body.code.length<20||body.code.length>80)return json({error:"Enter the VIP access code."},400);
  const identity=await attemptIdentity(r);
  const attempt=await e.TRADING_DB.prepare("SELECT failed_attempts,locked FROM vip_bot_attempts WHERE bot_key=? AND identity_hash=?").bind(bot,identity).first<{failed_attempts:number;locked:number}>();
  const used=attempt?.failed_attempts||0;
  if(attempt?.locked===1||used>=3)return json({error:"You have exceeded 3 attempts. Please contact Customer Care for assistance.",locked:true,attemptsUsed:3,attemptsRemaining:0},429);
  const row=await e.TRADING_DB.prepare("SELECT code_hash FROM vip_bot_codes WHERE bot_key=?").bind(bot).first<{code_hash:string}>();
  if(!row||await digest(body.code.trim().toUpperCase())!==row.code_hash){
   const next=used+1;
   await e.TRADING_DB.prepare("INSERT INTO vip_bot_attempts(bot_key,identity_hash,failed_attempts,locked,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(bot_key,identity_hash) DO UPDATE SET failed_attempts=excluded.failed_attempts,locked=excluded.locked,updated_at=excluded.updated_at").bind(bot,identity,next,next>=3?1:0,new Date().toISOString()).run();
   return json({error:next>=3?"You have exceeded 3 attempts. Please contact Customer Care for assistance.":"Incorrect code. The padlock has been broken. Please check the code and try again.",locked:next>=3,brokenLock:true,attemptsUsed:next,attemptsRemaining:Math.max(0,3-next)},next>=3?429:401);
  }
  await e.TRADING_DB.prepare("DELETE FROM vip_bot_attempts WHERE bot_key=? AND identity_hash=?").bind(bot,identity).run();
  const token=randomHex(32),expires=new Date(Date.now()+30*24*60*60*1000).toISOString();
  await e.TRADING_DB.prepare("INSERT INTO vip_bot_sessions(bot_key,token_hash,expires_at) VALUES(?,?,?)").bind(bot,await digest(token),expires).run();
  return json({ok:true,authorized:true},200,{"set-cookie":sessionCookie(bot)+"="+token+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000"});
 }
 return json({error:"Unsupported VIP access action."},400);
}
export async function guardVipWorkspace(r:Request,e:Env,u:URL):Promise<Response|null>{
 let bot:string|null=null;
 if(u.pathname==="/smart-trader"&&u.searchParams.get("bot")!=="hybrid")bot="smart-trader";
 if(u.pathname==="/ai-digit-robot")bot="ai-digit-robot";
 if(!bot||(bot==='smart-trader'?await hasSmartTraderPaidAccess(r,e):await hasVipBotAccess(r,e,bot)))return null;
 return Response.redirect(u.origin+"/?vip="+encodeURIComponent(bot),302);
}
