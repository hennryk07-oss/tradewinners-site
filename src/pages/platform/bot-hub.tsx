import { Link } from 'react-router';
import './bot-hub.scss';

const bots = [
    { id: 'over5-under5', number: '01', name: 'Over 5 / Under 5', subtitle: 'Balanced digit barriers', contracts: 'DIGITOVER 5 · DIGITUNDER 5', detail: 'Compares the two exact contract legs using historical holdout evidence and fresh streamed proposals.', accent: 'mint' },
    { id: 'over3-under8', number: '02', name: 'Over 3 / Under 8', subtitle: 'One-tick digit strategy', contracts: 'DIGITOVER 3 · DIGITUNDER 8', detail: 'Runs independently with its own market, stake, connection and risk controls.', accent: 'blue' },
    { id: 'even-under7', number: '03', name: 'Even / Under 7', subtitle: 'Parity and digit strategy', contracts: 'DIGITEVEN · DIGITUNDER 7', detail: 'Evaluates the parity and digit-under legs separately before any eligible entry.', accent: 'violet' },
    { id: 'odd-over1', number: '04', name: 'Odd / Over 1', subtitle: 'Parity and digit strategy', contracts: 'DIGITODD · DIGITOVER 1', detail: 'Evaluates its two contract legs independently against fresh quotes and risk checks.', accent: 'amber' },
];

const BotHub = () => (
    <main className='seven-bot-hub seven-bot-hub--native'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/smart-trader'>SmartTrader Diamond</Link></nav>
            <span className='seven-bot-hub__status'><i /> LIVE DERIV WORKSPACE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · DIAMOND DIGIT BOTS</div>
            <h1>Choose an <em>individual bot.</em></h1>
            <p>Each Diamond digit strategy opens in its own workspace. SmartTrader Diamond remains a separate product and is not replaced by these bots.</p>
            <div className='seven-bot-hub__hero-actions'>
                <Link className='seven-bot-hub__launch' to='/smart-trader'>Open SmartTrader Diamond ↗</Link>
            </div>
        </section>
        <section className='seven-bot-hub__grid'>
            {bots.map(bot => (
                <article className={'seven-bot-hub__card seven-bot-hub__card--' + bot.accent} key={bot.id}>
                    <div className='seven-bot-hub__card-top'><span>DIAMOND BOT · {bot.number}</span><b>SEPARATE ENGINE</b></div>
                    <div className='seven-bot-hub__visual'><div className='seven-bot-hub__visual-orbit' /><div className='seven-bot-hub__visual-mark'>💎</div><div className='seven-bot-hub__visual-bars'><i/><i/><i/><i/><i/></div><span className='seven-bot-hub__visual-caption'>{bot.contracts}</span></div>
                    <h2>{bot.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{bot.subtitle}</div>
                    <p>{bot.detail}</p>
                    <Link className='seven-bot-hub__action' to={'/bots/' + bot.id}>Open individual bot <span>↗</span></Link>
                </article>
            ))}
        </section>
        <footer className='seven-bot-hub__footer'>TRADEWINNERS · DIAMOND DIGIT BOTS · SMARTTRADER DIAMOND IS SEPARATE</footer>
    </main>
);

export default BotHub;
