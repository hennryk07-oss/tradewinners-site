import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import './platform.scss';

const Platform = () => {
 const navigate=useNavigate();
 const [openingDiamond,setOpeningDiamond]=useState(false);
 const [menuOpen,setMenuOpen]=useState(false);
 const [isAdmin,setIsAdmin]=useState(false);
 const [offerRemaining,setOfferRemaining]=useState(0);
 const [offerActive,setOfferActive]=useState(false);
 useEffect(()=>{fetch('/api/seven7/me',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(d=>setIsAdmin(d?.member?.role==='admin')).catch(()=>setIsAdmin(false));},[]);
 useEffect(()=>{
  let interval:number|undefined;let live=true;
  fetch('/api/seven7/promotion',{credentials:'same-origin',cache:'no-store'})
   .then(r=>r.ok?r.json():null).then(data=>{
    if(!live||!data?.active)return;
    setOfferActive(true);setOfferRemaining(Math.max(0,Number(data.remaining_ms)||0));
    interval=window.setInterval(()=>setOfferRemaining(value=>{const next=Math.max(0,value-1000);if(next===0){setOfferActive(false);if(interval)window.clearInterval(interval);}return next;}),1000);
   }).catch(()=>setOfferActive(false));
  return()=>{live=false;if(interval)window.clearInterval(interval);};
 },[]);
 const clock=(ms:number)=>{const n=Math.max(0,Math.floor(ms/1000));return [Math.floor(n/3600),Math.floor(n%3600/60),n%60].map(v=>String(v).padStart(2,'0')).join(':');};
 const openDiamond=(event:React.MouseEvent<HTMLAnchorElement>)=>{event.preventDefault();if(openingDiamond)return;setOpeningDiamond(true);window.setTimeout(()=>navigate('/smart-trader'),900);};
 return <main className='classic-platform'>
  <header className='classic-nav'>
   <Link to='/' className='classic-brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/><span><b>SEVEN 7</b><small>CLASSIC PLATFORM</small></span></Link>
   <button className={`classic-menu-toggle ${menuOpen?'is-open':''}`} type='button' aria-label='Toggle navigation' aria-expanded={menuOpen} onClick={()=>setMenuOpen(v=>!v)}><i/><i/><i/></button>
   <nav className={menuOpen?'classic-links is-open':'classic-links'}><Link to='/member'>MEMBER ACCESS</Link>{isAdmin&&<Link to='/admin'>ADMIN CENTRE</Link>}<a href='#systems' onClick={()=>setMenuOpen(false)}>BOT SYSTEMS</a></nav>
   <Link to='/smart-trader' onClick={openDiamond} className='classic-nav-cta'>ENTER DIAMOND <span>↗</span></Link>
  </header>
  <section className='classic-hero'>
   <div className='classic-hero-grid'/>
   <div className='classic-hero-copy'>
    <div className='classic-overline'><span/> AUTONOMOUS TRADING TECHNOLOGY <span className='classic-overline-line'/></div>
    <h1>SEVEN 7<br/><em>CLASSIC</em><br/>PLATFORM<span className='classic-period'>.</span></h1>
    <p className='classic-lede'>A next-generation trading command centre. Precision interfaces, intelligent market tools and a focused Deriv workspace — engineered for clarity.</p>
    <div className='classic-hero-actions'><Link to='/smart-trader' onClick={openDiamond} className='classic-primary-cta'>LAUNCH SMARTTRADER <span>↗</span></Link><a href='#systems' className='classic-secondary-cta'>EXPLORE SYSTEMS <span>↓</span></a></div>
    <div className='classic-trust'><span className='classic-status-dot'/> SECURE DERIV CONNECTION <i/> DEMO TESTING FIRST <i/> RISK CONTROLS</div>
   </div>
   <div className='classic-robot-stage' aria-label='Abstract robotic intelligence illustration'>
    <div className='classic-orbit classic-orbit-a'/><div className='classic-orbit classic-orbit-b'/><div className='classic-orbit classic-orbit-c'/>
    <div className='classic-robot-halo'/><div className='classic-robot'><div className='classic-robot-ear left'/><div className='classic-robot-ear right'/><div className='classic-robot-head'><div className='classic-robot-topline'/><div className='classic-robot-eyes'><i/><i/></div><div className='classic-robot-mouth'/><div className='classic-robot-cheek left'/><div className='classic-robot-cheek right'/></div><div className='classic-robot-neck'/><div className='classic-robot-body'><div className='classic-robot-core'>7</div><div className='classic-robot-body-line'/></div><div className='classic-robot-arm left'/><div className='classic-robot-arm right'/></div>
    <div className='classic-float-card classic-float-card--top'><small>SYSTEM STATUS</small><b><span/> ONLINE</b></div><div className='classic-float-card classic-float-card--bottom'><small>SEVEN 7 CORE</small><b>INTELLIGENCE <span>◆</span></b></div><div className='classic-coordinate'>S7 / CORE-01<br/>MARKET INTERFACE</div>
   </div>
   <div className='classic-hero-index'><span>01</span><i/> DIGITAL TRADING ECOSYSTEM</div>
  </section>
  {offerActive&&offerRemaining>0&&<section className='classic-offer' aria-label='SEVEN 7 FREE OFFER promotion'>
   <div className='classic-offer-art'><img src='/free-offer.png' alt='FREE OFFER gift promotion'/></div>
   <div className='classic-offer-copy'><span className='classic-kicker'>A LIMITED-TIME CUSTOMER GIFT</span><h2>Your Diamond access starts here.</h2><p>Enjoy 14 hours of customer access. Before expiry, inbox admin for a new login code.</p><div className='classic-countdown-label'>OFFER COUNTDOWN</div><strong className='classic-countdown'>{clock(offerRemaining)}</strong><div className='classic-renewal'>RENEWAL <b>KES 2,500</b><small>Manual payment to admin · No online payment</small></div><Link to='/smart-trader' onClick={openDiamond} className='classic-primary-cta'>CLAIM YOUR OFFER <span>↗</span></Link></div>
  </section>}
  <section className='classic-strip'><div><b>01</b><span>SMART MARKET TOOLS</span></div><div><b>02</b><span>LIVE DERIV WORKSPACE</span></div><div><b>03</b><span>RISK-AWARE EXECUTION</span></div><div><b>04</b><span>BUILT FOR CLARITY</span></div></section>
  <section className='classic-systems' id='systems'>
   <div className='classic-section-head'><div><span className='classic-kicker'>THE SEVEN 7 ECOSYSTEM / 01</span><h2>Command your<br/><em>trading workspace.</em></h2></div><p>Purpose-built digital systems designed to bring market monitoring, trade decisions and account controls into one focused experience.</p></div>
   <article className='classic-diamond-card'><div className='classic-diamond-art'><div className='classic-diamond-grid'/><img src='/smarttrader-diamond-card.svg' alt='SmartTrader Diamond trading workspace artwork'/><span>PREMIUM SYSTEM / 001</span></div><div className='classic-diamond-copy'><span className='classic-kicker'>SEVEN 7 · ACTIVE SYSTEM</span><h3>SmartTrader<br/><em>Diamond.</em> 💎</h3><p>Your dedicated Deriv trading workspace with live market monitoring, digit tracking, contract confirmation and risk-managed BUY execution.</p><ul><li>Live digit and market tracking</li><li>Smart signals and contract checks</li><li>Stake, duration and risk controls</li><li>Deriv account connection and execution</li></ul><Link to='/smart-trader' onClick={openDiamond} className='classic-primary-cta'>ENTER SMARTTRADER DIAMOND <span>↗</span></Link><small className='classic-risk-note'>Trading involves risk. Losses are possible. No profit is guaranteed.</small></div></article>
   <section className='classic-android-card' aria-labelledby='classic-android-title'>
    <div className='classic-android-copy'><span className='classic-kicker'>SEVEN 7 · ANDROID APP</span><h3 id='classic-android-title'>SmartTrader in your pocket.</h3><p>The official SEVEN 7 SmartTrader Android app is being prepared for public download. The current debug build is for testing only.</p><button className='classic-android-download' type='button' disabled aria-disabled='true'>ANDROID APK · RELEASE PREPARING</button><small className='classic-android-note'>The public download will be enabled after the signed release is ready.</small></div>
    <div className='classic-android-sticker'><span className='classic-android-point' aria-hidden='true'>👆</span><img src='/seven7-new-offer.svg' alt='New offer sticker'/><small>YOUR ANDROID DOWNLOAD WILL APPEAR HERE</small></div>
   </section>
   <div className='classic-coming-card'><div className='classic-coming-icon'>✳</div><div><span className='classic-kicker'>SYSTEM / 002 · IN DEVELOPMENT</span><h3>Flash AI Bot</h3><p>Under development. This system remains closed until it is ready for release.</p></div><span className='classic-coming-status'>COMING SOON</span></div>
  </section>
  <section className='classic-demo'><div className='classic-section-head'><div><span className='classic-kicker'>FIELD RECORDING / 02</span><h2>See the system<br/><em>in operation.</em></h2></div><p>A recorded demonstration of trading screens, contract confirmations and settled results. This is illustrative only, not a promise of future performance.</p></div><div className='classic-video-frame'><div className='classic-video-label'>SEVEN 7 / RECORDED SESSION</div><video controls playsInline preload='metadata' aria-label='Recorded Deriv trading session demonstration'><source src='/bot-demo.mp4' type='video/mp4'/>Your browser does not support embedded video.</video></div></section>
  <footer className='classic-footer'><Link to='/' className='classic-brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/><span><b>SEVEN 7</b><small>CLASSIC PLATFORM</small></span></Link><span>INTELLIGENCE IN MOTION. CONTROL IN YOUR HANDS.</span><a href='#platform'>BACK TO TOP ↑</a></footer>
  {openingDiamond&&<div className='classic-launch' role='status' aria-live='polite'><div className='classic-launch-orbit'/><img src='/seven7-logo.svg' alt='SEVEN 7'/><b>INITIALIZING DIAMOND WORKSPACE</b><small>SECURE SYSTEM TRANSFER…</small></div>}
 </main>;
};
export default Platform;
