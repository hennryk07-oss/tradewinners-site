import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { initiateLogin } from '@/external/deriv-core';
import './funds-dashboard.scss';

type Transaction = {
    id?: string | number;
    transaction_id?: string | number;
    category?: string;
    type?: string;
    amount?: string | number;
    transaction_amount?: string | number;
    currency?: string;
    transaction_currency?: string;
    channel?: string;
    status?: string;
    transaction_time?: string;
    created_at?: string;
    date?: string;
};

const TOKEN_KEY = 'seven7_payment_access_token';
const TOKEN_EXPIRES_KEY = 'seven7_payment_access_token_expires_at';

const getPaymentToken = () => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) return null;
    const expiresAt = Number(sessionStorage.getItem(TOKEN_EXPIRES_KEY));
    if (Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() >= expiresAt * 1000) {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_EXPIRES_KEY);
        return null;
    }
    return token;
};

const unwrapTransactions = (payload: any): Transaction[] => {
    const data = payload?.data ?? payload;
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.transactions)) return data.transactions;
    return [];
};

const errorMessage = (payload: any) =>
    payload?.error || payload?.errors?.[0]?.detail?.message || payload?.errors?.[0]?.message || 'Could not load Deriv transaction history.';

const FundsDashboard = () => {
    const [connected, setConnected] = useState(Boolean(getPaymentToken()));
    const [tradingAccount, setTradingAccount] = useState(() => ({
        loginId: localStorage.getItem('active_loginid') || '',
        type: localStorage.getItem('account_type') || '',
    }));
    const [transactions, setTransactions] = useState<Transaction[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const connect = useCallback(async () => {
        const clientId = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
        if (!clientId) {
            setError('Deriv application ID is not configured.');
            return;
        }
        sessionStorage.setItem('seven7_payment_auth_pending', '1');
        localStorage.setItem('seven7_payment_auth_pending', '1');
        sessionStorage.setItem('seven7_payment_return_to', '/funds');
        localStorage.setItem('seven7_payment_return_to', '/funds');
        try {
            await initiateLogin({ clientId, redirectUri: window.location.origin, scopes: 'payment' });
        } catch {
            sessionStorage.removeItem('seven7_payment_auth_pending');
            localStorage.removeItem('seven7_payment_auth_pending');
            sessionStorage.removeItem('seven7_payment_return_to');
            localStorage.removeItem('seven7_payment_return_to');
            setError('Could not start Deriv history authorization. Please try again.');
        }
    }, []);

    const loadHistory = useCallback(async () => {
        const token = getPaymentToken();
        if (!token) {
            setConnected(false);
            setTransactions([]);
            return;
        }
        setLoading(true);
        setError('');
        try {
            const response = await fetch('/api/wallet-transactions?wallet_type=main', {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store',
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(errorMessage(payload));
            setTransactions(unwrapTransactions(payload));
            setConnected(true);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not load your Deriv transaction history.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        const syncTradingAccount = () => setTradingAccount({
            loginId: localStorage.getItem('active_loginid') || '',
            type: localStorage.getItem('account_type') || '',
        });
        syncTradingAccount();
        window.addEventListener('seven7-deriv-authorized', syncTradingAccount);
        window.addEventListener('storage', syncTradingAccount);
        return () => {
            window.removeEventListener('seven7-deriv-authorized', syncTradingAccount);
            window.removeEventListener('storage', syncTradingAccount);
        };
    }, []);

    useEffect(() => {
        void loadHistory();
        const onAuthorized = () => {
            setConnected(true);
            void loadHistory();
        };
        const onFailed = () => setError(sessionStorage.getItem('seven7_payment_auth_error') || 'Deriv history authorization failed.');
        window.addEventListener('seven7-payment-authorized', onAuthorized);
        window.addEventListener('seven7-payment-auth-failed', onFailed);
        return () => {
            window.removeEventListener('seven7-payment-authorized', onAuthorized);
            window.removeEventListener('seven7-payment-auth-failed', onFailed);
        };
    }, [loadHistory]);

    const transactionDate = (tx: Transaction) => {
        const value = tx.transaction_time || tx.created_at || tx.date;
        if (!value) return '—';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
    };

    return (
        <main className='seven-funds'>
            <header className='seven-funds__nav'>
                <Link to='/' className='seven-funds__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                <nav><Link to='/'>Home</Link><a href='https://app.deriv.com/cashier/deposit' target='_blank' rel='noopener noreferrer'>Deposit</a><a href='https://app.deriv.com/cashier/withdrawal' target='_blank' rel='noopener noreferrer'>Withdraw</a><a href='#history'>History</a><Link to='/bot'>Trading bot</Link></nav>
                <span className='seven-funds__secure'>SEVEN 7 · FUNDS HISTORY</span>
            </header>

            <section className='seven-funds__intro'>
                <div>
                    <div className='seven-funds__eyebrow'>YOUR SEVEN 7 FUNDS CENTRE</div>
                    <h1>Your funds centre.</h1>
                    <p>Deposit or withdraw securely through Deriv's official cashier. Your money stays in your own Deriv account; SEVEN 7 does not receive, hold, or transfer your trading funds.</p>
                </div>
                <button onClick={connected ? () => void loadHistory() : connect} disabled={loading}>
                    {loading ? 'Refreshing…' : connected ? 'Refresh history' : 'Connect Deriv for history'}
                </button>
            </section>

            <section className='seven-funds__account-strip' aria-label='Connected Deriv trading account'>
                <div><span>TRADING ACCOUNT</span><strong>{tradingAccount.loginId || 'Not connected yet'}</strong><small>{tradingAccount.loginId ? `${tradingAccount.type === 'demo' ? 'DEMO ACCOUNT' : 'REAL ACCOUNT'} · Selected in your SEVEN 7 trading session` : 'Connect Deriv from a trading bot to identify your selected account.'}</small></div>
                <Link to='/bot'>Connect trading account</Link>
            </section>

            {error && <div className='seven-funds__alert seven-funds__alert--error' role='alert'>{error}</div>}

            {!connected && (
                <section className='seven-funds__connect'>
                    <h2>Connect your Deriv account to view history</h2>
                    <p>Authorize read access for your Deriv wallet activity. SEVEN 7 will not initiate deposits or withdrawals from this page. Your bot trading connection remains separate.</p>
                    <button onClick={connect}>Connect securely with Deriv ↗</button>
                </section>
            )}

            <section className='seven-funds__actions' aria-label='Funds services'>
                <article className='seven-funds__action-card seven-funds__action-card--deposit'>
                    <span className='seven-funds__card-label'>ADD MONEY TO YOUR DERIV ACCOUNT</span>
                    <h2>Deposit funds</h2>
                    <p>Choose a deposit method supported by Deriv for your account and country. Deriv will show the available methods, fees, limits and processing times.</p>
                    <a className='seven-funds__cashier-link' href='https://app.deriv.com/cashier/deposit' target='_blank' rel='noopener noreferrer'>Open official Deriv deposit cashier ↗</a>
                    <p className='seven-funds__fineprint'>You will complete the deposit on Deriv. SEVEN 7 never asks for your card, bank or mobile-money PIN.</p>
                </article>
                <article className='seven-funds__action-card seven-funds__action-card--withdraw'>
                    <span className='seven-funds__card-label'>WITHDRAW FROM YOUR DERIV ACCOUNT</span>
                    <h2>Withdraw funds</h2>
                    <p>Request a withdrawal using a payment method available to your Deriv account. Deriv handles eligibility checks, verification, limits and payout processing.</p>
                    <a className='seven-funds__cashier-link' href='https://app.deriv.com/cashier/withdrawal' target='_blank' rel='noopener noreferrer'>Open official Deriv withdrawal cashier ↗</a>
                    <p className='seven-funds__fineprint'>Withdrawals are processed by Deriv to your eligible payment method, not by SEVEN 7.</p>
                </article>
            </section>

            <section className='seven-funds__transactions' id='history'>
                <div className='seven-funds__section-title'>
                    <div><span>DERIV ACCOUNT ACTIVITY</span><h2>Deposit &amp; withdrawal history</h2></div>
                    <small>{connected ? 'Records supplied by Deriv' : 'Connect Deriv to load records'}</small>
                </div>
                {connected && (
                    <div className='seven-funds__history-actions'>
                        <p>Transactions are read from your Deriv wallet. Activity completed outside SEVEN 7 is shown only when Deriv includes it in the wallet transaction response.</p>
                        <button type='button' onClick={() => void loadHistory()} disabled={loading}>{loading ? 'Loading…' : 'Refresh transactions'}</button>
                    </div>
                )}
                {transactions.length ? (
                    <div className='seven-funds__table-wrap'>
                        <table>
                            <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Currency</th><th>Channel</th><th>Status</th></tr></thead>
                            <tbody>{transactions.slice(0, 100).map((tx, index) => (
                                <tr key={tx.transaction_id || tx.id || index}>
                                    <td>{transactionDate(tx)}</td>
                                    <td>{tx.category || tx.type || 'Transaction'}</td>
                                    <td>{tx.amount ?? tx.transaction_amount ?? '—'}</td>
                                    <td>{tx.currency || tx.transaction_currency || '—'}</td>
                                    <td>{tx.channel || '—'}</td>
                                    <td>{tx.status || 'Recorded by Deriv'}</td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>
                ) : (
                    <p className='seven-funds__empty'>{loading ? 'Loading Deriv transactions…' : connected ? 'No deposit or withdrawal transactions were returned by Deriv.' : 'Your deposit and withdrawal records will appear here after you connect your Deriv account.'}</p>
                )}
            </section>

            <footer className='seven-funds__footer'>
                <img src='/seven7-logo.svg' alt='SEVEN 7' />
                <p>Deposits and withdrawals are completed directly with Deriv. SEVEN 7 does not receive or hold customer trading funds. Your Deriv account remains under your control.</p>
                <Link to='/bot'>Open trading bot ↗</Link>
            </footer>
        </main>
    );
};

export default FundsDashboard;
