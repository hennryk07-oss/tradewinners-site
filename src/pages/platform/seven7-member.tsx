import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import './seven7-member.scss';

type Member = { id:string; email:string; full_name?:string; phone:string; gender:string; role:'member'|'admin'; membership_status:string; email_notifications:boolean };
const request = async (path:string, body?:Record<string,unknown>) => {
 const response = await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'content-type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 const data = await response.json().catch(()=>({error:'Unexpected server response.'}));
 if(!response.ok) throw new Error(data.error || 'Request failed.');
 return data;
};
const MemberPortal = () => {
 const navigate=useNavigate();
 const [mode,setMode] = useState<'login'|'register'|'verify'|'login_code'|'reset_request'|'reset_confirm'>('login');
 const [email,setEmail] = useState('');
 const [fullName,setFullName] = useState('');
 const [confirmPassword,setConfirmPassword] = useState('');
 const [dashboard,setDashboard] = useState<any>(null);
 const [phone,setPhone] = useState('');
 const [gender,setGender] = useState('prefer_not_to_say');
 const [password,setPassword] = useState('');
 const [code,setCode] = useState('');
 const [terms,setTerms] = useState(false);
 const [notifications,setNotifications] = useState(false);
 const [member,setMember] = useState<Member|null>(null);
 const [message,setMessage] = useState('');
 const [error,setError] = useState('');
 const [busy,setBusy] = useState(false);
 useEffect(() => { request('/api/seven7/me').then(async data => { setMember(data.member); if (data.member?.role === 'admin') navigate('/admin'); else { const stats=await request('/api/seven7/dashboard'); setDashboard(stats); } }).catch(() => undefined); }, [navigate]);
 const run = async (task:()=>Promise<void>) => { setBusy(true);setError('');setMessage('');try{await task()}catch(e){setError(e instanceof Error?e.message:'Something went wrong.')}finally{setBusy(false)} };
 const submitLogin = () => run(async()=>{await request('/api/seven7/login',{email,password});setMode('login_code');setCode('');setMessage('A secure six-digit code has been sent to your registered email.')});
 const submitRegister = () => run(async()=>{if(password!==confirmPassword) throw new Error('Passwords do not match.'); await request('/api/seven7/register',{email,full_name:fullName,phone,gender,password,terms_accepted:terms,email_notifications:notifications});setMode('verify');setMessage('Registration received. A six-digit email verification code has been sent.')});
 const submitResetRequest = () => run(async()=>{await request('/api/seven7/password-reset/request',{email});setMode('reset_confirm');setCode('');setMessage('If the account exists, a password reset code has been sent to the registered email.');});
 const submitResetConfirm = () => run(async()=>{if(password!==confirmPassword) throw new Error('Passwords do not match.');await request('/api/seven7/password-reset/confirm',{email,code,password});setMode('login');setPassword('');setConfirmPassword('');setCode('');setMessage('Password updated. Sign in with your new password.');});
 const submitVerify = () => run(async()=>{await request('/api/seven7/verify-email',{email,code});setMode('login');setCode('');setPassword('');setMessage('Email verified. Now sign in with your password; a separate login security code will be sent.')});
 const isNewPasswordMode = mode === 'register' || mode === 'reset_confirm';
 const submitLoginCode = () => run(async()=>{const data=await request('/api/seven7/login/verify',{email,code});setMember(data.member);const stats=await request('/api/seven7/dashboard');setDashboard(stats);setMessage('Login verified successfully.')});
 const submitPayment = () => run(async()=>{const data=await request('/api/seven7/payment-request',{note:'Member requests manual $20 membership review.'});setMember({...member!,membership_status:'payment_review'});setMessage(data.message)});
 const signOut = () => run(async()=>{await request('/api/seven7/logout',{});setMember(null);setMode('login');setPassword('');setCode('');setMessage('You are signed out.')});
 return <main className="seven7-auth-page"><header><Link to="/" className="seven7-auth-brand">SEVEN <b>7</b></Link><Link to="/" className="seven7-auth-back">Back to platform</Link></header><section className="seven7-auth-card">
 <div className="seven7-auth-kicker">SEVEN 7 · MEMBER ACCESS</div>
 {member ? (
  <>
   <h1>Welcome, {member.full_name || member.email}</h1>
   <p className="seven7-auth-sub">{member.email}</p>
   <div className="seven7-member-status"><span>Membership status</span><strong>{member.membership_status.replace('_',' ')}</strong></div>
   {member.role === 'admin' ? (
    <p>Administrator access is active. <Link to="/admin">Open the private admin dashboard</Link>.</p>
   ) : (
    <>
     <section className="seven7-member-dashboard">
      <h2>Your trading history</h2>
      <p>Joined: {dashboard?.joined_at ? new Date(dashboard.joined_at).toLocaleDateString() : '—'} · Last seen: {dashboard?.last_seen_at ? new Date(dashboard.last_seen_at).toLocaleString() : '—'}</p>
      <div className="seven7-member-metrics">
       <div><small>Lifetime net P/L</small><strong>{Number(dashboard?.lifetime?.net_profit || 0).toFixed(2)} USD</strong></div>
       <div><small>Wins 🏆</small><strong>{dashboard?.lifetime?.wins || 0}</strong></div>
       <div><small>Losses</small><strong>{dashboard?.lifetime?.losses || 0}</strong></div>
       <div><small>Settled trades</small><strong>{dashboard?.lifetime?.settled_trades || 0}</strong></div>
      </div>
      <h3>Daily · last 7 days</h3>
      {(dashboard?.daily || []).map((r:any)=><p key={r.period}>{r.period} · 🏆 {r.wins} wins · {r.losses} losses · {Number(r.net_profit).toFixed(2)} USD</p>)}
      <h3>Weekly · last 8 weeks</h3>
      {(dashboard?.weekly || []).map((r:any)=><p key={r.period}>{r.period} · 🏆 {r.wins} wins · {r.losses} losses · {Number(r.net_profit).toFixed(2)} USD</p>)}
      <small>{dashboard?.performance_source}</small>
     </section>
     {member.membership_status === 'active' ? <button onClick={()=>navigate('/')}>Choose a bot</button> : (
      <>
       <h2>$20 USD · Premium membership</h2>
       <p>After your $20 payment is made using the administrator's official instructions, submit a review request. Access is granted only after manual approval.</p>
       <p className="seven7-auth-legal">SEVEN 7 WhatsApp contact and payment instructions have not yet been configured. Wait for official instructions and do not send money to unverified numbers.</p>
       <button disabled={busy || member.membership_status === 'payment_review'} onClick={submitPayment}>{busy ? 'Please wait…' : member.membership_status === 'payment_review' ? 'Awaiting manual approval' : 'I have contacted the admin'}</button>
      </>
     )}
    </>
   )}
   <button className="seven7-auth-secondary" disabled={busy} onClick={signOut}>Sign out</button>
  </>
 ) : (
 <>
 <h1>{mode==='verify'?'Verify your email':mode==='register'?'Create your account':mode==='login_code'?'Enter your security code':mode==='reset_request'?'Forgot password':mode==='reset_confirm'?'Set a new password':'Sign in'}</h1>
 <p className="seven7-auth-sub">{mode==='verify'?'Confirm your email address with the code sent to your inbox.':mode==='register'?'Create your secure SEVEN 7 profile. All required fields must be completed.':mode==='login_code'?'For your protection, enter the six-digit one-time code sent after your password was accepted.':mode==='reset_request'?'Enter your account email to receive a secure reset code.':mode==='reset_confirm'?'Enter the reset code and choose a new strong password.':'Sign in with your email and password. A separate email security code is required.'}</p>
 {mode!=='verify'&&mode!=='login_code'&&mode!=='reset_confirm'&&<div className="seven7-auth-switch"><button className={mode==='login'?'is-active':''} onClick={()=>setMode('login')}>Sign in</button><button className={mode==='register'?'is-active':''} onClick={()=>setMode('register')}>Register</button></div>}
 <form onSubmit={e=>{e.preventDefault();mode==='verify'?submitVerify():mode==='login_code'?submitLoginCode():mode==='register'?submitRegister():mode==='reset_request'?submitResetRequest():mode==='reset_confirm'?submitResetConfirm():submitLogin()}}>
 {mode!=='login_code'&&<label>Email address<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} /></label>}
 {mode==='register'&&<><label>Full name<input type="text" autoComplete="name" minLength={2} maxLength={100} required value={fullName} onChange={e=>setFullName(e.target.value)} /></label><label>Phone number<input type="tel" autoComplete="tel" required value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+254 7XX XXX XXX" pattern="\\+[1-9][0-9]{7,14}" /></label><label>Gender<select required value={gender} onChange={e=>setGender(e.target.value)}><option value="prefer_not_to_say">Prefer not to say</option><option value="woman">Woman</option><option value="man">Man</option><option value="non_binary">Non-binary</option></select></label></>}
 {mode==='verify'||mode==='login_code'||mode==='reset_confirm'||mode==='reset_request'?<label>{mode==='verify'?'Email verification code':mode==='reset_confirm'?'Password reset code':'🔐 Login security code'}<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="6-digit code" /></label>:<label>Password<input type="password" autoComplete={isNewPasswordMode?'new-password':'current-password'} required minLength={isNewPasswordMode?12:1} pattern={isNewPasswordMode?"(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{12,128}":undefined} value={password} onChange={e=>setPassword(e.target.value)} /></label>}
 {mode==='reset_confirm'&&<label>Confirm new password<input type="password" autoComplete="new-password" required minLength={12} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} /></label>}
 {mode==='register'&&<><label>Password confirmation<input type="password" autoComplete="new-password" required minLength={12} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} /></label><label className="seven7-auth-check"><input type="checkbox" checked={notifications} onChange={e=>setNotifications(e.target.checked)}/> I want to receive SEVEN 7 trading activity emails. These reflect recorded platform events.</label>
 <div className="seven7-terms"><label className="seven7-auth-check"><input type="checkbox" required checked={terms} onChange={e=>setTerms(e.target.checked)}/> I have read and agree to the SEVEN 7 Terms and Conditions.</label><details><summary>Read Terms and Conditions</summary><ol><li>You must be at least 18 years old and legally permitted to use Deriv services in your location.</li><li>SEVEN 7 membership costs USD $20. Payment is reviewed manually. Access begins only after approval; a request is not proof of payment.</li><li>Smart Trader Diamond is an automated trading tool. Trading involves risk. You can lose your entire stake. No profit, win rate, income or return is guaranteed.</li><li>Demo accounts use virtual funds. Real accounts risk your own money. Start on Demo and only trade funds you can afford to lose.</li><li>You authorize Deriv directly through its official OAuth flow. SEVEN 7 will not ask for your Deriv password or private API token.</li><li>Public performance figures, if shown, are aggregated from platform-recorded trade events and may be incomplete; they are not independently audited statements.</li><li>Your email, phone and profile details are used to operate membership, security and support. Never share login codes or passwords.</li><li>SEVEN 7 may suspend access for security, abuse or legal compliance. You remain responsible for reviewing trades and controlling your Deriv account.</li></ol><p>By checking the agreement box, you confirm that you understand the trading risks and accept these terms.</p></details></div></>}
 <button type="submit" disabled={busy|| (mode==='register'&&!terms)}>{busy?'Please wait…':mode==='verify'?'Verify email':mode==='login_code'?'Verify code and continue':mode==='register'?'Create account':mode==='reset_request'?'Send reset code':mode==='reset_confirm'?'Update password':'Continue to security code'}</button>
 </form>
 {mode==='login'&&<button type="button" className="seven7-auth-secondary" onClick={()=>setMode('reset_request')}>Forgot password?</button>}
 {(mode==='verify'||mode==='login_code'||mode==='reset_confirm')&&<button className="seven7-auth-secondary" disabled={busy} onClick={()=>{setMode('login');setCode('');setMessage('Please sign in again to request a fresh security code.')}}>Back to sign in</button>}
 <p className="seven7-auth-legal">Passwords are securely hashed. Login codes expire after 10 minutes. SEVEN 7 never asks for your Deriv password or private Deriv API token.</p>
 </>)}
 {message&&<div className="seven7-auth-message">{message}</div>}{error&&<div className="seven7-auth-error" role="alert">{error}</div>}
 </section><footer>SEVEN 7 · Secure member access · Trading involves risk</footer></main>;
};
export default MemberPortal;