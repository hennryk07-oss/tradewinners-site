import { Link } from 'react-router';
import './bot-hub.scss';
const BotHub = () => (
 <main className='seven-bot-hub seven-bot-hub--native'>
  <header className='seven-bot-hub__header'><Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link><nav><Link to='/smart-trader'>SmartTrader Diamond</Link></nav><span className='seven-bot-hub__status'><i /> LIVE DERIV WORKSPACE</span></header>
  <section className='seven-bot-hub__intro'><div className='seven-bot-hub__eyebrow'>SEVEN 7 · DIAMOND MATCHES</div><h1>Automatic <em>Digit Match.</em></h1><p>Diamond Matches scans live market digits from 0–9, selects its own eligible match in the background and runs in its own workspace. SmartTrader Diamond remains separate.</p><div className='seven-bot-hub__hero-actions'><Link className='seven-bot-hub__launch' to='/smart-trader'>Open SmartTrader Diamond ↗</Link></div></section>
  <section className='seven-bot-hub__grid'><article className='seven-bot-hub__card seven-bot-hub__card--mint'><div className='seven-bot-hub__card-top'><span>DIAMOND BOT · 01</span><b>SEPARATE ENGINE</b></div><div className='seven-bot-hub__visual'><div className='seven-bot-hub__visual-orbit' /><div className='seven-bot-hub__visual-mark'>💎</div><div className='seven-bot-hub__visual-bars'><i/><i/><i/><i/><i/></div><span className='seven-bot-hub__visual-caption'>DIGITMATCH · 0–9</span></div><h2>Diamond Matches</h2><div className='seven-bot-hub__subtitle'>Automatic digit selection</div><p>Analyses recent tick digits, evaluates all ten Digit Match candidates and requests fresh Deriv quotes before any eligible purchase.</p><Link className='seven-bot-hub__action' to='/diamond-matches'>Open Diamond Matches <span>↗</span></Link></article></section>
  <footer className='seven-bot-hub__footer'>TRADEWINNERS · DIAMOND MATCHES · SMARTTRADER DIAMOND REMAINS SEPARATE</footer>
 </main>);
export default BotHub;
