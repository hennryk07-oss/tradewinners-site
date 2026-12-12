import { Link } from 'react-router';
import './funds-dashboard.scss';

const DERIV_DEPOSIT_URL = 'https://app.deriv.com/cashier/deposit';
const DERIV_WITHDRAW_URL = 'https://app.deriv.com/cashier/withdrawal';

const FundsDashboard = () => (
    <main className='seven-funds'>
        <header className='seven-funds__nav'>
            <Link to='/' className='seven-funds__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <nav>
                <Link to='/'>Home</Link>
                <a href={DERIV_DEPOSIT_URL} target='_blank' rel='noopener noreferrer'>Deposit</a>
                <a href={DERIV_WITHDRAW_URL} target='_blank' rel='noopener noreferrer'>Withdraw</a>
                <Link to='/bot'>Trading bot</Link>
            </nav>
            <span className='seven-funds__secure'>OFFICIAL DERIV CASHIER</span>
        </header>

        <section className='seven-funds__intro'>
            <div>
                <div className='seven-funds__eyebrow'>YOUR SEVEN 7 FUNDS CENTRE</div>
                <h1>Manage your funds.</h1>
                <p>Start here on SEVEN 7, then securely complete your deposit or withdrawal through Deriv's official cashier. Your payment goes directly through Deriv to or from your own Deriv account.</p>
            </div>
            <span className='seven-funds__secure-pill'> <span aria-hidden='true'>●</span> Official Deriv payment process</span>
        </section>

        <section className='seven-funds__notice' role='note'>
            <strong>How this works</strong>
            <p>When you continue, Deriv opens in a new tab. Sign in to your own Deriv account if asked, then choose your amount and an available payment method. The available options, limits, fees and processing times are determined by Deriv for your account and region.</p>
        </section>

        <section className='seven-funds__actions' aria-label='Deposit and withdrawal options'>
            <article className='seven-funds__action-card seven-funds__action-card--deposit'>
                <div className='seven-funds__action-icon seven-funds__action-icon--deposit' aria-hidden='true'>↓</div>
                <span className='seven-funds__card-label'>ADD FUNDS TO YOUR DERIV ACCOUNT</span>
                <h2>Deposit USD</h2>
                <p>Choose how much you want to deposit and select a payment method offered in your Deriv cashier. Your deposit is handled by Deriv and credited to your Deriv Wallet.</p>
                <a className='seven-funds__cashier-link' href={DERIV_DEPOSIT_URL} target='_blank' rel='noopener noreferrer'>
                    Continue to Deriv Deposit <span aria-hidden='true'>↗</span>
                </a>
                <p className='seven-funds__fineprint'>The Deriv cashier opens in a separate tab so you can return to SEVEN 7 whenever you like.</p>
            </article>

            <article className='seven-funds__action-card seven-funds__action-card--withdraw'>
                <div className='seven-funds__action-icon seven-funds__action-icon--withdraw' aria-hidden='true'>↑</div>
                <span className='seven-funds__card-label'>WITHDRAW FROM YOUR DERIV ACCOUNT</span>
                <h2>Withdraw USD</h2>
                <p>Request a withdrawal from your own Deriv account and follow Deriv's verification steps. Deriv will show the eligible payout methods and the details for your account.</p>
                <a className='seven-funds__cashier-link seven-funds__cashier-link--withdraw' href={DERIV_WITHDRAW_URL} target='_blank' rel='noopener noreferrer'>
                    Continue to Deriv Withdrawal <span aria-hidden='true'>↗</span>
                </a>
                <p className='seven-funds__fineprint'>Withdrawals are processed by Deriv to a payment method eligible for your account.</p>
            </article>
        </section>

        <section className='seven-funds__security'>
            <div className='seven-funds__security-mark' aria-hidden='true'>✓</div>
            <div>
                <h2>Your account. Your funds. Your control.</h2>
                <p>SEVEN 7 provides convenient access to Deriv's official cashier. SEVEN 7 does not receive, store, or transfer your trading funds. Never share your Deriv password, PIN, or one-time verification code with anyone.</p>
            </div>
        </section>

        <footer className='seven-funds__footer'>
            <img src='/seven7-logo.svg' alt='SEVEN 7' />
            <p>SEVEN 7 is an independent trading tools platform and is not Deriv. Deposits and withdrawals are subject to Deriv's terms, account checks, and available payment methods.</p>
            <Link to='/bot'>Open trading bot ↗</Link>
        </footer>
    </main>
);

export default FundsDashboard;
