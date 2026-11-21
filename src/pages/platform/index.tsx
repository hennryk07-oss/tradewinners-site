import { Link } from 'react-router';
import './platform.scss';

const digitBots = [
 { id: 'over5-under5', number: '01', name: 'Over 5 / Under 5', detail: 'A standalone two-sided digit-barrier strategy with independent proposal and evidence checks.' },
 { id: 'over3-under8', number: '02', name: 'Over 3 / Under 8', detail: 'A separate one-tick digit strategy that checks live quotes and its own risk limits.' },
 { id: 'even-under7', number: '03', name: 'Even / Under 7', detail: 'A standalone parity and digit-under strategy; only a qualified contract leg can be selected.' },
 { id: 'odd-over1', number: '04', name: 'Odd / Over 1', detail: 'A separate parity and digit-over strategy with fresh proposal and risk checks.' },
];

const Platform = () => (
 <main className='seven-platform'>
  <header className='seven-platform__nav'>
   <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link>
   <nav className='seven-platform__desktop-links'><Link to='/bots'>Diamond Digit Bots</Link><Link to='/smart-trader'>SmartTrader Diamond</Link></nav>
   <div className='seven-platform__nav-actions'><Link className='seven-platform__nav-login' to='/smart-trader'>Open SmartTrader Diamond ↗</Link></div>
  </header>
  <section className='seven-platform__hero' id='platform'>
   <div className='seven-platform__hero-copy'><div className='seven-platform__eyebrow'><i/> SEVEN 7 · DERIV WORKSPACE</div>
    <h1>TRADE WITH<br/><em>LIVE MARKET INTELLIGENCE.</em></h1>
    <p>Choose a standalone Diamond digit strategy, or open SmartTrader Diamond. Each digit bot has its own workspace and controls; SmartTrader Diamond remains separate.</p>
    <div className='seven-platform__hero-actions'><Link to='/bots' className='seven-platform__button seven-platform__button--primary'>Explore Diamond Digit Bots ↗</Link><Link to='/smart-trader' className='seven-platform__button'>Open SmartTrader Diamond</Link></div>
    <div className='seven-platform__trust-line'><span>✓</span> Secure Deriv authorization · Demo testing first</div>
   </div>
  </section>
  <section className='seven-platform__tool-directory'><div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>YOUR WORKSPACE</div><h2>Individual Diamond trading bots.</h2></div><p>Separate strategy workspaces · Live Deriv proposals · Demo-first controls</p></div>
   <div className='seven-platform__tool-grid'>
    {digitBots.map(bot => <article key={bot.id}><span>{bot.number} / DIAMOND DIGIT BOT</span><div className='tool-mark'>💎</div><h3>{bot.name}</h3><p>{bot.detail}</p><Link to={'/bots/' + bot.id}>Open {bot.name} ↗</Link></article>)}
    <article><span>SMARTTRADER DIAMOND / SEPARATE</span><div className='tool-mark'>ST</div><h3>SmartTrader Diamond</h3><p>The existing SmartTrader Diamond workspace remains separate and unchanged.</p><Link to='/smart-trader'>Open SmartTrader Diamond ↗</Link></article>
   </div>
  </section>
 </main>
);
export default Platform;
