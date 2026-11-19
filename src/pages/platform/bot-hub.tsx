import { Link } from 'react-router';
import './bot-hub.scss';

const strategies = [
    { id: 'over2', number: '01', name: 'Over 2', subtitle: 'Last digit 3–9', contract: 'DIGITOVER · barrier 2', description: 'AI-selected markets in the background, with quote validation and fixed-stake controls.', state: 'available', accent: 'mint' },
    { id: 'parity', number: '02', name: 'Parity Intelligence', subtitle: 'Even / Odd', contract: 'DIGITEVEN / DIGITODD', description: 'A dedicated parity workspace with independent evidence, contract validation and risk limits.', state: 'building', accent: 'violet' },
    { id: 'rise-fall', number: '03', name: 'Rise / Fall', subtitle: 'Price direction', contract: 'CALL / PUT', description: 'A price-movement strategy using quote history, direction filters and contract-specific proposals.', state: 'building', accent: 'blue' },
    { id: 'asian', number: '04', name: 'Asian Up / Asian Down', subtitle: '5-tick candle context', contract: 'ASIANU / ASIAND', description: 'A separate Asian contract workspace with five-tick analysis and market-regime safeguards.', state: 'building', accent: 'amber' },
    { id: 'in-out', number: '05', name: 'In / Out', subtitle: 'Ends Between / Ends Outside', contract: 'EXPIRYRANGE / EXPIRYMISS', description: 'A range-based strategy with validated barriers, expiry checks and independent trade history.', state: 'building', accent: 'rose' },
];

const BotHub = () => (
    <main className='seven-bot-hub'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link></nav>
            <span className='seven-bot-hub__status'><i /> SEVEN 7 WORKSPACE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · STRATEGY SELECTOR</div>
            <h1>Choose your<br /><em>trading engine.</em></h1>
            <p>Five distinct strategies, each with its own rules and execution controls. AI market selection runs privately in the background; market lists stay off your dashboard.</p>
        </section>
        <section className='seven-bot-hub__grid' aria-label='Trading strategies'>
            {strategies.map(strategy => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${strategy.accent}`} key={strategy.id}>
                    <div className='seven-bot-hub__card-top'><span>{strategy.number} / STRATEGY</span><b>{strategy.state === 'available' ? 'AVAILABLE' : 'ENGINE BUILT · DEMO GATE'}</b></div>
                    <div className='seven-bot-hub__symbol'>{strategy.number}</div>
                    <h2>{strategy.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{strategy.subtitle}</div>
                    <div className='seven-bot-hub__contract'>{strategy.contract}</div>
                    <p>{strategy.description}</p>
                    {strategy.state === 'available' ? (
                        <Link className='seven-bot-hub__action' to='/bot'>Open Over 2 terminal <span>↗</span></Link>
                    ) : (
                        <Link className='seven-bot-hub__action' to={`/bots/${strategy.id}`}>Open engine workspace <span>↗</span></Link>
                    )}
                </article>
            ))}
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 PLATFORM · Fixed-stake execution · No guaranteed returns</footer>
    </main>
);

export default BotHub;
