import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';
import './platform-install.scss';
import './platform-redesign.scss';

type Bot = { title: string; eyebrow: string; description: string; href: string; guidePath: string; accent: string; symbol: string; tier: 'VIP' | 'FREE'; botKey?: string; priceUsd: number | null; features: string[] };
const bots: Bot[] = [
 { title:'Smart Trader', eyebrow:'INTELLIGENT TRADING WORKSPACE', description:'A dedicated workspace for Smart Trader tools, live market data and controlled execution.', href:'/smart-trader', guidePath:'/learn/smart-trader.html', accent:'mint', symbol:'S', tier:'VIP', botKey:'smart-trader', priceUsd:30, features:['Dedicated trading dashboard','Live Deriv connection','Session controls'] },
 { title:'Hybrid AI', eyebrow:'OVER 2 · PREDICTION SIGNAL 1 OR 0', description:'Hybrid AI uses a fresh prediction signal digit 1 or 0 to trigger a two-tick Over 2 contract.', href:'/smart-trader?bot=hybrid', guidePath:'/learn/hybrid-ai.html', accent:'orange', symbol:'H', tier:'FREE', botKey:'hybrid-ai', priceUsd:null, features:['Fixed Digit Over 2 strategy','Prediction signal digit 1 or 0','Two-tick background execution'] },
 { title:'Flash AI', eyebrow:'UNDER 8 · DOUBLE 9 CONFIRMATION', description:'Flash AI waits for one live digit 9, confirms with the next consecutive live 9, then requests a one-tick Under 8 contract.', href:'/even-odd', guidePath:'/learn/flash-ai.html', accent:'blue', symbol:'ϟ', tier:'FREE', botKey:'flash-ai', priceUsd:null, features:['First live 9 arms confirmation','Second consecutive live 9 triggers Under 8','Fixed stake · one open contract'] },
 { title:'SPEED BOT', eyebrow:'UNDER 7 · ONE-TICK EXECUTION', description:'Speed Bot trades a fixed Under 7 contract from a fresh qualifying live tick. No automatic switch to Over 2.', href:'/robot-bot', guidePath:'/learn/speed-bot.html', accent:'mint', symbol:'⚡', tier:'FREE', botKey:'speed-bot', priceUsd:null, features:['Fixed DIGITUNDER barrier 7','Fast one-tick execution','Live Deriv feed · duplicate-trade protection'] },
 { title:'CLASSIC BOT', eyebrow:'DIFFERS 9 · DIGIT 9 ENTRY', description:'Classic Bot waits for a fresh live last digit 9, then buys a one-tick Digit Differs 9 contract.', href:'/classic-bot', guidePath:'/learn/classic-bot.html', accent:'blue', symbol:'C', tier:'FREE', botKey:'classic-bot', priceUsd:null, features:['Fixed DIGITDIFF barrier 9','Only fresh digit 9 triggers entry','13 volatility indices · risk controls'] },
 { title:'SPIN BOT', eyebrow:'YOUR PREDICTION · ONE SPIN', description:'Choose a Deriv contract and volatility market, then spin to reveal the real settled trade result.', href:'/spin-bot', guidePath:'/learn/spin-bot.html', accent:'violet', symbol:'◎', tier:'FREE', botKey:'spin-bot', priceUsd:null, features:['Even / Odd · Over / Under · Rise / Fall','13 volatility indices','Stake, stop-loss and take-profit settings'] },
];

const BotArtwork = ({bot}:{bot:Bot}) => {
 const positions:Record<string,string> = {'Smart Trader':'0% 0%','Hybrid AI':'0% 100%','Flash AI':'100% 100%'};
 const photoArt:Record<string,string> = {'SPIN BOT':'https://www.spinningdesigns.com/cdn/shop/files/Retro_24_Table_Stand.png?v=1755955082&width=1445','AI BOT':'https://images.pexels.com/photos/18799044/pexels-photo-18799044/free-photo-of-portrait-of-a-humanoid-robot.jpeg?auto=compress&dpr=1&w=1260'};
 if (positions[bot.title]) return <div className={'s7-art s7-art--'+bot.accent+' s7-art--character'} style={{backgroundImage:"url('/images/bots/bot-characters.webp')",backgroundSize:'200% 200%',backgroundPosition:positions[bot.title],backgroundRepeat:'no-repeat'}} aria-hidden="true"/>;
 if (bot.title==='SPEED BOT') return <div className={'s7-art s7-art--'+bot.accent+' s7-art--rocket'} aria-hidden="true"><span>🚀</span></div>;
 if (photoArt[bot.title]) return <div className={'s7-art s7-art--'+bot.accent+' s7-art--character s7-art--portrait s7-art--photo-'+(bot.title==='SPIN BOT'?'wheel':'robot')} style={{backgroundImage:`url('${photoArt[bot.title]}')`}} aria-hidden="true"/>;
 return <div className={'s7-art s7-art--'+bot.accent} aria-hidden="true"><div className="s7-art-orbit s7-art-orbit--one"/><div className="s7-art-orbit s7-art-orbit--two"/><div className="s7-art-spark s7-art-spark--one">✦</div><div className="s7-art-spark s7-art-spark--two">✧</div><div className="s7-art-core"><span>{bot.symbol}</span><small>SEVEN 7</small></div><div className="s7-art-chip">{bot.title.toUpperCase()}</div></div>;
};

