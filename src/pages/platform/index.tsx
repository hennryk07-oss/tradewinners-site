import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';
import './platform-install.scss';
import './platform-redesign.scss';

type Bot = { title: string; eyebrow: string; description: string; href: string; accent: string; symbol: string; tier: 'VIP' | 'FREE'; botKey?: string; features: string[] };
const bots: Bot[] = [
 { title:'Smart Trader', eyebrow:'INTELLIGENT TRADING WORKSPACE', description:'A dedicated workspace for Smart Trader tools, live market data and controlled execution.', href:'/smart-trader', accent:'mint', symbol:'S', tier:'VIP', botKey:'smart-trader', features:['Dedicated trading dashboard','Live Deriv connection','Session controls'] },
 { title:'Diamond Bot', eyebrow:'ENTRY 9 · DIFFERS 9', description:'Diamond waits for a live digit 9, then trades one-tick Differs 9 against the next digit.', href:'/diamond-even', accent:'violet', symbol:'D', tier:'FREE', features:['Digit 9 entry confirmation','DIGITDIFF barrier 9','Independent account and risk controls'] },
 { title:'Hybrid AI', eyebrow:'UNDER 7 · ENTRY CONFIRMATION', description:'Hybrid AI uses a last digit of 9 as entry confirmation before Under 7 execution.', href:'/smart-trader?bot=hybrid', accent:'orange', symbol:'H', tier:'VIP', botKey:'hybrid-ai', features:['Under 7 strategy','Last digit 9 confirmation','Integrated Smart Trader controls'] },
 { title:'Flash AI', eyebrow:'OVER 2 · FAST ENTRY', description:'Flash AI follows its existing Over 2 strategy and entry-confirmation rules in its dedicated workspace.', href:'/even-odd', accent:'blue', symbol:'ϟ', tier:'VIP', botKey:'flash-ai', features:['Over 2 strategy','Existing entry confirmation','Dedicated Flash workspace'] },
 { title:'SPEED BOT', eyebrow:'AUTO RISE / FALL · ONE TICK', description:'Speed Bot automatically selects Rise or Fall from recent market movement, then switches direction after a loss and keeps direction after a win.', href:'/sniper-digit-match', accent:'mint', symbol:'⚡', tier:'FREE', features:['Automatic Rise / Fall direction','Switches after a loss; holds after a win','MACD · RSI · Balance of Power background analysis'] },
 { title:'SPIN BOT', eyebrow:'YOUR PREDICTION · ONE SPIN', description:'Choose a Deriv contract and volatility market, then spin to reveal the real settled trade result.', href:'/spin-bot', accent:'violet', symbol:'◎', tier:'FREE', features:['Even / Odd · Over / Under · Rise / Fall','13 volatility indices','Stake, stop-loss and take-profit settings'] },
 { title:'AI BOT', eyebrow:'PAIRED OVER 2 + UNDER 7 EXECUTION', description:'AI BOT automatically executes Over 2 and Under 7 together when a fresh live tick ends in 3, 4, 5 or 6.', href:'/airplane-bot', accent:'blue', symbol:'AI', tier:'FREE', features:['Over 2 + Under 7 in every eligible batch','Live entry digits: 3 · 4 · 5 · 6 only','13 markets · batch stake and risk controls'] },

];

