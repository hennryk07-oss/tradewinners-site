import { Link } from 'react-router';
import './bot-hub.scss';
const BotHub = () => <main className='seven-bot-hub seven-bot-hub--native'>
 <header className='seven-bot-hub__header'><Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link><nav><Link to='/xml-generator'>AI XML Generator</Link></nav><span className='seven-bot-hub__status'><i/> ORIGINAL BOT</span></header>
 <section className='seven-bot-hub__intro'><div className='seven-bot-hub__eyebrow'>SEVEN 7 · ORIGINAL STRATEGY</div><h1>Over 2 Flash <em>Bot.</em></h1><p>The original Over 2 workspace remains available. Other legacy strategy routes are retired from the user-facing bot directory.</p><div className='seven-bot-hub__hero-actions'><Link className='seven-bot-hub__launch' to='/bots/over2'>Open Over 2 workspace ↗</Link><Link className='seven-bot-hub__explore' to='/xml-generator'>Build a custom XML bot ↗</Link></div></section>
 <footer className='seven-bot-hub__footer'>SEVEN 7 · ORIGINAL OVER 2 + XML GENERATOR</footer>
 </main>;
export default BotHub;
