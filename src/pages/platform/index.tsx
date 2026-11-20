import { Link } from 'react-router';
import './platform.scss';

const Platform = () => (
 <main className='seven-platform'>
  <header className='seven-platform__nav'>
   <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link>
   <nav className='seven-platform__desktop-links'><Link to='/bots/over2'>Over 2 Flash Bot</Link><Link to='/deriv'>Sarah AI Trading</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/deriv'>Open Trading Terminal ↗</Link></div>
  </header>
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'><div className='seven-platform__eyebrow'><i/> SEVEN 7 · DERIV WORKSPACE</div>
    <h1>TRADE WITH<br/><em>LIVE MARKET INTELLIGENCE.</em></h1>
    <p>A live Deriv trading workspace with the official chart, Sarah AI market analysis, and user-controlled trading. The original Over 2 Flash Bot remains available.</p>
    <div className='seven-platform__hero-actions'><Link to='/deriv' className='seven-platform__button seven-platform__button--primary'>Open Sarah AI Terminal ↗</Link><Link to='/bots/over2' className='seven-platform__button'>Open Over 2 Bot</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div>
   </div>
  </section>
  <section className='seven-platform__tool-directory'><div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>Your live trading workspace.</h2></div><p>Official Deriv market chart · AI analysis · Demo-first execution</p></div>
   <div className='seven-platform__tool-grid'>
    <article><span>01 / ORIGINAL BOT</span><div className='tool-mark'>O2</div><h3>Over 2 Flash Bot</h3><p>The existing Over 2 workspace, preserved separately from the XML generator.</p><Link to='/bots/over2'>Open Over 2 ↗</Link></article>
    <article><span>02 / LIVE DERIV TERMINAL</span><div className='tool-mark'>AI</div><h3>Sarah AI Trading Terminal</h3><p>Live candlestick chart, Rise/Fall context, and Even/Odd digit-contract analysis with Start and Stop controls.</p><Link to='/deriv'>Open Trading Terminal ↗</Link></article>
   </div>
  </section>
 </main>
);
export default Platform;