const BotArtwork = ({bot}:{bot:Bot}) => {
 const characterBots = ['Smart Trader','Diamond Bot','Hybrid AI','Flash AI'];
 if (characterBots.includes(bot.title)) {
  const variant = bot.title === 'Smart Trader' ? 'smart' : bot.title === 'Diamond Bot' ? 'diamond' : bot.title === 'Hybrid AI' ? 'hybrid' : 'flash';
  return <div className={'s7-art s7-art--'+bot.accent+' s7-art--illustration s7-art--'+variant} role="img" aria-label={bot.title+' original robot character artwork'}>
   <span className="s7-art-glow"/><span className="s7-art-orbit s7-art-orbit--one"/><span className="s7-art-orbit s7-art-orbit--two"/>
   <svg className="s7-character-svg" viewBox="0 0 240 190" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><linearGradient id={'s7-'+variant+'-body'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffffff"/><stop offset="1" stopColor="var(--accent)"/></linearGradient><linearGradient id={'s7-'+variant+'-face'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff4e8"/><stop offset="1" stopColor="#e9c8b6"/></linearGradient></defs>
    <ellipse cx="120" cy="177" rx="70" ry="8" fill="#24365b" opacity=".13"/>
    {variant==='diamond'&&<path d="M61 67 L78 20 L104 43 L120 8 L137 43 L163 20 L179 67Z" fill="#8064e9" stroke="#fff" strokeWidth="4" strokeLinejoin="round"/>}
    {variant==='hybrid'&&<g fill="#e58a35" stroke="#fff" strokeWidth="3"><circle cx="77" cy="52" r="19"/><circle cx="94" cy="31" r="18"/><circle cx="145" cy="31" r="18"/><circle cx="164" cy="52" r="19"/></g>}
    {variant==='flash'&&<path d="M67 61 Q73 12 120 17 Q168 12 174 61 L158 49 L145 28 L120 45 L95 28 L82 49Z" fill="#278de0" stroke="#fff" strokeWidth="4" strokeLinejoin="round"/>}
    {variant==='smart'&&<path d="M69 72 Q59 21 120 17 Q181 21 171 72 L157 51 L142 35 L120 48 L98 35 L83 51Z" fill="#0aa98e" stroke="#fff" strokeWidth="4" strokeLinejoin="round"/>}
    <path d="M79 75 Q78 49 120 47 Q162 49 161 75 L156 111 Q150 132 120 132 Q90 132 84 111Z" fill={'url(#s7-'+variant+'-face)'} stroke="#fff" strokeWidth="4"/>
    <path d="M92 86 Q101 78 111 86 M129 86 Q139 78 148 86" fill="none" stroke="#263c62" strokeWidth="4" strokeLinecap="round"/>
    <path d="M111 106 Q120 114 130 106" fill="none" stroke="#b76c68" strokeWidth="3" strokeLinecap="round"/>
    <path d="M73 145 Q78 124 104 122 L120 136 L136 122 Q162 124 167 145 L178 178 L62 178Z" fill={'url(#s7-'+variant+'-body)'} stroke="#fff" strokeWidth="4" strokeLinejoin="round"/>
    <path d="M104 133 L120 146 L136 133 L143 166 L97 166Z" fill="var(--accent)" opacity=".9"/>
    <circle cx="120" cy="153" r="8" fill="#fff" stroke="var(--accent)" strokeWidth="3"/>
    <path d="M78 82 L63 89 L63 107 M162 82 L177 89 L177 107" fill="none" stroke="var(--accent)" strokeWidth="8" strokeLinecap="round"/>
    {variant==='diamond'&&<path d="M120 12 L127 27 L143 29 L131 40 L134 56 L120 48 L106 56 L109 40 L97 29 L113 27Z" fill="#fff1b8" stroke="#8064e9" strokeWidth="2"/>}
    {variant==='hybrid'&&<path d="M111 12 L120 2 L129 12" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round"/>}
    {variant==='flash'&&<path d="M128 55 L111 83 L125 83 L115 106 L143 73 L129 73Z" fill="#fff1b8" stroke="#278de0" strokeWidth="2" strokeLinejoin="round"/>}
    {variant==='smart'&&<path d="M57 76 Q45 104 62 119" fill="none" stroke="#0aa98e" strokeWidth="8" strokeLinecap="round"/>}
   </svg>
   <span className="s7-art-chip">{bot.title.toUpperCase()}</span>
  </div>;
 }
 if (bot.title==='SPEED BOT') return <div className={'s7-art s7-art--'+bot.accent+' s7-art--rocket'} role="img" aria-label="Speed Bot rocket illustration"><span>🚀</span></div>;
 if (bot.title==='SPIN BOT') return <div className="s7-art s7-art--violet s7-art--spin" role="img" aria-label="Spin Bot numbered wheel illustration"><span className="s7-spin-card-pointer"/><span className="s7-spin-card-wheel"><span>7</span><i className="s7-spin-card-hub">S7</i></span></div>;
 return <div className={'s7-art s7-art--'+bot.accent+' s7-art--ai-illustration'} role="img" aria-label="AI Bot neural network illustration"><span className="s7-ai-card-orbit s7-ai-card-orbit--one"/><span className="s7-ai-card-orbit s7-ai-card-orbit--two"/><span className="s7-ai-card-core">AI<small>SEVEN 7</small></span><span className="s7-art-chip">SMART SYSTEM</span></div>;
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
 const [authorizedBots,setAuthorizedBots] = useState<string[]>([]);
 const [pendingBot,setPendingBot] = useState<Bot|null>(null);
 const [accessCode,setAccessCode] = useState('');
 const [accessError,setAccessError] = useState('');
 const [accessBusy,setAccessBusy] = useState(false);
 const [failedAttempts,setFailedAttempts] = useState(0);
 const [accessLocked,setAccessLocked] = useState(false);

 useEffect(() => {
  let active = true;
  fetch('/api/smart-trader/access',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(active)setIsAdmin(data?.authorized===true)}).catch(()=>{if(active)setIsAdmin(false)});
  void Promise.all(bots.filter(bot=>bot.tier==='VIP'&&bot.botKey).map(async bot=>{
   try { const r=await fetch('/api/vip-bots/access?bot='+encodeURIComponent(bot.botKey||''),{credentials:'same-origin',cache:'no-store'}); const data=r.ok?await r.json():null; if(active&&data?.authorized)setAuthorizedBots(current=>current.includes(bot.title)?current:[...current,bot.title]); } catch { /* Server verification remains authoritative. */ }
  }));
  return ()=>{active=false};
 },[]);

 useEffect(()=>{
  const requested=new URLSearchParams(window.location.search).get('vip');
  const selected=bots.find(bot=>bot.botKey===requested);
  if(!selected)return;
  setPendingBot(selected);
  fetch('/api/vip-bots/access?bot='+encodeURIComponent(selected.botKey||''),{credentials:'same-origin',cache:'no-store'}).then(r=>r.json()).then(data=>{setFailedAttempts(data.attemptsUsed||0);setAccessLocked(data.locked===true)}).catch(()=>{});
 },[]);

 const openBot=async(bot:Bot)=>{
  if(bot.tier==='FREE'||!bot.botKey){window.location.assign(bot.href);return;}
  try {
   const r=await fetch('/api/vip-bots/access?bot='+encodeURIComponent(bot.botKey),{credentials:'same-origin',cache:'no-store'});
   const data=r.ok?await r.json():null;
   if(data?.authorized){setAuthorizedBots(current=>current.includes(bot.title)?current:[...current,bot.title]);window.location.assign(bot.href);return;}
   setPendingBot(bot);setAccessCode('');setAccessError('');setFailedAttempts(data?.attemptsUsed||0);setAccessLocked(data?.locked===true);
  } catch {setPendingBot(bot);setAccessError('Could not verify VIP access. Please try again.');}
 };

 const redeemBotCode=async(event:React.FormEvent)=>{
  event.preventDefault();if(!pendingBot?.botKey||accessLocked)return;
  setAccessBusy(true);setAccessError('');
  try {
   const r=await fetch('/api/vip-bots/access',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({action:'redeem',bot:pendingBot.botKey,code:accessCode.trim()})});
   const data=await r.json().catch(()=>({}));
   if(!r.ok){setFailedAttempts(data.attemptsUsed||failedAttempts);setAccessLocked(data.locked===true);throw new Error(data.error||'This code could not unlock the selected bot.');}
   const selected=pendingBot;setAuthorizedBots(current=>current.includes(selected.title)?current:[...current,selected.title]);setPendingBot(null);setAccessCode('');window.location.assign(selected.href);
  } catch(error){setAccessError(error instanceof Error?error.message:'Code verification failed.');}
  finally{setAccessBusy(false);}
 };

 return <main className="s7-home" id="home">
  <div className="s7-falling-decor" aria-hidden="true">
   <span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span><span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span><span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span><span className="s7-fall s7-fall--star">✦</span><span className="s7-fall s7-fall--star">✧</span>
   <span className="s7-fall s7-fall--gift">🎁</span><span className="s7-fall s7-fall--gift">🎄</span><span className="s7-fall s7-fall--gift">🎁</span>
  </div>
  <div className="s7-lightning-rain" aria-hidden="true"><span className="s7-lightning-bolt s7-lightning-bolt--one"/><span className="s7-lightning-bolt s7-lightning-bolt--two"/><span className="s7-lightning-bolt s7-lightning-bolt--three"/></div>
  <div className="s7-market-ticker" aria-label="SEVEN 7 trading workspaces">
   <div className="s7-market-ticker-track"><span>SEVEN 7 <b>● PLATFORM</b></span><span>SMART TRADER <b>◆ WORKSPACE</b></span><span>DIAMOND <b>◆ PARITY</b></span><span>HYBRID AI <b>◆ UNDER 7</b></span><span>FLASH AI <b>◆ OVER 2</b></span><span>SPEED BOT <b>⚡ AUTO RISE / FALL</b></span><span>SPIN BOT <b>◎ REAL CONTRACT RESULT</b></span><span>AI BOT <b>✦ SMART EXECUTION</b></span><span>SEVEN DEDICATED WORKSPACES <b>✦</b></span><span>SEVEN 7 <b>● PLATFORM</b></span><span>SMART TRADER <b>◆ WORKSPACE</b></span><span>DIAMOND <b>◆ PARITY</b></span><span>HYBRID AI <b>◆ UNDER 7</b></span><span>FLASH AI <b>◆ OVER 2</b></span><span>SPEED BOT <b>⚡ DIGIT 9 · UNDER 8</b></span><span>SPIN BOT <b>◎ REAL CONTRACT RESULT</b></span><span>SEVEN DEDICATED WORKSPACES <b>✦</b></span></div>
  </div>
  <header className="s7-header">
   <Link to="/" className="s7-brand" aria-label="SEVEN 7 home" onClick={()=>setMenuOpen(false)}><span className="s7-brand-mark">7</span><span><strong>SEVEN 7</strong><small>TRADEWINNERS PLATFORM</small></span></Link>
   <button className="s7-menu-toggle" type="button" aria-label="Toggle navigation" aria-expanded={menuOpen} onClick={()=>setMenuOpen(v=>!v)}><span aria-hidden="true">🛖</span></button>
   <nav className={'s7-nav '+(menuOpen?'is-open':'')} aria-label="Main navigation"><a href="#home" onClick={()=>setMenuOpen(false)}>Home</a><a href="#bots" onClick={()=>setMenuOpen(false)}>Trading bots</a><a href="#christmas" onClick={()=>setMenuOpen(false)}>Christmas offers</a><a href="#support" onClick={()=>setMenuOpen(false)}>Support</a><Link to="/funds" onClick={()=>setMenuOpen(false)}>Funds history</Link>{isAdmin&&<Link to="/smart-trader-admin" onClick={()=>setMenuOpen(false)}>Admin centre</Link>}</nav>
   <a className="s7-header-cta" href="#bots">Explore bots <span>↗</span></a>
  </header>

  <section className="s7-hero">
   <div className="s7-hero-decoration s7-hero-decoration--a">✦</div><div className="s7-hero-decoration s7-hero-decoration--b">✧</div><div className="s7-hero-decoration s7-hero-decoration--c">✦</div>
   <div className="s7-hero-copy"><div className="s7-season-pill"><span>✦</span> THE SEVEN 7 FESTIVE EDITION <span>🎄</span></div><p className="s7-eyebrow">WELCOME TO A NEW TRADING EXPERIENCE</p><h1>Trade Smarter.<br/><em>Move Faster.</em></h1><p className="s7-hero-subheading">Experience Intelligent Trading.</p><p className="s7-hero-description">Discover powerful trading bots, intelligent tools and a smarter trading experience — all in one platform.</p><div className="s7-hero-actions"><a href="#bots" className="s7-button s7-button--primary">Explore trading bots <b>↗</b></a></div><div className="s7-hero-stats"><div><b>07</b><span>DEDICATED WORKSPACES</span></div><div><b>01</b><span>SEVEN 7 PLATFORM</span></div><div><b>24/7</b><span>WORKSPACE ACCESS</span></div></div><div className="s7-hero-note"><i/> YOUR WORKSPACE. YOUR SETTINGS. YOUR CONTROL.</div></div>
   <div className="s7-hero-visual" aria-hidden="true"><div className="s7-hero-halo"/><div className="s7-hero-ring s7-hero-ring--one"/><div className="s7-hero-ring s7-hero-ring--two"/><div className="s7-hero-logo"><b>7</b><span>SEVEN 7</span></div><div className="s7-float-card s7-float-card--top"><span>✦</span> SMART TOOLS</div><div className="s7-float-card s7-float-card--bottom">SEVEN BOT WORKSPACES <b>↗</b></div><span className="s7-hero-gift">🎁</span></div>
   <div className="s7-hero-footer"><span>SEVEN 7 · TRADEWINNERS</span><span>MADE FOR CLARITY. BUILT FOR CONTROL.</span></div>
  </section>

  <section className="s7-highlights" aria-label="Platform highlights"><div><span>✦</span><p><b>Seven dedicated bots</b><small>Each with its own workspace</small></p></div><div><span>◈</span><p><b>Secure account connection</b><small>Connect through your bot workspace</small></p></div><div><span>⌁</span><p><b>Tools in one place</b><small>Easy to explore and navigate</small></p></div></section>

  <section className="s7-bots" id="bots">
   <div className="s7-section-heading"><div><p className="s7-eyebrow">CHOOSE YOUR WORKSPACE</p><h2>Find the bot that<br/><em>fits your strategy.</em></h2></div><p>Explore each bot's purpose and open its existing dashboard. Your trading configuration and controls remain inside the original workspace.</p></div>
   <div className="s7-bot-grid">{bots.map((bot,index)=><article className={'s7-bot-card s7-bot-card--'+bot.accent} key={bot.title}>
    <div className="s7-bot-card-top"><span className={'s7-access-tag '+(bot.tier==='FREE'?'is-free':'is-vip')}>{bot.tier==='FREE'?'FREE ACCESS':'VIP WORKSPACE'}</span><span className="s7-card-number">0{index+1}</span></div>
    <BotArtwork bot={bot}/>
    <div className="s7-bot-copy"><p>{bot.eyebrow}</p><h3>{bot.title}</h3><span>{bot.description}</span></div>
    <ul className="s7-feature-list">{bot.features.map(feature=><li key={feature}><i>✓</i>{feature}</li>)}</ul>
    <button type="button" className="s7-start-button" onClick={()=>void openBot(bot)}><span>Start Bot</span><b>↗</b></button>
   </article>)}</div>
  </section>

  {pendingBot&&<div className="s7-modal-backdrop" role="presentation"><section className="s7-vip-modal" role="dialog" aria-modal="true" aria-labelledby="s7-vip-title"><button type="button" className="s7-modal-close" onClick={()=>setPendingBot(null)} aria-label="Close">×</button><span className="s7-modal-lock">🔐</span><p className="s7-eyebrow">PRIVATE VIP ACCESS · {pendingBot.title.toUpperCase()}</p><h2 id="s7-vip-title">Unlock {pendingBot.title}</h2><p>Enter the unique access code issued for this bot. Codes for other bots will not work here.</p><form onSubmit={redeemBotCode}><label htmlFor="s7-vip-code">Bot access code</label><input id="s7-vip-code" type="password" autoComplete="off" value={accessCode} onChange={event=>setAccessCode(event.target.value)} placeholder="Enter your private code" required minLength={20} disabled={accessLocked}/><small className="s7-attempts">🔒 {Math.max(0,3-failedAttempts)} of 3 attempts remaining</small>{accessError&&<small role="alert" className="s7-access-error">{accessError}</small>}{accessLocked&&<p className="s7-access-error" role="alert">You have exceeded 3 attempts. Please contact Customer Care to restore access.</p>}<button type="submit" disabled={accessBusy||accessLocked}>{accessBusy?'VERIFYING CODE…':accessLocked?'ACCESS LOCKED':'UNLOCK AND START BOT'}</button></form><small className="s7-modal-note">Need help? <a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer">Contact SEVEN 7 Customer Care</a>.</small></section></div>}

  
  <section className="s7-christmas s7-christmas-campaign" id="christmas">
   <div className="s7-campaign-topline"><span>🎄 SEVEN 7 FESTIVE SEASON</span><span>LIMITED-TIME VIP OFFER</span></div>
   <div className="s7-campaign-layout">
    <div className="s7-campaign-copy">
     <span className="s7-christmas-label">🎁 THE SEVEN 7 CHRISTMAS SPECIAL</span>
     <h2>Give yourself<br/>a brighter <em>trading season.</em></h2>
     <p>Celebrate the season with special pricing on eligible SEVEN 7 VIP bot subscriptions. Choose your workspace and contact our team to claim the offer.</p>
     <div className="s7-campaign-price-row"><div className="s7-price-ticket"><small>REGULAR PRICE</small><s>KSh 4,000</s></div><div className="s7-price-now"><small>FESTIVE OFFER</small><strong>KSh 1,500</strong></div><span className="s7-discount-sticker">63%<small>OFF</small></span></div>
     <a className="s7-button s7-button--gold s7-christmas-claim" href="https://wa.me/254756135373?text=Hello%20SEVEN%207%2C%20I%20would%20like%20to%20claim%20the%20Christmas%20VIP%20bot%20offer." target="_blank" rel="noopener noreferrer">Claim your Christmas offer <b>↗</b></a>
     <small className="s7-campaign-footnote">Offer applies to eligible VIP bot subscriptions. Diamond Bot remains free. Trading involves risk; no profit is guaranteed.</small>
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
