import { Link } from 'react-router';
import './bot-hub.scss';

const bots = [
    { id: 'over2-original', number: '01', name: 'Over 2 Flash Bot', type: 'ORIGINAL BOT', contract: 'DIGITOVER · BARRIER 2', detail: 'The original SEVEN 7 Over 2 engine with AI market selection, fixed-stake controls and account-level risk protection.', href: '/bots/over2', status: 'NATIVE WORKSPACE · DEMO FIRST', accent: 'mint' },
    { id: 'over2-under7', number: '02', name: 'Over 2 / Under 7 Pro', type: 'DIGIT COMBINATION', contract: 'DIGITOVER 2 · DIGITUNDER 7', detail: 'Evaluates both contract legs independently using Deriv-verified availability, fresh streamed proposals and historical holdout evidence.', href: '/bots/over2-under7', status: 'DEMO + REAL · DERIV AUTHORIZATION REQUIRED', accent: 'violet' },
    { id: 'over5-under5', number: '03', name: 'Over 5 / Under 5 Pro', type: 'DIGIT COMBINATION', contract: 'DIGITOVER 5 · DIGITUNDER 5', detail: 'Checks Over 5 and Under 5 separately. A last digit equal to 5 is not treated as a win for either leg.', href: '/bots/over5-under5', status: 'DEMO AUTO-EXECUTION · REAL ACCOUNTS BLOCKED', accent: 'blue' },
    { id: 'over3-under8', number: '04', name: 'Over 3 / Under 8 Scalper', type: 'DIGIT COMBINATION', contract: 'DIGITOVER 3 · DIGITUNDER 8', detail: 'Scans eligible volatility markets and validates both exact barriers before considering a demo entry.', href: '/bots/over3-under8', status: 'DEMO AUTO-EXECUTION · REAL ACCOUNTS BLOCKED', accent: 'amber' },
    { id: 'rise-fall-switcher', number: '05', name: 'Rise / Fall AI Switcher', type: 'DIRECTIONAL BOT', contract: 'CALL · PUT', detail: 'Uses completed five-tick candle direction to select Rise or Fall. MACD, RSI and Balance of Power remain background indicators.', href: '/bots/rise-fall', status: 'DEMO AUTO-EXECUTION · REAL ACCOUNTS BLOCKED', accent: 'rose' },
    { id: 'even-under7', number: '06', name: 'Even / Under 7 AI', type: 'PARITY + DIGIT', contract: 'DIGITEVEN · DIGITUNDER 7', detail: 'Compares the Even and Under 7 contract legs separately with proposal-matched pricing and evidence checks.', href: '/bots/even-under7', status: 'DEMO AUTO-EXECUTION · REAL ACCOUNTS BLOCKED', accent: 'violet' },
    { id: 'odd-over1', number: '07', name: 'Odd / Over 1 AI', type: 'PARITY + DIGIT', contract: 'DIGITODD · DIGITOVER 1', detail: 'Compares Odd and Over 1 independently and requires a fresh, contract-matched Deriv proposal before any entry.', href: '/bots/odd-over1', status: 'DEMO AUTO-EXECUTION · REAL ACCOUNTS BLOCKED', accent: 'blue' },
];

const BotHub = () => (
    <main className='seven-bot-hub seven-bot-hub--native'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link></nav>
            <span className='seven-bot-hub__status'><i /> SEVEN 7 NATIVE SYSTEM</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · INDEPENDENT DERIV BOT SUITE</div>
            <h1>Seven bots.<br /><em>One platform.</em></h1>
            <p>Choose a dedicated bot workspace. Every bot connects through SEVEN 7's own Deriv authorization and market services; no ProfitMaxTrader account or external bot redirect is used. Each strategy has its own Deriv proposal, purchase and settlement flow. Demo is recommended first; real-account use requires explicit confirmation and carries the risk of losing funds. Strategy and account safeguards remain in force.</p>
            <div className='seven-bot-hub__hero-actions'><a className='seven-bot-hub__launch' href='#seven-bots'>View all seven bots <span>↓</span></a><Link className='seven-bot-hub__explore' to='/'>Platform home <span>↗</span></Link></div>
        </section>
        <section className='seven-bot-hub__grid' id='seven-bots' aria-label='SEVEN 7 native bot workspaces'>
            {bots.map(bot => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${bot.accent}`} key={bot.id}>
                    <div className='seven-bot-hub__card-top'><span>{bot.number} / {bot.type}</span><b>SEVEN 7</b></div>
                    <div className='seven-bot-hub__visual' aria-hidden='true'><span className='seven-bot-hub__visual-orbit' /><span className='seven-bot-hub__visual-mark'>{bot.number}</span><span className='seven-bot-hub__visual-bars'><i /><i /><i /><i /><i /></span><span className='seven-bot-hub__visual-caption'>NATIVE STRATEGY ENGINE</span></div>
                    <h2>{bot.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{bot.contract}</div>
                    <p>{bot.detail}</p>
                    <Link className='seven-bot-hub__action' to={bot.href}>Open workspace <span>↗</span></Link>
                    <div className='seven-bot-hub__bot-status'>{bot.status}</div>
                </article>
            ))}
        </section>
        <section className='seven-bot-hub__tools-card'>
            <div><span>SHARED PLATFORM SERVICES</span><h2>One secure Deriv connection</h2><p>All seven bots use SEVEN 7's Deriv authorization and market services, strategy-specific proposals, order acknowledgements and settlement monitoring. A bot only buys when its contract, signal and account-risk checks pass; unsupported markets are skipped.</p></div>
            <Link to='/funds' className='seven-bot-hub__action'>Account &amp; Funds <span>↗</span></Link>
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 · SEVEN NATIVE BOT WORKSPACES · DEMO FIRST</footer>
    </main>
);

export default BotHub;
