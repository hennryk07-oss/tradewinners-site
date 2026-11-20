import { useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';

const Platform = () => {
    const [menuOpen, setMenuOpen] = useState(false);

    const closeMenu = () => setMenuOpen(false);

    return (
        <main className='seven-platform'>
            <header className='seven-platform__nav'>
                <Link to='/' className='seven-platform__brand' aria-label='SEVEN 7 Trading Platform home' onClick={closeMenu}>
                    <img src='/seven7-logo.svg' alt='SEVEN 7 Trading Platform' />
                </Link>
                <nav className='seven-platform__desktop-links' aria-label='Main navigation'>
                    <a href='#platform'>Platform</a>
                    <Link to='/tools'>Tools</Link>
                    <a href='#how-it-works'>How it works</a>
                </nav>
                <div className='seven-platform__nav-actions'>
                    <Link className='seven-platform__nav-login' to='/bots'>Explore Bot <span>↗</span></Link>
                    <button
                        className={menuOpen ? 'seven-platform__menu-button is-open' : 'seven-platform__menu-button'}
                        type='button'
                        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                        aria-expanded={menuOpen}
                        onClick={() => setMenuOpen(open => !open)}
                    >
                        <span /><span /><span />
                    </button>
                </div>
                {menuOpen && (
                    <nav className='seven-platform__menu' aria-label='Main menu'>
                        <Link to='/tools' onClick={closeMenu}><span className='seven-platform__menu-icon'>▦</span><span><b>All trading tools</b><small>Scanners, analysis and risk workspaces</small></span></Link>
                        <Link to='/bots' onClick={closeMenu}><span className='seven-platform__menu-icon'>⌁</span><span><b>SEVEN 7 strategy selector</b><small>Open the available trading workspaces</small></span></Link>
                        <Link to='/funds' onClick={closeMenu}><span className='seven-platform__menu-icon'>$</span><span><b>Account &amp; Funds</b><small>View your account and funds dashboard</small></span></Link>
                    </nav>
                )}
            </header>

            <section className='seven-platform__hero' id='platform'>
                <div className='seven-platform__hero-copy'>
                    <div className='seven-platform__eyebrow'><i /> SEVEN 7 TRADING PLATFORM</div>
                    <h1>SEVEN 7<br /><em>TRADING PLATFORM.</em></h1>
                    <p>Your dedicated workspace for connecting your Deriv account, choosing Demo or Real, and managing your SEVEN 7 trading session.</p>
                    <div className='seven-platform__hero-actions'>
                        <Link to='/tools' className='seven-platform__button seven-platform__button--primary'>Explore Tools <span>↗</span></Link>
                        <Link to='/bots' className='seven-platform__button seven-platform__button--light'>Explore Bot <span>↗</span></Link>
                    </div>
                    <div className='seven-platform__trust-line'><span>✓</span> Connect directly to your Deriv account</div>
                </div>
                <div className='seven-platform__visual' aria-label='SEVEN 7 platform dashboard preview'>
                    <div className='seven-platform__visual-glow' />
                    <div className='seven-platform__preview'>
                        <div className='seven-platform__preview-top'><img src='/seven7-logo.svg' alt='' /><span><i /> WORKSPACE PREVIEW</span></div>
                        <div className='seven-platform__preview-title'>Trading overview <small>DERIV BOT</small></div>
                        <div className='seven-platform__preview-chart'>
                            <div className='seven-platform__chart-label'><b>Market activity</b><span>Live when connected</span></div>
                            <svg viewBox='0 0 520 150' role='img' aria-label='Illustrative market trend line'><defs><linearGradient id='sevenChartFill' x1='0' x2='0' y1='0' y2='1'><stop offset='0%' stopColor='#16a879' stopOpacity='.25' /><stop offset='100%' stopColor='#16a879' stopOpacity='0' /></linearGradient></defs><path d='M0 118 C32 112 38 82 76 91 S124 120 155 82 S204 67 230 80 S274 45 310 60 S350 86 378 52 S426 43 450 25 S492 35 520 8 L520 150 L0 150Z' fill='url(#sevenChartFill)' /><path d='M0 118 C32 112 38 82 76 91 S124 120 155 82 S204 67 230 80 S274 45 310 60 S350 86 378 52 S426 43 450 25 S492 35 520 8' fill='none' stroke='#12a879' strokeWidth='3' strokeLinecap='round' /></svg>
                        </div>
                        <div className='seven-platform__preview-stats'><div><small>BOT ACCESS</small><b>Ready to connect</b></div><div><small>ACCOUNT MODE</small><b>Demo / Real</b></div></div>
                        <div className='seven-platform__preview-bottom'><span><i /> Secure Deriv connection</span><b>SEVEN 7</b></div>
                    </div>
                    <div className='seven-platform__float-pill seven-platform__float-pill--top'>01 <b>TRADING TOOLS</b></div>
                </div>
            </section>

            <section className='seven-platform__trust-strip' aria-label='Platform principles'>
                <div><span>01</span><b>One clear home</b><small>Tools in one place</small></div>
                <div><span>02</span><b>Clear controls</b><small>Review settings before you start</small></div>
                <div><span>03</span><b>You stay in control</b><small>Connect directly with Deriv</small></div>
            </section>

            <section className='seven-platform__tool-directory' id='tools'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>SEVEN 7 TOOL DIRECTORY</div><h2>Your tools, one home.</h2></div>
                    <p>Open a working analysis tool, market scanner, strategy workspace or account service. Each tool clearly identifies what it can and cannot do.</p>
                </div>
                <div className='seven-platform__tool-grid'>
                    <article><span>01 / MARKET INTELLIGENCE</span><div className='tool-mark'>MI</div><h3>Market Regime Intelligence</h3><p>Connect to live Deriv ticks and review volatility, directional efficiency and stand-aside conditions.</p><Link to='/tools/market-regime'>Open market monitor <b>↗</b></Link></article>
                    <article><span>02 / MARKET SCANNER</span><div className='tool-mark'>ES</div><h3>Entry Scanner · Over 3–9</h3><p>Monitor the permitted digit range, rolling distribution and market-regime warnings. Analysis only.</p><Link to='/tools/entry-scanner'>Open entry scanner <b>↗</b></Link></article>
                    <article><span>03 / DIGIT ANALYSIS</span><div className='tool-mark'>DA</div><h3>Digit Distribution Lab</h3><p>Analyze a digit sample, compare all ten digits, review parity and export the sample to CSV.</p><Link to='/tools?workspace=digits'>Open digit analyzer <b>↗</b></Link></article>
                    <article><span>04 / RISK PLANNING</span><div className='tool-mark'>RP</div><h3>Bulk Contract Risk Planner</h3><p>Calculate planned stake exposure, execution waves and concurrency with a dry-run risk cap.</p><Link to='/tools?workspace=bulk'>Open risk planner <b>↗</b></Link></article>
                    <article><span>05 / AI &amp; ANALYSIS</span><div className='tool-mark'>ST</div><h3>SEVEN 7 Smart Trader</h3><p>Review supported markets, contract settings, proposal checks and the existing Smart Trader workflow.</p><Link to='/smart-trader'>Open Smart Trader <b>↗</b></Link></article>
                    <article><span>06 / AUTOMATION</span><div className='tool-mark'>BT</div><h3>Bot &amp; Strategy Workspaces</h3><p>Choose an available SEVEN 7 strategy and review its supported execution mode and risk controls.</p><Link to='/bots'>Explore bot workspaces <b>↗</b></Link></article>
                    <article><span>07 / BOT BUILDER</span><div className='tool-mark'>DB</div><h3>Deriv Bot Builder</h3><p>Open the existing visual bot builder and work with supported Deriv bot blocks and saved strategies.</p><Link to='/bot'>Open bot builder <b>↗</b></Link></article>
                    <article><span>08 / ACCOUNT</span><div className='tool-mark'>AF</div><h3>Account &amp; Funds</h3><p>Open the SEVEN 7 account dashboard for the currently implemented account and funds workflows.</p><Link to='/funds'>Open funds dashboard <b>↗</b></Link></article>
                    <article><span>09 / DIGIT MATCH</span><div className='tool-mark'>DM</div><h3>Digit Match Analyzer</h3><p>Review target-digit frequency and live match observations without treating past results as a prediction.</p><Link to='/tools?workspace=matches'>Open match analyzer <b>↗</b></Link></article>
                    <article><span>10 / PARITY RADAR</span><div className='tool-mark'>EO</div><h3>Even / Odd Radar</h3><p>Inspect rolling parity counts and recent price direction from the selected live Deriv market.</p><Link to='/tools?workspace=parity'>Open parity radar <b>↗</b></Link></article>
                    <article><span>11 / BARRIER ANALYSIS</span><div className='tool-mark'>OU</div><h3>Over / Under Analyzer</h3><p>Choose a digit barrier and compare observed Over, Under and equal counts from live data.</p><Link to='/tools?workspace=overunder'>Open Over/Under analyzer <b>↗</b></Link></article>
                    <article><span>12 / PRICE DIRECTION</span><div className='tool-mark'>RF</div><h3>Rise / Fall Monitor</h3><p>Count upward, downward and unchanged quotes in the current live sample.</p><Link to='/tools?workspace=direction'>Open direction monitor <b>↗</b></Link></article>
                    <article><span>13 / MANUAL TRADING</span><div className='tool-mark'>DT</div><h3>Deriv DTrader</h3><p>Open Deriv’s official manual trading terminal. Account access and order execution remain with Deriv.</p><a href='https://app.deriv.com/dtrader' target='_blank' rel='noopener noreferrer'>Open official DTrader <b>↗</b></a></article>
                    <article><span>14 / CHARTING</span><div className='tool-mark'>CH</div><h3>Deriv Chart Workspace</h3><p>Open the existing chart tab inside the SEVEN 7 visual bot builder.</p><Link to='/bot#chart'>Open Deriv charts <b>↗</b></Link></article>
                    <article><span>15 / MULTI-MODE ANALYSIS</span><div className='tool-mark'>MX</div><h3>SEVEN 7 Strategy Matrix</h3><p>Compare parity, Over barriers, match frequency and quote direction from one synchronized sample.</p><Link to='/tools?workspace=matrix'>Open strategy matrix <b>↗</b></Link></article>
                    <article><span>16 / MATCH WORKFLOW</span><div className='tool-mark'>MT</div><h3>Match Assisted Workflow</h3><p>Open Smart Trader with Digit Match selected, fixed-stake controls and demo-only proposal validation.</p><Link to='/smart-trader?contract=DIGITMATCH&amp;barrier=7'>Open Match workflow <b>↗</b></Link></article>
                    <article><span>17 / OVER WORKFLOW</span><div className='tool-mark'>OV</div><h3>Over Assisted Workflow</h3><p>Open Smart Trader with Digit Over selected and a barrier preset for review before demo execution.</p><Link to='/smart-trader?contract=DIGITOVER&amp;barrier=2'>Open Over workflow <b>↗</b></Link></article>
                    <article><span>18 / UNDER WORKFLOW</span><div className='tool-mark'>UN</div><h3>Under Assisted Workflow</h3><p>Open Smart Trader with Digit Under selected and a barrier preset for review before demo execution.</p><Link to='/smart-trader?contract=DIGITUNDER&amp;barrier=7'>Open Under workflow <b>↗</b></Link></article>
                    <article><span>19 / ONLY UPS</span><div className='tool-mark'>UP</div><h3>Only Ups Workflow</h3><p>Open Smart Trader with CALL selected for demo-only Rise contracts, using proposal and regime checks.</p><Link to='/smart-trader?contract=CALL'>Open Only Ups <b>↗</b></Link></article>
                    <article><span>20 / ONLY DOWNS</span><div className='tool-mark'>DN</div><h3>Only Downs Workflow</h3><p>Open Smart Trader with PUT selected for demo-only Fall contracts, using proposal and regime checks.</p><Link to='/smart-trader?contract=PUT'>Open Only Downs <b>↗</b></Link></article>
                </div>
                <div className='seven-platform__tool-directory-foot'><span>20 WORKSPACES &amp; TOOLS</span><Link to='/tools'>Browse the complete tools directory ↗</Link></div>
            </section>


            <section className='seven-platform__tool-directory seven-platform__profitmax-directory' id='profitmax-tools'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>CONNECTED PROFITMAXTRADER TOOLS</div><h2>ProfitMax tools, one click away.</h2></div>
                    <p>These links open the existing ProfitMaxTrader workspaces. Hosted subscriptions, account eligibility and access permissions remain managed by ProfitMaxTrader. SEVEN 7 does not copy or bypass paid access.</p>
                </div>
                <div className='seven-platform__tool-grid'>
                    <article><span>01 / AI & ANALYSIS</span><div className='tool-mark'>DA</div><h3>Digit AI / TriMesh</h3><p>Digit Match analysis and the hosted TriMesh workflow. Premium activation may be required for some features.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>02 / AI & ANALYSIS</span><div className='tool-mark'>SA</div><h3>Surge AI</h3><p>Even/Odd and Rise/Fall analysis and assisted entry workflows.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>03 / AI & ANALYSIS</span><div className='tool-mark'>DE</div><h3>DualEdge AI</h3><p>Digit Over and Digit Under analysis. Demo access and premium access are managed by ProfitMaxTrader.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>04 / AI & ANALYSIS</span><div className='tool-mark'>PP</div><h3>ProfitMax Pulse</h3><p>Premium market-analysis workspace and supported contract modes.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>05 / CHARTING</span><div className='tool-mark'>TV</div><h3>Deriv TradingView Charts</h3><p>Charting and market-movement analysis workspace.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>06 / MARKET SCANNERS</span><div className='tool-mark'>ES</div><h3>Entry Scanner</h3><p>Market scanner for Even/Odd, Over/Under, Matches and Rise/Fall.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>07 / MARKET SCANNERS</span><div className='tool-mark'>ER</div><h3>EVEN Radar</h3><p>Even-digit monitoring and parity-pressure analysis.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>08 / MARKET SCANNERS</span><div className='tool-mark'>EO</div><h3>EO Analysis</h3><p>Even/Odd digit frequency and pressure analysis.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>09 / MARKET SCANNERS</span><div className='tool-mark'>OU</div><h3>Over/Under Pro</h3><p>Digit distribution and Over/Under barrier analysis.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>10 / BOTS & AUTOMATION</span><div className='tool-mark'>BT</div><h3>ProfitMax Bots</h3><p>Browse available bot and strategy workspaces. Check each bot's supported markets and risk controls.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>11 / BOTS & AUTOMATION</span><div className='tool-mark'>MX</div><h3>Matrix Trader</h3><p>Multi-strategy workspace; available modes depend on the app.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>12 / BOTS & AUTOMATION</span><div className='tool-mark'>UD</div><h3>Only Ups / Downs</h3><p>Dedicated directional workflows for Only Ups and Only Downs.</p><a href='https://trade.profitmaxtrader.com/app' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>13 / MANUAL TRADING</span><div className='tool-mark'>DT</div><h3>ProfitMax DTrader Terminal</h3><p>Separate manual Deriv terminal. Account access and order execution remain with its provider.</p><a href='https://dtrader.profitmaxtrader.com/' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>14 / DIGIT TRADING</span><div className='tool-mark'>PD</div><h3>ProfitMax Digits</h3><p>Manual digit trading workspace for supported Deriv digit contracts.</p><a href='https://digits.profitmaxtrader.com/' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                    <article><span>15 / DIGIT TRADING</span><div className='tool-mark'>MD</div><h3>Manual Digits Terminal</h3><p>Separate manual terminal for Even/Odd, Over/Under and Match/Differ.</p><a href='https://digits.profitmaxtrader.com/' target='_blank' rel='noopener noreferrer'>Open existing tool <b>↗</b></a></article>
                </div>
                <div className='seven-platform__tool-directory-foot'><span>15 CONNECTED PROFITMAX WORKSPACES</span><a href='https://profitmaxtrader.com/tools' target='_blank' rel='noopener noreferrer'>View original ProfitMaxTrader catalogue ↗</a></div>
            </section>

            <section className='seven-platform__services' id='services'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>THE SEVEN 7 PLATFORM EXPERIENCE</div><h2>Everything has its place.</h2></div>
                    <p>Explore the trading tools and open your dedicated bot workspace.</p>
                </div>
                <div className='seven-platform__cards'>
                    <article className='seven-platform__card seven-platform__card--bot'>
                        <div className='seven-platform__card-top'><span className='seven-platform__card-icon'>⌁</span><span className='seven-platform__card-number'>01 / AUTOMATION</span></div>
                        <div className='seven-platform__card-tag'>DERIV BOT DASHBOARD</div>
                        <h3>Your bot. Your session. Your decisions.</h3>
                        <p>Connect your own Deriv trading account, choose Demo or Real, configure your Deriv Bot and monitor trading activity from a dedicated trading workspace.</p>
                        <Link to='/bots' className='seven-platform__card-cta'>Explore bot dashboard <span>↗</span></Link>
                        <div className='seven-platform__card-foot'><span /> Existing bot experience preserved</div>
                    </article>
                </div>
            </section>


            <section className='seven-platform__steps' id='how-it-works'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>GETTING STARTED</div><h2>A simple path forward.</h2></div>
                    <p>Use the platform at your own pace. You choose when to connect, fund and trade.</p>
                </div>
                <div className='seven-platform__step-grid'>
                    <article><b>01</b><div className='seven-platform__step-line' /><h3>Connect your Deriv account</h3><p>Sign in through Deriv's official authorization flow. Deriv's official authorization flow keeps your password with Deriv.</p></article>
                    <article><b>02</b><div className='seven-platform__step-line' /><h3>Choose your workflow</h3><p>Open your dedicated bot dashboard and review your trading settings before starting a session.</p></article>
                    <article><b>03</b><div className='seven-platform__step-line' /><h3>Stay in control</h3><p>Review your bot settings carefully. Real-money trading carries risk and can result in losses.</p></article>
                </div>
            </section>

            <section className='seven-platform__final-cta'>
                <div><div className='seven-platform__eyebrow'>READY WHEN YOU ARE</div><h2>Your Deriv Bot workspace starts here.</h2><p>Your trading dashboard is one click away.</p></div>
                <Link to='/bots' className='seven-platform__button seven-platform__button--primary'>Open Deriv Bot <span>↗</span></Link>
            </section>

            <footer className='seven-platform__footer'>
                <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7 PLATFORM' /></Link>
                <div><a href='#platform'>Back to top ↑</a></div>
            </footer>
        </main>
    );
};

export default Platform;
