import { Link } from 'react-router';
import './bot-hub.scss';

const strategies = [
    { id: 'smart-trader', number: '01', name: 'Smart Trader', subtitle: 'SEVEN 7 AI analysis trading terminal', contract: 'DERIV · DIGIT CONTRACTS · AI ANALYSIS', description: 'Connect Deriv inside SEVEN 7, compare expiry-aligned digit outcomes and review confidence and stability before demo execution.', accent: 'violet', href: '/smart-trader' },
    { id: 'over2', number: '02', name: 'Over 2', subtitle: 'Last digit 3–9', contract: 'DIGITOVER · BARRIER 2', description: 'The dedicated Over 2 digit strategy with regime intelligence and fixed-stake controls.', accent: 'mint' },
];

const BotHub = () => (
    <main className='seven-bot-hub'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link><Link to='/tools'>Advanced Tools</Link></nav>
            <span className='seven-bot-hub__status'><i /> SEVEN 7 WORKSPACE</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · TRADING WORKSPACE</div>
            <h1>Choose your<br /><em>trading engine.</em></h1>
            <p>Trade inside SEVEN 7 with Smart Trader. Connect Deriv, choose a contract and run AI Analysis without leaving the platform.</p>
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
                    {strategy.href ? <Link className='seven-bot-hub__action' to={strategy.href}>Open Smart Trader <span>↗</span></Link> : <Link className='seven-bot-hub__action' to='/bot'>Open {strategy.name} <span>↗</span></Link>}
                </article>
            ))}
        </section>
        <section className='seven-bot-hub__tools-card'><div><span>SEVEN 7 · ANALYSIS LAB</span><h2>Advanced trading tools</h2><p>Explore live digit monitoring, market analysis workspaces and batch risk planning before trading.</p></div><Link to='/tools' className='seven-bot-hub__action'>Explore All Tools <span>↗</span></Link></section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 PLATFORM</footer>
    </main>
);

export default BotHub;
