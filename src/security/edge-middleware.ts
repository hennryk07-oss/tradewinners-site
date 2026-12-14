type RateLimitDatabase = { prepare(sql:string): { bind(...values:unknown[]): { first<T=Record<string,unknown>>():Promise<T|null> } } };
type EdgeLimiterEnv = { TRADING_DB: RateLimitDatabase };
const edgeJson = (body:unknown,status:number,headers:Record<string,string>={}) => new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
async function edgeBucket(ip:string,group:string):Promise<string>{
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(ip+"|"+group));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function edgeRateLimitCheck(request:Request,env:EdgeLimiterEnv,url:URL):Promise<Response|null>{
 if(!url.pathname.startsWith("/api/"))return null;
 const method=request.method.toUpperCase();
 if(!["POST","PUT","PATCH","DELETE"].includes(method))return null;
 const origin=request.headers.get("Origin");
 if(origin&&origin!==url.origin)return edgeJson({error:"Cross-origin API mutation rejected."},403);
 const fetchSite=request.headers.get("Sec-Fetch-Site");
 if(fetchSite==="cross-site"&&!url.pathname.startsWith("/api/telegram/"))return edgeJson({error:"Cross-site API mutation rejected."},403);
 const length=Number(request.headers.get("Content-Length")||0);
 if(Number.isFinite(length)&&length>1_048_576)return edgeJson({error:"API request body exceeds the 1 MB edge limit."},413);
 const ip=request.headers.get("CF-Connecting-IP");
 if(!ip)return null;
 let group="api-write",limit=120,windowMs=60_000,failClosed=false;
 if(url.pathname==="/api/smart-trader/access"){group="owner-auth";limit=8;windowMs=60_000;failClosed=true;}
 else if(url.pathname.includes("/admin/bootstrap")){group="admin-bootstrap";limit=5;windowMs=300_000;failClosed=true;}
 else if(url.pathname.includes("/payment-agent")||url.pathname.includes("/wallet")){group="payments";limit=20;windowMs=60_000;failClosed=true;}
 else if(url.pathname.startsWith("/api/trading/")||url.pathname.includes("/python-execute/")){group="bot-actions";limit=900;windowMs=60_000;}
 else if(url.pathname.startsWith("/api/telegram/")){group="telegram-webhook";limit=180;windowMs=60_000;}
 const bucket=await edgeBucket(ip,group);
 const now=Math.floor(Date.now()/1000),windowSeconds=Math.ceil(windowMs/1000);
 try{
  const row=await env.TRADING_DB.prepare(`INSERT INTO edge_rate_limit_windows(bucket,window_start,request_count) VALUES(?,?,1)
   ON CONFLICT(bucket) DO UPDATE SET
    request_count=CASE WHEN edge_rate_limit_windows.window_start + ? <= ? THEN 1 ELSE edge_rate_limit_windows.request_count + 1 END,
    window_start=CASE WHEN edge_rate_limit_windows.window_start + ? <= ? THEN ? ELSE edge_rate_limit_windows.window_start END
   RETURNING request_count,window_start`).bind(bucket,now,windowSeconds,now,windowSeconds,now,now).first<{request_count:number;window_start:number}>();
  if(!row)throw new Error("D1 rate limiter returned no counter row.");
  if(row.request_count>limit){
   const retry=Math.max(1,Math.ceil((row.window_start+windowSeconds-now)));
   return edgeJson({error:"Too many requests. Please wait before trying again.",retry_after_seconds:retry},429,{"retry-after":String(retry)});
  }
 }catch{
  if(failClosed)return edgeJson({error:"Security rate limiter is temporarily unavailable. Please retry shortly."},503);
 }
 return null;
}
export function applyEdgeSecurityHeaders(response:Response,requestUrl:string):Response{
 const headers=new Headers(response.headers);
 headers.set("X-Content-Type-Options","nosniff");
 headers.set("X-Frame-Options","SAMEORIGIN");
 headers.set("Referrer-Policy","strict-origin-when-cross-origin");
 headers.set("Permissions-Policy","camera=(), microphone=(), geolocation=()");
 headers.set("Cross-Origin-Resource-Policy","same-site");
 if(requestUrl.startsWith("https://"))headers.set("Strict-Transport-Security","max-age=15552000");
 if(new URL(requestUrl).pathname.startsWith("/api/"))headers.set("Cache-Control","no-store");
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
