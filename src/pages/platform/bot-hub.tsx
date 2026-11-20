import { Link } from 'react-router';
import './bot-hub.scss';

const bots = [
    { id: 'over2-original', number: '01', name: 'Over 2 Flash Bot', type: 'ORIGINAL VERSION', contract: 'DIGITOVER · barrier 2', detail: 'The original SEVEN 7 Over 2 workspace, kept separate from the new strategy engines.', href: '/bots/over2', status: 'WORKSPACE AVAILABLE', accent: 'mint' },
    { id: 'over2-under7', number: '02', name: 'Over 2 / Under 7 Pro', type: 'DIGIT STRATEGY', contract: 'DIGITOVER 2 · DIGITUNDER 7', detail: 'Dedicated two-sided strategy workspace. It evaluates both contract legs with streamed quotes and conservative holdout checks; demo-only execution.', href: '/bots/over2-under7', status: 'DEMO WORKSPACE · VALIDATION REQUIRED', accent: 'violet' },
    { id: 'over5-under5', number: '03', name: 'Over 5 / Under 5 Automated Pro', type: 'DIGIT STRATEGY', contract: 'DIGITOVER 5 · DIGITUNDER 5', detail: 'Evaluates Over 5 and Under 5 independently with exact barrier rules, streamed proposals and demo risk controls.', href: '/bots/over5-under5', status: 'DEMO WORKSPACE · VALIDATION REQUIRED', accent: 'blue' },
    { id: 'over3-under8', number: '04', name: 'Over 3 / Under 8 Automated Scalper', type: 'DIGIT STRATEGY', contract: 'DIGITOVER 3 · DIGITUNDER 8', detail: 'Evaluates Over 3 and Under 8 independently with exact barrier rules, streamed proposals and demo risk controls.', href: '/bots/over3-under8', status: 'DEMO WORKSPACE · VALIDATION REQUIRED', accent: 'amber' },
    { id: 'rise-fall-switcher', number: '05', name: 'Rise / Fall AI Switcher', type: 'DIRECTIONAL AI', contract: 'CALL · PUT', detail: 'Native Rise / Fall strategy terminal with completed-candle direction logic.', href: '/bots/rise-fall', status: 'WORKSPACE AVAILABLE · DEMO TEST REQUIRED', accent: 'rose' },
    { id: 'even-under7', number: '06', name: 'Even / Under 7 AI Bot', type: 'PARITY + DIGIT', contract: 'DIGITEVEN · DIGITUNDER 7', detail: 'Compares Even and Under 7 as separate contracts with independent proposal and holdout checks; demo-only execution.', href: '/bots/even-under7', status: 'DEMO WORKSPACE · VALIDATION REQUIRED', accent: 'violet' },
    { id: 'odd-over1', number: '07', name: 'Odd / Over 1 AI Bot', type: 'PARITY + DIGIT', contract: 'DIGITODD · DIGITOVER 1', detail: 'Compares Odd and Over 1 as separate contracts with independent proposal and holdout checks; demo-only execution.', href: '/bots/odd-over1', status: 'DEMO WORKSPACE · VALIDATION REQUIRED', accent: 'blue' },
    { id: 'smart-trader', number: '08', name: 'Smart Trader AI', type: 'AI ANALYSIS WORKSPACE', contract: 'MULTI-CONTRACT ANALYSIS', detail: 'Existing Smart Trader workspace restored; analysis is separate from order execution.', href: '/smart-trader', status: 'WORKSPACE AVAILABLE · DEMO SAFEGUARDS', accent: 'mint' },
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
            <h1>One system.<br /><em>Individual bots.</em></h1>
            <p>Each strategy has its own workspace and contract rules. Select a workspace below. Each bot opens its own workspace. Demo execution remains subject to contract, proposal, risk and settlement validation; live-account execution is disabled.</p>
            <div className='seven-bot-hub__hero-actions'><a className='seven-bot-hub__launch' href='#seven-bots'>View bot workspaces <span>↓</span></a><Link className='seven-bot-hub__explore' to='/'>Platform home <span>↗</span></Link></div>
        </section>
        <section className='seven-bot-hub__grid' id='seven-bots' aria-label='SEVEN 7 native bot workspaces'>
            {bots.map(bot => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${bot.accent}`} key={bot.id}>
                    <div className='seven-bot-hub__card-top'><span>{bot.number} / {bot.type}</span><b>SEVEN 7</b></div>
                    <div className='seven-bot-hub__visual' aria-hidden='true'><span className='seven-bot-hub__visual-orbit' /><span className='seven-bot-hub__visual-mark'>{bot.number}</span><span className='seven-bot-hub__visual-bars'><i /><i /><i /><i /><i /></span><span className='seven-bot-hub__visual-caption'>NATIVE STRATEGY ENGINE</span></div>
                    <h2>{bot.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{bot.contract}</div>
                    <p>{bot.detail}</p>
                    {bot.href ? <Link className='seven-bot-hub__action' to={bot.href}>Open workspace <span>↗</span></Link> : <div className='seven-bot-hub__pending' aria-disabled='true'>{bot.status}</div>}
                    {bot.href && <div className='seven-bot-hub__bot-status'>{bot.status}</div>}
                </article>
            ))}
        </section>
        <section className='seven-bot-hub__tools-card'>
            <div><span>SHARED PLATFORM SERVICES</span><h2>One secure Deriv connection</h2><p>Market discovery, account authorization, quotes, proposals and settlement monitoring are handled by SEVEN 7's own platform services. No ProfitMaxTrader account, subscription or external bot link is used here.</p></div>
            <Link to='/funds' className='seven-bot-hub__action'>Account &amp; Funds <span>↗</span></Link>
        </section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 · INDEPENDENT BOT WORKSPACES · DEMO TEST BEFORE LIVE USE</footer>
    </main>
);

export default BotHub;
