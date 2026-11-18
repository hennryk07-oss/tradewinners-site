import { useState } from 'react';
import { Link } from 'react-router';
import PaymentAgentDirectory from './payment-agent-directory';
import './platform.scss';

const PAYMENT_AGENTS_URL = '#payment-agents';

const Platform = () => {
    const [menuOpen, setMenuOpen] = useState(false);

    return (
        <main className='seven-platform'>
            <header className='seven-platform__nav'>
                <Link to='/' className='seven-platform__brand' aria-label='SEVEN 7 home'>
                    <span className='seven-platform__brand-mark'>7</span>
                    <span>SEVEN <b>7</b></span>
                </Link>
                <div className='seven-platform__nav-actions'>
                    <Link className='seven-platform__nav-link' to='/bot'>Trading bot</Link>
                    <button
                        className='seven-platform__menu-button'
                        type='button'
                        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                        aria-expanded={menuOpen}
                        onClick={() => setMenuOpen(open => !open)}
                    >
                        <span />
                        <span />
                        <span />
                    </button>
                </div>
                {menuOpen && (
                    <nav className='seven-platform__menu' aria-label='Account and funds menu'>
                        <a href={PAYMENT_AGENTS_URL} target='_blank' rel='noreferrer' onClick={() => setMenuOpen(false)}>
                            <span className='seven-platform__menu-icon'>＋</span>
                            <span><b>Find M-Pesa agent</b><small>Browse Deriv agents</small></span>
                        </a>
                        <a href={PAYMENT_AGENTS_URL} target='_blank' rel='noreferrer' onClick={() => setMenuOpen(false)}>
                            <span className='seven-platform__menu-icon'>↗</span>
                            <span><b>Withdraw via M-Pesa agent</b><small>Open Deriv cashier</small></span>
                        </a>
                        <Link to='/bot' onClick={() => setMenuOpen(false)}>
                            <span className='seven-platform__menu-icon'>⌘</span>
                            <span><b>Deriv account & bot</b><small>Open trading dashboard</small></span>
                        </Link>
                        <a href='https://deriv.com/payment-methods' target='_blank' rel='noreferrer' onClick={() => setMenuOpen(false)}>
                            <span className='seven-platform__menu-icon'>ⓘ</span>
                            <span><b>Payment information</b><small>Check supported methods</small></span>
                        </a>
                    </nav>
                )}
            </header>

            <section className='seven-platform__hero'>
                <div className='seven-platform__hero-copy'>
                    <div className='seven-platform__eyebrow'><i /> DERIV CONNECTED TRADING EXPERIENCE</div>
                    <h1>Trade with clarity.<br /><em>Stay in control.</em></h1>
                    <p>Manage your Deriv account through its official cashier and access the SEVEN 7 automated trading dashboard in one place.</p>
                    <div className='seven-platform__hero-actions'>
                        <Link to='/bot' className='seven-platform__button seven-platform__button--gold'>Explore SEVEN 7 BOT <span>↗</span></Link>
                        <a href={PAYMENT_AGENTS_URL} target='_blank' rel='noreferrer' className='seven-platform__button seven-platform__button--outline'>Find M-Pesa agent</a>
                    </div>
                    <div className='seven-platform__trust-line'><span>●</span> Payments are handled by Deriv-approved agents</div>
                </div>
                <div className='seven-platform__visual' aria-label='SEVEN 7 trading platform illustration'>
                    <div className='seven-platform__visual-glow' />
                    <div className='seven-platform__orbit seven-platform__orbit--one' />
                    <div className='seven-platform__orbit seven-platform__orbit--two' />
                    <div className='seven-platform__visual-core'><b>7</b><small>SEVEN 7</small></div>
                    <div className='seven-platform__float-card seven-platform__float-card--top'><span className='seven-platform__pulse' /> MARKET SCANNER <b>ACTIVE</b></div>
                    <div className='seven-platform__float-card seven-platform__float-card--bottom'><span>M-PESA</span><b>FUNDS CONTROL</b><small>Deriv agent network</small></div>
                </div>
            </section>

            <section className='seven-platform__section'>
                <div className='seven-platform__section-heading'>
                    <div><div className='seven-platform__eyebrow'>ONE PLATFORM · TWO SERVICES</div><h2>Everything in its place.</h2></div>
                    <p>Funds management stays separate from automated trading, so payment actions never run through the bot.</p>
                </div>
                <div className='seven-platform__cards'>
                    <article className='seven-platform__card seven-platform__card--funds'>
                        <div className='seven-platform__card-icon'>M</div>
                        <div className='seven-platform__card-tag'>FUNDS MANAGEMENT</div>
                        <h3>Move funds using M-Pesa.</h3>
                        <p>Connect your Deriv payment access to browse Deriv-listed mobile-money agents in Kenya and confirm M-Pesa support, rates and terms directly with the agent.</p>
                        <div className='seven-platform__card-actions'>
                            <a href={PAYMENT_AGENTS_URL} target='_blank' rel='noreferrer'>Deposit <span>↗</span></a>
                            <a href={PAYMENT_AGENTS_URL} target='_blank' rel='noreferrer'>Withdraw <span>↗</span></a>
                        </div>
                        <div className='seven-platform__card-foot'>Deriv-listed agents · Kenya</div>
                    </article>
                    <article className='seven-platform__card seven-platform__card--bot'>
                        <div className='seven-platform__card-icon'>⌁</div>
                        <div className='seven-platform__card-tag'>AUTOMATED TRADING</div>
                        <h3>Meet SEVEN 7 BOT.</h3>
                        <p>Open the dedicated bot dashboard, connect your Deriv account, choose Demo or Real, and control your trading session independently.</p>
                        <Link to='/bot' className='seven-platform__card-cta'>Explore bot dashboard <span>↗</span></Link>
                        <div className='seven-platform__card-foot'>Separate trading workspace</div>
                    </article>
                </div>
            </section>

            <PaymentAgentDirectory />

            <section className='seven-platform__steps'>
                <div><div className='seven-platform__eyebrow'>SIMPLE BY DESIGN</div><h2>Your account. Your decisions.</h2></div>
                <div className='seven-platform__step-grid'>
                    <article><b>01</b><h3>Connect with Deriv</h3><p>Sign in directly with Deriv when accessing the trading dashboard. Never share your password with SEVEN 7.</p></article>
                    <article><b>02</b><h3>Choose M-Pesa</h3><p>Choose a Deriv-listed agent that explicitly advertises M-Pesa, when available for your currency.</p></article>
                    <article><b>03</b><h3>Trade separately</h3><p>Open the bot dashboard when you are ready. Deposits and withdrawals do not trigger trades.</p></article>
                </div>
            </section>

            <footer className='seven-platform__footer'>
                <Link to='/' className='seven-platform__brand'><span className='seven-platform__brand-mark'>7</span><span>SEVEN <b>7</b></span></Link>
                <p>SEVEN 7 is an independent platform and is not affiliated with Deriv. Trading involves risk and losses are possible.</p>
                <a href='https://deriv.com/payment-methods' target='_blank' rel='noreferrer'>Deriv payment methods ↗</a>
            </footer>
        </main>
    );
};

export default Platform;
