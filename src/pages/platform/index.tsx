import { Link } from 'react-router';
import './platform.scss';

const Platform = () => (
 <main className='seven-platform'>
  <header className='seven-platform__nav'>
   <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link>
   <nav className='seven-platform__desktop-links'><Link to='/bots/over2'>Over 2 Flash Bot</Link><Link to='/xml-generator'>AI XML Generator</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/xml-generator'>Build XML Bot ↗</Link></div>
  </header>
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'><div className='seven-platform__eyebrow'><i/> SEVEN 7 · DERIV WORKSPACE</div>
    <h1>BUILD YOUR<br/><em>TRADING LOGIC.</em></h1>
    <p>A focused Deriv workspace: keep the original Over 2 Flash Bot and build custom XML bot strategies for Deriv Bot.</p>
    <div className='seven-platform__hero-actions'><Link to='/xml-generator' className='seven-platform__button seven-platform__button--primary'>Open XML Generator ↗</Link><Link to='/bots/over2' className='seven-platform__button'>Open Over 2 Bot</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div>
   </div>
  </section>
  <section className='seven-platform__tool-directory'><div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>Two tools. One clean dashboard.</h2></div><p>No example bot gallery or legacy scanner panels.</p></div>
   <div className='seven-platform__tool-grid'>
    <article><span>01 / ORIGINAL BOT</span><div className='tool-mark'>O2</div><h3>Over 2 Flash Bot</h3><p>The existing Over 2 workspace, preserved separately from the XML generator.</p><Link to='/bots/over2'>Open Over 2 ↗</Link></article>
    <article><span>02 / CUSTOM BOT BUILDER</span><div className='tool-mark'>XML</div><h3>AI Deriv XML Generator</h3><p>Specify contract type, market, stake and strategy lifecycle. Import and validate XML workspaces.</p><Link to='/xml-generator'>Open XML Generator ↗</Link></article>
   </div>
  </section>
 </main>
);
export default Platform;
