import { edgeRateLimitCheck } from './edge-middleware';

type GuardianStatus = "online" | "degraded" | "offline" | "not_configured";
type GuardianRow = { component:string; status:GuardianStatus; issue_code:string|null; details_json:string; consecutive_failures:number; last_seen_at:string; updated_at:string };
type GuardianEvent = { component:string; status:GuardianStatus; issue_code:string|null; details_json:string; created_at:string };
type GuardianStatement = { bind(...values:unknown[]):GuardianStatement; first<T=Record<string,unknown>>():Promise<T|null>; all<T=Record<string,unknown>>():Promise<{results?:T[]}>; run():Promise<unknown> };
type GuardianDB = { prepare(sql:string):GuardianStatement };
type ServiceBinding = { fetch(request:Request):Promise<Response> };
type DurableNamespace = { idFromName(name:string):unknown; get(id:unknown):ServiceBinding };
type GuardianEnv = {
 TRADING_DB:GuardianDB;
 ASSETS?:ServiceBinding;
 PYTHON_ENGINE?:ServiceBinding;
 EVEN_ODD_PYTHON?:ServiceBinding;
 BOT_CONTROLLERS?:DurableNamespace;
 CF_VERSION_METADATA?:{id:string;timestamp:string};
 TELEGRAM_BOT_TOKEN?:string;
 TELEGRAM_WEBHOOK_SECRET?:string;
 SEVEN7_SESSION_SECRET?:string;
 SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?:string;
 SEVEN7_EMAIL_WEBHOOK_URL?:string;
 SEVEN7_EMAIL_WEBHOOK_SECRET?:string;
 SEVEN7_SECURITY_ALERT_EMAIL?:string;
 PYTHON_RISK_ENGINE_URL?:string;
};
type Probe = {status:GuardianStatus;issue:string|null;details:string};
const online = (details:string):Probe => ({status:"online",issue:null,details});
const unavailable = (details:string,issue="SERVICE_UNAVAILABLE"):Probe => ({status:"offline",issue,details});
const notConfigured = (details:string,issue="SERVICE_NOT_CONFIGURED"):Probe => ({status:"not_configured",issue,details});

export async function checkBindingHealth(binding:ServiceBinding|undefined,service:string):Promise<Probe>{
 if(!binding)return notConfigured(service+" service binding is unavailable.","SERVICE_BINDING_MISSING");
 try{
  const response=await binding.fetch(new Request("https://"+service+".internal/health",{method:"GET",headers:{accept:"application/json"},signal:AbortSignal.timeout(2500)}));
  if(!response.ok)return unavailable(service+" health endpoint returned HTTP "+response.status+".","HEALTH_HTTP_ERROR");
  const raw=await response.text();
  if(raw.length>8000)return {status:"degraded",issue:"HEALTH_RESPONSE_TOO_LARGE",details:service+" health response exceeded 8 KB."};
  let payload:{status?:unknown};
  try{payload=JSON.parse(raw) as {status?:unknown};}catch{return {status:"degraded",issue:"HEALTH_RESPONSE_INVALID",details:service+" health response was invalid JSON."};}
  return payload.status==="healthy"?online(service+" reported healthy."): {status:"degraded",issue:"HEALTH_NOT_HEALTHY",details:service+" did not report healthy."};
 }catch{return unavailable(service+" health check timed out or failed.","HEALTH_CHECK_FAILED");}
}

export async function checkHomepageHealth(assets:ServiceBinding|undefined):Promise<Probe>{
 if(!assets)return notConfigured("Static asset binding is unavailable.","ASSETS_BINDING_MISSING");
 try{
  const response=await assets.fetch(new Request("https://seven7platform.site/",{method:"GET",headers:{accept:"text/html"},signal:AbortSignal.timeout(2500)}));
  if(!response.ok)return unavailable("Homepage asset service returned HTTP "+response.status+".","HOMEPAGE_HTTP_ERROR");
  const contentType=response.headers.get("content-type")||"";
  if(!contentType.includes("text/html"))return {status:"degraded",issue:"HOMEPAGE_CONTENT_TYPE_INVALID",details:"Homepage asset service responded without an HTML content type."};
  return online("Cloudflare static asset binding served the homepage successfully.");
 }catch{return unavailable("Homepage asset health check timed out or failed.","HOMEPAGE_CHECK_FAILED");}
}

