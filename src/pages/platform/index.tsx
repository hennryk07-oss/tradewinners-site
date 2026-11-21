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
  <section className='seven-platform__markets' aria-label='Deriv Volatility Indices'>
   <div className='seven-platform__eyebrow'>DERIV MARKET SELECTION</div><h2>Volatility Indices available in Diamond.</h2>
   <div className='seven-platform__market-chips'><span>Volatility 10</span><span>Volatility 25</span><span>Volatility 50</span><span>Volatility 75</span><span>Volatility 100</span><span>Volatility 10 (1s)</span><span>Volatility 25 (1s)</span><span>Volatility 50 (1s)</span><span>Volatility 75 (1s)</span><span>Volatility 100 (1s)</span></div>
   <p>These numbers are the names of Deriv's predefined volatility levels, not SEVEN 7 win rates, expected returns or profit percentages. Index availability depends on the Deriv account and contract.</p>
  </section>
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article className='seven-platform__gold-tool-card'><span>SEVEN 7 · ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, live tick chart, contract confirmation and trade execution controls.</p><Link to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></article>
   </div>
  </section>
  <section className='seven-platform__video' aria-label='Deriv Volatility Indices video'>
   <div className='seven-platform__video-copy'><div className='seven-platform__eyebrow'>SEE THE MARKETS WE CONNECT TO</div><h2>Discover Deriv Volatility Indices.</h2><p>Watch this 20-second preview from Deriv's official educational video. Smart Trader Diamond connects through your Deriv authorization, checks live proposals against your selected market and contract, and records the purchase and settlement returned by Deriv.</p><small>This is an official Deriv educational clip, not a recording or endorsement of the SEVEN 7 bot. SEVEN 7 does not promise profits.</small><ul><li>Connect your own Deriv account securely.</li><li>Choose a Volatility Index, contract and stake.</li><li>Diamond checks a fresh Deriv proposal before purchase.</li><li>Deriv reports the contract purchase and settlement.</li></ul><Link to='/member' className='seven-platform__button seven-platform__button--primary'>Join SEVEN 7</Link></div>
   <div className='seven-platform__video-frame'><iframe src='https://www.youtube-nocookie.com/embed/DYp8gMqzUyo?start=0&end=20&rel=0' title='Deriv: What are Volatility Indices? 20-second preview' loading='lazy' referrerPolicy='strict-origin-when-cross-origin' allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share' allowFullScreen /><div className='seven-platform__video-credit'>Official Deriv education · 20-second preview</div></div>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
 + (communityStats.recorded_real_net_profit >= 0 ? '+' : '') + communityStats.recorded_real_net_profit.toFixed(2) : 'Awaiting records'}</strong><p>{communityStats && communityStats.real_account_trades > 0 ? communityStats.real_account_trades.toLocaleString() + ' recorded settled trades' : 'No settled Real-account trade records are available yet.'}</p></article>
   </div>
   <p className='seven-platform__community-disclaimer'>Figures are aggregated from SEVEN 7 recorded client events on linked Deriv Real accounts. They are not independently audited or guaranteed, may be incomplete, and can include losses. Demo results are excluded. Never interpret past results as a promise of future returns.</p>
  </section>
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article className='seven-platform__gold-tool-card'><span>SEVEN 7 · ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, live tick chart, contract confirmation and trade execution controls.</p><Link to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></article>
   </div>
  </section>
  <section className='seven-platform__video' aria-label='Deriv Volatility Indices video'>
   <div className='seven-platform__video-copy'><div className='seven-platform__eyebrow'>SEE THE MARKETS WE CONNECT TO</div><h2>Discover Deriv Volatility Indices.</h2><p>Watch this 20-second preview from Deriv's official educational video, then explore how Smart Trader Diamond connects to live Deriv quotes and submits contracts after your settings and confirmation.</p><small>This is an official Deriv educational clip, not a recording or endorsement of the SEVEN 7 bot.</small><Link to='/member' className='seven-platform__button seven-platform__button--primary'>Join SEVEN 7</Link></div>
   <div className='seven-platform__video-frame'><iframe src='https://www.youtube-nocookie.com/embed/DYp8gMqzUyo?start=0&end=20&rel=0' title='Deriv: What are Volatility Indices? 20-second preview' loading='lazy' referrerPolicy='strict-origin-when-cross-origin' allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share' allowFullScreen /><div className='seven-platform__video-credit'>Official Deriv education · 20-second preview</div></div>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
 + (communityStats.recorded_real_net_profit >= 0 ? '+' : '') + communityStats.recorded_real_net_profit.toFixed(2) : 'Awaiting records'}</strong><p>{communityStats && communityStats.real_account_trades > 0 ? communityStats.real_account_trades.toLocaleString() + ' recorded settled trades' : 'No settled USD Real-account Diamond records are available yet.'}</p></article>
   </div>
   <p className='seven-platform__community-disclaimer'>Figures are aggregated from SEVEN 7 recorded client events on linked Deriv Real accounts. They are not independently audited or guaranteed, may be incomplete, and can include losses. Demo results are excluded. Never interpret past results as a promise of future returns.</p>
  </section>
  <section className='seven-platform__markets' aria-label='Deriv Volatility Indices'>
   <div className='seven-platform__eyebrow'>DERIV MARKET SELECTION</div><h2>Volatility Indices available in Diamond.</h2>
   <div className='seven-platform__market-chips'><span>Volatility 10</span><span>Volatility 25</span><span>Volatility 50</span><span>Volatility 75</span><span>Volatility 100</span><span>Volatility 10 (1s)</span><span>Volatility 25 (1s)</span><span>Volatility 50 (1s)</span><span>Volatility 75 (1s)</span><span>Volatility 100 (1s)</span></div>
   <p>These numbers are the names of Deriv's predefined volatility levels, not SEVEN 7 win rates, expected returns or profit percentages. Index availability depends on the Deriv account and contract.</p>
  </section>
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article className='seven-platform__gold-tool-card'><span>SEVEN 7 · ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, live tick chart, contract confirmation and trade execution controls.</p><Link to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></article>
   </div>
  </section>
  <section className='seven-platform__video' aria-label='Deriv Volatility Indices video'>
   <div className='seven-platform__video-copy'><div className='seven-platform__eyebrow'>SEE THE MARKETS WE CONNECT TO</div><h2>Discover Deriv Volatility Indices.</h2><p>Watch this 20-second preview from Deriv's official educational video. Smart Trader Diamond connects through your Deriv authorization, checks live proposals against your selected market and contract, and records the purchase and settlement returned by Deriv.</p><small>This is an official Deriv educational clip, not a recording or endorsement of the SEVEN 7 bot. SEVEN 7 does not promise profits.</small><ul><li>Connect your own Deriv account securely.</li><li>Choose a Volatility Index, contract and stake.</li><li>Diamond checks a fresh Deriv proposal before purchase.</li><li>Deriv reports the contract purchase and settlement.</li></ul><Link to='/member' className='seven-platform__button seven-platform__button--primary'>Join SEVEN 7</Link></div>
   <div className='seven-platform__video-frame'><iframe src='https://www.youtube-nocookie.com/embed/DYp8gMqzUyo?start=0&end=20&rel=0' title='Deriv: What are Volatility Indices? 20-second preview' loading='lazy' referrerPolicy='strict-origin-when-cross-origin' allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share' allowFullScreen /><div className='seven-platform__video-credit'>Official Deriv education · 20-second preview</div></div>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
 + (communityStats.recorded_real_net_profit >= 0 ? '+' : '') + communityStats.recorded_real_net_profit.toFixed(2) : 'Awaiting records'}</strong><p>{communityStats && communityStats.real_account_trades > 0 ? communityStats.real_account_trades.toLocaleString() + ' recorded settled trades' : 'No settled Real-account trade records are available yet.'}</p></article>
   </div>
   <p className='seven-platform__community-disclaimer'>Figures are aggregated from SEVEN 7 recorded client events on linked Deriv Real accounts. They are not independently audited or guaranteed, may be incomplete, and can include losses. Demo results are excluded. Never interpret past results as a promise of future returns.</p>
  </section>
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article className='seven-platform__gold-tool-card'><span>SEVEN 7 · ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, live tick chart, contract confirmation and trade execution controls.</p><Link to='/smart-trader' onClick={openDiamond}>Explore Diamond 💎 Bot</Link></article>
   </div>
  </section>
  <section className='seven-platform__video' aria-label='Deriv Volatility Indices video'>
   <div className='seven-platform__video-copy'><div className='seven-platform__eyebrow'>SEE THE MARKETS WE CONNECT TO</div><h2>Discover Deriv Volatility Indices.</h2><p>Watch this 20-second preview from Deriv's official educational video, then explore how Smart Trader Diamond connects to live Deriv quotes and submits contracts after your settings and confirmation.</p><small>This is an official Deriv educational clip, not a recording or endorsement of the SEVEN 7 bot.</small><Link to='/member' className='seven-platform__button seven-platform__button--primary'>Join SEVEN 7</Link></div>
   <div className='seven-platform__video-frame'><iframe src='https://www.youtube-nocookie.com/embed/DYp8gMqzUyo?start=0&end=20&rel=0' title='Deriv: What are Volatility Indices? 20-second preview' loading='lazy' referrerPolicy='strict-origin-when-cross-origin' allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share' allowFullScreen /><div className='seven-platform__video-credit'>Official Deriv education · 20-second preview</div></div>
  </section>
  {openingDiamond && <div className='seven-platform__launch-overlay' role='status' aria-live='polite'><div className='seven-platform__launch-card'><div className='seven-platform__launch-orbit seven-platform__launch-orbit--clockwise'><i /></div><div className='seven-platform__launch-orbit seven-platform__launch-orbit--counterclockwise'><i /></div><div className='seven-platform__launch-core'><img src='/seven7-logo.svg' alt='SEVEN 7'/><strong>💎</strong></div><small>SEVEN 7 · SMARTTRADER DIAMOND</small><h2>Preparing your Diamond Bot</h2><p>Connecting you to your SEVEN 7 trading workspace…</p><div className='seven-platform__launch-analysis'><i/><i/><i/><i/><i/></div><span>SECURE WORKSPACE INITIALIZATION</span></div></div>}
 </main>
 );
};
export default Platform;
