type GuardianStatus = "online" | "degraded" | "offline" | "not_configured";
type GuardianRow = { component:string; status:GuardianStatus; issue_code:string|null; details_json:string; consecutive_failures:number; last_seen_at:string; updated_at:string };
type GuardianEvent = { component:string; status:GuardianStatus; issue_code:string|null; details_json:string; created_at:string };
type GuardianStatement = { bind(...values:unknown[]):GuardianStatement; first<T=Record<string,unknown>>():Promise<T|null>; all<T=Record<string,unknown>>():Promise<{results?:T[]}>; run():Promise<unknown> };
type GuardianDB = { prepare(sql:string):GuardianStatement };
type GuardianEnv = {
 TRADING_DB:GuardianDB; PYTHON_ENGINE?:{fetch(request:Request):Promise<Response>}; EVEN_ODD_PYTHON?:{fetch(request:Request):Promise<Response>};
 EDGE_RATE_LIMITER?:unknown; BOT_CONTROLLERS?:unknown; CF_VERSION_METADATA?:{id:string;timestamp:string};
 TELEGRAM_BOT_TOKEN?:string; TELEGRAM_WEBHOOK_SECRET?:string; SEVEN7_SESSION_SECRET?:string; SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?:string;
 SEVEN7_EMAIL_WEBHOOK_URL?:string; SEVEN7_EMAIL_WEBHOOK_SECRET?:string; SEVEN7_SECURITY_ALERT_EMAIL?:string;
};
async function bindingHealth(binding:{fetch(request:Request):Promise<Response>}|undefined,service:string):Promise<{status:GuardianStatus;issue:string|null;details:string}>{
 if(!binding)return{status:"not_configured",issue:"SERVICE_BINDING_MISSING",details:service+" binding is unavailable."};
 try{
  const response=await binding.fetch(new Request("https://"+service+".internal/health",{method:"GET",headers:{accept:"application/json"},signal:AbortSignal.timeout(2500)}));
  if(!response.ok)return{status:"offline",issue:"HEALTH_HTTP_ERROR",details:service+" health endpoint returned HTTP "+response.status+"."};
  const raw=await response.text();if(raw.length>8000)return{status:"degraded",issue:"HEALTH_RESPONSE_TOO_LARGE",details:service+" health response exceeded 8 KB."};
  let payload:{status?:unknown};try{payload=JSON.parse(raw) as {status?:unknown};}catch{return{status:"degraded",issue:"HEALTH_RESPONSE_INVALID",details:service+" health response was invalid JSON."};}
  return payload.status==="healthy"?{status:"online",issue:null,details:service+" reported healthy."}:{status:"degraded",issue:"HEALTH_NOT_HEALTHY",details:service+" did not report healthy."};
 }catch{return{status:"offline",issue:"HEALTH_CHECK_FAILED",details:service+" health check timed out or failed."};}
}
async function sendGuardianAlert(env:GuardianEnv,component:string,status:GuardianStatus,issue:string|null):Promise<void>{
 if(!env.SEVEN7_EMAIL_WEBHOOK_URL||!env.SEVEN7_EMAIL_WEBHOOK_SECRET||!env.SEVEN7_SECURITY_ALERT_EMAIL)return;
 try{
  const endpoint=new URL(env.SEVEN7_EMAIL_WEBHOOK_URL);
  if(endpoint.protocol!=="https:")return;
  await fetch(endpoint.toString(),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
   secret:env.SEVEN7_EMAIL_WEBHOOK_SECRET,to:env.SEVEN7_SECURITY_ALERT_EMAIL,
   subject:"SEVEN 7 Security Guardian: "+component+" "+status,
   text:"SEVEN 7 background monitor detected a component status change.\nComponent: "+component+"\nStatus: "+status+"\nIssue: "+(issue||"None")+"\nTime: "+new Date().toISOString()+"\nNo trading controls were changed."
  }),signal:AbortSignal.timeout(4000)});
 }catch{/* Alert delivery is best-effort and never changes trading behaviour. */}
}
export async function runSecurityGuardian(env:GuardianEnv):Promise<void>{
 try{await env.TRADING_DB.prepare("SELECT 1 AS ok").first();}catch{return;}
 const [risk,parity]=await Promise.all([bindingHealth(env.PYTHON_ENGINE,"python-engine"),bindingHealth(env.EVEN_ODD_PYTHON,"even-odd-python")]);
 const checks:Array<{component:string;status:GuardianStatus;issue:string|null;details:string}>=[
  {component:"homepage_guardian",status:env.EDGE_RATE_LIMITER?"online":"not_configured",issue:env.EDGE_RATE_LIMITER?null:"EDGE_RATE_LIMITER_MISSING",details:env.EDGE_RATE_LIMITER?"Edge request guard binding is present. Cloudflare zone settings are configured separately.":"Edge rate limiter binding is missing."},
  {component:"api_guardian",status:env.EDGE_RATE_LIMITER?"online":"not_configured",issue:env.EDGE_RATE_LIMITER?null:"API_RATE_LIMITER_MISSING",details:env.EDGE_RATE_LIMITER?"API origin checks, bounded request sizes and targeted rate limits are active in this Worker version.":"API protection binding is missing."},
  {component:"bot_guardian",status:env.BOT_CONTROLLERS?"online":"not_configured",issue:env.BOT_CONTROLLERS?null:"BOT_CONTROLLER_BINDING_MISSING",details:env.BOT_CONTROLLERS?"Bot controller binding is present; strategies and individual account sessions are not altered.":"Bot controller binding is unavailable."},
  {component:"deriv_guardian",status:env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?"online":"degraded",issue:env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?null:"DERIV_ENCRYPTION_KEY_MISSING",details:env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?"Deriv encryption key is present; cryptographic validity is not tested here.":"Deriv token encryption key is missing."},
  {component:"python_guardian",...risk},
  {component:"even_odd_python_guardian",...parity},
  {component:"database_guardian",status:"online",issue:null,details:"D1 read probe succeeded."},
  {component:"telegram_guardian",status:env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_WEBHOOK_SECRET?"online":"not_configured",issue:env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_WEBHOOK_SECRET?null:"TELEGRAM_SECRET_MISSING",details:env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_WEBHOOK_SECRET?"Telegram bot and webhook secrets are present; message delivery is not independently tested.":"One or more Telegram secrets are missing."},
  {component:"session_guardian",status:env.SEVEN7_SESSION_SECRET&&env.SEVEN7_SESSION_SECRET.length>=32?"online":"degraded",issue:env.SEVEN7_SESSION_SECRET&&env.SEVEN7_SESSION_SECRET.length>=32?null:"SESSION_SECRET_MISSING_OR_WEAK",details:env.SEVEN7_SESSION_SECRET&&env.SEVEN7_SESSION_SECRET.length>=32?"Session signing secret meets minimum length.":"Session signing secret is missing or shorter than 32 characters."},
  {component:"deployment_guardian",status:env.CF_VERSION_METADATA?.id&&env.CF_VERSION_METADATA?.timestamp?"online":"not_configured",issue:env.CF_VERSION_METADATA?.id?null:"DEPLOYMENT_METADATA_MISSING",details:env.CF_VERSION_METADATA?.id?"Cloudflare Worker deployment version metadata is available; GitHub Actions workflow status is not connected.":"Cloudflare deployment metadata binding is missing."},
  {component:"security_alerts",status:env.SEVEN7_EMAIL_WEBHOOK_URL&&env.SEVEN7_EMAIL_WEBHOOK_SECRET&&env.SEVEN7_SECURITY_ALERT_EMAIL?"online":"not_configured",issue:env.SEVEN7_EMAIL_WEBHOOK_URL&&env.SEVEN7_EMAIL_WEBHOOK_SECRET&&env.SEVEN7_SECURITY_ALERT_EMAIL?null:"ALERT_DELIVERY_NOT_CONFIGURED",details:env.SEVEN7_EMAIL_WEBHOOK_URL&&env.SEVEN7_EMAIL_WEBHOOK_SECRET&&env.SEVEN7_SECURITY_ALERT_EMAIL?"Email alert route is configured; delivery is verified only when an alert is sent.":"Add the security alert email and existing email webhook secrets to enable owner alerts."}
 ];
 const checkedAt=new Date().toISOString();
 for(const check of checks){
  const previous=await env.TRADING_DB.prepare("SELECT status,issue_code,consecutive_failures FROM security_guardian_status WHERE component=?").bind(check.component).first<{status:GuardianStatus;issue_code:string|null;consecutive_failures:number}>();
  const failures=check.status==="online"?0:Math.min(100000,(Number(previous?.consecutive_failures)||0)+1);
  await env.TRADING_DB.prepare(`INSERT INTO security_guardian_status(component,status,issue_code,details_json,consecutive_failures,last_seen_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(component) DO UPDATE SET status=excluded.status,issue_code=excluded.issue_code,details_json=excluded.details_json,consecutive_failures=excluded.consecutive_failures,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at`).bind(check.component,check.status,check.issue,JSON.stringify({summary:check.details}),failures,checkedAt,checkedAt).run();
  if(!previous||previous.status!==check.status||previous.issue_code!==check.issue){
   await env.TRADING_DB.prepare("INSERT INTO security_guardian_events(id,component,status,issue_code,details_json,created_at) VALUES(?,?,?,?,?,?)").bind(crypto.randomUUID(),check.component,check.status,check.issue,JSON.stringify({summary:check.details}),checkedAt).run();
   if(previous)await sendGuardianAlert(env,check.component,check.status,check.issue);
  }
 }
}
export async function securityGuardianApi(request:Request,env:GuardianEnv,url:URL,ownerAuthorized:boolean):Promise<Response|null>{
 if(url.pathname!=="/api/security/guardian")return null;
 const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
 if(request.method!=="GET")return json({error:"Method not allowed."},405);
 if(!ownerAuthorized)return json({error:"Owner access required."},401);
 try{
  const result=await env.TRADING_DB.prepare("SELECT component,status,issue_code,details_json,consecutive_failures,last_seen_at,updated_at FROM security_guardian_status ORDER BY component").all<GuardianRow>();
  const events=await env.TRADING_DB.prepare("SELECT component,status,issue_code,details_json,created_at FROM security_guardian_events ORDER BY created_at DESC LIMIT 50").all<GuardianEvent>();
  const rows=result.results||[];
  const status=rows.some(r=>r.status==="offline")?"offline":rows.some(r=>r.status==="degraded"||r.status==="not_configured")?"degraded":rows.length?"operational":"initializing";
  return json({service:"SEVEN 7 Security Guardian",status,mode:"read_only_monitoring",execution_authority:"none",trading_controls_changed:false,components:rows.map(r=>({component:r.component,status:r.status,issue_code:r.issue_code,details:JSON.parse(r.details_json||"{}"),consecutive_failures:r.consecutive_failures,last_seen_at:r.last_seen_at,updated_at:r.updated_at})),recent_events:(events.results||[]).map(e=>({component:e.component,status:e.status,issue_code:e.issue_code,details:JSON.parse(e.details_json||"{}"),created_at:e.created_at}))});
 }catch{return json({error:"Security Guardian records are not available yet. The scheduled first check may still be pending."},503);}
}
