import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { initiateLogin } from '@/external/deriv-core';
import './funds-dashboard.scss';

type Wallet = { id?: string; wallet_id?: string; type?: string; wallet_type?: string; currency?: string; balance?: string | number; amount?: string | number };
type Agent = { id: number | string; name?: string; nickname?: string; information?: string; phone_numbers?: string[]; payment_methods?: unknown[]; supported_payment_methods?: unknown[]; withdrawal_minimum?: string | null; withdrawal_maximum?: string | null; withdrawal_commission?: number | null };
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

const unwrapArray = (payload: any, keys: string[]) => {
    const data = payload?.data ?? payload;
    if (Array.isArray(data)) return data;
    for (const key of keys) if (Array.isArray(data?.[key])) return data[key];
    return [];
};
const explicitMpesa = (agent: Agent) => {
    const methods = JSON.stringify(agent.payment_methods ?? agent.supported_payment_methods ?? []).toLowerCase();
    const info = (agent.information || '').toLowerCase();
    return methods.includes('m-pesa') || methods.includes('mpesa') || info.includes('m-pesa') || info.includes('mpesa');
};
const errorMessage = (payload: any) => payload?.error || payload?.errors?.[0]?.detail?.message || payload?.errors?.[0]?.message || payload?.errors?.[0]?.code || 'Deriv request failed. Please try again.';

