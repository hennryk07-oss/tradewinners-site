import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import './platform.scss';

type PublicStats = { source?: string; totals?: { active_members?: number; profitable_members?: number; settled_trades?: number; winning_trades?: number; losing_trades?: number; recorded_profit?: number }; markets?: Array<{symbol:string;trades:number;wins:number;losses:number;win_rate:number}> };
const marketName = (symbol:string) => ({R_10:'Volatility 10',R_25:'Volatility 25',R_50:'Volatility 50',R_75:'Volatility 75',R_100:'Volatility 100', '1HZ10V':'Volatility 10 (1s)','1HZ15V':'Volatility 15 (1s)','1HZ25V':'Volatility 25 (1s)','1HZ30V':'Volatility 30 (1s)','1HZ50V':'Volatility 50 (1s)','1HZ75V':'Volatility 75 (1s)','1HZ90V':'Volatility 90 (1s)','1HZ100V':'Volatility 100 (1s)'} as Record<string,string>)[symbol] || symbol;
const Platform = () => {
 const navigate = useNavigate();
 const [openingDiamond, setOpeningDiamond] = useState(false);
 const [menuOpen, setMenuOpen] = useState(false);
 const [isAdmin, setIsAdmin] = useState(false);
 const [stats,setStats] = useState<PublicStats|null>(null);
 useEffect(() => { fetch('/api/seven7/public-stats',{cache:'no-store'}).then(response => response.ok ? response.json() : null).then(data => setStats(data)).catch(() => setStats(null)); }, []);
 useEffect(() => { fetch('/api/seven7/me', { credentials: 'same-origin' }).then(response => response.ok ? response.json() : null).then(data => setIsAdmin(data?.member?.role === 'admin')).catch(() => setIsAdmin(false)); }, []);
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
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article className='seven-platform__gold-tool-card'><span>SEVEN 7 · ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, live tick chart, contract confirmation and trade execution controls.</p><Link to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></article>
   </div>
  </section>
  <section className='seven-platform__community' id='community'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>LIVE PLATFORM ACTIVITY</div><h2>SEVEN 7 community performance.</h2></div><p>Only recorded, settled trades from linked real Deriv accounts are counted. Demo trades are excluded.</p></div>
   <div className='seven-platform__community-stats'>
    <article><small>Members with recorded real trades</small><strong>{stats?.totals?.active_members ? stats.totals.active_members.toLocaleString() : '—'}</strong><span>Verified SEVEN 7 member records</span></article>
    <article><small>Members with positive recorded P/L</small><strong>{stats?.totals?.profitable_members ? stats.totals.profitable_members.toLocaleString() : '—'}</strong><span>Positive settled real-account results</span></article>
    <article><small>Settled real-account trades</small><strong>{stats?.totals?.settled_trades ? stats.totals.settled_trades.toLocaleString() : '—'}</strong><span>Recorded trade outcomes</span></article>
    <article><small>Recorded winning-trade rate</small><strong>{stats?.totals?.settled_trades ? ((Number(stats.totals.winning_trades||0)/Number(stats.totals.settled_trades))*100).toFixed(1)+'%' : '—'}</strong><span>Wins ÷ all settled trades</span></article>
   </div>
   <div className='seven-platform__market-panel'><div className='seven-platform__market-panel-head'><div><b>Deriv Volatility Indices</b><small>Recorded real-account outcomes by market</small></div><span>LIVE DATA</span></div>
    {stats?.markets?.length ? <div className='seven-platform__market-list'>{stats.markets.map(item=><div className='seven-platform__market-row' key={item.symbol}><span>{marketName(item.symbol)}</span><div><i><b style={{width:Math.max(0,Math.min(100,Number(item.win_rate)||0))+'%'}}/></i></div><strong>{Number(item.win_rate).toFixed(1)}%</strong><small>{item.trades} settled</small></div>)}</div> : <div className='seven-platform__empty-stats'>No settled real-account performance records are available yet. Live figures will appear here automatically when members have completed trades recorded by SEVEN 7.</div>}
   <p className='seven-platform__data-note'>{stats?.source || 'Statistics are not yet available.'} · These are historical results, not a promise of future profits.</p>
   </div>
  </section>
  <section className='seven-platform__video-section' id='how-it-works'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>SEE THE MARKET IN ACTION</div><h2>Discover Volatility trading.</h2></div><p>Explore a short Deriv platform walkthrough, then access your SEVEN 7 SmartTrader Diamond workspace.</p></div>
   <div className='seven-platform__video-layout'><div className='seven-platform__video-frame'><iframe src='https://www.youtube-nocookie.com/embed/QUFXlUloGrA?start=0&end=20&rel=0' title='Deriv official Volatility Indices trading walkthrough — 20 second preview' loading='lazy' referrerPolicy='strict-origin-when-cross-origin' allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share' allowFullScreen /></div><div className='seven-platform__video-copy'><span>20-SECOND PREVIEW</span><h3>From market movement to a trading decision.</h3><p>This is an official Deriv educational walkthrough of Volatility Indices. It is not a recording of the SEVEN 7 bot. Your bot's own live activity and contract outcomes are shown inside the authenticated SmartTrader Diamond dashboard.</p><Link to='/member' className='seven-platform__button seven-platform__button--primary'>Join SEVEN 7 · $20 USD</Link></div></div>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