export async function checkApiGuardHealth(env:GuardianEnv):Promise<Probe>{
 try{
  const url=new URL("https://seven7platform.site/api/security/guardian");
  const response=await edgeRateLimitCheck(new Request(url,{method:"POST",headers:{Origin:"https://guardian-probe.invalid"}}),env,url);
  return response?.status===403?online("API mutation origin guard rejected a synthetic cross-origin request as expected."):
   {status:"degraded",issue:"API_ORIGIN_GUARD_NOT_ENFORCED",details:"API origin guard did not reject the synthetic cross-origin mutation."};
 }catch{return unavailable("API origin guard self-check failed.","API_GUARD_CHECK_FAILED");}
}

export async function checkBotControllerHealth(namespace:DurableNamespace|undefined):Promise<Probe>{
 if(!namespace)return notConfigured("Bot controller Durable Object binding is unavailable.","BOT_CONTROLLER_BINDING_MISSING");
 try{
  const id=namespace.idFromName("seven7-guardian-probe");
  const response=await namespace.get(id).fetch(new Request("https://bot-controller/status",{method:"GET"}));
  if(!response.ok)return unavailable("Bot controller probe returned HTTP "+response.status+".","BOT_CONTROLLER_HTTP_ERROR");
  await response.text();
  return online("Bot controller Durable Object responded to its read-only status probe. Individual user bot sessions are not enumerated by this probe.");
 }catch{return unavailable("Bot controller Durable Object did not respond to its status probe.","BOT_CONTROLLER_PROBE_FAILED");}
}

export async function checkTelegramBotHealth(token:string|undefined,webhookSecret:string|undefined):Promise<Probe>{
 if(!token||!webhookSecret)return notConfigured("Telegram bot token or webhook secret is missing.","TELEGRAM_SECRET_MISSING");
 if(token.length>256||!/^\d{5,15}:[A-Za-z0-9_-]{20,}$/.test(token))return {status:"degraded",issue:"TELEGRAM_TOKEN_FORMAT_INVALID",details:"Telegram bot token is present but does not match the expected format."};
 try{
  const response=await fetch("https://api.telegram.org/bot"+token+"/getMe",{method:"GET",headers:{accept:"application/json"},signal:AbortSignal.timeout(3000)});
  const raw=await response.text();
  if(raw.length>4000)return {status:"degraded",issue:"TELEGRAM_HEALTH_RESPONSE_TOO_LARGE",details:"Telegram getMe response exceeded the allowed size."};
  let payload:{ok?:boolean;result?:{username?:string}};
  try{payload=JSON.parse(raw) as {ok?:boolean;result?:{username?:string}};}catch{return {status:"degraded",issue:"TELEGRAM_HEALTH_RESPONSE_INVALID",details:"Telegram returned an invalid health response."};}
  if(!response.ok||payload.ok!==true)return unavailable("Telegram Bot API rejected the configured bot credentials.","TELEGRAM_BOT_API_REJECTED");
  return online("Telegram Bot API authenticated the bot"+(payload.result?.username?" @"+payload.result.username:"")+". Webhook delivery and user messaging are not verified by getMe.");
 }catch{return unavailable("Telegram Bot API health check timed out or failed.","TELEGRAM_BOT_API_UNREACHABLE");}
}

export async function checkDerivApiHealth():Promise<Probe>{
 try{
  const response=await fetch("https://api.derivws.com/trading/v1/options/accounts",{method:"GET",headers:{accept:"application/json"},signal:AbortSignal.timeout(3000)});
  if(response.status===401||response.status===403||response.ok)return online("Deriv API endpoint is reachable; account authorization is intentionally not tested without a user's token.");
  if(response.status>=500)return unavailable("Deriv API returned HTTP "+response.status+".","DERIV_API_SERVER_ERROR");
  return {status:"degraded",issue:"DERIV_API_UNEXPECTED_RESPONSE",details:"Deriv API endpoint returned HTTP "+response.status+" during the unauthenticated connectivity probe."};
 }catch{return unavailable("Deriv API connectivity probe timed out or failed.","DERIV_API_UNREACHABLE");}
}

export async function checkBotSessionHealth(db:GuardianDB):Promise<Probe>{
 try{
  const row=await db.prepare("SELECT COUNT(*) AS running, SUM(CASE WHEN last_seen_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-90 seconds') THEN 1 ELSE 0 END) AS fresh FROM seven7_bot_presence WHERE is_running=1").first<{running:number;fresh:number|null}>();
  const running=Number(row?.running||0),fresh=Number(row?.fresh||0),stale=Math.max(0,running-fresh);
  if(stale>0)return {status:"degraded",issue:"BOT_HEARTBEAT_STALE",details:stale+" bot presence record(s) are marked running but have not sent a heartbeat in the last 90 seconds. No account or strategy data is exposed."};
  if(running===0)return notConfigured("No user bot sessions are currently reporting as running; individual bot execution is not verified.","NO_ACTIVE_BOT_SESSIONS");
  return online(running+" active bot presence heartbeat(s) are fresh.");
 }catch{return {status:"degraded",issue:"BOT_PRESENCE_CHECK_FAILED",details:"Bot presence heartbeat records could not be checked in D1."};}
}


