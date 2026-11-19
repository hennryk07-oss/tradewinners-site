import { Link } from 'react-router';
import './bot-hub.scss';

const strategies = [
    { id: 'prime-bot', number: '01', name: 'Prime Bot', subtitle: 'Unified SmartTrader terminal', contract: 'DERIV CONTRACTS · AI ANALYSIS', description: 'Choose a Deriv market and contract type. Prime Bot analyses the selected setup and automatically trades qualifying demo signals.', accent: 'violet' },
    { id: 'over2', number: '02', name: 'Over 2', subtitle: 'Last digit 3–9', contract: 'DIGITOVER · BARRIER 2', description: 'The dedicated Over 2 digit strategy with regime intelligence and fixed-stake controls.', accent: 'mint' },
];

const BotHub = () => (
    <main className='seven-bot-hub'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link></nav>
            <span className='seven-bot-hub__status'><i /> SEVEN 7 WORKSPACE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · TRADING WORKSPACE</div>
            <h1>Choose your<br /><em>trading engine.</em></h1>
            <p>Prime Bot brings market selection, Deriv contract selection and AI-assisted demo execution into one SmartTrader-style terminal. Over 2 remains available as a separate strategy.</p>
        </section>
        <section className='seven-bot-hub__grid' aria-label='Trading strategies'>
            {strategies.map(strategy => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${strategy.accent}`} key={strategy.id}>
                    <div className='seven-bot-hub__card-top'><span>{strategy.number} / WORKSPACE</span><b>OPEN WORKSPACE</b></div>
                    <div className='seven-bot-hub__symbol'>{strategy.number}</div>
                    <h2>{strategy.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{strategy.subtitle}</div>
                    <div className='seven-bot-hub__contract'>{strategy.contract}</div>
                    <p>{strategy.description}</p>
                    <Link className='seven-bot-hub__action' to={strategy.id === 'prime-bot' ? '/prime-bot' : '/bot'}>Open {strategy.name} <span>↗</span></Link>
                </article>
            ))}
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 PLATFORM</footer>
    </main>
);

export default BotHub;
