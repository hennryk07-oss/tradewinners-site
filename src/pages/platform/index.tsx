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
                    <div><div className='seven-platform__eyebrow'>SEVEN 7 AI BOT CENTRE</div><h2>Trading bots, one home.</h2></div>
                    <p>Open SEVEN 7-built strategy engines directly on this platform. Each bot has its own workspace, Deriv demo connection and risk controls. No ProfitMaxTrader login or external redirect is required.</p>
                </div>
                <div className='seven-platform__tool-grid'>
                    <article><span>01 / DIGIT OVER</span><div className='tool-mark'>O2</div><h3>Over 2 Precision Bot</h3><p>Fixed-stake Over 2 execution with 3–9 entry filtering, market-regime checks and capital protection.</p><Link to='/bot'>Open Over 2 bot <b>↗</b></Link></article>
                    <article><span>02 / PARITY AI</span><div className='tool-mark'>EO</div><h3>Even / Odd Intelligence</h3><p>Independent Even and Odd proposal checks with historical evidence and one-contract exposure.</p><Link to='/bots/parity'>Open parity bot <b>↗</b></Link></article>
                    <article><span>03 / DIRECTION AI</span><div className='tool-mark'>RF</div><h3>Rise / Fall Bot</h3><p>Completed-candle direction analysis with live Deriv quotes and fixed-stake demo execution.</p><Link to='/bots/rise-fall'>Open Rise / Fall <b>↗</b></Link></article>
                    <article><span>04 / ASIAN CONTRACTS</span><div className='tool-mark'>AS</div><h3>Asian Up / Down Bot</h3><p>Five-tick Asian contract engine with strategy-specific evidence and conservative execution gates.</p><Link to='/bots/asian'>Open Asian bot <b>↗</b></Link></article>
                    <article><span>05 / RANGE CONTRACTS</span><div className='tool-mark'>IO</div><h3>In / Out Range Bot</h3><p>Range and no-touch contract analysis with explicit lower and upper barrier offsets.</p><Link to='/bots/in-out'>Open In / Out bot <b>↗</b></Link></article>
                    <article><span>06 / ANALYSIS</span><div className='tool-mark'>MI</div><h3>Market Intelligence Tools</h3><p>Use live market regime monitoring and the 3–9 entry scanner before choosing a strategy.</p><Link to='/tools'>Open analysis tools <b>↗</b></Link></article>
                </div>
                <div className='seven-platform__tool-directory-foot'><span>5 STRATEGY ENGINES · 1 ANALYSIS WORKSPACE</span><Link to='/bots'>Browse all SEVEN 7 bots ↗</Link></div>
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
