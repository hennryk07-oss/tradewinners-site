import { Link } from 'react-router';
import './bot-hub.scss';

const strategies = [
    { id: 'smarttrader', number: '01', name: 'Deriv SmartTrader', subtitle: 'Official Deriv trading platform', contract: 'OFFICIAL DERIV APPLICATION', description: 'Launch the genuine SmartTrader application published by Deriv. Trading, account authentication and contract handling remain on Deriv’s official service.', accent: 'violet', href: 'https://smarttrader.deriv.com/' },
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
            <p>Open the original Deriv SmartTrader directly from SEVEN 7. The Over 2 strategy remains available separately.</p>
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
                    {strategy.href ? <a className='seven-bot-hub__action' href={strategy.href} target='_blank' rel='noopener noreferrer'>Launch official SmartTrader <span>↗</span></a> : <Link className='seven-bot-hub__action' to='/bot'>Open {strategy.name} <span>↗</span></Link>}
                </article>
            ))}
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 PLATFORM</footer>
    </main>
);

export default BotHub;
