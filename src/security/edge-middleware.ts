type EdgeLimiterEnv = { EDGE_RATE_LIMITER: { idFromName(name:string): unknown; get(id:unknown): { fetch(request:Request): Promise<Response> } } };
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
 const name=await edgeBucket(ip,group);
 try{
  const id=env.EDGE_RATE_LIMITER.idFromName(name);
  const response=await env.EDGE_RATE_LIMITER.get(id).fetch(new Request("https://edge-rate-limiter/check",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({limit,window_ms:windowMs})}));
  if(response.status===429){
   const data=await response.json() as {retry_after_seconds?:number};
   const retry=Math.max(1,Number(data.retry_after_seconds)||1);
   return edgeJson({error:"Too many requests. Please wait before trying again.",retry_after_seconds:retry},429,{"retry-after":String(retry)});
  }
  if(!response.ok&&failClosed)return edgeJson({error:"Security rate limiter is temporarily unavailable. Please retry shortly."},503);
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