export async function checkExternalPythonRiskEngineHealth(baseUrl:string|undefined):Promise<Probe>{
 if(!baseUrl)return notConfigured("External Python risk-engine URL is not configured; the separately hosted BUY engine is not verified.","PYTHON_RISK_ENGINE_URL_MISSING");
 let endpoint:URL;
 try{endpoint=new URL(baseUrl);}catch{return {status:"degraded",issue:"PYTHON_RISK_ENGINE_URL_INVALID",details:"External Python risk-engine URL is invalid."};}
 if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password)return {status:"degraded",issue:"PYTHON_RISK_ENGINE_URL_UNSAFE",details:"External Python risk-engine URL must use HTTPS and must not embed credentials."};
 endpoint.pathname=endpoint.pathname.replace(/\/$/,"")+"/health";
 endpoint.search="";
 endpoint.hash="";
 try{
  const response=await fetch(endpoint.toString(),{method:"GET",headers:{accept:"application/json"},signal:AbortSignal.timeout(3500)});
  const raw=await response.text();
  if(raw.length>4000)return {status:"degraded",issue:"PYTHON_RISK_HEALTH_RESPONSE_TOO_LARGE",details:"External Python risk-engine health response exceeded the allowed size."};
  let payload:{status?:unknown;python_buy_endpoint?:unknown;execution_unlocked?:unknown};
  try{payload=JSON.parse(raw) as typeof payload;}catch{return {status:"degraded",issue:"PYTHON_RISK_HEALTH_RESPONSE_INVALID",details:"External Python risk-engine returned invalid health JSON."};}
  if(!response.ok)return unavailable("External Python risk-engine health endpoint returned HTTP "+response.status+".","PYTHON_RISK_HEALTH_HTTP_ERROR");
  if(payload.status!=="healthy"||payload.python_buy_endpoint!==true)return {status:"degraded",issue:"PYTHON_RISK_ENGINE_NOT_READY",details:"External Python service responded, but its risk-gated BUY endpoint is not reported ready."};
  if(payload.execution_unlocked!==true)return {status:"degraded",issue:"PYTHON_RISK_ENGINE_LOCKED",details:"External Python risk engine is reachable but execution remains locked because its API key is not configured."};
  return online("Separately hosted Python risk engine reports healthy and its authenticated risk-gated BUY endpoint is unlocked. Demo end-to-end execution and persistent-ledger durability still require separate verification.");
 }catch{return unavailable("External Python risk-engine health check timed out or failed.","PYTHON_RISK_HEALTH_CHECK_FAILED");}
}

async function sendGuardianAlert(env:GuardianEnv,component:string,status:GuardianStatus,issue:string|null):Promise<boolean>{
 if(!env.SEVEN7_EMAIL_WEBHOOK_URL||!env.SEVEN7_EMAIL_WEBHOOK_SECRET||!env.SEVEN7_SECURITY_ALERT_EMAIL)return false;
 try{
  const endpoint=new URL(env.SEVEN7_EMAIL_WEBHOOK_URL);
  if(endpoint.protocol!=="https:")return false;
  const response=await fetch(endpoint.toString(),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
   secret:env.SEVEN7_EMAIL_WEBHOOK_SECRET,to:env.SEVEN7_SECURITY_ALERT_EMAIL,
   subject:"SEVEN 7 Security Guardian: "+component+" "+status,
   text:"SEVEN 7 background monitor detected a component status change.\nComponent: "+component+"\nStatus: "+status+"\nIssue: "+(issue||"None")+"\nTime: "+new Date().toISOString()+"\nNo trading controls were changed."
  }),signal:AbortSignal.timeout(4000)});
  return response.ok;
 }catch{return false;}
}

