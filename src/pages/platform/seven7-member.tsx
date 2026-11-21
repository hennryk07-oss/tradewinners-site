import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Link } from 'react-router';
import './seven7-member.scss';

type Member = { id:string; email:string; phone:string; gender:string; role:'member'|'admin'; membership_status:string; email_notifications:boolean };
const request = async (path:string, body?:Record<string,unknown>) => {
 const response = await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'content-type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 const data = await response.json().catch(()=>({error:'Unexpected server response.'}));
 if(!response.ok) throw new Error(data.error || 'Request failed.');
 return data;
};
const MemberPortal = () => {
 const [mode,setMode] = useState<'login'|'register'|'verify'|'login_code'>('login');
 const navigate = useNavigate();
 const [email,setEmail] = useState('');
 const [phone,setPhone] = useState('');
 const [gender,setGender] = useState('');
 const [password,setPassword] = useState('');
 const [code,setCode] = useState('');
 const [notifications,setNotifications] = useState(false);
 const [member,setMember] = useState<Member|null>(null);
 const [message,setMessage] = useState('');
 const [error,setError] = useState('');
 const [busy,setBusy] = useState(false);
 useEffect(() => { request('/api/seven7/me').then(data => setMember(data.member)).catch(() => setMember(null)); }, []);
 const run = async (task:()=>Promise<void>) => { setBusy(true);setError('');setMessage('');try{await task()}catch(e){setError(e instanceof Error?e.message:'Something went wrong.')}finally{setBusy(false)} };
 const submitLogin = () => run(async()=>{await request('/api/seven7/login',{email,password});setMode('login_code');setMessage('A secure sign-in code was sent to your verified email.');});
 const submitLoginCode = () => run(async()=>{const data=await request('/api/seven7/login/verify-code',{email,code});setMember(data.member);setMessage('Identity verified.');if(data.member.role==='admin')navigate('/admin');else if(data.member.membership_status==='active')navigate('/smart-trader');});
 const submitRegister = () => run(async()=>{await request('/api/seven7/register',{email,phone,gender,password,email_notifications:notifications});setMode('verify');setMessage('A six-digit verification code was sent to your email.')});
 const submitVerify = () => run(async()=>{const data=await request('/api/seven7/verify-email',{email,code});setMember(data.member);setMessage('Email verified. Your account is ready. Membership is $20 and requires administrator approval.')});
 const submitPayment = () => run(async()=>{const data=await request('/api/seven7/payment-request',{note:'Member has contacted SEVEN 7 for manual $20 membership review.'});setMember({...member!,membership_status:'payment_review'});setMessage(data.message)});
 const signOut = () => run(async()=>{await request('/api/seven7/logout',{});setMember(null);setMode('login');setPassword('');setMessage('You are signed out.')});
 return <main className="seven7-auth-page"><header><Link to="/" className="seven7-auth-brand">SEVEN <b>7</b></Link><Link to="/" className="seven7-auth-back">Back to platform</Link></header><section className="seven7-auth-card">
 <div className="seven7-auth-kicker">SEVEN 7 · MEMBER ACCESS</div>
 {member ? <><h1>Welcome to SEVEN 7</h1><p className="seven7-auth-sub">{member.email}</p><div className="seven7-member-status"><span>Membership status</span><strong>{member.membership_status.replace('_',' ')}</strong></div>
 {member.role==='admin'?<p>Your administrator account is active. <Link to="/admin">Open the private admin dashboard</Link>.</p>:member.membership_status==='active'?<p>Your $20 membership has been approved. <a href='/smart-trader'>Open SmartTrader Diamond</a>.</p>:<><h2>$20 USD membership</h2><p>One-time membership price: <strong>$20 USD</strong>. Membership is approved manually by SEVEN 7. Submit a review request only after contacting the administrator and following the official payment instructions.</p><button disabled={busy||member.membership_status==='payment_review'} onClick={submitPayment}>{busy?'Please wait…':member.membership_status==='payment_review'?'Awaiting manual approval':'I have contacted the admin'}</button></>}
 <button className="seven7-auth-secondary" disabled={busy} onClick={signOut}>Sign out</button></> : <>
 <h1>{mode==='verify'?'Verify your email':mode==='register'?'Create your account':'Sign in'}</h1>
 <p className="seven7-auth-sub">{mode==='verify'?'Enter the six-digit code sent to your inbox.':mode==='login_code'?'Enter the six-digit security code sent after your password was accepted.':mode==='register'?'Register with your email, phone number and password.':'Sign in to manage your SEVEN 7 membership.'}</p>
 {!['verify','login_code'].includes(mode)&&<div className="seven7-auth-switch"><button className={mode==='login'?'is-active':''} onClick={()=>setMode('login')}>Sign in</button><button className={mode==='register'?'is-active':''} onClick={()=>setMode('register')}>Register</button></div>}
 <form onSubmit={e=>{e.preventDefault();mode==='verify'?submitVerify():mode==='login_code'?submitLoginCode():mode==='register'?submitRegister():submitLogin()}}>
 <label>Email address<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} /></label>
 {mode==='register'&&<label>Phone number<input type="tel" autoComplete="tel" required value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+254…" /></label>}
 {mode==='verify'||mode==='login_code'?<label>{mode==='verify'?'Email verification code':'Sign-in security code'}<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="6-digit code" /></label>:<label>Password<input type="password" autoComplete={mode==='register'?'new-password':'current-password'} required minLength={mode==='register'?10:1} value={password} onChange={e=>setPassword(e.target.value)} /></label>}
 {mode==='register'&&<label>Gender<select required value={gender} onChange={e=>setGender(e.target.value)}><option value="">Select gender</option><option value="female">Female</option><option value="male">Male</option><option value="non_binary">Non-binary</option><option value="prefer_not_to_say">Prefer not to say</option></select></label>}
 {mode==='register'&&<label className="seven7-auth-check"><input type="checkbox" checked={notifications} onChange={e=>setNotifications(e.target.checked)}/> Email me SEVEN 7 trading activity notifications. I understand these reflect recorded platform events.</label>}
 <button type="submit" disabled={busy}>{busy?'Please wait…':mode==='verify'?'Verify email':mode==='login_code'?'Verify sign-in code':mode==='register'?'Create account':'Sign in'}</button>
 </form>
 {(mode==='verify'||mode==='login_code')&&<button className="seven7-auth-secondary" disabled={busy} onClick={()=>run(async()=>{if(mode==='login_code'){await request('/api/seven7/login/resend-code',{email,password});setMessage('A new sign-in code was sent.');}else{await request('/api/seven7/resend-otp',{email});setMessage('A new verification code has been requested.')}})}>Resend code</button>}
 <p className="seven7-auth-legal">Passwords are securely hashed. SEVEN 7 does not request or store your Deriv password or private Deriv API token.</p>
 </>}
 {message&&<div className="seven7-auth-message">{message}</div>}{error&&<div className="seven7-auth-error" role="alert">{error}</div>}
 </section><footer>SEVEN 7 · Secure member access</footer></main>;
};
export default MemberPortal;
