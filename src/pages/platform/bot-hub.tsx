import { Link } from 'react-router';
import './bot-hub.scss';

const BotHub = () => (
    <main className='seven-bot-hub seven-bot-hub--native'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/smart-trader'>Diamond 💎 Bot</Link></nav>
            <span className='seven-bot-hub__status'><i /> LIVE DERIV WORKSPACE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · TRADING WORKSPACE</div>
            <h1>Choose your <em>trading tool.</em></h1>
            <p>Diamond 💎 Bot is the main TradeWinners trading dashboard. The legacy Over 2 route is being retired while the dedicated Digit Match engine is built behind the dashboard.</p>
            <div className='seven-bot-hub__hero-actions'>
                <Link className='seven-bot-hub__launch' to='/smart-trader'>Open Diamond 💎 Bot ↗</Link>
            </div>
        </section>
        <footer className='seven-bot-hub__footer'>TRADEWINNERS · DIAMOND 💎 BOT</footer>
    </main>
);

export default BotHub;
