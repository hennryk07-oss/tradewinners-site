import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import './funds-dashboard.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
const DERIV_DEPOSIT_URL = 'https://app.deriv.com/cashier/deposit';
const DERIV_WITHDRAW_URL = 'https://app.deriv.com/cashier/withdrawal';

type Account = {
    account_id: string;
    account_type: 'demo' | 'real';
    currency: string;
    balance?: string;
    status?: string;
};
type Balance = { amount: number; currency: string };
type StatementRow = {
    transaction_id?: number | string;
    action_type?: string;
    amount?: number | string;
    balance?: number | string;
    currency?: string;
    transaction_time?: number;
    longcode?: string;
    description?: string;
};
type Position = {
    contract_id?: number | string;
    symbol?: string;
    contract_type?: string;
    buy_price?: number | string;
    profit?: number | string;
    currency?: string;
};

const money = (amount: number | string | undefined, currency = 'USD') => {
    const value = Number(amount);
    if (!Number.isFinite(value)) return '—';
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
};
const dateLabel = (epoch?: number) => {
    if (!epoch || !Number.isFinite(epoch)) return '—';
    return new Date(epoch * 1000).toLocaleString();
};

const FundsDashboard = () => {
    const [ownerChecked, setOwnerChecked] = useState(false);
    const [ownerAuthorized, setOwnerAuthorized] = useState(false);
    const [ownerCode, setOwnerCode] = useState('');
    const [ownerBusy, setOwnerBusy] = useState(false);
    const [ownerError, setOwnerError] = useState('');
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [selectedAccountId, setSelectedAccountId] = useState('');
    const [balance, setBalance] = useState<Balance | null>(null);
    const [positions, setPositions] = useState<Position[]>([]);
    const [transactions, setTransactions] = useState<StatementRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [refreshKey, setRefreshKey] = useState(0);
    const [connected, setConnected] = useState(false);
    const [cashierAction, setCashierAction] = useState<'deposit' | 'withdraw' | null>(null);

    useEffect(() => {
        let active = true;
        fetch('/api/smart-trader/access', { credentials: 'same-origin', cache: 'no-store' })
            .then(response => response.ok ? response.json() : null)
            .then(data => {
                if (active) setOwnerAuthorized(data?.authorized === true);
            })
            .catch(() => {
                if (active) setOwnerAuthorized(false);
            })
            .finally(() => {
                if (active) setOwnerChecked(true);
            });
        return () => { active = false; };
    }, []);

    const signInOwner = async (event: React.FormEvent) => {
        event.preventDefault();
        if (ownerBusy || !ownerCode.trim()) return;
        setOwnerBusy(true);
        setOwnerError('');
        try {
            const response = await fetch('/api/smart-trader/access', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ code: ownerCode }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || data?.authorized !== true) throw new Error(data.error || 'Owner verification failed.');
            setOwnerAuthorized(true);
            setOwnerCode('');
        } catch (cause) {
            setOwnerError(cause instanceof Error ? cause.message : 'Owner verification failed.');
        } finally {
            setOwnerBusy(false);
        }
    };

    const connectDeriv = async () => {
        setError('');
        try {
            sessionStorage.setItem('seven7_strategy_return_to', '/funds');
            await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        } catch (cause) {
            sessionStorage.removeItem('seven7_strategy_return_to');
            setError(cause instanceof Error ? cause.message : 'Could not open Deriv authorization.');
        }
    };

    const refreshAccount = useCallback(async () => {
        const auth = getAuthInfo();
        if (!auth?.access_token) {
            setConnected(false);
            setAccounts([]);
            setError('Connect your Deriv account to load live account information.');
            return;
        }
        if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 15000) {
            setConnected(false);
            setError('Your Deriv authorization is expiring. Reconnect to refresh your secure session.');
            return;
        }

        setLoading(true);
        setError('');
        setBalance(null);
        setPositions([]);
        setTransactions([]);
        let socket: WebSocket | null = null;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
            const accountList = await DerivWSAccountsService.fetchAccountsList(auth.access_token) as Account[];
            if (!accountList.length) throw new Error('Deriv did not return any accounts for this authorization.');
            setAccounts(accountList);
            const preferred = accountList.find(account => account.account_id === localStorage.getItem('active_loginid')) || accountList[0];
            localStorage.setItem('active_loginid', preferred.account_id);
            localStorage.setItem('account_type', preferred.account_type);
            setSelectedAccountId(preferred.account_id);

            const socketUrl = await DerivWSAccountsService.getAuthenticatedWebSocketURL(auth.access_token);
            socket = new WebSocket(socketUrl);
            const received = new Set<string>();
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                setLoading(false);
                setConnected(received.size === 3);
                if (timeout) clearTimeout(timeout);
                socket?.close();
            };
            timeout = setTimeout(() => {
                setError('Deriv account data timed out. Check your connection and refresh.');
                finish();
            }, 12000);
            socket.onopen = () => {
                socket?.send(JSON.stringify({ balance: 1, req_id: 1 }));
                socket?.send(JSON.stringify({ portfolio: 1, req_id: 2 }));
                socket?.send(JSON.stringify({ statement: 1, limit: 25, description: 1, req_id: 3 }));
            };
            socket.onmessage = event => {
                let message: any;
                try { message = JSON.parse(String(event.data)); } catch { return; }
                if (message.error) {
                    setError(String(message.error.message || 'Deriv could not return account data.'));
                    finish();
                    return;
                }
                if (message.msg_type === 'balance' && message.balance) {
                    setBalance({ amount: Number(message.balance.balance), currency: String(message.balance.currency || preferred.currency) });
                    received.add('balance');
                } else if (message.msg_type === 'portfolio' && message.portfolio) {
                    setPositions(Array.isArray(message.portfolio.contracts) ? message.portfolio.contracts : []);
                    received.add('portfolio');
                } else if (message.msg_type === 'statement' && message.statement) {
                    setTransactions(Array.isArray(message.statement.transactions) ? message.statement.transactions : []);
                    received.add('statement');
                }
                if (received.size === 3) finish();
            };
            socket.onerror = () => {
                setError('The authenticated Deriv data connection failed. Reconnect and try again.');
                finish();
            };
            socket.onclose = () => {
                if (!settled) finish();
            };
        } catch (cause) {
            setConnected(false);
            setLoading(false);
            setError(cause instanceof Error ? cause.message : 'Could not load your Deriv account.');
            if (timeout) clearTimeout(timeout);
            socket?.close();
        }
    }, []);

    useEffect(() => {
        if (!ownerAuthorized) return;
        void refreshAccount();
    }, [ownerAuthorized, refreshKey, refreshAccount]);

    // When the owner returns from the official Deriv Cashier tab, refresh
    // the live balance and statement without requiring a manual reload.
    useEffect(() => {
        if (!ownerAuthorized) return;
        const refreshOnReturn = () => {
            if (document.visibilityState === 'visible' && !loading) {
                setRefreshKey(value => value + 1);
            }
        };
        window.addEventListener('focus', refreshOnReturn);
        document.addEventListener('visibilitychange', refreshOnReturn);
        return () => {
            window.removeEventListener('focus', refreshOnReturn);
            document.removeEventListener('visibilitychange', refreshOnReturn);
        };
    }, [ownerAuthorized, loading]);

    const chooseAccount = (accountId: string) => {
        setSelectedAccountId(accountId);
        const account = accounts.find(item => item.account_id === accountId);
        if (account) {
            localStorage.setItem('active_loginid', account.account_id);
            localStorage.setItem('account_type', account.account_type);
        }
        setRefreshKey(value => value + 1);
    };

    const activeAccount = accounts.find(account => account.account_id === selectedAccountId);
    const continueToCashier = () => {
        const destination = cashierAction === 'deposit' ? DERIV_DEPOSIT_URL : DERIV_WITHDRAW_URL;
        if (!cashierAction) return;
        window.location.assign(destination);
    };
    const displayBalance = balance || (activeAccount?.balance !== undefined
        ? { amount: Number(activeAccount.balance), currency: activeAccount.currency }
        : null);

    if (!ownerChecked) {
        return <main className='seven-funds'><section className='seven-funds__connect'><h2>Checking owner access…</h2></section></main>;
    }

    if (!ownerAuthorized) {
        return (
            <main className='seven-funds seven-funds--private'>
                <header className='seven-funds__nav'>
                    <Link to='/' className='seven-funds__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                    <Link to='/'>Back to SEVEN 7</Link>
                    <span className='seven-funds__secure'>PRIVATE OWNER AREA</span>
                </header>
                <section className='seven-funds__connect seven-funds__owner-login'>
                    <div className='seven-funds__eyebrow'>PERSONAL ACCOUNT ACCESS</div>
                    <h1>My Deriv Wallet</h1>
                    <p>This private area is restricted to the SEVEN 7 owner. Sign in with your owner access code to continue.</p>
                    <form onSubmit={signInOwner}>
                        <label htmlFor='seven-funds-owner-code'>Owner access code</label>
                        <input id='seven-funds-owner-code' type='password' autoComplete='current-password' value={ownerCode} onChange={event => setOwnerCode(event.target.value)} required />
                        <button type='submit' disabled={ownerBusy || !ownerCode.trim()}>{ownerBusy ? 'VERIFYING…' : 'UNLOCK MY WALLET'}</button>
                    </form>
                    {ownerError && <p className='seven-funds__alert seven-funds__alert--error' role='alert'>{ownerError}</p>}
                    <p className='seven-funds__fineprint'>This page is for your own Deriv account only. It is not a customer deposit or payment service.</p>
                </section>
            </main>
        );
    }

    return (
        <main className='seven-funds'>
            <header className='seven-funds__nav'>
                <Link to='/' className='seven-funds__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                <nav>
                    <Link to='/'>Home</Link>
                    <Link to='/bots'>Trading bots</Link>
                    <button type='button' className='seven-funds__nav-action' onClick={() => setCashierAction('deposit')}>Deposit</button>
                    <button type='button' className='seven-funds__nav-action' onClick={() => setCashierAction('withdraw')}>Withdraw</button>
                </nav>
                <span className='seven-funds__secure'>PERSONAL DERIV ACCOUNT</span>
            </header>

            <section className='seven-funds__intro'>
                <div>
                    <div className='seven-funds__eyebrow'>SEVEN 7 · PRIVATE ACCOUNT CENTRE</div>
                    <h1>SEVEN 7 Wallet.</h1>
                    <p>Personal Deriv account connected. Your live balance, open positions and recent statement are retrieved from your authenticated Deriv account. Deposit and withdraw securely through Deriv's official Cashier.</p>
                </div>
                <span className='seven-funds__secure-pill'><span aria-hidden='true'>●</span> Personal Deriv account · Connected when authorized</span>
            </section>

            <section className='seven-funds__account-strip'>
                <div>
                    <span>CONNECTED DERIV ACCOUNT</span>
                    <strong>{activeAccount ? activeAccount.account_id : 'Not connected'}</strong>
                    <small>{activeAccount ? activeAccount.account_type.toUpperCase() + ' · ' + activeAccount.currency : 'Connect your own account to continue'}</small>
                </div>
                {accounts.length > 0 && (
                    <label className='seven-funds__account-select'>
                        <span>Choose account</span>
                        <select value={selectedAccountId} onChange={event => chooseAccount(event.target.value)}>
                            {accounts.map(account => <option key={account.account_id} value={account.account_id}>{account.account_id} · {account.account_type.toUpperCase()} · {account.currency}</option>)}
                        </select>
                    </label>
                )}
                <button type='button' onClick={connectDeriv}> {accounts.length ? 'RECONNECT DERIV' : 'CONNECT DERIV'} </button>
            </section>

            {cashierAction && (
                <section className='seven-funds__cashier-panel' role='dialog' aria-modal='true' aria-labelledby='seven-funds-cashier-title'>
                    <div className='seven-funds__cashier-panel-head'>
                        <span className='seven-funds__eyebrow'>SEVEN 7 · SECURE CASHIER HANDOFF</span>
                        <button type='button' className='seven-funds__cashier-close' onClick={() => setCashierAction(null)} aria-label='Close secure cashier information'>×</button>
                    </div>
                    <h2 id='seven-funds-cashier-title'>{cashierAction === 'deposit' ? 'Protect your account before depositing' : 'Securely withdraw from your account'}</h2>
                    <p>{cashierAction === 'deposit' ? 'You are about to deposit into your own Deriv account. Use a payment method registered in your own name and choose only a method Deriv makes available to your account.' : 'You are about to request a withdrawal from your own Deriv account. Follow Deriv’s identity, payment-method and withdrawal instructions.'}</p>
                    <div className='seven-funds__cashier-disclosure'>
                        <strong>Your transaction will be completed directly with Deriv.</strong>
                        <span>Deriv does not currently provide a documented embedded personal Cashier. The secure transaction page will therefore open on Deriv’s official website. SEVEN 7 does not collect your phone number, payment PIN, OTP, card details or withdrawal credentials.</span>
                    </div>
                    <div className='seven-funds__cashier-controls'>
                        <button type='button' className='seven-funds__cashier-cancel' onClick={() => setCashierAction(null)}>STAY ON SEVEN 7</button>
                        <button type='button' onClick={continueToCashier}>CONTINUE TO DERIV SECURE CASHIER ↗</button>
                    </div>
                </section>
            )}

            {error && <p className='seven-funds__alert seven-funds__alert--error' role='alert'>{error}</p>}
            {connected && <p className='seven-funds__alert' role='status'>Personal Deriv account connected · Live balance retrieved from your authenticated Deriv account.</p>}

            {!getAuthInfo()?.access_token && (
                <section className='seven-funds__connect'>
                    <h2>Connect your Deriv account</h2>
                    <p>Authorize SEVEN 7 using Deriv's official OAuth sign-in. This dashboard requests the existing trading permission only; it does not request Payment Agent permission.</p>
                    <button type='button' onClick={connectDeriv}>CONNECT MY DERIV ACCOUNT</button>
                </section>
            )}

            <section className='seven-funds__balances'>
                <div className='seven-funds__section-title'><div><span>ACCOUNT OVERVIEW</span><h2>Live account information</h2></div><button type='button' onClick={() => setRefreshKey(value => value + 1)} disabled={loading || !accounts.length}>{loading ? 'REFRESHING…' : 'REFRESH DATA'}</button></div>
                <div className='seven-funds__wallet-grid'>
                    <article><small>Deriv account balance</small><strong>{displayBalance ? money(displayBalance.amount, displayBalance.currency) : '—'}</strong><span>Selected account · {activeAccount?.account_type.toUpperCase() || '—'}</span></article>
                    <article><small>Open positions</small><strong>{positions.length}</strong><span>Open contracts returned by Deriv</span></article>
                    <article><small>Recent statement entries</small><strong>{transactions.length}</strong><span>Latest account statement records</span></article>
                </div>
                {loading && <p className='seven-funds__empty'>Connecting securely to Deriv and retrieving your account information…</p>}
            </section>

            <section className='seven-funds__transactions'>
                <div className='seven-funds__section-title'><div><span>OPEN POSITIONS</span><h2>Your current contracts</h2></div></div>
                {positions.length ? (
                    <div className='seven-funds__table-wrap'><table><thead><tr><th>Contract</th><th>Market</th><th>Type</th><th>Buy price</th><th>Profit / loss</th></tr></thead><tbody>
                        {positions.map((position, index) => <tr key={String(position.contract_id || index)}><td>{position.contract_id || '—'}</td><td>{position.symbol || '—'}</td><td>{position.contract_type || '—'}</td><td>{money(position.buy_price, position.currency)}</td><td>{money(position.profit, position.currency)}</td></tr>)}
                    </tbody></table></div>
                ) : <p className='seven-funds__empty'>No open positions were returned for this account.</p>}
            </section>

            <section className='seven-funds__transactions'>
                <div className='seven-funds__section-title'><div><span>ACCOUNT STATEMENT</span><h2>Recent transactions and trades</h2></div><small>Latest 25 records · Deriv statement</small></div>
                {transactions.length ? (
                    <div className='seven-funds__table-wrap'><table><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Amount</th><th>Balance</th></tr></thead><tbody>
                        {transactions.map((item, index) => <tr key={String(item.transaction_id || index)}><td>{dateLabel(item.transaction_time)}</td><td>{item.action_type || '—'}</td><td>{item.longcode || item.description || '—'}</td><td>{money(item.amount, item.currency)}</td><td>{money(item.balance, item.currency)}</td></tr>)}
                    </tbody></table></div>
                ) : <p className='seven-funds__empty'>No statement records are currently available. Connect or refresh your account to retrieve them.</p>}
            </section>

            <section className='seven-funds__actions' aria-label='Official Deriv cashier actions'>
                <article className='seven-funds__action-card seven-funds__action-card--deposit'>
                    <div className='seven-funds__action-icon seven-funds__action-icon--deposit' aria-hidden='true'>↓</div>
                    <span className='seven-funds__card-label'>PERSONAL DEPOSIT</span>
                    <h2>Deposit to my Deriv account</h2>
                    <p>Continue to Deriv's official Cashier to choose an available payment method. M-Pesa is available only if Deriv displays it for your account.</p>
                    <button type='button' className='seven-funds__cashier-link' onClick={() => setCashierAction('deposit')}>REVIEW SECURE DEPOSIT STEPS <span aria-hidden='true'>→</span></button>
                </article>
                <article className='seven-funds__action-card seven-funds__action-card--withdraw'>
                    <div className='seven-funds__action-icon seven-funds__action-icon--withdraw' aria-hidden='true'>↑</div>
                    <span className='seven-funds__card-label'>PERSONAL WITHDRAWAL</span>
                    <h2>Withdraw from my Deriv account</h2>
                    <p>Start your withdrawal in Deriv's official Cashier and follow its account verification and eligible payout-method instructions.</p>
                    <button type='button' className='seven-funds__cashier-link seven-funds__cashier-link--withdraw' onClick={() => setCashierAction('withdraw')}>REVIEW SECURE WITHDRAWAL STEPS <span aria-hidden='true'>→</span></button>
                </article>
            </section>

            <section className='seven-funds__security'>
                <div className='seven-funds__security-mark' aria-hidden='true'>✓</div>
                <div><h2>Your account. Your funds. Your control.</h2><p>SEVEN 7 is an independent interface, not a Deriv payment agent. It does not receive, hold, transfer or process deposits or withdrawals. Cashier transactions are completed directly with Deriv. Never share your password, PIN or one-time verification code.</p></div>
            </section>

            <footer className='seven-funds__footer'>
                <img src='/seven7-logo.svg' alt='SEVEN 7' />
                <p>Personal-use account dashboard. SEVEN 7 is not affiliated with or endorsed by Deriv. Trading and cashier services are subject to Deriv's terms and availability.</p>
                <Link to='/bots'>Open trading bots ↗</Link>
            </footer>
        </main>
    );
};

export default FundsDashboard;
