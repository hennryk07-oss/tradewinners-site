import { Link } from 'react-router';
import './bot-hub.scss';

const tools = [
    { n: '01', name: 'Digit AI / TriMesh', group: 'AI & ANALYSIS', markets: 'Digit Matches', description: 'Digit Match analysis and the hosted TriMesh workflow. Premium activation may be required.', url: 'https://trade.profitmaxtrader.com/app', accent: 'violet' },
    { n: '02', name: 'Surge AI', group: 'AI & ANALYSIS', markets: 'Even/Odd · Rise/Fall', description: 'Even/Odd or Rise/Fall scanning, preparation and entry-state review.', url: 'https://trade.profitmaxtrader.com/app', accent: 'blue' },
    { n: '03', name: 'DualEdge AI', group: 'AI & ANALYSIS', markets: 'Digit Over · Digit Under', description: 'Dedicated Over/Under analysis and bot workflow. Premium access is managed by ProfitMaxTrader.', url: 'https://trade.profitmaxtrader.com/app', accent: 'mint' },
    { n: '04', name: 'ProfitMax Pulse', group: 'AI & ANALYSIS', markets: 'Premium market analysis', description: 'Premium market-analysis workspace; supported contracts are selected inside the app.', url: 'https://trade.profitmaxtrader.com/app', accent: 'rose' },
    { n: '05', name: 'Deriv TradingView Charts', group: 'AI & ANALYSIS', markets: 'Chart analysis', description: 'TradingView-style charting for supported markets. Charts are analysis aids, not signals.', url: 'https://trade.profitmaxtrader.com/app', accent: 'blue' },
    { n: '06', name: 'Entry Scanner', group: 'MARKET SCANNERS', markets: 'Even/Odd · Over/Under · Matches · Rise/Fall', description: 'Scan supported digit and direction-based market setups for review before trading.', url: 'https://trade.profitmaxtrader.com/app', accent: 'mint' },
    { n: '07', name: 'EVEN Radar', group: 'MARKET SCANNERS', markets: 'Digit Even · Parity pressure', description: 'Monitor parity behaviour and qualifying EVEN-focused observations.', url: 'https://trade.profitmaxtrader.com/app', accent: 'violet' },
    { n: '08', name: 'EO Analysis', group: 'MARKET SCANNERS', markets: 'Digit Even · Digit Odd', description: 'Review even/odd digit frequency and pressure before considering an entry.', url: 'https://trade.profitmaxtrader.com/app', accent: 'blue' },
    { n: '09', name: 'Over/Under Pro', group: 'MARKET SCANNERS', markets: 'Digit Over · Digit Under', description: 'Analyze digit distributions and Over/Under barrier setups.', url: 'https://trade.profitmaxtrader.com/app', accent: 'mint' },
    { n: '10', name: 'ProfitMax Bots', group: 'BOTS & AUTOMATION', markets: 'Depends on selected strategy', description: 'Browse available automated workflows and check each bot’s market, contract and risk settings.', url: 'https://trade.profitmaxtrader.com/app', accent: 'rose' },
    { n: '11', name: 'Matrix Trader', group: 'BOTS & AUTOMATION', markets: 'Contracts depend on Matrix mode', description: 'Open the Matrix workspace and inspect its supported strategies and contract selections.', url: 'https://trade.profitmaxtrader.com/app', accent: 'violet' },
    { n: '12', name: 'Only Ups / Downs', group: 'BOTS & AUTOMATION', markets: 'Only Ups · Only Downs', description: 'Dedicated directional workflows with the available market and stake controls.', url: 'https://trade.profitmaxtrader.com/app', accent: 'blue' },
    { n: '13', name: 'ProfitMax DTrader Terminal', group: 'MANUAL TRADING', markets: 'Even/Odd · Over/Under · Matches · Rise/Fall', description: 'Manual trading terminal with charts, indicators and contract controls.', url: 'https://dtrader.profitmaxtrader.com/', accent: 'mint' },
    { n: '14', name: 'ProfitMax Digits', group: 'DIGIT TRADING', markets: 'Digit contracts', description: 'Open ProfitMax Digits inside the existing ProfitMaxTrader application.', url: 'https://trade.profitmaxtrader.com/app', accent: 'rose' },
    { n: '15', name: 'Manual Digits Terminal', group: 'DIGIT TRADING', markets: 'Even/Odd · Over/Under · Match/Differ', description: 'Separate manual terminal for hands-on digit contract trading.', url: 'https://digits.profitmaxtrader.com/', accent: 'violet' },
];

const BotHub = () => (
    <main className='seven-bot-hub'>
        <header className='seven-bot-hub__header'>
            <Link to='/' className='seven-bot-hub__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link><a href='https://profitmaxtrader.com/tools' target='_blank' rel='noopener noreferrer'>Official Catalogue</a></nav>
            <span className='seven-bot-hub__status'><i /> PROFITMAXTRADER TOOLS</span>
        </header>
        <section className='seven-bot-hub__intro'>
            <div className='seven-bot-hub__eyebrow'>SEVEN 7 · YOUR TRADING TOOLKIT</div>
            <h1>One hub.<br /><em>Every tool.</em></h1>
            <p>Explore market analysis, live digit monitoring, bot workspaces and risk planning. Start with demo, understand each tool and stay in control of every trade.</p>
            <div className='seven-bot-hub__hero-actions'><a className='seven-bot-hub__launch' href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Launch live scanner <span>↗</span></a><a className='seven-bot-hub__explore' href='#all-tools'>Explore all tools <span>↓</span></a></div>
        </section>
        <section className='seven-bot-hub__grid' id='all-tools' aria-label='Official ProfitMaxTrader tools'>
            {tools.map(tool => (
                <article className={`seven-bot-hub__card seven-bot-hub__card--${tool.accent}`} key={tool.n}>
                    <div className='seven-bot-hub__card-top'><span>{tool.n} / {tool.group}</span><b>OFFICIAL TOOL</b></div>
                    <div className='seven-bot-hub__visual' aria-hidden='true'><span className='seven-bot-hub__visual-orbit' /><span className='seven-bot-hub__visual-mark'>{tool.n}</span><span className='seven-bot-hub__visual-bars'><i /><i /><i /><i /><i /></span><span className='seven-bot-hub__visual-caption'>{tool.group}</span></div>
                    <h2>{tool.name}</h2>
                    <div className='seven-bot-hub__subtitle'>{tool.markets}</div>
                    <p>{tool.description}</p>
                    <a className='seven-bot-hub__action' href={tool.url} target='_blank' rel='noopener noreferrer'>Explore official tool <span>↗</span></a>
                </article>
            ))}
        </section>
        <section className='seven-bot-hub__tools-card'><div><span>OFFICIAL PROFITMAXTRADER ACCESS</span><h2>One click to the real platform</h2><p>Hosted tools, subscriptions, sign-in and eligibility remain controlled by ProfitMaxTrader. SEVEN 7 does not copy private code or bypass access controls.</p></div><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer' className='seven-bot-hub__action'>Open ProfitMaxTrader app <span>↗</span></a></section>
        <footer className='seven-bot-hub__footer'>SEVEN 7 · OFFICIAL PROFITMAXTRADER LINKS · TRADING INVOLVES RISK</footer>
    </main>
);

export default BotHub;
