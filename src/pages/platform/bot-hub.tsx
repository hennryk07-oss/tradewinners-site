import { Link } from 'react-router';
import './bot-hub.scss';

const strategies = [
    { id: 'over2', number: '01', name: 'Over 2 Precision', subtitle: 'Digit Over · barrier 2', contract: 'DIGITOVER · 3–9 ENTRY FILTER', description: 'Fixed-stake Over 2 execution with live market intelligence, loss limits and recovery safeguards.', accent: 'mint', href: '/bot', ready: true },
    { id: 'parity', number: '02', name: 'Even / Odd Intelligence', subtitle: 'Parity analysis and execution', contract: 'DIGITEVEN · DIGITODD', description: 'Compares fresh Even and Odd proposals against the strategy evidence before a demo purchase.', accent: 'violet', href: '/bots/parity', ready: true },
    { id: 'rise-fall', number: '03', name: 'Rise / Fall Bot', subtitle: 'Completed candle direction', contract: 'CALL · PUT', description: 'Uses completed-candle direction and live Deriv proposals, with background indicators and one open contract maximum.', accent: 'blue', href: '/bots/rise-fall', ready: true },
    { id: 'asian', number: '04', name: 'Asian Up / Down', subtitle: 'Five-tick Asian contracts', contract: 'ASIANU · ASIAND', description: 'Dedicated five-tick Asian contract engine with evidence checks and fixed-stake execution.', accent: 'amber', href: '/bots/asian', ready: true },
    { id: 'in-out', number: '05', name: 'In / Out Range Bot', subtitle: 'Range and no-touch contracts', contract: 'EXPIRYRANGE · EXPIRYMISS', description: 'Range strategy with user-defined ascending lower and upper offsets. Both barriers must be configured.', accent: 'rose', href: '/bots/in-out', ready: true },
];

const BotHub = () => (
    <main className='seven-bot-hub'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link><Link to='/tools'>Advanced Tools</Link></nav>
            <span className='seven-bot-hub__status'><i /> SEVEN 7 BOT CENTRE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · INDEPENDENT STRATEGY ENGINES</div>
            <h1>Choose your<br /><em>trading bot.</em></h1>
            <p>ProfitMaxTrader-inspired strategy categories, independently implemented inside SEVEN 7. Connect a Deriv demo account, review the controls and start only when the portfolio check is clear.</p>
        </section>
        <section className='seven-bot-hub__grid' aria-label='SEVEN 7 trading bots'>
            {strategies.map(strategy => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${strategy.accent}`} key={strategy.id}>
                    <div className='seven-bot-hub__card-top'><span>{strategy.number} / BOT WORKSPACE</span><b>SEVEN 7 ENGINE</b></div>
                    <div className='seven-bot-hub__symbol'>{strategy.number}</div>
                    <h2>{strategy.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{strategy.subtitle}</div>
                    <div className='seven-bot-hub__contract'>{strategy.contract}</div>
                    <p>{strategy.description}</p>
                    <Link className='seven-bot-hub__action' to={strategy.href}>Open {strategy.name} <span>↗</span></Link>
                </article>
            ))}
        </section>
        <section className='seven-bot-hub__tools-card'><div><span>SEVEN 7 · ANALYSIS LAB</span><h2>Research before execution</h2><p>Open live market regime intelligence and entry-scanner tools. Historical observations are not guarantees of future outcomes.</p></div><Link to='/tools' className='seven-bot-hub__action'>Explore analysis tools <span>↗</span></Link></section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 AI BOT CENTRE · DEMO-FIRST · TRADING INVOLVES RISK</footer>
    </main>
);

export default BotHub;
