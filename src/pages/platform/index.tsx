import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import './platform.scss';

const Platform = () => {
 const navigate = useNavigate();
 const [openingDiamond, setOpeningDiamond] = useState(false);
 const openDiamond = (event: React.MouseEvent<HTMLAnchorElement>) => {
  event.preventDefault();
  if (openingDiamond) return;
  setOpeningDiamond(true);
  window.setTimeout(() => navigate('/smart-trader'), 1450);
 };
 return (
 <main className='seven-platform'>
  <header className='seven-platform__nav'>
   <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link>
   <nav className='seven-platform__desktop-links'><Link to='/smart-trader' onClick={openDiamond}>SmartTrader Diamond</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></div>
  </header>
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'>
    <div className='seven-platform__eyebrow'><i/> SEVEN 7 · PREMIUM GOLD TRADING PLATFORM</div>
    <h1>TRADE WITH<br/><em>GOLD-STANDARD INTELLIGENCE.</em></h1>
    <p>A premium SEVEN 7 trading experience with your SmartTrader Diamond execution workspace, live Deriv market data and a clear view of every contract.</p>
    <div className='seven-platform__hero-actions'><Link to='/smart-trader' onClick={openDiamond} className='seven-platform__button seven-platform__button--primary'>Explore Diamond 💎 Bot</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div><div className='seven-platform__powered-card'><img src='/seven7-logo.svg' alt='SEVEN 7'/><span><b>SEVEN 7 PLATFORM</b><small>Trading technology powered by Deriv</small></span><strong>7</strong></div>
   </div>
  </section>
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article className='seven-platform__gold-tool-card'><span>SEVEN 7 · ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, live tick chart, contract confirmation and trade execution controls.</p><Link to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></article>
   </div>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
