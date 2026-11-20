import { Link } from 'react-router';
import './platform.scss';

const Platform = () => (
 <main className='seven-platform'>
  <header className='seven-platform__nav'>
   <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link>
   <nav className='seven-platform__desktop-links'><Link to='/bots/over2'>Over 2 Flash Bot</Link><Link to='/smart-trader'>Smart Trader</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/smart-trader'>Open Smart Trader ↗</Link></div>
  </header>
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'><div className='seven-platform__eyebrow'><i/> SEVEN 7 · DERIV WORKSPACE</div>
    <h1>TRADE WITH<br/><em>LIVE MARKET INTELLIGENCE.</em></h1>
    <p>A live Deriv trading workspace with the official chart, Smart Trader contract execution, and user-controlled trading. The original Over 2 Flash Bot remains available.</p>
    <div className='seven-platform__hero-actions'><Link to='/smart-trader' className='seven-platform__button seven-platform__button--primary'>Open Smart Trader ↗</Link><Link to='/bots/over2' className='seven-platform__button'>Open Over 2 Bot</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div>
   </div>
  </section>
  <section className='seven-platform__tool-directory'><div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>Your live trading workspace.</h2></div><p>Official Deriv market chart · live contract quotes · Demo-first execution</p></div>
   <div className='seven-platform__tool-grid'>
    <article><span>01 / ORIGINAL BOT</span><div className='tool-mark'>O2</div><h3>Over 2 Flash Bot</h3><p>The existing Over 2 workspace, preserved separately from the XML generator.</p><Link to='/bots/over2'>Open Over 2 ↗</Link></article>
    <article><span>02 / SMART TRADER TERMINAL</span><div className='tool-mark'>ST</div><h3>Smart Trader Terminal</h3><p>A colourful Deriv-style trade ticket with live quotes, contract choices, a Buy action, and live settlement monitoring.</p><Link to='/smart-trader'>Open Smart Trader ↗</Link></article>
   </div>
  </section>
 </main>
);
export default Platform;
