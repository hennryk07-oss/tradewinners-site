import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import './platform.scss';

const Platform = () => {
 const navigate = useNavigate();
 const [openingDiamond, setOpeningDiamond] = useState(false);
 const [menuOpen, setMenuOpen] = useState(false);
 const [isAdmin, setIsAdmin] = useState(false);
 const [communityStats, setCommunityStats] = useState<{active_bots:number;recorded_real_net_profit:number;real_account_trades:number;profitable_real_members:number;source:string}|null>(null);
 useEffect(() => { fetch('/api/seven7/me', { credentials: 'same-origin' }).then(response => response.ok ? response.json() : null).then(data => setIsAdmin(data?.member?.role === 'admin')).catch(() => setIsAdmin(false)); }, []);
 useEffect(() => { const load = () => fetch('/api/seven7/public-stats').then(response => response.ok ? response.json() : null).then(data => { if (data) setCommunityStats(data); }).catch(() => undefined); void load(); const timer = window.setInterval(load, 30000); return () => window.clearInterval(timer); }, []);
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
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'>
    <div className='seven-platform__eyebrow'><i/> SEVEN 7 · PREMIUM GOLD TRADING PLATFORM</div>
    <h1>TRADE WITH<br/><em>GOLD-STANDARD INTELLIGENCE.</em></h1>
    <p>A premium SEVEN 7 trading experience with your SmartTrader Diamond execution workspace, live Deriv market data and a clear view of every contract.</p>
    <div className='seven-platform__hero-actions'><Link to='/smart-trader' onClick={openDiamond} className='seven-platform__button seven-platform__button--primary'>Explore Diamond 💎 Bot</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div><div className='seven-platform__powered-card'><img src='/seven7-logo.svg' alt='SEVEN 7'/><span><b>SEVEN 7 PLATFORM</b><small>Trading technology powered by Deriv</small></span><strong>7</strong></div>
   </div>
  </section>
  <section className='seven-platform__community' aria-label='SEVEN 7 live community activity'>
   <div className='seven-platform__community-heading'><div><div className='seven-platform__eyebrow'>LIVE PLATFORM ACTIVITY</div><h2>Real activity. Recorded results.</h2></div><p>Live member bot sessions and aggregated Real-account settlements recorded by SEVEN 7.</p></div>
   <div className='seven-platform__community-grid'>
    <article><span className='seven-platform__community-icon'>●</span><small>BOT SESSIONS RUNNING NOW</small><strong>{communityStats ? communityStats.active_bots.toLocaleString() : '—'}</strong><p>Active member sessions reporting a heartbeat in the last 90 seconds.</p></article>
    <article><span className='seven-platform__community-icon'>↗</span><small>MEMBERS WITH POSITIVE RECORDED REAL P/L</small><strong>{communityStats ? communityStats.profitable_real_members.toLocaleString() : '—'}</strong><p>Members whose linked Real-account recorded settlements currently total above zero.</p></article>
    <article><span className='seven-platform__community-icon'>$</span><small>AGGREGATED REAL-ACCOUNT NET P/L · USD</small><strong>{communityStats && communityStats.real_account_trades > 0 ? '$' + (communityStats.recorded_real_net_profit >= 0 ? '+' : '') + communityStats.recorded_real_net_profit.toFixed(2) : 'Awaiting records'}</strong><p>{communityStats && communityStats.real_account_trades > 0 ? communityStats.real_account_trades.toLocaleString() + ' recorded settled trades' : 'No settled USD Real-account Diamond records are available yet.'}</p></article>
   </div>
   <p className='seven-platform__community-disclaimer'>Figures are aggregated from SEVEN 7 recorded client events on linked Deriv Real accounts. They are not independently audited or guaranteed, may be incomplete, and can include losses. Demo results are excluded. Never interpret past results as a promise of future returns.</p>
  </section>
  <section className='seven-platform__tool-directory' aria-labelledby='seven7-bots-heading'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>SEVEN 7 · BOT COLLECTION</div><h2 id='seven7-bots-heading'>Choose your trading bot.</h2></div><p>Two independent workspaces, each with its own purpose, tools and dashboard.</p></div>
   <div className='seven-platform__tool-grid seven-platform__tool-grid--featured'>
    <article className='seven-platform__bot-card seven-platform__bot-card--diamond'>
     <div className='seven-platform__bot-art'><img src='/smarttrader-diamond-card.svg' alt='Glowing blue and purple diamond with trading chart artwork'/><span className='seven-platform__bot-art-label'>PREMIUM DERIV BOT</span></div>
     <div className='seven-platform__bot-copy'><span className='seven-platform__bot-kicker'>01 · SMARTTRADER SERIES</span><h3>SmartTrader Diamond 💎</h3>
      <p>An advanced Deriv trading workspace with live market monitoring, a real-time digit tracker, contract confirmation and risk-managed BUY execution.</p>
      <ul><li>Live digit and market tracking</li><li>Smart signals and contract checks</li><li>Stake, duration and risk controls</li><li>Deriv account connection and execution</li></ul>
      <Link to='/smart-trader' onClick={openDiamond} className='seven-platform__bot-cta'>OPEN SMARTTRADER DIAMOND <span>→</span></Link>
     </div>
    </article>
    <article className='seven-platform__bot-card seven-platform__bot-card--evenodd'>
     <div className='seven-platform__bot-art'><img src='/even-odd-bot-card.svg' alt='Even and odd number spheres with Python analysis chart artwork'/><span className='seven-platform__bot-art-label'>PYTHON ANALYSIS ENGINE</span></div>
     <div className='seven-platform__bot-copy'><span className='seven-platform__bot-kicker'>02 · PARITY ANALYSIS SERIES</span><h3>Even/Odd Bot</h3>
      <p>A separate Python-powered analysis system for Even/Odd digit contracts. Its 18-layer diagnostic engine evaluates incoming digit samples and reports parity insights; it is currently analysis-only.</p>
      <ul><li>18-layer Python parity diagnostics</li><li>Digit-sample analysis and monitoring</li><li>Even/Odd analysis results</li><li>Execution is currently disabled</li></ul>
      <div className='seven-platform__bot-status'><span/> SEPARATE DASHBOARD · ANALYSIS ONLY</div>
     </div>
    </article>
   </div>
   <p className='seven-platform__bot-separation'>Each bot has its own workspace. SmartTrader Diamond remains unchanged and independent from the Even/Odd analysis engine.</p>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
