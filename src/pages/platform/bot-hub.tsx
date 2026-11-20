import { Link } from 'react-router';
import './bot-hub.scss';

const BotHub = () => (
    <main className='seven-bot-hub seven-bot-hub--native'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/smart-trader'>Smart Trader</Link><Link to='/bots/over2'>Over 2 Flash Bot</Link></nav>
            <span className='seven-bot-hub__status'><i /> LIVE DERIV WORKSPACE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · TRADING WORKSPACE</div>
            <h1>Choose your <em>trading tool.</em></h1>
            <p>Smart Trader provides a colourful Deriv-style trade ticket with live proposals and contract settlement. Over 2 Flash Bot remains a separate strategy workspace.</p>
            <div className='seven-bot-hub__hero-actions'>
                <Link className='seven-bot-hub__launch' to='/smart-trader'>Open Smart Trader ↗</Link>
                <Link className='seven-bot-hub__explore' to='/bots/over2'>Open Over 2 Flash Bot ↗</Link>
            </div>
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 · SMART TRADER + OVER 2 FLASH BOT</footer>
    </main>
);

export default BotHub;
