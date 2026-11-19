import { Link } from 'react-router';
import './bot-hub.scss';

const strategies = [
    { id: 'over2', number: '01', name: 'Over 2', subtitle: 'Last digit 3–9', contract: 'DIGITOVER · barrier 2', description: 'AI-selected markets with live digit analysis and fixed-stake controls.', accent: 'mint' },
    { id: 'rise-fall', number: '02', name: 'Rise / Fall', subtitle: 'Candlestick direction', contract: 'CALL / PUT', description: 'Live candle direction with MACD, RSI and Balance of Power analysis running in the background.', accent: 'blue' },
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
            <p>Two focused trading engines. Choose Over 2 or Rise / Fall.</p>
        </section>
        <section className='seven-bot-hub__grid' aria-label='Trading strategies'>
            {strategies.map(strategy => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${strategy.accent}`} key={strategy.id}>
                    <div className='seven-bot-hub__card-top'><span>{strategy.number} / STRATEGY</span><b>READY TO OPEN</b></div>
                    <div className='seven-bot-hub__symbol'>{strategy.number}</div>
                    <h2>{strategy.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{strategy.subtitle}</div>
                    <div className='seven-bot-hub__contract'>{strategy.contract}</div>
                    <p>{strategy.description}</p>
                    {strategy.id === 'over2' ? (\n                        <Link className='seven-bot-hub__action' to='/bot'>Open Over 2 dashboard <span>↗</span></Link>\n                    ) : (\n                        <Link className='seven-bot-hub__action' to={`/bots/${strategy.id}`}>Open Rise / Fall dashboard <span>↗</span></Link>\n                    )}
                </article>
            ))}
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 PLATFORM</footer>
    </main>
);

export default BotHub;