export async function runSecurityGuardian(env:GuardianEnv):Promise<void>{
 try{await env.TRADING_DB.prepare("SELECT 1 AS ok").first();}catch{return;}
 try{await env.TRADING_DB.prepare("DELETE FROM edge_rate_limit_windows WHERE window_start < ?").bind(Math.floor(Date.now()/1000)-86400).run();}catch{/* Cleanup is best-effort; request enforcement remains atomic in D1. */}
 const [risk,parity,homepage,apiGuard,botController,botSessions,telegram,deriv,externalRisk]=await Promise.all([
  checkBindingHealth(env.PYTHON_ENGINE,"python-engine"),
  checkBindingHealth(env.EVEN_ODD_PYTHON,"even-odd-python"),
  checkHomepageHealth(env.ASSETS),
  checkApiGuardHealth(env),
  checkBotControllerHealth(env.BOT_CONTROLLERS),
  checkBotSessionHealth(env.TRADING_DB),
  checkTelegramBotHealth(env.TELEGRAM_BOT_TOKEN,env.TELEGRAM_WEBHOOK_SECRET),
  checkDerivApiHealth(),
  checkExternalPythonRiskEngineHealth(env.PYTHON_RISK_ENGINE_URL)
 ]);
 const alertConfigured=Boolean(env.SEVEN7_EMAIL_WEBHOOK_URL&&env.SEVEN7_EMAIL_WEBHOOK_SECRET&&env.SEVEN7_SECURITY_ALERT_EMAIL);
 const checks:Array<{component:string;status:GuardianStatus;issue:string|null;details:string}>= [
  {component:"homepage_guardian",...homepage},
  {component:"api_guardian",...apiGuard},
  {component:"bot_controller_guardian",...botController},
  {component:"bot_sessions_guardian",...botSessions},
  {component:"deriv_api_guardian",...deriv},
  {component:"deriv_key_guardian",status:env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?"online":"degraded",issue:env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?null:"DERIV_ENCRYPTION_KEY_MISSING",details:env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?"Deriv token encryption key is present; cryptographic correctness is not tested by this monitor.":"Deriv token encryption key is missing."},
  {component:"python_guardian",...risk},
  {component:"python_risk_execution_guardian",...externalRisk},
  {component:"even_odd_python_guardian",...parity},
  {component:"database_guardian",status:"online",issue:null,details:"D1 read probe succeeded."},
  {component:"telegram_guardian",...telegram},
  {component:"session_guardian",status:env.SEVEN7_SESSION_SECRET&&env.SEVEN7_SESSION_SECRET.length>=32?"online":"degraded",issue:env.SEVEN7_SESSION_SECRET&&env.SEVEN7_SESSION_SECRET.length>=32?null:"SESSION_SECRET_MISSING_OR_WEAK",details:env.SEVEN7_SESSION_SECRET&&env.SEVEN7_SESSION_SECRET.length>=32?"Session signing secret meets the minimum length check; active session validity is not enumerated.":"Session signing secret is missing or shorter than 32 characters."},
  {component:"deployment_guardian",status:env.CF_VERSION_METADATA?.id&&env.CF_VERSION_METADATA?.timestamp?"online":"not_configured",issue:env.CF_VERSION_METADATA?.id?null:"DEPLOYMENT_METADATA_MISSING",details:env.CF_VERSION_METADATA?.id?"Cloudflare Worker deployment version metadata is available; GitHub Actions workflow outcome is not connected.":"Cloudflare deployment metadata binding is missing."},
  {component:"security_alerts",status:alertConfigured?"degraded":"not_configured",issue:alertConfigured?"ALERT_DELIVERY_NOT_VERIFIED":"ALERT_DELIVERY_NOT_CONFIGURED",details:alertConfigured?"Owner email alert route is configured; delivery is only confirmed after an alert webhook returns a successful HTTP response.":"Add the security alert email and existing email webhook secrets to enable owner alerts."}
 ];
 const checkedAt=new Date().toISOString();
 for(const check of checks){
  const previous=await env.TRADING_DB.prepare("SELECT status,issue_code,consecutive_failures FROM security_guardian_status WHERE component=?").bind(check.component).first<{status:GuardianStatus;issue_code:string|null;consecutive_failures:number}>();
  const failures=check.status==="online"?0:Math.min(100000,(Number(previous?.consecutive_failures)||0)+1);
  await env.TRADING_DB.prepare("INSERT INTO security_guardian_status(component,status,issue_code,details_json,consecutive_failures,last_seen_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(component) DO UPDATE SET status=excluded.status,issue_code=excluded.issue_code,details_json=excluded.details_json,consecutive_failures=excluded.consecutive_failures,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at").bind(check.component,check.status,check.issue,JSON.stringify({summary:check.details}),failures,checkedAt,checkedAt).run();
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