const Platform = () => {
 const [menuOpen,setMenuOpen] = useState(false);
 const offerDeadline = new Date('2026-12-23T23:59:59+03:00').getTime();
 const [offerTimeLeft,setOfferTimeLeft] = useState(() => Math.max(0,offerDeadline-Date.now()));
 useEffect(()=>{
  const updateCountdown=()=>setOfferTimeLeft(Math.max(0,offerDeadline-Date.now()));
  updateCountdown();
  const timer=window.setInterval(updateCountdown,1000);
  return ()=>window.clearInterval(timer);
 },[]);
 const [isAdmin,setIsAdmin] = useState(false);
 const [ownerLoginOpen,setOwnerLoginOpen] = useState(false);
 const [ownerCode,setOwnerCode] = useState('');
 const [ownerLoginBusy,setOwnerLoginBusy] = useState(false);
 const [ownerLoginError,setOwnerLoginError] = useState('');
 const [pendingBot,setPendingBot] = useState<Bot|null>(null);
 const [selectedBot,setSelectedBot] = useState<Bot|null>(null);
 const [apkComingSoonOpen,setApkComingSoonOpen] = useState(false);
 const [botVideoComingSoonOpen,setBotVideoComingSoonOpen] = useState(false);
 const [kesPerUsd,setKesPerUsd] = useState<number|null>(null);
 const [darajaReady,setDarajaReady] = useState(false);
 const [storeCustomerId,setStoreCustomerId] = useState('');
 const [adminCustomerId,setAdminCustomerId] = useState('');
 const [adminBot,setAdminBot] = useState('smart-trader');
 const [adminAction,setAdminAction] = useState('grant');
 const [adminEntitlementStatus,setAdminEntitlementStatus] = useState('');
 const [fxInput,setFxInput] = useState('');
 const [fxSaveStatus,setFxSaveStatus] = useState('');
 const [checkoutPhone,setCheckoutPhone] = useState('');
 const [checkoutError,setCheckoutError] = useState('');
 const [checkoutBusy,setCheckoutBusy] = useState(false);
 const [checkoutOrderId,setCheckoutOrderId] = useState('');
 const [checkoutStatus,setCheckoutStatus] = useState('');

 useEffect(() => {
  fetch('/api/bot-store/catalog',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(data?.kes_per_usd){setKesPerUsd(Number(data.kes_per_usd));setFxInput(String(data.kes_per_usd));}if(data?.customer_id)setStoreCustomerId(String(data.customer_id));setDarajaReady(data?.daraja_configured===true);}).catch(()=>{});
  let active = true;
  fetch('/api/smart-trader/access',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(active)setIsAdmin(data?.authorized===true)}).catch(()=>{if(active)setIsAdmin(false)});
  void Promise.all(bots.filter(bot=>bot.tier==='VIP'&&bot.botKey).map(async bot=>{
   try { const r=await fetch('/api/vip-bots/access?bot='+encodeURIComponent(bot.botKey||''),{credentials:'same-origin',cache:'no-store'}); const data=r.ok?await r.json():null; if(active&&data?.authorized){/* Workspace access is verified again on navigation. */} } catch { /* Server verification remains authoritative. */ }
  }));
  return ()=>{active=false};
 },[]);


 useEffect(()=>{
  if(!checkoutOrderId)return;
  let active=true;
  const check=async()=>{
   try{const r=await fetch('/api/bot-store/order?id='+encodeURIComponent(checkoutOrderId),{credentials:'same-origin',cache:'no-store'});const data=await r.json();if(!active)return;setCheckoutStatus(data.status||'pending');if(data.status==='paid'&&pendingBot){const selected=pendingBot;setPendingBot(null);setCheckoutOrderId('');window.location.assign(selected.href);}else if(data.status==='failed'){setCheckoutError('Payment was not completed. You can try again.');setCheckoutOrderId('');}}catch{/* keep polling while the order is pending */}
  };
  void check();const timer=window.setInterval(check,4000);return()=>{active=false;window.clearInterval(timer)};
 },[checkoutOrderId,pendingBot]);

 const openBot=async(bot:Bot)=>{
  if(bot.priceUsd===null||!bot.botKey){window.location.assign(bot.href);return;}
  try{
   const [r,customerResponse,ownerResponse]=await Promise.all([
    fetch('/api/vip-bots/access?bot='+encodeURIComponent(bot.botKey),{credentials:'same-origin',cache:'no-store'}),
    bot.botKey==='smart-trader'?fetch('/api/smart-trader/customer-access/status',{credentials:'same-origin',cache:'no-store'}):Promise.resolve(null),
    fetch('/api/smart-trader/access',{credentials:'same-origin',cache:'no-store'})
   ]);
   const data=r.ok?await r.json():null;
   const customerData=customerResponse?.ok?await customerResponse.json():null;
   const ownerData=ownerResponse.ok?await ownerResponse.json():null;
   if(data?.authorized||customerData?.authorized||ownerData?.authorized===true){window.location.assign(bot.href);return;}
   setPendingBot(bot);setCheckoutPhone('');setCheckoutError('');setCheckoutOrderId('');setCheckoutStatus('');
  }catch{setPendingBot(bot);setCheckoutError('Could not verify access. Please try again.');}
 };

 useEffect(()=>{
  const requestedKey=new URLSearchParams(window.location.search).get('vip');
  if(!requestedKey)return;
  const requestedBot=bots.find(bot=>bot.botKey===requestedKey&&bot.priceUsd!==null);
  if(requestedBot)void openBot(requestedBot);
 },[]);

 const submitOwnerLogin=async(event:React.FormEvent)=>{
  event.preventDefault();if(ownerLoginBusy)return;
  setOwnerLoginBusy(true);setOwnerLoginError('');
  try{
   const r=await fetch('/api/smart-trader/access',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({code:ownerCode})});
   const data=await r.json().catch(()=>({}));
   if(!r.ok||data?.authorized!==true)throw new Error(data.error||'Owner sign-in failed. Check the access code.');
   setIsAdmin(true);setOwnerLoginOpen(false);setOwnerCode('');setOwnerLoginError('');
  }catch(error){setOwnerLoginError(error instanceof Error?error.message:'Owner sign-in failed.');}
  finally{setOwnerLoginBusy(false);}
 };
 const saveFxRate=async(event:React.FormEvent)=>{
  event.preventDefault();setFxSaveStatus('Saving…');
  try{const r=await fetch('/api/bot-store/settings',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({kes_per_usd:Number(fxInput)})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Could not save exchange rate');setKesPerUsd(Number(data.kes_per_usd));setFxSaveStatus('Exchange rate saved.');}
  catch(error){setFxSaveStatus(error instanceof Error?error.message:'Could not save exchange rate.');}
 };
 const saveAdminEntitlement=async(event:React.FormEvent)=>{
  event.preventDefault();setAdminEntitlementStatus('Saving…');
  try{const r=await fetch('/api/bot-store/admin-entitlement',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({customer_id:adminCustomerId.trim(),bot:adminBot,action:adminAction})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Could not update bot access');setAdminEntitlementStatus('Access '+adminAction+' successful.');}
  catch(error){setAdminEntitlementStatus(error instanceof Error?error.message:'Could not update access.');}
 };
 const startCheckout=async(event:React.FormEvent)=>{
  event.preventDefault();if(!pendingBot?.botKey||checkoutBusy)return;
  setCheckoutBusy(true);setCheckoutError('');
  try{
   const r=await fetch('/api/bot-store/checkout',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({bot:pendingBot.botKey,phone:checkoutPhone})});
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(data.error||'Could not start M-Pesa checkout.');
   if(data.authorized){window.location.assign(pendingBot.href);return;}
   setCheckoutOrderId(data.order_id);setCheckoutStatus('pending');
  }catch(error){setCheckoutError(error instanceof Error?error.message:'Checkout failed.');}
  finally{setCheckoutBusy(false);}
 };

 return <main className="s7-home" id="home">
  <div className="s7-falling-decor" aria-hidden="true">
   <span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span><span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span><span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span><span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span>
   <span className="s7-fall s7-fall--gift">🎁</span><span className="s7-fall s7-fall--gift">🎄</span><span className="s7-fall s7-fall--gift">🎁</span>
  </div>
  <div className="s7-lightning-rain" aria-hidden="true"><span className="s7-lightning-bolt s7-lightning-bolt--one"/><span className="s7-lightning-bolt s7-lightning-bolt--two"/><span className="s7-lightning-bolt s7-lightning-bolt--three"/></div>
  <div className="s7-market-ticker" aria-label="SEVEN 7 trading workspaces">
   <div className="s7-market-ticker-track"><span>SEVEN 7 <b>● PLATFORM</b></span><span>SMART TRADER <b>◆ WORKSPACE</b></span><span>HYBRID AI <b>◆ OVER 2 · 2 TICKS</b></span><span>FLASH AI <b>◆ DOUBLE 9 · UNDER 8</b></span><span>SPEED BOT <b>⚡ AUTO RISE / FALL</b></span><span>CLASSIC BOT <b>◆ DIGIT MATCH · TARGETS 2–9</b></span><span>SPIN BOT <b>◎ REAL CONTRACT RESULT</b></span><span>SEVEN DEDICATED WORKSPACES <b>✦</b></span><span>SEVEN 7 <b>● PLATFORM</b></span><span>SMART TRADER <b>◆ WORKSPACE</b></span><span></span><span>HYBRID AI <b>◆ OVER 2 · 2 TICKS</b></span><span>FLASH AI <b>◆ DOUBLE 9 · UNDER 8</b></span><span>SPEED BOT <b>⚡ DIGIT 9 · UNDER 8</b></span><span>SPIN BOT <b>◎ REAL CONTRACT RESULT</b></span></div>
  </div>
  <header className="s7-header">
   <Link to="/" className="s7-brand" aria-label="SEVEN 7 home" onClick={()=>setMenuOpen(false)}><span className="s7-brand-mark">7</span><span><strong>SEVEN 7</strong><small>TRADEWINNERS PLATFORM</small></span></Link>
   <button className="s7-menu-toggle" type="button" aria-label="Toggle navigation" aria-expanded={menuOpen} onClick={()=>setMenuOpen(v=>!v)}><span aria-hidden="true">🛖</span></button>
   <nav className={'s7-nav '+(menuOpen?'is-open':'')} aria-label="Main navigation"><a href="#home" onClick={()=>setMenuOpen(false)}>Home</a><a href="#bots" onClick={()=>setMenuOpen(false)}>Trading bots</a><a href="#christmas" onClick={()=>setMenuOpen(false)}>Christmas offers</a><a href="#support" onClick={()=>setMenuOpen(false)}>Support</a><Link to="/funds" onClick={()=>setMenuOpen(false)}>Funds history</Link>{isAdmin?<Link to="/smart-trader-admin" onClick={()=>setMenuOpen(false)}>Admin centre</Link>:<button type="button" className="s7-nav-owner" onClick={()=>{setOwnerLoginError('');setOwnerLoginOpen(true);setMenuOpen(false);}}>Owner sign in</button>}</nav>
   <a className="s7-header-cta" href="#bots">Explore bots <span>↗</span></a>
  </header>

  <section className="s7-hero">
   <div className="s7-hero-decoration s7-hero-decoration--a">✦</div><div className="s7-hero-decoration s7-hero-decoration--b">✧</div><div className="s7-hero-decoration s7-hero-decoration--c">✦</div>
   <div className="s7-hero-copy"><div className="s7-season-pill"><span>✦</span> THE SEVEN 7 FESTIVE EDITION <span>🎄</span></div><p className="s7-eyebrow">WELCOME TO A NEW TRADING EXPERIENCE</p><h1>Trade Smarter.<br/><em>Move Faster.</em></h1><p className="s7-hero-subheading">Experience Intelligent Trading.</p><p className="s7-hero-description">Discover powerful trading bots, intelligent tools and a smarter trading experience — all in one platform.</p><div className="s7-hero-actions"><a href="#bots" className="s7-button s7-button--primary">Explore trading bots <b>↗</b></a></div><div className="s7-hero-stats"><div><b>07</b><span>DEDICATED WORKSPACES</span></div><div><b>01</b><span>SEVEN 7 PLATFORM</span></div><div><b>24/7</b><span>WORKSPACE ACCESS</span></div></div><div className="s7-hero-note"><i/> YOUR WORKSPACE. YOUR SETTINGS. YOUR CONTROL.</div></div>
   <div className="s7-hero-visual" aria-hidden="true"><div className="s7-hero-halo"/><div className="s7-hero-ring s7-hero-ring--one"/><div className="s7-hero-ring s7-hero-ring--two"/><div className="s7-hero-logo"><b>7</b><span>SEVEN 7</span></div><div className="s7-float-card s7-float-card--top"><span>✦</span> SMART TOOLS</div><div className="s7-float-card s7-float-card--bottom">SEVEN BOT WORKSPACES <b>↗</b></div><span className="s7-hero-gift">🎁</span></div>
   <div className="s7-hero-footer"><span>SEVEN 7 · TRADEWINNERS</span><span>MADE FOR CLARITY. BUILT FOR CONTROL.</span></div>
  </section>

  <section className="s7-highlights" aria-label="Platform highlights"><div><span>✦</span><p><b>Seven dedicated workspaces</b><small>Each with its own dashboard</small></p></div><div><span>◈</span><p><b>Secure account connection</b><small>Connect through your bot workspace</small></p></div><div><span>⌁</span><p><b>Tools in one place</b><small>Easy to explore and navigate</small></p></div></section>

  <section className="s7-bots" id="bots">
   <div className="s7-section-heading"><div><p className="s7-eyebrow">CHOOSE YOUR WORKSPACE</p><h2>Find the bot that<br/><em>fits your strategy.</em></h2></div><p>Explore each bot's purpose and open its existing dashboard. Your trading configuration and controls remain inside the original workspace.</p></div>
   <div className="s7-bot-grid">{bots.map((bot,index)=><article className={'s7-bot-card s7-bot-card--'+bot.accent} key={bot.title}>
    <div className="s7-bot-card-top"><span className={'s7-access-tag '+(bot.tier==='FREE'?'is-free':'is-vip')}>{bot.priceUsd===null?'FREE ACCESS':`LIFETIME · ${bot.priceUsd} USD`}</span><span className="s7-card-number">0{index+1}</span></div>
    <span className="s7-new-sticker">NEW ✦</span>
    <BotArtwork bot={bot}/>
    <div className="s7-bot-copy"><p>{bot.eyebrow}</p><h3>{bot.title}</h3><span>{bot.description}</span></div>
    <ul className="s7-feature-list">{bot.features.map(feature=><li key={feature}><i>✓</i>{feature}</li>)}</ul>
    <div className="s7-card-actions"><button type="button" className="s7-start-button" onClick={()=>setSelectedBot(bot)}><span>Open</span><b>↗</b></button><button type="button" className="s7-video-button" onClick={()=>setBotVideoComingSoonOpen(true)}>Video</button></div>
   </article>)}</div>
  </section>

  <section className="s7-benefits" aria-label="SEVEN 7 platform capabilities">
   <div className="s7-benefits-heading">
    <p className="s7-eyebrow">ONE PLATFORM · SEVEN WORKSPACES</p>
    <h2>Everything organised.<br/><em>Every bot has a purpose.</em></h2>
    <p>Explore dedicated trading workspaces from one clear homepage. Each bot keeps its own dashboard, settings and access controls.</p>
   </div>
   <div className="s7-benefit-list">
    <article><span>01</span><div><b>Dedicated bot workspaces</b><p>Open the bot you want without mixing its dashboard with another strategy.</p></div></article>
    <article><span>02</span><div><b>Clear access and pricing</b><p>See which workspaces are free and which require a separate lifetime purchase.</p></div></article>
    <article><span>03</span><div><b>Deriv connection inside each workspace</b><p>Connect your account from the relevant bot and review its own controls.</p></div></article>
    <article><span>04</span><div><b>Customer care when you need help</b><p>Reach SEVEN 7 support for platform access and setup questions.</p></div></article>
   </div>
  </section>

  {ownerLoginOpen&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal" role="dialog" aria-modal="true" aria-labelledby="s7-owner-title"><button type="button" className="s7-modal-close" onClick={()=>{setOwnerLoginOpen(false);setOwnerCode('');setOwnerLoginError('');}} aria-label="Close">×</button><span className="s7-modal-lock">🔐</span><p className="s7-eyebrow">SEVEN 7 · ADMINISTRATOR</p><h2 id="s7-owner-title">Owner sign in</h2><p>Enter the private owner access code to configure M-Pesa checkout and manage customer bot access.</p><form onSubmit={submitOwnerLogin}><label htmlFor="s7-owner-code">Owner access code</label><input id="s7-owner-code" type="password" autoComplete="current-password" value={ownerCode} onChange={event=>setOwnerCode(event.target.value)} required/><button type="submit" disabled={ownerLoginBusy||!ownerCode.trim()}>{ownerLoginBusy?'VERIFYING…':'SIGN IN'}</button></form>{ownerLoginError&&<small role="alert" className="s7-access-error">{ownerLoginError}</small>}<small className="s7-modal-note">Never share this code with customers or send it in chat.</small></section></div>}

  {selectedBot&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal s7-bot-access-modal" role="dialog" aria-modal="true" aria-labelledby="s7-explore-title"><button type="button" className="s7-modal-close" onClick={()=>setSelectedBot(null)} aria-label="Close">×</button><div className="s7-access-bot-art"><BotArtwork bot={selectedBot}/></div><h2 id="s7-explore-title">{selectedBot.title}</h2><p className="s7-access-subtitle">Choose how to access this bot</p><div className="s7-access-options"><button type="button" className="s7-access-option" onClick={()=>{const bot=selectedBot;setSelectedBot(null);void openBot(bot);}}><span className="s7-access-option-icon is-web">◎</span><span><strong>Web App</strong><small>Open in browser</small></span><b>›</b></button><button type="button" className="s7-access-option" onClick={()=>{setSelectedBot(null);setApkComingSoonOpen(true);}}><span className="s7-access-option-icon is-android">▣</span><span><strong>Android App</strong><small>Download APK · Coming soon</small></span><b>↓</b></button><button type="button" className="s7-access-option" onClick={()=>{const bot=selectedBot;setSelectedBot(null);window.location.assign(bot.guidePath);}}><span className="s7-access-option-icon is-guide">▤</span><span><strong>User Guide</strong><small>Read bot guide</small></span><b>↓</b></button></div><small className="s7-modal-note">{selectedBot.priceUsd===null?'This bot is free to access.':'Lifetime access: $'+selectedBot.priceUsd+' USD. Existing access and administrator privileges are recognised automatically.'}</small></section></div>}

  {botVideoComingSoonOpen&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal" role="dialog" aria-modal="true" aria-labelledby="s7-video-title"><button type="button" className="s7-modal-close" onClick={()=>setBotVideoComingSoonOpen(false)} aria-label="Close">×</button><span className="s7-modal-lock">▶</span><p className="s7-eyebrow">SEVEN 7 · BOT WALKTHROUGH</p><h2 id="s7-video-title">Video coming soon</h2><p>We are preparing walkthrough videos for the bot workspaces. You can open the bot or read its guide in the meantime.</p><button type="button" className="s7-apk-close" onClick={()=>setBotVideoComingSoonOpen(false)}>GOT IT</button></section></div>}

  {apkComingSoonOpen&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal s7-apk-coming-soon" role="dialog" aria-modal="true" aria-labelledby="s7-apk-title"><button type="button" className="s7-modal-close" onClick={()=>setApkComingSoonOpen(false)} aria-label="Close">×</button><span className="s7-modal-lock">↓</span><p className="s7-eyebrow">SEVEN 7 · ANDROID APP</p><h2 id="s7-apk-title">APK Coming Soon</h2><p>The Android app package is not available yet. Keep using the live website; we will announce the APK when it is ready.</p><button type="button" className="s7-apk-close" onClick={()=>setApkComingSoonOpen(false)}>GOT IT</button></section></div>}

  {pendingBot&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal" role="dialog" aria-modal="true" aria-labelledby="s7-vip-title"><button type="button" className="s7-modal-close" onClick={()=>{setPendingBot(null);setCheckoutOrderId('')}} aria-label="Close">×</button><span className="s7-modal-lock">🔐</span><p className="s7-eyebrow">LIFETIME ACCESS · {pendingBot.title.toUpperCase()}</p><h2 id="s7-vip-title">Unlock {pendingBot.title}</h2><p>One-time payment for this bot only. Other bot workspaces are purchased separately.</p><div className="s7-checkout-price"><strong>${pendingBot.priceUsd} USD</strong>{kesPerUsd? <span>M-Pesa amount KSh {Math.ceil((pendingBot.priceUsd||0)*kesPerUsd).toLocaleString('en-KE')}</span>:<span>KSh amount will appear once the exchange rate is configured.</span>}</div>{checkoutOrderId?<div className="s7-checkout-pending" role="status"><strong>Check your phone for the M-Pesa prompt.</strong><span>Enter your M-Pesa PIN to approve. We are verifying payment securely before unlocking this bot.</span><small>Payment status: {checkoutStatus||'pending'}</small></div>:<form onSubmit={startCheckout}><label htmlFor="s7-mpesa-phone">M-Pesa phone number</label><input id="s7-mpesa-phone" type="tel" inputMode="tel" autoComplete="tel" value={checkoutPhone} onChange={event=>setCheckoutPhone(event.target.value)} placeholder="2547XXXXXXXX" required/><small>Use your Kenyan number beginning with 254.</small><button type="submit" disabled={checkoutBusy||!kesPerUsd||!darajaReady}>{checkoutBusy?'SENDING STK PROMPT…':!kesPerUsd?'EXCHANGE RATE NOT SET':!darajaReady?'M-PESA SETUP PENDING':'PAY WITH M-PESA'}</button></form>}{checkoutError&&<small role="alert" className="s7-access-error">{checkoutError}</small>}<small className="s7-modal-note">Customer reference: {storeCustomerId||'Loading…'}. Keep this reference for access recovery. Need help? <a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer">Contact SEVEN 7 Customer Care</a>.</small></section></div>}

  
  <section className="s7-christmas s7-christmas-campaign" id="christmas">
   <div className="s7-campaign-topline"><span>🎄 SEVEN 7 FESTIVE SEASON</span><span>LIMITED-TIME VIP OFFER</span></div>
   <div className="s7-campaign-layout">
    <div className="s7-campaign-copy">
     <span className="s7-christmas-label">🎁 THE SEVEN 7 CHRISTMAS SPECIAL</span>
     <h2>Give yourself<br/>a brighter <em>trading season.</em></h2>
     <p>Smart Trader and SEVEN 7 AI Robot require a one-time lifetime payment of $30 USD each. All other listed bots are free.</p>
     <div className="s7-campaign-price-row"><div className="s7-price-ticket"><small>PAID BOTS</small><s>ONE-TIME PAYMENT</s></div><div className="s7-price-now"><small>ACCESS TYPE</small><strong>LIFETIME</strong></div><span className="s7-discount-sticker">8<small>BOTS</small></span></div>
     <a className="s7-button s7-button--gold s7-christmas-claim" href="https://wa.me/254756135373?text=Hello%20SEVEN%207%2C%20I%20would%20like%20to%20claim%20the%20Christmas%20VIP%20bot%20offer." target="_blank" rel="noopener noreferrer">Claim your Christmas offer <b>↗</b></a>
     <small className="s7-campaign-footnote">Smart Trader and AI Robot are paid separately. All other listed bots are free. Trading involves risk; no profit is guaranteed.</small>
    </div>
    <div className="s7-campaign-photo-wrap"><img src="https://images.pexels.com/photos/5727896/pexels-photo-5727896.jpeg?auto=compress&cs=tinysrgb&w=1400" alt="A family enjoying Christmas preparations together at home" loading="lazy"/><span className="s7-photo-sticker">MERRY<br/>CHRISTMAS <b>✦</b></span><div className="s7-photo-caption"><strong>Make room for what matters.</strong><span>Celebrate, connect and share the season.</span></div></div>
   </div>
   <div className="s7-countdown-panel"><div><small>OFFER ENDS</small><strong>23 DECEMBER 2026</strong></div>
    {offerTimeLeft>0?<div className="s7-countdown-digits" aria-live="off"><span><b>{Math.floor(offerTimeLeft/86400000)}</b><small>DAYS</small></span><i>:</i><span><b>{String(Math.floor((offerTimeLeft%86400000)/3600000)).padStart(2,'0')}</b><small>HRS</small></span><i>:</i><span><b>{String(Math.floor((offerTimeLeft%3600000)/60000)).padStart(2,'0')}</b><small>MINS</small></span><i>:</i><span><b>{String(Math.floor((offerTimeLeft%60000)/1000)).padStart(2,'0')}</b><small>SECS</small></span></div>:<strong className="s7-offer-ended">THIS OFFER HAS ENDED</strong>}
   </div><div className="s7-offer-ribbon">✦ SPECIAL FESTIVE PRICING ✦ WHILE THE OFFER LASTS ✦</div>
  </section>

  <section className="s7-support" id="support"><div><p className="s7-eyebrow">PERSONAL SUPPORT</p><h2>We're here when<br/><em>you need us.</em></h2><p>Questions about platform access or getting started? Our Customer Care team is ready to help.</p></div><a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer" className="s7-button s7-button--primary">Contact Customer Care <b>↗</b></a></section>

  <footer className="s7-footer"><Link to="/" className="s7-brand"><span className="s7-brand-mark">7</span><span><strong>SEVEN 7</strong><small>TRADEWINNERS PLATFORM</small></span></Link><span>Trading involves risk. No profit is guaranteed.</span><a href="#home">Back to top ↑</a></footer>
  <a className="s7-customer-care" href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer" aria-label="Contact SEVEN 7 Customer Care on WhatsApp"><span>SUPPORT</span><span>CUSTOMER</span><span>CARE</span><b>↗</b></a>
 </main>;
};
export default Platform;
+selectedBot.priceUsd+' USD. Existing access and administrator privileges are recognised automatically.'}</small></section></div>}

  {apkComingSoonOpen&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal s7-apk-coming-soon" role="dialog" aria-modal="true" aria-labelledby="s7-apk-title"><button type="button" className="s7-modal-close" onClick={()=>setApkComingSoonOpen(false)} aria-label="Close">×</button><span className="s7-modal-lock">↓</span><p className="s7-eyebrow">SEVEN 7 · ANDROID APP</p><h2 id="s7-apk-title">APK Coming Soon</h2><p>The Android app package is not available yet. Keep using the live website; we will announce the APK when it is ready.</p><button type="button" className="s7-apk-close" onClick={()=>setApkComingSoonOpen(false)}>GOT IT</button></section></div>}

  {pendingBot&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal" role="dialog" aria-modal="true" aria-labelledby="s7-vip-title"><button type="button" className="s7-modal-close" onClick={()=>{setPendingBot(null);setCheckoutOrderId('')}} aria-label="Close">×</button><span className="s7-modal-lock">🔐</span><p className="s7-eyebrow">LIFETIME ACCESS · {pendingBot.title.toUpperCase()}</p><h2 id="s7-vip-title">Unlock {pendingBot.title}</h2><p>One-time payment for this bot only. Other bot workspaces are purchased separately.</p><div className="s7-checkout-price"><strong>${pendingBot.priceUsd} USD</strong>{kesPerUsd? <span>M-Pesa amount KSh {Math.ceil((pendingBot.priceUsd||0)*kesPerUsd).toLocaleString('en-KE')}</span>:<span>KSh amount will appear once the exchange rate is configured.</span>}</div>{checkoutOrderId?<div className="s7-checkout-pending" role="status"><strong>Check your phone for the M-Pesa prompt.</strong><span>Enter your M-Pesa PIN to approve. We are verifying payment securely before unlocking this bot.</span><small>Payment status: {checkoutStatus||'pending'}</small></div>:<form onSubmit={startCheckout}><label htmlFor="s7-mpesa-phone">M-Pesa phone number</label><input id="s7-mpesa-phone" type="tel" inputMode="tel" autoComplete="tel" value={checkoutPhone} onChange={event=>setCheckoutPhone(event.target.value)} placeholder="2547XXXXXXXX" required/><small>Use your Kenyan number beginning with 254.</small><button type="submit" disabled={checkoutBusy||!kesPerUsd||!darajaReady}>{checkoutBusy?'SENDING STK PROMPT…':!kesPerUsd?'EXCHANGE RATE NOT SET':!darajaReady?'M-PESA SETUP PENDING':'PAY WITH M-PESA'}</button></form>}{checkoutError&&<small role="alert" className="s7-access-error">{checkoutError}</small>}<small className="s7-modal-note">Customer reference: {storeCustomerId||'Loading…'}. Keep this reference for access recovery. Need help? <a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer">Contact SEVEN 7 Customer Care</a>.</small></section></div>}

  
  <section className="s7-christmas s7-christmas-campaign" id="christmas">
   <div className="s7-campaign-topline"><span>🎄 SEVEN 7 FESTIVE SEASON</span><span>LIMITED-TIME VIP OFFER</span></div>
   <div className="s7-campaign-layout">
    <div className="s7-campaign-copy">
     <span className="s7-christmas-label">🎁 THE SEVEN 7 CHRISTMAS SPECIAL</span>
     <h2>Give yourself<br/>a brighter <em>trading season.</em></h2>
     <p>Smart Trader and SEVEN 7 AI Robot require a one-time lifetime payment of $30 USD each. All other listed bots are free.</p>
     <div className="s7-campaign-price-row"><div className="s7-price-ticket"><small>PAID BOTS</small><s>ONE-TIME PAYMENT</s></div><div className="s7-price-now"><small>ACCESS TYPE</small><strong>LIFETIME</strong></div><span className="s7-discount-sticker">8<small>BOTS</small></span></div>
     <a className="s7-button s7-button--gold s7-christmas-claim" href="https://wa.me/254756135373?text=Hello%20SEVEN%207%2C%20I%20would%20like%20to%20claim%20the%20Christmas%20VIP%20bot%20offer." target="_blank" rel="noopener noreferrer">Claim your Christmas offer <b>↗</b></a>
     <small className="s7-campaign-footnote">Smart Trader and AI Robot are paid separately. All other listed bots are free. Trading involves risk; no profit is guaranteed.</small>
    </div>
    <div className="s7-campaign-photo-wrap"><img src="https://images.pexels.com/photos/5727896/pexels-photo-5727896.jpeg?auto=compress&cs=tinysrgb&w=1400" alt="A family enjoying Christmas preparations together at home" loading="lazy"/><span className="s7-photo-sticker">MERRY<br/>CHRISTMAS <b>✦</b></span><div className="s7-photo-caption"><strong>Make room for what matters.</strong><span>Celebrate, connect and share the season.</span></div></div>
   </div>
   <div className="s7-countdown-panel"><div><small>OFFER ENDS</small><strong>23 DECEMBER 2026</strong></div>
    {offerTimeLeft>0?<div className="s7-countdown-digits" aria-live="off"><span><b>{Math.floor(offerTimeLeft/86400000)}</b><small>DAYS</small></span><i>:</i><span><b>{String(Math.floor((offerTimeLeft%86400000)/3600000)).padStart(2,'0')}</b><small>HRS</small></span><i>:</i><span><b>{String(Math.floor((offerTimeLeft%3600000)/60000)).padStart(2,'0')}</b><small>MINS</small></span><i>:</i><span><b>{String(Math.floor((offerTimeLeft%60000)/1000)).padStart(2,'0')}</b><small>SECS</small></span></div>:<strong className="s7-offer-ended">THIS OFFER HAS ENDED</strong>}
   </div><div className="s7-offer-ribbon">✦ SPECIAL FESTIVE PRICING ✦ WHILE THE OFFER LASTS ✦</div>
  </section>

  <section className="s7-support" id="support"><div><p className="s7-eyebrow">PERSONAL SUPPORT</p><h2>We're here when<br/><em>you need us.</em></h2><p>Questions about platform access or getting started? Our Customer Care team is ready to help.</p></div><a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer" className="s7-button s7-button--primary">Contact Customer Care <b>↗</b></a></section>

  <footer className="s7-footer"><Link to="/" className="s7-brand"><span className="s7-brand-mark">7</span><span><strong>SEVEN 7</strong><small>TRADEWINNERS PLATFORM</small></span></Link><span>Trading involves risk. No profit is guaranteed.</span><a href="#home">Back to top ↑</a></footer>
  <a className="s7-customer-care" href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer" aria-label="Contact SEVEN 7 Customer Care on WhatsApp"><span>SUPPORT</span><span>CUSTOMER</span><span>CARE</span><b>↗</b></a>
 </main>;
};
export default Platform;