const FundsDashboard = () => {
    const [connected, setConnected] = useState(Boolean(getPaymentToken()));
    const [wallets, setWallets] = useState<Wallet[]>([]);
    const [transactions, setTransactions] = useState<any[]>([]);
    const [agents, setAgents] = useState<Agent[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [currency, setCurrency] = useState('USD');
    const [agentId, setAgentId] = useState('');
    const [amount, setAmount] = useState('');
    const [verificationCode, setVerificationCode] = useState('');
    const [codeSent, setCodeSent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [withdrawalRequestId, setWithdrawalRequestId] = useState('');
    const [withdrawalStatus, setWithdrawalStatus] = useState('');
    const [checkingWithdrawal, setCheckingWithdrawal] = useState(false);

    const connect = useCallback(async () => {
        const clientId = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
        if (!clientId) { setError('Deriv application ID is not configured.'); return; }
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
            setError('Could not start Deriv payment authorization. Please try again.');
        }
    }, []);

    const loadData = useCallback(async () => {
        const token = getPaymentToken();
        if (!token) { setConnected(false); return; }
        setLoading(true);
        setError('');
        try {
            const headers = { Authorization: `Bearer ${token}` };
            const [walletResponse, transactionResponse, agentResponse] = await Promise.all([
                fetch('/api/wallets', { headers }),
                fetch('/api/wallet-transactions?wallet_type=main', { headers }),
                fetch(`/api/payment-agents?currency=${currency}&country=ke&page=1&per_page=50`, { headers }),
            ]);
            const [walletPayload, transactionPayload, agentPayload] = await Promise.all([walletResponse.json(), transactionResponse.json(), agentResponse.json()]);
            if (!walletResponse.ok) throw new Error(errorMessage(walletPayload));
            if (!transactionResponse.ok) throw new Error(errorMessage(transactionPayload));
            if (!agentResponse.ok) throw new Error(errorMessage(agentPayload));
            setWallets(unwrapArray(walletPayload, ['wallets']));
            setTransactions(unwrapArray(transactionPayload, ['transactions']));
            setAgents(unwrapArray(agentPayload, ['agents', 'payment_agents']).filter(explicitMpesa));
            setConnected(true);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not load your Deriv funds information.');
        } finally { setLoading(false); }
    }, [currency]);

    useEffect(() => {
        void loadData();
        const onAuthorized = () => { setConnected(true); void loadData(); };
        const onFailed = () => setError(sessionStorage.getItem('seven7_payment_auth_error') || 'Deriv payment authorization failed.');
        window.addEventListener('seven7-payment-authorized', onAuthorized);
        window.addEventListener('seven7-payment-auth-failed', onFailed);
        return () => {
            window.removeEventListener('seven7-payment-authorized', onAuthorized);
            window.removeEventListener('seven7-payment-auth-failed', onFailed);
        };
    }, [loadData]);

    const requestCode = async () => {
        if (!agentId || !amount || Number(amount) <= 0) { setError('Choose an M-Pesa-listed agent and enter a valid amount.'); return; }
        const token = getPaymentToken();
        if (!token) { setError('Connect Deriv payment access first.'); return; }
        setBusy(true); setError(''); setNotice('');
        try {
            const response = await fetch('/api/payment-agent-withdrawal-code', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: { agent_id: Number(agentId), amount, currency } }),
            });
            const payload = await response.json();
            if (!response.ok || payload?.errors?.length) throw new Error(errorMessage(payload));
            setCodeSent(true);
            setNotice('Deriv has emailed a one-time verification code to the email address registered on your Deriv account. Check your inbox (and spam folder), then enter the code here. SEVEN 7 does not receive or store that email.');
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not request a verification code.'); }
        finally { setBusy(false); }
    };

    const submitWithdrawal = async () => {
        if (!/^\d{6}$/.test(verificationCode)) { setError('Enter the 6-digit verification code from Deriv.'); return; }
        if (!window.confirm(`Withdraw ${amount} ${currency} from your Deriv wallet through the selected payment agent? The agent settles the equivalent value to you outside Deriv.`)) return;
        const token = getPaymentToken();
        if (!token) { setError('Connect Deriv payment access first.'); return; }
        setBusy(true); setError(''); setNotice('');
        try {
            const requestId = `seven7-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const response = await fetch('/api/payment-agent-withdraw', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: { agent_id: Number(agentId), amount, currency, verification_code: verificationCode, request_id: requestId, notes: 'SEVEN 7 payment-agent withdrawal' } }),
            });
            const payload = await response.json();
            if (!response.ok || payload?.errors?.length) throw new Error(errorMessage(payload));
            setWithdrawalRequestId(requestId);
            setWithdrawalStatus(String(payload?.data?.status || 'submitted'));
            setNotice(`Deriv accepted your withdrawal request. Status: ${payload?.data?.status || 'submitted'}. Request ID: ${requestId}. Use the status check below to refresh the authoritative Deriv result.`);
            setCodeSent(false); setVerificationCode(''); setAmount('');
            void loadData();
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Withdrawal could not be submitted.'); }
        finally { setBusy(false); }
    };

    const refreshWithdrawalStatus = async () => {
        if (!withdrawalRequestId) return;
        const token = getPaymentToken();
        if (!token) { setError('Reconnect Deriv payment access to check this withdrawal.'); return; }
        setCheckingWithdrawal(true);
        try {
            const response = await fetch(`/api/payment-agent-withdrawals/${encodeURIComponent(withdrawalRequestId)}`, { headers: { Authorization: `Bearer ${token}` } });
            const payload = await response.json();
            if (!response.ok || payload?.errors?.length) throw new Error(errorMessage(payload));
            const status = String(payload?.data?.status || payload?.status || 'pending');
            setWithdrawalStatus(status);
            setNotice(`Deriv withdrawal ${withdrawalRequestId}: ${status}. This is the Deriv transaction status; M-Pesa settlement is handled separately by the selected agent.`);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not retrieve withdrawal status from Deriv.'); }
        finally { setCheckingWithdrawal(false); }
    };

    const getBalance = (wallet: Wallet) => wallet.balance ?? wallet.amount ?? '—';
    const getCurrency = (wallet: Wallet) => wallet.currency || '—';
    const getWalletType = (wallet: Wallet) => wallet.type || wallet.wallet_type || 'Wallet';

    return (
        <main className='seven-funds'>
            <header className='seven-funds__nav'>
                <Link to='/' className='seven-funds__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                <nav><Link to='/'>Home</Link><a href='#deposit'>Deposit</a><a href='#withdraw'>Withdrawal</a><Link to='/#payment-agents'>Payment Agent</Link><Link to='/bot'>Trading bot</Link></nav>
                <span className='seven-funds__secure'>DERIV PAYMENT ACCESS</span>
            </header>
            <section className='seven-funds__intro'>
                <div><div className='seven-funds__eyebrow'>YOUR SEVEN 7 CASHIER</div><h1>Funds, in one place.</h1><p>View your Deriv wallet balances and activity, find M-Pesa-listed payment agents, and submit an agent withdrawal securely through Deriv.</p></div>
                <button onClick={connected ? () => void loadData() : connect} disabled={loading}>{loading ? 'Refreshing…' : connected ? 'Refresh account' : 'Connect Deriv account'}</button>
            </section>
            {error && <div className='seven-funds__alert seven-funds__alert--error' role='alert'>{error}</div>}
            {notice && <div className='seven-funds__alert' role='status'>{notice}</div>}
            {!connected && <section className='seven-funds__connect'><h2>Connect your Deriv account</h2><p>Authorize SEVEN 7 with Deriv's separate payment permission. This does not replace the bot's trading login.</p><button onClick={connect}>Connect securely with Deriv ↗</button></section>}
            {connected && <>
                <section className='seven-funds__balances'>
                    <div className='seven-funds__section-title'><div><span>ACCOUNT OVERVIEW</span><h2>Your wallet balances</h2></div><small>Live data from Deriv</small></div>
                    {wallets.length ? <div className='seven-funds__wallet-grid'>{wallets.map((wallet, index) => <article key={wallet.id || wallet.wallet_id || index}><small>{getWalletType(wallet)}</small><strong>{getBalance(wallet)} <em>{getCurrency(wallet)}</em></strong><span>Deriv wallet balance</span></article>)}</div> : <p className='seven-funds__empty'>{loading ? 'Loading your balances…' : 'No wallet balances were returned for this account.'}</p>}
                </section>
                <section className='seven-funds__actions'>
                    <article className='seven-funds__action-card seven-funds__action-card--deposit' id='deposit'>
                        <span className='seven-funds__card-label'>DEPOSIT · M-PESA</span><h2>Fund your Deriv wallet</h2><p>Choose an approved Deriv payment agent who supports M-Pesa. Open the Payment Agent directory to view available agents, then agree the exchange rate, fees and settlement instructions before paying.</p>
                        <div className='seven-funds__agent-list'>{agents.length ? agents.slice(0, 5).map(agent => <div key={agent.id}><b>{agent.name || agent.nickname || `Agent #${agent.id}`}</b><small>{agent.nickname ? `Deriv nickname: ${agent.nickname}` : 'Contact agent for details'}{agent.phone_numbers?.length ? ` · ${agent.phone_numbers.join(', ')}` : ''}</small></div>) : <p>No Kenya agents explicitly listing M-Pesa were returned for {currency}. Try refreshing or check the directory.</p>}</div>
                        <p className='seven-funds__fineprint'>Deposits are initiated by the approved payment agent into your Deriv wallet; SEVEN 7 does not collect or hold your money.</p>
                        <Link to='/#payment-agents'>Find a Deriv Payment Agent ↗</Link><p><Link to='/agent-portal'>Are you a Deriv-listed payment agent? Open the agent portal ↗</Link></p>
                    </article>
                    <article className='seven-funds__action-card seven-funds__action-card--withdraw' id='withdraw'>
                        <span className='seven-funds__card-label'>WITHDRAW · M-PESA</span><h2>Withdraw through an agent</h2><p>Deriv sends a one-time verification code directly to the email address registered on your Deriv account. Enter that code here only after checking the selected agent and amount. Your Deriv wallet is debited when the withdrawal is accepted; the agent then pays you outside Deriv.</p>
                        <label>Wallet currency<select value={currency} onChange={event => { setCurrency(event.target.value); setCodeSent(false); }}><option value='USD'>USD</option><option value='KES'>KES</option><option value='EUR'>EUR</option><option value='GBP'>GBP</option></select></label>
                        <label>Payment agent<select value={agentId} onChange={event => { setAgentId(event.target.value); setCodeSent(false); }}><option value=''>Choose an M-Pesa-listed agent</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name || agent.nickname || `Agent #${agent.id}`}</option>)}</select></label>
                        <label>Amount<input inputMode='decimal' value={amount} onChange={event => setAmount(event.target.value)} placeholder='Enter amount' /></label>
                        {!codeSent ? <button disabled={busy || !agentId || !amount} onClick={() => void requestCode()}>{busy ? 'Requesting code…' : 'Send Deriv verification code'}</button> : <><label>6-digit verification code<input inputMode='numeric' maxLength={6} value={verificationCode} onChange={event => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder='000000' /></label><button disabled={busy || verificationCode.length !== 6} onClick={() => void submitWithdrawal()}>{busy ? 'Submitting…' : 'Confirm withdrawal'}</button></>}
                        <p className='seven-funds__fineprint'>Check the agent's published withdrawal limits and fees before requesting a code. Deriv emails the verification code directly to you. Enter it only in this SEVEN 7 cashier form to submit your request to Deriv; never send it to the agent or SEVEN 7 support. SEVEN 7 does not hold funds.</p>
                    </article>
                </section>
                {withdrawalRequestId && <section className='seven-funds__transactions' aria-live='polite'><div className='seven-funds__section-title'><div><span>WITHDRAWAL TRACKING</span><h2>Deriv request status</h2></div><small>{withdrawalStatus || 'Submitted'}</small></div><p>Request ID: {withdrawalRequestId}</p><button type='button' disabled={checkingWithdrawal} onClick={() => void refreshWithdrawalStatus()}>{checkingWithdrawal ? 'Checking Deriv…' : 'Refresh withdrawal status'}</button><p className='seven-funds__fineprint'>SEVEN 7 displays the status returned by Deriv. Any M-Pesa payout from the agent is a separate off-platform settlement.</p></section>}
                <section className='seven-funds__transactions'>
                    <div className='seven-funds__section-title'><div><span>ACCOUNT ACTIVITY</span><h2>Recent wallet transactions</h2></div><small>Latest Deriv records</small></div>
                    {transactions.length ? <div className='seven-funds__table-wrap'><table><thead><tr><th>Type</th><th>Amount</th><th>Currency</th><th>Channel</th><th>Status</th></tr></thead><tbody>{transactions.slice(0, 20).map((tx, index) => <tr key={tx.transaction_id || tx.id || index}><td>{tx.category || tx.type || 'Transaction'}</td><td>{tx.amount ?? tx.transaction_amount ?? '—'}</td><td>{tx.currency || tx.transaction_currency || '—'}</td><td>{tx.channel || '—'}</td><td>{tx.status || 'Recorded by Deriv'}</td></tr>)}</tbody></table></div> : <p className='seven-funds__empty'>{loading ? 'Loading transaction history…' : 'No recent wallet transactions were returned.'}</p>}
                </section>
            </>}
            <footer className='seven-funds__footer'><img src='/seven7-logo.svg' alt='SEVEN 7' /><p>SEVEN 7 is independent of Deriv. Trading and payment-agent transactions carry risk. M-Pesa settlement is performed by the selected approved agent outside Deriv.</p><Link to='/bot'>Open trading bot ↗</Link></footer>
        </main>
    );
};

export default FundsDashboard;
