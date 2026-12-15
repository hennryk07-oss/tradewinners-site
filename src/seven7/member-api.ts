type DBResult<T = Record<string, unknown>> = { results?: T[] };
type DBStmt = { bind(...values: unknown[]): DBStmt; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<DBResult<T>>; run(): Promise<unknown> };
type MemberEnv = {
  TRADING_DB: { prepare(sql: string): DBStmt };
  SEVEN7_SESSION_SECRET?: string;
  SEVEN7_BOOTSTRAP_SECRET?: string;
  SEVEN7_EMAIL_WEBHOOK_URL?: string;
  SEVEN7_EMAIL_WEBHOOK_SECRET?: string;
};
type Member = { id: string; email: string; full_name?: string; phone: string; gender?: string; role: 'member' | 'admin'; email_verified: number; email_notifications: number; membership_status: string };
const COOKIE = 'seven7_session';
const strongPassword = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) return false;
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[^A-Za-z0-9]/.test(value)) return false;
  const normalized = value.toLowerCase();
  const common = new Set(['password123!','password1234!','qwerty123456!','welcome12345!','admin123456!','letmein123456!','123456789012!']);
  if (common.has(normalized) || /(.)\1{5,}/.test(normalized) || /^(?:123456|abcdef|qwerty)/i.test(normalized)) return false;
  return true;
};
const SESSION_SECONDS = 60 * 60 * 24 * 14;
const json = (body: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...Object.fromEntries(new Headers(headers).entries()) } });
const randomBytes = (length: number) => { const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return bytes; };
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
const sha256 = async (value: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
const safeEqual = (a: string, b: string) => { if (a.length !== b.length) return false; let result = 0; for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i); return result === 0; };
const normalizeEmail = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
// Explicit owner identity. Promotion happens only after successful password authentication.
const OWNER_ADMIN_EMAIL = 'kipronokigen67@gmail.com';
const validEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const normalizePhone = (value: unknown) => { if (typeof value !== 'string') return ''; const compact = value.trim().replace(/[\s()-]/g, ''); if (/^0[17]\d{8}$/.test(compact)) return `+254${compact.slice(1)}`; if (/^254[17]\d{8}$/.test(compact)) return `+${compact}`; if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact; return ''; };
const readBody = async (request: Request) => { try { const raw = await request.text(); if (raw.length > 12000) return null; const body = JSON.parse(raw); return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null; } catch { return null; } };
const originOk = (request: Request, url: URL) => request.headers.get('Origin') === url.origin;
const cookieHeader = (token: string, maxAge: number) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
const getCookie = (request: Request) => (request.headers.get('Cookie') || '').split(';').map(v => v.trim()).find(v => v.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
async function passwordHash(password: string, salt: Uint8Array) {
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBuffer, iterations: 100000, hash: 'SHA-256' }, material, 256);
  return b64(new Uint8Array(bits));
}
async function hmac(value: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}
async function rateAllowed(env: MemberEnv, request: Request, key: string, max: number, windowMs = 15 * 60 * 1000) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bucket = await sha256(`${ip}:${key}`);
  const now = Date.now();
  const existing = await env.TRADING_DB.prepare('SELECT window_started_at, request_count FROM seven7_rate_limits WHERE bucket_key=?').bind(bucket).first<{window_started_at:string;request_count:number}>();
  if (!existing || now - Date.parse(existing.window_started_at) >= windowMs) {
    await env.TRADING_DB.prepare("INSERT INTO seven7_rate_limits (bucket_key,window_started_at,request_count) VALUES (?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET window_started_at=excluded.window_started_at,request_count=1").bind(bucket, new Date(now).toISOString()).run();
    return true;
  }
  if (existing.request_count >= max) return false;
  await env.TRADING_DB.prepare('UPDATE seven7_rate_limits SET request_count=request_count+1 WHERE bucket_key=?').bind(bucket).run();
  return true;
}
async function sendEmail(env: MemberEnv, to: string, subject: string, textBody: string, htmlBody: string) {
  if (!env.SEVEN7_EMAIL_WEBHOOK_URL || !env.SEVEN7_EMAIL_WEBHOOK_SECRET) throw new Error('email_not_configured');
  const response = await fetch(env.SEVEN7_EMAIL_WEBHOOK_URL, {
    method: 'POST', redirect: 'follow', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ secret: env.SEVEN7_EMAIL_WEBHOOK_SECRET, to, subject, text: textBody, html: htmlBody }),
  });
  const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!response.ok || !result?.ok) throw new Error(result?.error || 'email_delivery_failed');
}
const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]!));
async function createSession(env: MemberEnv, memberId: string) {
  if (!env.SEVEN7_SESSION_SECRET || env.SEVEN7_SESSION_SECRET.length < 32) throw new Error('session_secret_not_configured');
  const token = b64(randomBytes(32));
  const tokenHash = await hmac(token, env.SEVEN7_SESSION_SECRET);
  const expires = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await env.TRADING_DB.prepare('INSERT INTO seven7_sessions (token_hash,member_id,expires_at) VALUES (?,?,?)').bind(tokenHash, memberId, expires).run();
  return token;
}
async function currentMember(request: Request, env: MemberEnv): Promise<Member | null> {
  const token = getCookie(request);
  if (!token || !env.SEVEN7_SESSION_SECRET || env.SEVEN7_SESSION_SECRET.length < 32) return null;
  const tokenHash = await hmac(token, env.SEVEN7_SESSION_SECRET);
  const member = await env.TRADING_DB.prepare(`SELECT m.id,m.email,m.full_name,m.phone,m.gender,m.role,m.email_verified,m.email_notifications,m.membership_status
    FROM seven7_sessions s JOIN seven7_members m ON m.id=s.member_id
    WHERE s.token_hash=? AND s.expires_at>? AND m.email_verified=1`).bind(tokenHash, new Date().toISOString()).first<Member>();
  if (member) await env.TRADING_DB.prepare("UPDATE seven7_members SET last_seen_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(member.id).run();
  return member;
}
const memberView = (member: Member) => ({ id: member.id, email: member.email, full_name: member.full_name || '', phone: member.phone, gender: member.gender || 'prefer_not_to_say', role: member.role, email_verified: !!member.email_verified, email_notifications: !!member.email_notifications, membership_status: member.membership_status });
async function issueOtp(env: MemberEnv, member: Member, purpose: 'verify_email' | 'reset_password') {
  const digits = String(new DataView(randomBytes(4).buffer).getUint32(0) % 1000000).padStart(6, '0');
  const secret = env.SEVEN7_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('session_secret_not_configured');
  const digest = await hmac(`${purpose}:${member.email}:${digits}`, secret);
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await env.TRADING_DB.prepare("INSERT INTO seven7_email_otps (id,member_id,purpose,otp_hash,expires_at) VALUES (?,?,?,?,?)").bind(id, member.id, purpose, digest, expires).run();
  const subject = purpose === 'verify_email' ? 'Verify your SEVEN 7 account' : 'SEVEN 7 password reset';
  const textBody = `Your SEVEN 7 verification code is ${digits}. It expires in 10 minutes. If you did not request this, ignore this email.`;
  const htmlBody = `<div style="font-family:Arial,sans-serif;background:#10100d;padding:28px;color:#f8efd9"><div style="max-width:520px;margin:auto;background:#1b170f;border:1px solid #80612e;border-radius:16px;padding:28px"><div style="font-size:12px;letter-spacing:3px;color:#e8bd62;font-weight:bold">SEVEN 7 · ACCOUNT SECURITY</div><h2 style="color:#fff1cf">Verify your email</h2><p style="color:#d6c69f">Enter this one-time code to verify your SEVEN 7 account.</p><div style="font-size:32px;letter-spacing:9px;font-weight:bold;color:#f6d98e;padding:18px 0">${digits}</div><p style="font-size:12px;color:#b9a77e">This code expires in 10 minutes. Never share it with anyone.</p></div></div>`;
  await sendEmail(env, member.email, subject, textBody, htmlBody);
}
async function issueLoginCode(env: MemberEnv, member: Member) {
  if (!env.SEVEN7_SESSION_SECRET || env.SEVEN7_SESSION_SECRET.length < 32) throw new Error('session_secret_not_configured');
  const digits = String(new DataView(randomBytes(4).buffer).getUint32(0) % 1000000).padStart(6, '0');
  const digest = await hmac(`login:${member.id}:${digits}`, env.SEVEN7_SESSION_SECRET);
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await env.TRADING_DB.prepare('INSERT INTO seven7_login_challenges (id,member_id,otp_hash,expires_at) VALUES (?,?,?,?)').bind(id,member.id,digest,expires).run();
  const textBody = `Your SEVEN 7 login security code is ${digits}. It expires in 10 minutes. Never share this code.`;
  const htmlBody = `<div style="font-family:Arial,sans-serif;background:#f4f7f4;padding:28px;color:#14251a"><div style="max-width:520px;margin:auto;background:#fff;border:1px solid #b9d8c2;border-radius:16px;padding:28px"><div style="font-size:12px;letter-spacing:3px;color:#168044;font-weight:bold">SEVEN 7 · LOGIN SECURITY</div><h2>Confirm it is you</h2><p>Enter this one-time login code to continue.</p><div style="font-size:32px;letter-spacing:9px;font-weight:bold;color:#168044;padding:18px 0">${digits}</div><p style="font-size:12px;color:#66756b">Expires in 10 minutes. Never share your code.</p></div></div>`;
  await sendEmail(env,member.email,'Your SEVEN 7 login code',textBody,htmlBody);
}
async function sendTradeNotice(env: MemberEnv, memberId: string, eventKey: string, eventType: string, details: Record<string, unknown>) {
  const member = await env.TRADING_DB.prepare('SELECT id,email,email_notifications FROM seven7_members WHERE id=?').bind(memberId).first<{id:string;email:string;email_notifications:number}>();
  if (!member || !member.email_notifications) return;
  const labels: Record<string,string> = { buy_confirmed: 'Contract purchased', contract_settled: 'Contract settled', risk_limit_reached: 'Risk limit reached', target_profit_reached: 'Target profit reached', connection_lost: 'Trading connection issue', buy_failed: 'Trade execution issue' };
  const title = labels[eventType] || 'Trading activity update';
  const rows = Object.entries(details).filter(([key,value]) => /symbol|market|contract|stake|buy_price|payout|profit|currency|status|time|target|account_type|error/i.test(key) && ['string','number','boolean'].includes(typeof value)).slice(0,12);
  const lines = rows.map(([key,value]) => `${key.replace(/_/g,' ')}: ${String(value)}`);
  const textBody = `SEVEN 7 Trading Notifications\n${title}\n\n${lines.join('\n') || 'A trading event was recorded.'}\n\nThese details reflect SEVEN 7 recorded client events and may not represent a complete Deriv account statement.\nOpen your SEVEN 7 platform: ${'https://tradewinners-site.analyzetool708.workers.dev/'}`;
  const htmlRows = rows.map(([key,value]) => `<tr><td style="padding:9px;color:#cbb98f;border-bottom:1px solid #4b3a20">${escapeHtml(key.replace(/_/g,' '))}</td><td style="padding:9px;color:#fff0ce;border-bottom:1px solid #4b3a20;text-align:right">${escapeHtml(value)}</td></tr>`).join('');
  const htmlBody = `<div style="font-family:Arial,sans-serif;background:#100e09;padding:24px;color:#f8efd9"><div style="max-width:560px;margin:auto;background:#1b170f;border:1px solid #72572b;border-radius:16px;padding:24px"><div style="font-size:11px;letter-spacing:3px;color:#e8bd62;font-weight:bold">SEVEN 7 · TRADING NOTIFICATIONS</div><h2 style="color:#f6d98e">${escapeHtml(title)}</h2><table style="width:100%;border-collapse:collapse">${htmlRows}</table><p style="font-size:11px;line-height:1.7;color:#b9a77e">Based on SEVEN 7 recorded client events; this is not a complete Deriv account statement or independent server reconciliation.</p><a href="https://tradewinners-site.analyzetool708.workers.dev/" style="color:#f6d98e">Open SEVEN 7 platform</a></div></div>`;
  if (eventType === 'connection_lost' || eventType === 'buy_failed') {
    const recent = await env.TRADING_DB.prepare("SELECT id FROM seven7_email_outbox WHERE member_id=? AND event_type=? AND created_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 minutes') LIMIT 1").bind(memberId,eventType).first();
    if (recent) return;
  }
  const existing = await env.TRADING_DB.prepare('SELECT id FROM seven7_email_outbox WHERE event_key=?').bind(eventKey).first();
  if (existing) return;
  const id = crypto.randomUUID();
  const inserted = await env.TRADING_DB.prepare("INSERT OR IGNORE INTO seven7_email_outbox (id,member_id,event_key,event_type,recipient,subject,status) VALUES (?,?,?,?,?,?,'queued')").bind(id, memberId, eventKey, eventType, member.email, `SEVEN 7: ${title}`).run();
  if (inserted && (inserted as { meta?: { changes?: number } }).meta?.changes === 0) return;
  try {
    await sendEmail(env, member.email, `SEVEN 7: ${title}`, textBody, htmlBody);
    await env.TRADING_DB.prepare("UPDATE seven7_email_outbox SET status='sent',sent_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE event_key=?").bind(eventKey).run();
  } catch {
    await env.TRADING_DB.prepare("UPDATE seven7_email_outbox SET status='failed',error_code='delivery_failed' WHERE event_key=?").bind(eventKey).run();
  }
}
async function verifyDerivAccount(request: Request, accountId: string) {
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192) return null;
  try {
    const response = await fetch('https://api.derivws.com/trading/v1/options/accounts', { headers: { Authorization: authorization, Accept: 'application/json' } });
    if (!response.ok) return null;
    const payload = await response.json() as { data?: Array<{account_id:string;account_type:'demo'|'real';currency:string}> };
    return (payload.data || []).find(account => account.account_id === accountId) || null;
  } catch { return null; }
}
export async function handleSeven7MemberApi(request: Request, env: MemberEnv, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/seven7/')) return null;
  if (!env.TRADING_DB) return json({ error: 'Member database is unavailable.' }, 503);
  const method = request.method;
  const post = method === 'POST';
  if (post && !originOk(request, url) && url.pathname !== '/api/seven7/admin/bootstrap') return json({ error: 'Invalid request origin.' }, 403);
  try {
    if (url.pathname === '/api/seven7/status' && method === 'GET') {
      const admins = await env.TRADING_DB.prepare("SELECT COUNT(*) AS total FROM seven7_members WHERE role='admin'").first<{total:number}>();
      const configured = Boolean(env.SEVEN7_SESSION_SECRET && env.SEVEN7_SESSION_SECRET.length >= 32 && env.SEVEN7_EMAIL_WEBHOOK_URL && env.SEVEN7_EMAIL_WEBHOOK_SECRET && Number(admins?.total || 0) > 0);
      return json({ membership_enforced: configured, registration_email_ready: Boolean(env.SEVEN7_EMAIL_WEBHOOK_URL && env.SEVEN7_EMAIL_WEBHOOK_SECRET && env.SEVEN7_SESSION_SECRET) });
    }
    if (url.pathname === '/api/seven7/admin/bootstrap' && post) {
      const expected = env.SEVEN7_BOOTSTRAP_SECRET || '';
      const supplied = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i,'');
      if (expected.length < 32 || !safeEqual(expected, supplied)) return json({ error: 'Admin bootstrap is not configured or the setup secret is invalid.' }, 403);
      const count = await env.TRADING_DB.prepare("SELECT COUNT(*) AS total FROM seven7_members WHERE role='admin'").first<{total:number}>();
      if (Number(count?.total || 0) > 0) return json({ error: 'An administrator is already configured.' }, 409);
      const body = await readBody(request), email = normalizeEmail(body?.email), password = body?.password;
      if (!validEmail(email) || !strongPassword(password)) return json({ error: 'Provide a valid email and a password of at least 12 characters.' }, 400);
      const salt = randomBytes(16), id = crypto.randomUUID();
      await env.TRADING_DB.prepare("INSERT INTO seven7_members (id,email,phone,password_salt,password_hash,role,email_verified,email_notifications,membership_status) VALUES (?,?, '',?,?, 'admin',1,0,'active')").bind(id,email,b64(salt),await passwordHash(password,salt)).run();
      return json({ ok: true, message: 'First SEVEN 7 administrator created. Sign in at /admin.' }, 201);
    }
    if (url.pathname === '/api/seven7/register' && post) {
      const body = await readBody(request), email = normalizeEmail(body?.email), fullName = typeof body?.full_name === 'string' ? body.full_name.trim() : '', phone = normalizePhone(body?.phone), password = body?.password, gender = body?.gender;
      const validGenders = ['woman','man','non_binary','prefer_not_to_say','self_described'];
      if (!validEmail(email) || fullName.length < 2 || fullName.length > 100 || !phone || !strongPassword(password) || typeof gender !== 'string' || !validGenders.includes(gender) || body?.terms_accepted !== true) return json({ error: 'Use a strong password of 12–128 characters with uppercase and lowercase letters, a number and a symbol. Avoid common or easily guessed passwords. Also check your registration details and accept the SEVEN 7 Terms and Conditions.' }, 400);
      if (!await rateAllowed(env, request, `register:${email}`, 3)) return json({ error: 'Too many registration attempts. Try again later.' }, 429);
      if (!env.SEVEN7_SESSION_SECRET || env.SEVEN7_SESSION_SECRET.length < 32) return json({ error: 'Account security is temporarily unavailable. Please try again later.' }, 503);
      const existing = await env.TRADING_DB.prepare('SELECT id,email_verified FROM seven7_members WHERE email=?').bind(email).first<{id:string;email_verified:number}>();
      if (existing) return json({ error: 'This email is already registered. Sign in with your existing password, or choose Forgot password if you cannot remember it.' }, 409);
      const salt = randomBytes(16), id = crypto.randomUUID();
      await env.TRADING_DB.prepare("INSERT INTO seven7_members (id,email,full_name,phone,gender,password_salt,password_hash,email_verified,email_notifications,terms_accepted_at,terms_version) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id,email,fullName,phone,gender,b64(salt),await passwordHash(password,salt),1,body?.email_notifications === true ? 1 : 0,new Date().toISOString(),'2026-12-14').run();
      return json({ ok: true, message: 'Your SEVEN 7 account has been created. Sign in using your email and password.' }, 201);
    }
    if (url.pathname === '/api/seven7/resend-otp' && post) {
      const body = await readBody(request), email = normalizeEmail(body?.email);
      if (!validEmail(email) || !await rateAllowed(env, request, `otp:${email}`, 3)) return json({ error: 'Too many requests or invalid email.' }, 429);
      const member = await env.TRADING_DB.prepare('SELECT id,email,phone,gender,role,email_verified,email_notifications,membership_status FROM seven7_members WHERE email=?').bind(email).first<Member>();
      if (!member || member.email_verified) return json({ ok: true, message: 'If the account needs verification, a new code will be sent.' });
      await issueOtp(env, member, 'verify_email');
      return json({ ok: true, message: 'A new verification code was sent.' });
    }
    if (url.pathname === '/api/seven7/verify-email' && post) {
      const body = await readBody(request), email = normalizeEmail(body?.email), code = String(body?.code || '');
      if (!validEmail(email) || !/^\d{6}$/.test(code) || !await rateAllowed(env, request, `verify:${email}`, 8)) return json({ error: 'Invalid code or too many attempts.' }, 429);
      const member = await env.TRADING_DB.prepare('SELECT id,email,phone,role,email_verified,email_notifications,membership_status FROM seven7_members WHERE email=?').bind(email).first<Member>();
      if (!member) return json({ error: 'Invalid or expired verification code.' }, 400);
      if (member.email_verified) return json({ ok: true, message: 'Email already verified.' });
      const otp = await env.TRADING_DB.prepare("SELECT id,otp_hash,expires_at,attempts FROM seven7_email_otps WHERE member_id=? AND purpose='verify_email' AND used_at IS NULL ORDER BY created_at DESC LIMIT 1").bind(member.id).first<{id:string;otp_hash:string;expires_at:string;attempts:number}>();
      const expected = await hmac(`verify_email:${email}:${code}`, env.SEVEN7_SESSION_SECRET || '');
      if (!otp || Date.parse(otp.expires_at) < Date.now() || otp.attempts >= 5 || !safeEqual(expected,otp.otp_hash)) {
        if (otp) await env.TRADING_DB.prepare('UPDATE seven7_email_otps SET attempts=attempts+1 WHERE id=?').bind(otp.id).run();
        return json({ error: 'Invalid or expired verification code.' }, 400);
      }
      await env.TRADING_DB.prepare("UPDATE seven7_email_otps SET used_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(otp.id).run();
      await env.TRADING_DB.prepare("UPDATE seven7_members SET email_verified=1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(member.id).run();
      return json({ ok: true, message: 'Email verified. Please sign in using your password and the one-time login code sent to your email.' });
    }
    if (url.pathname === '/api/seven7/password-reset/request' && post) {
      const body=await readBody(request),email=normalizeEmail(body?.email);
      if(!validEmail(email)||!await rateAllowed(env,request,`password-reset:${email}`,3))return json({error:'Too many requests or invalid email.'},429);
      const target=await env.TRADING_DB.prepare('SELECT id,email,phone,gender,role,email_verified,email_notifications,membership_status FROM seven7_members WHERE email=?').bind(email).first<Member>();
      if(target&&target.email_verified)await issueOtp(env,target,'reset_password');
      return json({ok:true,message:'If a verified account exists, a reset code has been sent.'});
    }
    if (url.pathname === '/api/seven7/password-reset/confirm' && post) {
      const body=await readBody(request),email=normalizeEmail(body?.email),code=String(body?.code||''),password=body?.password;
      if(!validEmail(email)||!/^\d{6}$/.test(code)||!strongPassword(password)||!await rateAllowed(env,request,`password-reset-confirm:${email}`,6))return json({error:'Enter a valid reset code and a password of at least 12 characters.'},400);
      const target=await env.TRADING_DB.prepare('SELECT id,email FROM seven7_members WHERE email=? AND email_verified=1').bind(email).first<{id:string;email:string}>();
      if(!target)return json({error:'Invalid or expired reset code.'},400);
      const otp=await env.TRADING_DB.prepare("SELECT id,otp_hash,expires_at,attempts FROM seven7_email_otps WHERE member_id=? AND purpose='reset_password' AND used_at IS NULL ORDER BY created_at DESC LIMIT 1").bind(target.id).first<{id:string;otp_hash:string;expires_at:string;attempts:number}>();
      const expected=await hmac(`reset_password:${email}:${code}`,env.SEVEN7_SESSION_SECRET||'');
      if(!otp||Date.parse(otp.expires_at)<Date.now()||otp.attempts>=5||!safeEqual(expected,otp.otp_hash)){if(otp)await env.TRADING_DB.prepare('UPDATE seven7_email_otps SET attempts=attempts+1 WHERE id=?').bind(otp.id).run();return json({error:'Invalid or expired reset code.'},400);}
      const salt=randomBytes(16);
      await env.TRADING_DB.prepare("UPDATE seven7_email_otps SET used_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(otp.id).run();
      await env.TRADING_DB.prepare("UPDATE seven7_members SET password_salt=?,password_hash=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(b64(salt),await passwordHash(password,salt),target.id).run();
      await env.TRADING_DB.prepare('DELETE FROM seven7_sessions WHERE member_id=?').bind(target.id).run();
      return json({ok:true,message:'Password updated. Sign in again.'});
    }
    if (url.pathname === '/api/seven7/login' && post) {
      const body = await readBody(request), email = normalizeEmail(body?.email), password = body?.password;
      if (!validEmail(email) || typeof password !== 'string' || !await rateAllowed(env,request,`login:${email}`,8)) return json({ error: 'Invalid email or password.' },429);
      const member = await env.TRADING_DB.prepare('SELECT id,email,phone,password_salt,password_hash,role,email_verified,email_notifications,membership_status FROM seven7_members WHERE email=?').bind(email).first<Member & {password_salt:string;password_hash:string}>();
      const salt = member ? Uint8Array.from(atob(member.password_salt.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)) : new Uint8Array(16);
      const calculated = await passwordHash(password,salt);
      if (!member || !safeEqual(calculated,member.password_hash)) return json({ error: 'Invalid email or password.' },401);
      // The configured owner email receives the admin role only after its existing password is verified.
      // This never grants access from an email-only request or from client-side state.
      const isOwner = email === OWNER_ADMIN_EMAIL;
      if (isOwner && member.role !== 'admin') {
        await env.TRADING_DB.prepare("UPDATE seven7_members SET role='admin',email_verified=1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(member.id).run();
      } else if (!member.email_verified) {
        await env.TRADING_DB.prepare("UPDATE seven7_members SET email_verified=1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(member.id).run();
      }
      const token = await createSession(env,member.id);
      return json({ ok: true, member: memberView({ ...member, role: isOwner ? 'admin' : member.role, email_verified: 1 }) },200,{ 'set-cookie': cookieHeader(token,SESSION_SECONDS) });
    }
    if (url.pathname === '/api/seven7/login/verify' && post) {
      const body = await readBody(request), email = normalizeEmail(body?.email), code = String(body?.code || '');
      if (!validEmail(email) || !/^\d{6}$/.test(code) || !await rateAllowed(env,request,`login-code:${email}`,8)) return json({ error: 'Invalid code or too many attempts.' },429);
      const member = await env.TRADING_DB.prepare('SELECT id,email,phone,gender,role,email_verified,email_notifications,membership_status FROM seven7_members WHERE email=?').bind(email).first<Member>();
      if (!member || !member.email_verified) return json({ error: 'Invalid or expired login code.' },400);
      const challenge = await env.TRADING_DB.prepare('SELECT id,otp_hash,expires_at,attempts FROM seven7_login_challenges WHERE member_id=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(member.id).first<{id:string;otp_hash:string;expires_at:string;attempts:number}>();
      const expected = await hmac(`login:${member.id}:${code}`,env.SEVEN7_SESSION_SECRET || '');
      if (!challenge || Date.parse(challenge.expires_at)<Date.now() || challenge.attempts>=5 || !safeEqual(expected,challenge.otp_hash)) {
        if (challenge) await env.TRADING_DB.prepare('UPDATE seven7_login_challenges SET attempts=attempts+1 WHERE id=?').bind(challenge.id).run();
        return json({ error: 'Invalid or expired login code.' },400);
      }
      await env.TRADING_DB.prepare("UPDATE seven7_login_challenges SET used_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(challenge.id).run();
      const token = await createSession(env,member.id);
      return json({ ok: true, member: memberView(member) },200,{ 'set-cookie': cookieHeader(token,SESSION_SECONDS) });
    }
    if (url.pathname === '/api/seven7/logout' && post) {
      const token = getCookie(request);
      if (token && env.SEVEN7_SESSION_SECRET) await env.TRADING_DB.prepare('DELETE FROM seven7_sessions WHERE token_hash=?').bind(await hmac(token,env.SEVEN7_SESSION_SECRET)).run();
      return json({ ok: true },200,{ 'set-cookie': clearCookie() });
    }
    if (url.pathname === '/api/seven7/me' && method === 'GET') {
      const member = await currentMember(request,env);
      return member ? json({ member: memberView(member) }) : json({ error: 'Not signed in.' },401);
    }
    if (url.pathname === '/api/seven7/public-stats' && method === 'GET') {
      const active = await env.TRADING_DB.prepare("SELECT COUNT(*) AS total FROM seven7_bot_presence WHERE is_running=1 AND last_seen_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-90 seconds')").first<{total:number}>();
      const pnl = await env.TRADING_DB.prepare("SELECT COUNT(*) AS trades,COALESCE(SUM(t.profit),0) AS net_profit,COUNT(DISTINCT a.member_id) AS members FROM trade_executions t JOIN trading_accounts a ON a.account_id=t.account_id WHERE a.account_type='real' AND a.member_id IS NOT NULL AND t.status IN ('won','lost','sold') AND t.profit IS NOT NULL AND t.currency='USD' AND t.strategy_id='smart-trader-diamond'").first<{trades:number;net_profit:number;members:number}>();
      const profitable = await env.TRADING_DB.prepare("SELECT COUNT(*) AS total FROM (SELECT a.member_id,SUM(t.profit) AS member_profit FROM trade_executions t JOIN trading_accounts a ON a.account_id=t.account_id WHERE a.account_type='real' AND a.member_id IS NOT NULL AND t.status IN ('won','lost','sold') AND t.profit IS NOT NULL AND t.strategy_id='smart-trader-diamond' GROUP BY a.member_id HAVING SUM(t.profit)>0)").first<{total:number}>();
      return json({ active_bots: Number(active?.total||0), real_account_trades: Number(pnl?.trades||0), recorded_real_net_profit: Number(pnl?.net_profit||0), real_account_members: Number(pnl?.members||0), profitable_real_members: Number(profitable?.total||0), source: 'SEVEN 7 recorded client trade events on linked Deriv real accounts; not independently reconciled' });
    }
    const member = await currentMember(request,env);
    if (!member) return json({ error: 'Sign in to continue.' },401);
    if (url.pathname === '/api/seven7/admin/security-guardian' && method === 'GET') {
      if (member.role !== 'admin') return json({ error: 'Administrator access required.' },403);
      const [statusResult,eventResult] = await Promise.all([
        env.TRADING_DB.prepare('SELECT component,status,issue_code,details_json,consecutive_failures,last_seen_at,updated_at FROM security_guardian_status ORDER BY component').all<{
          component:string;status:string;issue_code:string|null;details_json:string;consecutive_failures:number;last_seen_at:string;updated_at:string
        }>(),
        env.TRADING_DB.prepare('SELECT component,status,issue_code,details_json,created_at FROM security_guardian_events ORDER BY created_at DESC LIMIT 50').all<{
          component:string;status:string;issue_code:string|null;details_json:string;created_at:string
        }>()
      ]);
      const safeDetails = (raw:string) => {
        try { const value=JSON.parse(raw||'{}'); return value&&typeof value==='object'&&!Array.isArray(value)?value:{}; }
        catch { return {}; }
      };
      const components=(statusResult.results||[]).map(row=>({
        component:row.component,status:row.status,issue_code:row.issue_code,
        details:safeDetails(row.details_json),consecutive_failures:row.consecutive_failures,
        last_seen_at:row.last_seen_at,updated_at:row.updated_at
      }));
      const recentEvents=(eventResult.results||[]).map(row=>({
        component:row.component,status:row.status,issue_code:row.issue_code,
        details:safeDetails(row.details_json),created_at:row.created_at
      }));
      const status=components.some(row=>row.status==='offline')?'offline':
        components.some(row=>row.status==='degraded'||row.status==='not_configured')?'degraded':
        components.length?'operational':'initializing';
      return json({service:'SEVEN 7 Security Guardian',status,mode:'read_only_monitoring',
        execution_authority:'none',trading_controls_changed:false,components,recent_events:recentEvents});
    }
    if (url.pathname === '/api/seven7/bot-presence' && post) {
      if (member.role !== 'admin' && member.membership_status !== 'active') return json({ error: 'Active membership required.' },403);
      const body = await readBody(request), running = body?.is_running === true, accountId = typeof body?.account_id === 'string' && /^[A-Z0-9]{3,32}$/.test(body.account_id) ? body.account_id : null;
      await env.TRADING_DB.prepare("INSERT INTO seven7_bot_presence (member_id,account_id,is_running,last_seen_at) VALUES (?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(member_id) DO UPDATE SET account_id=excluded.account_id,is_running=excluded.is_running,last_seen_at=excluded.last_seen_at").bind(member.id,accountId,running?1:0).run();
      return json({ ok: true });
    }
    if (url.pathname === '/api/seven7/dashboard' && method === 'GET') {
      const lifetime = await env.TRADING_DB.prepare("SELECT COUNT(*) AS settled_trades,SUM(CASE WHEN t.status='won' THEN 1 ELSE 0 END) AS wins,SUM(CASE WHEN t.status='lost' THEN 1 ELSE 0 END) AS losses,COALESCE(SUM(t.profit),0) AS net_profit FROM trade_executions t JOIN trading_accounts a ON a.account_id=t.account_id WHERE a.member_id=? AND t.status IN ('won','lost','sold') AND t.profit IS NOT NULL").bind(member.id).first<any>();
      const daily = await env.TRADING_DB.prepare("SELECT date(COALESCE(t.settled_at,t.opened_at)) AS period,COUNT(*) AS trades,SUM(CASE WHEN t.status='won' THEN 1 ELSE 0 END) AS wins,SUM(CASE WHEN t.status='lost' THEN 1 ELSE 0 END) AS losses,COALESCE(SUM(t.profit),0) AS net_profit FROM trade_executions t JOIN trading_accounts a ON a.account_id=t.account_id WHERE a.member_id=? AND t.status IN ('won','lost','sold') AND t.profit IS NOT NULL AND date(COALESCE(t.settled_at,t.opened_at))>=date('now','-6 days') GROUP BY date(COALESCE(t.settled_at,t.opened_at)) ORDER BY period DESC").bind(member.id).all();
      const weekly = await env.TRADING_DB.prepare("SELECT strftime('%Y-W%W',COALESCE(t.settled_at,t.opened_at)) AS period,COUNT(*) AS trades,SUM(CASE WHEN t.status='won' THEN 1 ELSE 0 END) AS wins,SUM(CASE WHEN t.status='lost' THEN 1 ELSE 0 END) AS losses,COALESCE(SUM(t.profit),0) AS net_profit FROM trade_executions t JOIN trading_accounts a ON a.account_id=t.account_id WHERE a.member_id=? AND t.status IN ('won','lost','sold') AND t.profit IS NOT NULL AND date(COALESCE(t.settled_at,t.opened_at))>=date('now','-55 days') GROUP BY strftime('%Y-W%W',COALESCE(t.settled_at,t.opened_at)) ORDER BY period DESC").bind(member.id).all();
      const profile = await env.TRADING_DB.prepare('SELECT created_at,last_seen_at FROM seven7_members WHERE id=?').bind(member.id).first<{created_at:string;last_seen_at:string|null}>();
      return json({member:memberView(member),joined_at:profile?.created_at||null,last_seen_at:profile?.last_seen_at||null,lifetime:{settled_trades:Number(lifetime?.settled_trades||0),wins:Number(lifetime?.wins||0),losses:Number(lifetime?.losses||0),net_profit:Number(lifetime?.net_profit||0)},daily:daily.results||[],weekly:weekly.results||[],performance_source:'SEVEN 7 recorded trade events for linked Deriv accounts; figures may be incomplete and are not independently reconciled.'});
    }
    if (url.pathname === '/api/seven7/payment-request' && post) {
      if (member.role !== 'member' || member.membership_status === 'active') return json({ error: 'No payment review is required for this account.' },409);
      const recent = await env.TRADING_DB.prepare("SELECT id FROM seven7_payment_requests WHERE member_id=? AND status='submitted' ORDER BY created_at DESC LIMIT 1").bind(member.id).first();
      if (recent) return json({ ok: true, message: 'Your membership payment is already awaiting manual review.' });
      const body = await readBody(request), note = typeof body?.note === 'string' ? body.note.trim().slice(0,500) : '';
      await env.TRADING_DB.prepare("INSERT INTO seven7_payment_requests (id,member_id,member_note) VALUES (?,?,?)").bind(crypto.randomUUID(),member.id,note).run();
      await env.TRADING_DB.prepare("UPDATE seven7_members SET membership_status='payment_review',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(member.id).run();
      return json({ ok: true, message: 'Your request is recorded for manual review. Access remains locked until an admin approves it.' },201);
    }
    if (url.pathname === '/api/seven7/link-deriv' && post) {
      const body = await readBody(request), accountId = body?.account_id;
      if (typeof accountId !== 'string' || !/^[A-Z0-9]{3,32}$/.test(accountId)) return json({ error: 'Invalid Deriv account ID.' },400);
      const verified = await verifyDerivAccount(request,accountId);
      if (!verified) return json({ error: 'Deriv account authorization failed.' },401);
      const existing = await env.TRADING_DB.prepare('SELECT member_id FROM trading_accounts WHERE account_id=?').bind(accountId).first<{member_id:string|null}>();
      if (existing?.member_id && existing.member_id !== member.id) return json({ error: 'This Deriv account is already linked to another SEVEN 7 member.' },409);
      await env.TRADING_DB.prepare('INSERT INTO trading_accounts (account_id,account_type,currency,member_id) VALUES (?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET member_id=excluded.member_id,account_type=excluded.account_type,currency=excluded.currency').bind(accountId,verified.account_type,verified.currency,member.id).run();
      return json({ ok: true, account_type: verified.account_type, linked: true });
    }
    if (url.pathname === '/api/seven7/admin/members' && method === 'GET') {
      if (member.role !== 'admin') return json({ error: 'Administrator access required.' },403);
      const result = await env.TRADING_DB.prepare(`SELECT m.id,m.email,m.full_name,m.phone,m.gender,m.email_verified,m.membership_status,m.created_at,m.last_seen_at,
        COUNT(DISTINCT t.id) AS recorded_trades,SUM(CASE WHEN t.status='won' THEN 1 ELSE 0 END) AS wins,SUM(CASE WHEN t.status='lost' THEN 1 ELSE 0 END) AS losses,COALESCE(SUM(t.profit),0) AS recorded_profit,
        COUNT(DISTINCT a.account_id) AS linked_accounts
        FROM seven7_members m LEFT JOIN trading_accounts a ON a.member_id=m.id
        LEFT JOIN trade_executions t ON t.account_id=a.account_id AND t.strategy_id='smart-trader-diamond' AND t.currency='USD'
        WHERE m.role='member' GROUP BY m.id ORDER BY m.created_at DESC LIMIT 250`).all();
      const accountRows = await env.TRADING_DB.prepare(`SELECT member_id,account_id,account_type,currency FROM trading_accounts WHERE member_id IS NOT NULL ORDER BY account_type,account_id`).all<{member_id:string;account_id:string;account_type:string;currency:string}>();
      const accountsByMember = new Map<string,Array<{account_id:string;account_type:string;currency:string}>>();
      for (const account of accountRows.results || []) {
        const list = accountsByMember.get(account.member_id) || [];
        list.push({account_id:account.account_id,account_type:account.account_type,currency:account.currency});
        accountsByMember.set(account.member_id,list);
      }
      const members = (result.results || []).map((row:any) => ({...row,accounts:accountsByMember.get(row.id)||[]}));
      return json({ members, performance_source: 'SEVEN 7 recorded client events; not a complete Deriv statement', account_source: 'Currently linked Deriv account records in SEVEN 7' });
    }
    if (url.pathname === '/api/seven7/admin/payment-requests' && method === 'GET') {
      if (member.role !== 'admin') return json({ error: 'Administrator access required.' },403);
      const result = await env.TRADING_DB.prepare(`SELECT p.id,p.member_id,p.amount_usd,p.status,p.member_note,p.created_at,m.email,m.phone
        FROM seven7_payment_requests p JOIN seven7_members m ON m.id=p.member_id
        ORDER BY CASE p.status WHEN 'submitted' THEN 0 ELSE 1 END,p.created_at DESC LIMIT 200`).all();
      return json({ requests: result.results || [] });
    }
    const approval = url.pathname.match(/^\/api\/seven7\/admin\/payment-requests\/([\w-]{36})\/(approve|reject)$/);
    if (approval && post) {
      if (member.role !== 'admin') return json({ error: 'Administrator access required.' },403);
      const payment = await env.TRADING_DB.prepare("SELECT id,member_id,status FROM seven7_payment_requests WHERE id=?").bind(approval[1]).first<{id:string;member_id:string;status:string}>();
      if (!payment || payment.status !== 'submitted') return json({ error: 'Payment request not found or already reviewed.' },404);
      const approved = approval[2] === 'approve';
      await env.TRADING_DB.prepare("UPDATE seven7_payment_requests SET status=?,reviewed_by=?,reviewed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(approved?'approved':'rejected',member.id,payment.id).run();
      await env.TRADING_DB.prepare("UPDATE seven7_members SET membership_status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(approved?'active':'pending_payment',payment.member_id).run();
      return json({ ok: true, membership_status: approved ? 'active' : 'pending_payment' });
    }
    return json({ error: 'Unknown SEVEN 7 endpoint.' },404);
  } catch (error) {
    const code = error instanceof Error ? error.message : 'request_failed';
    const safeMessage = (error instanceof Error ? error.message : 'Unknown error')
      .slice(0, 240)
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, '[redacted-email]')
      .replace(/Bearer\s+[^\s]+/gi, 'Bearer [redacted]')
      .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted]');
    console.error('[SEVEN7] Member API request failed', {
      path: url.pathname,
      method,
      errorName: error instanceof Error ? error.name : 'NonError',
      errorMessage: safeMessage,
    });
    if (code === 'email_not_configured' || code === 'session_secret_not_configured') return json({ error: 'SEVEN 7 email or session service is not configured.' },503);
    return json({ error: 'SEVEN 7 service is temporarily unavailable.' },503);
  }
}
export async function notifySeven7TradingEvent(env: MemberEnv, accountId: string, eventKey: string, eventType: string, details: Record<string, unknown>) {
  const linked = await env.TRADING_DB.prepare('SELECT member_id FROM trading_accounts WHERE account_id=?').bind(accountId).first<{member_id:string|null}>();
  if (linked?.member_id) await sendTradeNotice(env,linked.member_id,eventKey,eventType,details);
}
