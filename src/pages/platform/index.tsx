import { Link } from 'react-router';
import './platform.scss';

const Platform = () => (
 <main className='seven-platform'>
  <header className='seven-platform__nav'>
   <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link>
   <nav className='seven-platform__desktop-links'><Link to='/smart-trader'>SmartTrader Diamond</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/smart-trader'>Open SmartTrader Diamond ↗</Link></div>
  </header>
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'>
    <div className='seven-platform__eyebrow'><i/> SEVEN 7 · DERIV WORKSPACE</div>
    <h1>TRADE WITH<br/><em>LIVE MARKET INTELLIGENCE.</em></h1>
    <p>Open your original SmartTrader Diamond workspace for live Deriv market analysis and automated trading controls.</p>
    <div className='seven-platform__hero-actions'><Link to='/smart-trader' className='seven-platform__button seven-platform__button--primary'>Open SmartTrader Diamond ↗</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div>
   </div>
  </section>
  <section className='seven-platform__tool-directory'>
   <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>SmartTrader Diamond.</h2></div><p>Your original Diamond trading workspace</p></div>
   <div className='seven-platform__tool-grid'>
    <article><span>ORIGINAL SMARTTRADER DIAMOND</span><div className='tool-mark'>💎</div><h3>SmartTrader Diamond</h3><p>Your original SmartTrader dashboard, Deriv connection, settings and trade execution controls.</p><Link to='/smart-trader'>Open SmartTrader Diamond ↗</Link></article>
   </div>
  </section>
 </main>
);
export default Platform;
