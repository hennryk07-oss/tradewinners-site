import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';

type Customer = { id: string; status: string; created_at: string; activated_at: string | null; expires_at: string | null };

const SmartTraderAdmin = () => {
 const [ownerCode,setOwnerCode]=useState('');
 const [authorized,setAuthorized]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [customers,setCustomers]=useState<Customer[]>([]);
 const [issuedCode,setIssuedCode]=useState('');
 const [message,setMessage]=useState('');
 const [renewId,setRenewId]=useState('');
 const [vipCode,setVipCode]=useState('');
 const [vipBot,setVipBot]=useState('');
 const [vipMessage,setVipMessage]=useState('');
 const [fxInput,setFxInput]=useState('');
 const [fxStatus,setFxStatus]=useState('');
 const [adminCustomerId,setAdminCustomerId]=useState('');
 const [adminBot,setAdminBot]=useState('smart-trader');
 const [adminAction,setAdminAction]=useState('grant');
 const [entitlementStatus,setEntitlementStatus]=useState('');

 const refresh=async()=>{
  const [ownerResponse,listResponse]=await Promise.all([
   fetch('/api/smart-trader/access',{credentials:'same-origin',cache:'no-store'}),
   fetch('/api/smart-trader/customer-access/admin',{credentials:'same-origin',cache:'no-store'})
  ]);
  const ownerData=await ownerResponse.json().catch(()=>({}));
  if(!ownerResponse.ok||ownerData.authorized!==true){setAuthorized(false);return;}
  setAuthorized(true);
  const catalogResponse=await fetch('/api/bot-store/catalog',{credentials:'same-origin',cache:'no-store'});
  if(catalogResponse.ok){const catalog=await catalogResponse.json().catch(()=>({}));if(catalog.kes_per_usd)setFxInput(String(catalog.kes_per_usd));}

  if(listResponse.ok){const data=await listResponse.json().catch(()=>({}));setCustomers(Array.isArray(data.customers)?data.customers:[]);}
 };
 useEffect(()=>{void refresh().catch(()=>setError('Unable to check owner access.'));},[]);
 const unlock=async(event:React.FormEvent)=>{
  event.preventDefault();setBusy(true);setError('');
  try{
   const response=await fetch('/api/smart-trader/access',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({code:ownerCode})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Owner sign-in failed.');
   setOwnerCode('');await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Owner sign-in failed.');}
  finally{setBusy(false);}
 };

 const saveFxRate=async(event:React.FormEvent)=>{event.preventDefault();setFxStatus('Saving…');try{const response=await fetch('/api/bot-store/settings',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({kes_per_usd:Number(fxInput)})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Could not save exchange rate.');setFxInput(String(data.kes_per_usd));setFxStatus('Exchange rate saved.');}catch(e){setFxStatus(e instanceof Error?e.message:'Could not save exchange rate.');}};
 const saveEntitlement=async(event:React.FormEvent)=>{event.preventDefault();setEntitlementStatus('Saving…');try{const response=await fetch('/api/bot-store/admin-entitlement',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({customer_id:adminCustomerId.trim(),bot:adminBot,action:adminAction})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Could not update bot access.');setEntitlementStatus('Access '+adminAction+' successful.');}catch(e){setEntitlementStatus(e instanceof Error?e.message:'Could not update access.');}};
 const generateVipCode=async(bot:'smart-trader'|'hybrid-ai'|'flash-ai')=>{setVipCode('');setVipBot(bot);setVipMessage('');try{const response=await fetch('/api/vip-bots/access',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({action:'generate',bot})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Could not generate VIP code.');setVipCode(data.code||'');setVipMessage('New '+bot.replace('-',' ')+' code created. Copy it now; it is displayed only once.');}catch(e){setVipMessage(e instanceof Error?e.message:'Code generation failed.');}};
 const action=async(kind:'create'|'renew'|'suspend'|'revoke',customerId?:string)=>{
  if(kind==='renew'&&!window.confirm('Confirm you have manually received and verified KES 2,500 before issuing this renewal code.'))return;
  setMessage('');setIssuedCode('');
  try{
   const response=await fetch('/api/smart-trader/customer-access/admin',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({action:kind,...(customerId?{customer_id:customerId}:{})})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Admin action failed.');
   if(data.code)setIssuedCode(data.code);
   setMessage(data.code?'Copy this one-time code now. It will not be shown again.':'Customer access updated.');
   await refresh();
  }catch(e){setMessage(e instanceof Error?e.message:'Admin action failed.');}
 };
 return <main style={{minHeight:'100vh',padding:'28px 18px',background:'#f4f7f4',color:'#1e3025'}}>
  <div style={{maxWidth:900,margin:'0 auto'}}>
   <nav style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:24}}><Link to='/' style={{color:'#168044',fontWeight:800}}>← SEVEN 7 homepage</Link><Link to='/smart-trader' style={{color:'#168044'}}>SmartTrader Diamond</Link></nav>
   <section style={{padding:24,borderRadius:18,background:'#fff',border:'1px solid #dce7df',boxShadow:'0 16px 40px #173b2510'}}>
    <small style={{color:'#168044',fontWeight:900,letterSpacing:'.13em'}}>PRIVATE OWNER AREA</small><h1 style={{margin:'8px 0 6px',color:'#145c38'}}>SmartTrader Customer Access</h1><p style={{color:'#68786d',fontSize:13}}>Owner access is separate and is not affected by customer expiry. Verify manual KES 2,500 renewal payment before issuing a new code.</p>
    {!authorized?<form onSubmit={unlock} style={{display:'grid',gap:12,maxWidth:440}}><label htmlFor='owner-code'>Private owner access code</label><input id='owner-code' type='password' autoComplete='current-password' value={ownerCode} onChange={e=>setOwnerCode(e.target.value)} required minLength={32} placeholder='Enter your private owner code' style={{padding:13,border:'1px solid #cbd8ce',borderRadius:9}}/><button disabled={busy} style={{padding:13,border:0,borderRadius:9,background:'#168044',color:'#fff',fontWeight:900}}>{busy?'VERIFYING…':'OWNER SIGN IN'}</button>{error&&<p role='alert' style={{color:'#b42318'}}>{error}</p>}</form>:<>

     <section style={{margin:'20px 0',padding:18,border:'1px solid #dce7df',borderRadius:14,background:'#f8fbf8'}}>
      <h2 style={{margin:'0 0 12px',color:'#145c38'}}>Store checkout settings</h2>
      <p style={{color:'#68786d',fontSize:13}}>Set the KSh amount per US dollar used for all new M-Pesa checkouts.</p>
      <form onSubmit={saveFxRate} style={{display:'grid',gap:10,maxWidth:420}}>
       <label htmlFor='admin-fx-rate'>KSh per USD</label><input id='admin-fx-rate' type='number' min='1' max='1000' step='0.01' value={fxInput} onChange={e=>setFxInput(e.target.value)} required style={{padding:12,border:'1px solid #cbd8ce',borderRadius:9}}/>
       <button type='submit' style={{padding:12,border:0,borderRadius:9,background:'#168044',color:'#fff',fontWeight:900}}>Save exchange rate</button>
       {fxStatus&&<small role='status'>{fxStatus}</small>}
      </form>
      <div style={{marginTop:22}}>
       <h3 style={{margin:'0 0 10px'}}>Manual bot access</h3>
       <form onSubmit={saveEntitlement} style={{display:'grid',gap:10,maxWidth:520}}>
        <label htmlFor='admin-customer-id'>Customer reference</label><input id='admin-customer-id' value={adminCustomerId} onChange={e=>setAdminCustomerId(e.target.value)} placeholder='Customer ID' required style={{padding:12,border:'1px solid #cbd8ce',borderRadius:9}}/>
        <select value={adminBot} onChange={e=>setAdminBot(e.target.value)} style={{padding:12,border:'1px solid #cbd8ce',borderRadius:9}}><option value='smart-trader'>Smart Trader</option><option value='classic-bot'>Classic Bot</option><option value='speed-bot'>Speed Bot</option><option value='spin-bot'>Spin Bot</option><option value='hybrid-ai'>Hybrid AI</option><option value='flash-ai'>Flash AI</option><option value='ai-bot'>AI Bot</option></select>
        <select value={adminAction} onChange={e=>setAdminAction(e.target.value)} style={{padding:12,border:'1px solid #cbd8ce',borderRadius:9}}><option value='grant'>Grant access</option><option value='revoke'>Revoke access</option></select>
        <button type='submit' style={{padding:12,border:0,borderRadius:9,background:'#168044',color:'#fff',fontWeight:900}}>Apply access</button>
        {entitlementStatus&&<small role='status'>{entitlementStatus}</small>}
       </form>
      </div>
     </section>
     <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',margin:'20px 0'}}><button onClick={()=>void action('create')} style={{padding:'12px 16px',border:0,borderRadius:9,background:'#168044',color:'#fff',fontWeight:900}}>ISSUE NEW CUSTOMER CODE</button><span style={{color:'#68786d',fontSize:12}}>{customers.length}/20 customer places allocated</span></div>
     <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:18}}><input aria-label='Customer ID for renewal' placeholder='Customer ID for renewal' value={renewId} onChange={e=>setRenewId(e.target.value)} style={{flex:'1 1 260px',padding:12,border:'1px solid #cbd8ce',borderRadius:9}}/><button onClick={()=>renewId.trim()&&void action('renew',renewId.trim())} style={{padding:'12px 16px',border:0,borderRadius:9,background:'#b98736',color:'#211708',fontWeight:900}}>ISSUE RENEWAL CODE · KES 2,500</button></div>
     {issuedCode&&<p style={{padding:14,borderRadius:10,background:'#edf7ef',overflowWrap:'anywhere'}}><b>One-time customer code:</b> <code>{issuedCode}</code></p>}
     {message&&<p role='status'>{message}</p>}
     <section style={{margin:'26px 0',padding:18,border:'1px solid #e4d6b3',borderRadius:14,background:'#fffcf5'}}>
      <small style={{color:'#9a712d',fontWeight:900,letterSpacing:'.14em'}}>SEVEN 7 · VIP BOT KEYS</small>
      <h2 style={{margin:'7px 0',color:'#26374b'}}>Generate separate bot master codes</h2>
      <p style={{color:'#68786d',fontSize:12,lineHeight:1.7}}>Each bot has its own independent code. Generating a replacement immediately invalidates the previous code and existing sessions for that bot. Copy each code and share it only with its intended user.</p>
      <div style={{display:'flex',gap:9,flexWrap:'wrap'}}>
       <button onClick={()=>void generateVipCode('smart-trader')} style={{padding:'11px 14px',border:0,borderRadius:8,background:'#147e70',color:'#fff',fontWeight:800}}>Generate Smart Trader VIP</button>
       <button onClick={()=>void generateVipCode('hybrid-ai')} style={{padding:'11px 14px',border:0,borderRadius:8,background:'#bd813d',color:'#fff',fontWeight:800}}>Generate Hybrid AI VIP</button>
       <button onClick={()=>void generateVipCode('flash-ai')} style={{padding:'11px 14px',border:0,borderRadius:8,background:'#397fca',color:'#fff',fontWeight:800}}>Generate Flash AI VIP</button>
      </div>
      {vipMessage&&<p role="status" style={{marginTop:12,color:'#35475e'}}>{vipMessage}</p>}
      {vipCode&&<div style={{marginTop:10,padding:14,borderRadius:9,background:'#fff',border:'1px solid #e4d6b3'}}><b>{vipBot.toUpperCase()} MASTER CODE</b><code style={{display:'block',marginTop:8,fontSize:14,overflowWrap:'anywhere'}}>{vipCode}</code><button onClick={()=>{void navigator.clipboard?.writeText(vipCode);setVipMessage('Code copied. Store it securely; it will not be displayed again.');}} style={{marginTop:10,padding:'9px 12px',border:0,borderRadius:7,background:'#102b43',color:'#fff'}}>Copy code</button></div>}
     </section>
     <h2 style={{fontSize:17,color:'#145c38'}}>Customer accounts</h2>
     <div style={{display:'grid',gap:9}}>{customers.map(c=><article key={c.id} style={{padding:13,border:'1px solid #dce7df',borderRadius:10,display:'grid',gap:6}}><code style={{overflowWrap:'anywhere'}}>{c.id}</code><b>{c.status}</b><small style={{color:'#68786d'}}>Expires: {c.expires_at||'Not activated'}</small><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button onClick={()=>void action('renew',c.id)}>Renew after payment</button><button onClick={()=>void action('suspend',c.id)}>Suspend</button><button onClick={()=>void action('revoke',c.id)}>Revoke</button></div></article>)}</div>
    </>}
   </section>
  </div>
 </main>;
};
export default SmartTraderAdmin;
