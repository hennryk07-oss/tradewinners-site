import { useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';

const Platform = () => {
    const [menuOpen, setMenuOpen] = useState(false);
    const closeMenu = () => setMenuOpen(false);

    return (
        <main className='seven-platform'>
            <header className='seven-platform__nav'>
                <Link to='/' className='seven-platform__brand' aria-label='SEVEN 7 Trading Platform home' onClick={closeMenu}><img src='/seven7-logo.svg' alt='SEVEN 7 Trading Platform' /></Link>
                <nav className='seven-platform__desktop-links' aria-label='Main navigation'><a href='#platform'>Platform</a><Link to='/tools'>Tools</Link><a href='#how-it-works'>How it works</a></nav>
                <div className='seven-platform__nav-actions'>
                    <Link className='seven-platform__nav-login' to='/bots'>Open Bot Suite <span>↗</span></Link>
                    <button className={menuOpen ? 'seven-platform__menu-button is-open' : 'seven-platform__menu-button'} type='button' aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}><span /><span /><span /></button>
                </div>
                {menuOpen && <nav className='seven-platform__menu' aria-label='Main menu'>
                    <Link to='/tools' onClick={closeMenu}><span className='seven-platform__menu-icon'>▦</span><span><b>All trading tools</b><small>Scanners, analysis and risk workspaces</small></span></Link>
                    <Link to='/bots' onClick={closeMenu}><span className='seven-platform__menu-icon'>⌁</span><span><b>SEVEN 7 bot suite</b><small>Independent strategy workspaces</small></span></Link>
                    <Link to='/funds' onClick={closeMenu}><span className='seven-platform__menu-icon'>$</span><span><b>Account &amp; Funds</b><small>View account and funds information</small></span></Link>
                </nav>}
            </header>
            <section className='seven-platform__hero' id='platform'>
                <div className='seven-platform__hero-copy'>
                    <div className='seven-platform__eyebrow'><i /> INDEPENDENT SEVEN 7 TRADING PLATFORM</div>
                    <h1>SEVEN 7<br /><em>TRADING PLATFORM.</em></h1>
                    <p>Your independent home for native Deriv bot workspaces, market scanning, AI-assisted analysis and trading controls.</p>
                    <div className='seven-platform__hero-actions'><Link to='/bots' className='seven-platform__button seven-platform__button--primary'>Open Bot Suite <span>↗</span></Link><Link to='/tools' className='seven-platform__button seven-platform__button--light'>Explore Tools <span>↗</span></Link></div>
                    <div className='seven-platform__trust-line'><span>✓</span> SEVEN 7-owned strategy workspaces</div>
                </div>
                <div className='seven-platform__visual' aria-label='SEVEN 7 platform dashboard preview'>
                    <div className='seven-platform__visual-glow' />
                    <div className='seven-platform__preview'>
                        <div className='seven-platform__preview-top'><img src='/seven7-logo.svg' alt='' /><span><i /> SYSTEM PREVIEW</span></div>
                        <div className='seven-platform__preview-title'>SEVEN 7 Bot Suite <small>NATIVE WORKSPACES</small></div>
                        <div className='seven-platform__preview-chart'><div className='seven-platform__chart-label'><b>Market activity</b><span>Live after secure connection</span></div>
                            <svg viewBox='0 0 520 150' role='img' aria-label='Illustrative market trend line'><defs><linearGradient id='sevenChartFill' x1='0' x2='0' y1='0' y2='1'><stop offset='0%' stopColor='#818cf8' stopOpacity='.25' /><stop offset='100%' stopColor='#818cf8' stopOpacity='0' /></linearGradient></defs><path d='M0 118 C32 112 38 82 76 91 S124 120 155 82 S204 67 230 80 S274 45 310 60 S350 86 378 52 S426 43 450 25 S492 35 520 8 L520 150 L0 150Z' fill='url(#sevenChartFill)' /><path d='M0 118 C32 112 38 82 76 91 S124 120 155 82 S204 67 230 80 S274 45 310 60 S350 86 378 52 S426 43 450 25 S492 35 520 8' fill='none' stroke='#818cf8' strokeWidth='3' strokeLinecap='round' /></svg>
                        </div>
                        <div className='seven-platform__preview-stats'><div><small>BOT WORKSPACES</small><b>Individual strategies</b></div><div><small>EXECUTION MODE</small><b>Demo first</b></div></div>
                        <div className='seven-platform__preview-bottom'><span><i /> Secure Deriv authorization</span><b>SEVEN 7</b></div>
                    </div>
                    <div className='seven-platform__float-pill seven-platform__float-pill--top'>01 <b>NATIVE BOT SUITE</b></div>
                </div>
            </section>
            <section className='seven-platform__trust-strip' aria-label='Platform principles'>
                <div><span>01</span><b>Individual bots</b><small>Separate strategy workspaces</small></div>
                <div><span>02</span><b>Shared infrastructure</b><small>Secure account and market services</small></div>
                <div><span>03</span><b>Controlled execution</b><small>Demo validation before live use</small></div>
            </section>
            <section className='seven-platform__tool-directory' id='tools'>
                <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>SEVEN 7 NATIVE BOT COLLECTION</div><h2>Every strategy. Its own workspace.</h2></div><p>Choose the original Over 2 bot, Smart Trader or one of the independent strategy terminals. New engines stay unavailable until their contract and settlement checks are complete.</p></div>
                <div className='seven-platform__tool-grid'>
                    <article><span>01 / ORIGINAL STRATEGY</span><div className='tool-mark'>O2</div><h3>Over 2 Flash Bot</h3><p>Preserved original Over 2 workspace with its existing safeguards.</p><Link to='/bots/over2'>Open original Over 2 <b>↗</b></Link></article>
                    <article><span>02 / AI ANALYSIS</span><div className='tool-mark'>AI</div><h3>Smart Trader AI</h3><p>Separate analysis workspace; analysis does not itself place trades.</p><Link to='/smart-trader'>Open Smart Trader <b>↗</b></Link></article>
                    <article><span>03 / BOT SELECTOR</span><div className='tool-mark'>7</div><h3>Independent Bot Suite</h3><p>Browse the individual SEVEN 7 bot workspaces and their readiness.</p><Link to='/bots'>Explore all bots <b>↗</b></Link></article>
                    <article><span>04 / ACCOUNT SERVICES</span><div className='tool-mark'>DX</div><h3>Deriv Account &amp; Funds</h3><p>Open account and funds tools provided by the SEVEN 7 platform.</p><Link to='/funds'>Open account tools <b>↗</b></Link></article>
                </div>
                <div className='seven-platform__tool-directory-foot'><span>SEVEN 7 · INDEPENDENT PLATFORM</span><Link to='/bots'>Open the native bot dashboard ↗</Link></div>
            </section>
            <section className='seven-platform__steps' id='how-it-works'>
                <div className='seven-platform__section-heading'><div><div className='seven-platform__eyebrow'>GETTING STARTED</div><h2>Connect. Select. Validate.</h2></div><p>Choose your strategy and inspect its contract and risk settings before starting a session.</p></div>
                <div className='seven-platform__step-grid'>
                    <article><b>01</b><div className='seven-platform__step-line' /><h3>Authorize with Deriv</h3><p>Use Deriv's official authorization flow. Never paste account tokens into public forms or share them with anyone.</p></article>
                    <article><b>02</b><div className='seven-platform__step-line' /><h3>Choose an individual bot</h3><p>Each bot has its own strategy rules and workspace while using shared platform services.</p></article>
                    <article><b>03</b><div className='seven-platform__step-line' /><h3>Test on demo first</h3><p>Trading involves risk. A strategy is not ready for live use until its proposal, expiry and settlement paths are verified.</p></article>
                </div>
            </section>
            <section className='seven-platform__final-cta'><div><div className='seven-platform__eyebrow'>SEVEN 7 BOT SUITE</div><h2>Your native Deriv workspace starts here.</h2><p>Choose an individual strategy from the bot dashboard.</p></div><Link to='/bots' className='seven-platform__button seven-platform__button--primary'>Open Bot Suite <span>↗</span></Link></section>
            <footer className='seven-platform__footer'><Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7 PLATFORM' /></Link><div><a href='#platform'>Back to top ↑</a></div></footer>
        </main>
    );
};

export default Platform;
