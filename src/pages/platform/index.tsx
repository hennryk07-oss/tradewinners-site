import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import './platform.scss';

const Platform = () => {
 const navigate = useNavigate();
 const [openingDiamond, setOpeningDiamond] = useState(false);
 const [flashComingSoon, setFlashComingSoon] = useState(false);
 const [menuOpen, setMenuOpen] = useState(false);
 const [isAdmin, setIsAdmin] = useState(false);
 const [offerRemaining, setOfferRemaining] = useState(0);
 const [offerActive, setOfferActive] = useState(false);
 useEffect(() => { fetch('/api/seven7/me', { credentials: 'same-origin' }).then(response => response.ok ? response.json() : null).then(data => setIsAdmin(data?.member?.role === 'admin')).catch(() => setIsAdmin(false)); }, []);
 useEffect(() => {
  let timer: number | undefined;
  let live = true;
  fetch('/api/seven7/promotion', { credentials: 'same-origin', cache: 'no-store' })
   .then(response => response.ok ? response.json() : null)
   .then(data => {
    if (!live || !data?.active) return;
    setOfferActive(true);
    setOfferRemaining(Math.max(0, Number(data.remaining_ms) || 0));
    timer = window.setInterval(() => setOfferRemaining(value => {
     const next = Math.max(0, value - 1000);
     if (next === 0) { setOfferActive(false); if (timer) window.clearInterval(timer); }
     return next;
    }), 1000);
   }).catch(() => setOfferActive(false));
  return () => { live = false; if (timer) window.clearInterval(timer); };
 }, []);
 const offerClock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 3600).toString().padStart(2,'0')}:${Math.floor((seconds % 3600) / 60).toString().padStart(2,'0')}:${(seconds % 60).toString().padStart(2,'0')}`;
 };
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
   <button type='button' className={`seven-platform__menu-button ${menuOpen ? 'is-open' : ''}`} aria-label='Open SEVEN 7 menu' aria-expanded={menuOpen} onClick={() => setMenuOpen(value => !value)}><span/><span/><span/></button>
   {menuOpen && <div className='seven-platform__menu'><Link to='/member' onClick={() => setMenuOpen(false)}><span className='seven-platform__menu-icon'>♙</span><span><b>Member access</b><small>Sign in or create your SEVEN 7 account</small></span></Link>{isAdmin && <Link to='/admin' onClick={() => setMenuOpen(false)}><span className='seven-platform__menu-icon'>⚙</span><span><b>Admin control centre</b><small>Private membership and trading overview</small></span></Link>}</div>}
   <nav className='seven-platform__desktop-links'><Link to='/smart-trader' onClick={openDiamond}>SmartTrader Diamond</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></div>
  </header>
  {offerActive && offerRemaining > 0 && <section className='seven7-free-offer' aria-label='SEVEN 7 free offer promotion'><div className='seven7-free-offer__art'><img src='/free-offer.png' alt='FREE OFFER gift promotion'/></div><div className='seven7-free-offer__copy'><span className='seven7-free-offer__eyebrow'>LIMITED SEVEN 7 PROMOTION</span><h2>Your SmartTrader Diamond gift is waiting 🎁</h2><p>Enjoy 14 hours of customer access. When your personal code expires, contact admin for a new login.</p><strong className='seven7-free-offer__timer' aria-live='off'>{offerClock(offerRemaining)}</strong><div className='seven7-free-offer__price'>Renewal after expiry <b>KES 2,500</b></div><small>Manual payment to admin · No online payment collected here</small><Link to='/smart-trader' onClick={openDiamond} className='seven7-free-offer__button'>OPEN YOUR OFFER</Link></div></section>}
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'>
    <div className='seven-platform__eyebrow'><i/> SEVEN 7 · PREMIUM GOLD TRADING PLATFORM</div>
    <h1>TRADE WITH<br/><em>GOLD-STANDARD INTELLIGENCE.</em></h1>
    <p>A premium SEVEN 7 trading experience with your SmartTrader Diamond execution workspace, live Deriv market data and a clear view of every contract.</p>
    <div className='seven-platform__hero-actions'><Link to='/smart-trader' onClick={openDiamond} className='seven-platform__button seven-platform__button--primary'>Explore Diamond 💎 Bot</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div><div className='seven-platform__powered-card'><img src='/seven7-logo.svg' alt='SEVEN 7'/><span><b>SEVEN 7 PLATFORM</b><small>Trading technology powered by Deriv</small></span><strong>7</strong></div>
   </div>
  </section>
  <section className='seven-platform__bot-demo' aria-labelledby='seven7-bot-demo-title'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>SEVEN 7 · RECORDED TRADING SESSION</div><h2 id='seven7-bot-demo-title'>See the bots in action.</h2></div><p>A recorded Deriv session showing market screens, contract confirmations and settled results.</p></div>
   <div className='seven-platform__bot-demo-frame'><video controls playsInline preload='metadata' aria-label='Recorded Deriv trading session demonstration'><source src='/bot-demo.mp4' type='video/mp4'/>Your browser does not support embedded video.</video></div>
   <p className='seven-platform__bot-demo-note'>Recorded account activity is an example only. Results vary, losses are possible, and past outcomes do not guarantee future performance.</p>
  </section>
  <section className='seven-platform__tool-directory' aria-labelledby='seven7-bots-heading'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>SEVEN 7 · BOT COLLECTION</div><h2 id='seven7-bots-heading'>Your trading workspace.</h2></div><p>SmartTrader Diamond is currently available. Flash AI Bot will return when it is ready.</p></div>
   <div className='seven-platform__tool-grid seven-platform__tool-grid--featured seven-platform__tool-grid--diamond-only'>
    <article className='seven-platform__bot-card seven-platform__bot-card--diamond'>
     <div className='seven-platform__bot-art'><img src='/smarttrader-diamond-card.svg' alt='Glowing blue and purple diamond with trading chart artwork'/><span className='seven-platform__bot-art-label'>PREMIUM DERIV BOT</span></div>
     <div className='seven-platform__bot-copy'><span className='seven-platform__bot-kicker'>01 · SMARTTRADER SERIES</span><h3>SmartTrader Diamond 💎</h3>
      <p>An advanced Deriv trading workspace with live market monitoring, a real-time digit tracker, contract confirmation and risk-managed BUY execution.</p>
      <ul><li>Live digit and market tracking</li><li>Smart signals and contract checks</li><li>Stake, duration and risk controls</li><li>Deriv account connection and execution</li></ul>
      <Link to='/smart-trader' onClick={openDiamond} className='seven-platform__bot-cta'>OPEN SMARTTRADER DIAMOND <span>→</span></Link>
     </div>
    </article>
    <article className='seven-platform__bot-card seven-platform__bot-card--evenodd seven-platform__bot-card--coming-soon' aria-label='Flash AI Bot coming soon'>
     <div className='seven-platform__bot-art'><img src='/even-odd-bot-card.svg' alt='Flash AI bot artwork'/><span className='seven-platform__bot-art-label'>COMING SOON</span></div>
     <div className='seven-platform__bot-copy'><span className='seven-platform__bot-kicker'>02 · IN DEVELOPMENT</span><h3>Flash AI Bot</h3>
      <p>Flash AI Bot is temporarily unavailable while we focus on the SmartTrader Diamond experience. It will be reopened when it is ready.</p>
      <ul><li>Workspace temporarily closed</li><li>Not available for trading</li><li>SmartTrader Diamond remains available</li></ul>
      <button type='button' className='seven-platform__bot-cta seven-platform__bot-cta--evenodd' onClick={() => setFlashComingSoon(true)}>FLASH AI BOT · COMING SOON <span>…</span></button>
      {flashComingSoon && <p className='seven-platform__coming-soon-message' role='status'>Coming soon. For now, please use SmartTrader Diamond 💎.</p>}
     </div>
    </article>
   </div>
   <p className='seven-platform__bot-separation'>Only SmartTrader Diamond is available at this time. Flash AI Bot is displayed as coming soon and cannot be opened.</p>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
