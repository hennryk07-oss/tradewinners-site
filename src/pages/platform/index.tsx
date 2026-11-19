import { useState } from 'react';
import { Link } from 'react-router';
import PaymentAgentDirectory from './payment-agent-directory';
import './platform.scss';

const Platform = () => {
    const [menuOpen, setMenuOpen] = useState(false);

    const closeMenu = () => setMenuOpen(false);

    return (
        <main className='seven-platform'>
            <header className='seven-platform__nav'>
                <Link to='/' className='seven-platform__brand' aria-label='SEVEN 7 PLATFORM home' onClick={closeMenu}>
                    <img src='/seven7-logo.svg' alt='SEVEN 7 PLATFORM' />
                </Link>
                <nav className='seven-platform__desktop-links' aria-label='Main navigation'>
                    <a href='#platform'>Platform</a>
                    <a href='#how-it-works'>How it works</a>
                    <a href='#payment-agents'>M-Pesa</a>
                    <Link to='/funds'>Account &amp; funds</Link>
                </nav>
                <div className='seven-platform__nav-actions'>
                    <Link className='seven-platform__nav-login' to='/bot'>Explore Bot <span>↗</span></Link>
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
                    <nav className='seven-platform__menu' aria-label='Account and funds menu'>
                        <Link to='/funds' onClick={closeMenu}><span className='seven-platform__menu-icon'>＋</span><span><b>Deposit with M-Pesa</b><small>Open your Deriv funds area</small></span></Link>
                        <Link to='/funds#withdraw' onClick={closeMenu}><span className='seven-platform__menu-icon'>↗</span><span><b>Withdraw with M-Pesa</b><small>Use Deriv's secure verification</small></span></Link>
                        <Link to='/funds' onClick={closeMenu}><span className='seven-platform__menu-icon'>◫</span><span><b>Account & wallet</b><small>Balances and transaction history</small></span></Link>
                        <Link to='/bot' onClick={closeMenu}><span className='seven-platform__menu-icon'>⌁</span><span><b>Deriv trading bot</b><small>Open trading dashboard</small></span></Link>
                        <a href='https://deriv.com/payment-methods' target='_blank' rel='noreferrer' onClick={closeMenu}><span className='seven-platform__menu-icon'>ⓘ</span><span><b>Payment information</b><small>Deriv supported methods</small></span></a>
                    </nav>
                )}
            </header>

            <section className='seven-platform__hero' id='platform'>
                <div className='seven-platform__hero-copy'>
                    <div className='seven-platform__eyebrow'><i /> SEVEN 7 PLATFORM</div>
                    <h1>SEVEN 7<br /><em>PLATFORM.</em></h1>
                    <p>Your trading home for Deriv account access, M-Pesa payment-agent guidance and the standard Deriv Bot workspace. Your Deriv funds stay in your own Deriv account; TradeWinners does not receive or hold customer funds.</p>
                    <div className='seven-platform__hero-actions'>
                        <Link to='/bot' className='seven-platform__button seven-platform__button--primary'>Explore Bot <span>↗</span></Link>
                        <Link to='/funds' className='seven-platform__button seven-platform__button--light'>Deposit / Withdraw</Link>
                    </div>
                    <div className='seven-platform__trust-line'><span>✓</span> Your funds area and trading bot stay separate</div>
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
                    <div className='seven-platform__float-pill seven-platform__float-pill--bottom'>02 <b>PAYMENT AGENTS</b></div>
                </div>
            </section>

            <section className='seven-platform__trust-strip' aria-label='Platform principles'>
                <div><span>01</span><b>One clear home</b><small>Tools in one place</small></div>
                <div><span>02</span><b>Separate workflows</b><small>Payments never trigger trades</small></div>
                <div><span>03</span><b>You stay in control</b><small>Connect directly with Deriv</small></div>
            </section>

            <section className='seven-platform__services' id='services'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>THE SEVEN 7 PLATFORM EXPERIENCE</div><h2>Everything has its place.</h2></div>
                    <p>Choose the service you need. Your cashier journey and bot workspace are designed as separate experiences.</p>
                </div>
                <div className='seven-platform__cards'>
                    <article className='seven-platform__card seven-platform__card--payments'>
                        <div className='seven-platform__card-top'><span className='seven-platform__card-icon'>M</span><span className='seven-platform__card-number'>01 / FUNDS</span></div>
                        <div className='seven-platform__card-tag'>DERIV PAYMENT AGENTS</div>
                        <h3>Deposit and withdraw with M-Pesa.</h3>
                        <p>Browse Deriv payment-agent options that mention M-Pesa. You complete payments directly through the selected Deriv-supported agent; money is never paid into or stored by TradeWinners.</p>
                        <Link to='/funds' className='seven-platform__card-cta'>Open funds dashboard <span>↗</span></Link>
                        <div className='seven-platform__card-foot'><span /> Agent listings are subject to availability</div>
                    </article>
                    <article className='seven-platform__card seven-platform__card--bot'>
                        <div className='seven-platform__card-top'><span className='seven-platform__card-icon'>⌁</span><span className='seven-platform__card-number'>02 / AUTOMATION</span></div>
                        <div className='seven-platform__card-tag'>DERIV BOT DASHBOARD</div>
                        <h3>Your bot. Your session. Your decisions.</h3>
                        <p>Connect your own Deriv trading account, choose Demo or Real, configure your Deriv Bot and monitor trading activity from a dedicated trading workspace.</p>
                        <Link to='/bot' className='seven-platform__card-cta'>Explore bot dashboard <span>↗</span></Link>
                        <div className='seven-platform__card-foot'><span /> Existing bot experience preserved</div>
                    </article>
                </div>
            </section>

            <PaymentAgentDirectory />

            <section className='seven-platform__steps' id='how-it-works'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>GETTING STARTED</div><h2>A simple path forward.</h2></div>
                    <p>Use the platform at your own pace. You choose when to connect, fund and trade.</p>
                </div>
                <div className='seven-platform__step-grid'>
                    <article><b>01</b><div className='seven-platform__step-line' /><h3>Connect your Deriv account</h3><p>Sign in through Deriv's official authorization flow. Deriv's official authorization flow keeps your password with Deriv.</p></article>
                    <article><b>02</b><div className='seven-platform__step-line' /><h3>Choose your workflow</h3><p>Use the payment-agent directory for M-Pesa options, or enter the separate bot dashboard to trade.</p></article>
                    <article><b>03</b><div className='seven-platform__step-line' /><h3>Stay in control</h3><p>Review agent terms and bot settings carefully. Real-money trading carries risk and can result in losses.</p></article>
                </div>
            </section>

            <section className='seven-platform__final-cta'>
                <div><div className='seven-platform__eyebrow'>READY WHEN YOU ARE</div><h2>Your Deriv Bot workspace starts here.</h2><p>Your trading dashboard is one click away.</p></div>
                <Link to='/bot' className='seven-platform__button seven-platform__button--primary'>Open Deriv Bot <span>↗</span></Link>
            </section>

            <footer className='seven-platform__footer'>
                <Link to='/' className='seven-platform__brand'><img src='/seven7-logo.svg' alt='SEVEN 7 PLATFORM' /></Link>
                <p>TradeWinners is an independent platform and is not affiliated with Deriv. TradeWinners does not hold customer funds. Deposits and withdrawals are completed through Deriv-supported payment channels and agents; availability and settlement are determined by Deriv and the payment provider. Trading involves risk and losses are possible.</p>
                <div><a href='#platform'>Back to top ↑</a><a href='https://deriv.com/payment-methods' target='_blank' rel='noreferrer'>Deriv payment methods ↗</a></div>
            </footer>
        </main>
    );
};

export default Platform;
