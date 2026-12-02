import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { initiateLogin } from '@/external/deriv-core';
import './funds-dashboard.scss';

type AgentProfile = {
    id?: number | string;
    name?: string;
    nickname?: string;
    status?: string;
    information?: string;
    supported_payment_methods?: unknown[];
    payment_methods?: unknown[];
    deposit_minimum?: string | number | null;
    deposit_maximum?: string | number | null;
    deposit_commission?: number | null;
    currency?: string;
};
const TOKEN_KEY = 'seven7_agent_payment_access_token';
const EXPIRES_KEY = 'seven7_agent_payment_access_token_expires_at';
const getAgentToken = () => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) return null;
    const expiry = Number(sessionStorage.getItem(EXPIRES_KEY));
    if (Number.isFinite(expiry) && expiry > 0 && Date.now() >= expiry * 1000) {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(EXPIRES_KEY);
        return null;
    }
    return token;
};
const unwrap = (payload: any) => payload?.data?.agent ?? payload?.data ?? payload?.agent ?? payload;
const messageOf = (payload: any) => payload?.error || payload?.errors?.[0]?.detail?.message || payload?.errors?.[0]?.message || payload?.errors?.[0]?.code || 'Deriv request failed. Please try again.';

const PaymentAgentPortal = () => {
    const [connected, setConnected] = useState(Boolean(getAgentToken()));
    const [profile, setProfile] = useState<AgentProfile | null>(null);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [nickname, setNickname] = useState('');
    const [amount, setAmount] = useState('');
    const [currency, setCurrency] = useState('USD');
    const [dryRunPassed, setDryRunPassed] = useState(false);
    const [requestId, setRequestId] = useState(() => sessionStorage.getItem('seven7_agent_last_transfer_request_id') || '');
    const [transferStatus, setTransferStatus] = useState(() => sessionStorage.getItem('seven7_agent_last_transfer_status') || '');
    const [checking, setChecking] = useState(false);

    const connect = useCallback(async () => {
        const clientId = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
        if (!clientId) { setError('Deriv application ID is not configured.'); return; }
        sessionStorage.setItem('seven7_agent_payment_auth_pending', '1');
        sessionStorage.setItem('seven7_agent_payment_return_to', '/agent-portal');
        try {
            await initiateLogin({ clientId, redirectUri: window.location.origin, scopes: 'payment' });
        } catch {
            sessionStorage.removeItem('seven7_agent_payment_auth_pending');
            sessionStorage.removeItem('seven7_agent_payment_return_to');
            setError('Could not start agent payment authorization. Please try again.');
        }
    }, []);

    const loadProfile = useCallback(async () => {
        const token = getAgentToken();
        if (!token) { setConnected(false); setProfile(null); return; }
        setLoading(true);
        setError('');
        try {
            const response = await fetch('/api/payment-agent-me', { headers: { Authorization: `Bearer ${token}` } });
            const payload = await response.json();
            if (!response.ok || payload?.errors?.length) throw new Error(messageOf(payload));
            const agent = unwrap(payload) as AgentProfile;
            if (!agent || typeof agent !== 'object' || (!agent.id && !agent.nickname && !agent.name)) {
                throw new Error('Deriv did not return a payment-agent profile for this account. Only an approved Deriv payment agent can use deposit transfers.');
            }
            setProfile(agent);
            setConnected(true);
        } catch (cause) {
            setProfile(null);
            setError(cause instanceof Error ? cause.message : 'Could not verify this Deriv payment-agent account.');
        } finally { setLoading(false); }
    }, []);

    useEffect(() => {
        void loadProfile();
        const authorized = () => { setConnected(true); void loadProfile(); };
        const failed = () => { setConnected(false); setError(sessionStorage.getItem('seven7_agent_payment_auth_error') || 'Agent payment authorization failed.'); };
        window.addEventListener('seven7-agent-payment-authorized', authorized);
        window.addEventListener('seven7-agent-payment-auth-failed', failed);
        return () => {
            window.removeEventListener('seven7-agent-payment-authorized', authorized);
            window.removeEventListener('seven7-agent-payment-auth-failed', failed);
        };
    }, [loadProfile]);

    const validTransfer = Boolean(profile && nickname.trim() && amount && Number.isFinite(Number(amount)) && Number(amount) > 0);

    const runTransfer = async (dryRun: boolean) => {
        const token = getAgentToken();
        if (!token) { setError('Connect the agent’s own Deriv payment account first.'); return; }
        if (!validTransfer) { setError('Enter the customer’s Deriv nickname and a valid transfer amount.'); return; }
        if (!dryRun && !window.confirm(`Send ${amount} ${currency} from your Deriv payment-agent wallet to ${nickname.trim()}? Deriv will process the transfer. Confirm the customer and amount carefully.`)) return;
        const liveRequestId = dryRun ? undefined : `seven7-agent-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        if (liveRequestId) {
            setRequestId(liveRequestId);
            sessionStorage.setItem('seven7_agent_last_transfer_request_id', liveRequestId);
            setTransferStatus('submitting');
            sessionStorage.setItem('seven7_agent_last_transfer_status', 'submitting');
        }
        setBusy(true); setError(''); setNotice('');
        try {
            const response = await fetch('/api/payment-agent-transfer', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: { to_nickname: nickname.trim(), amount, currency, dry_run: dryRun, ...(liveRequestId ? { request_id: liveRequestId } : {}) } }),
            });
            const payload = await response.json();
            if (!response.ok || payload?.errors?.length) throw new Error(messageOf(payload));
            const data = payload?.data ?? payload;
            const status = String(data?.status || (dryRun ? 'dry_run_ok' : 'submitted'));
            if (dryRun) {
                if (status !== 'dry_run_ok') throw new Error(`Deriv did not confirm the dry run (status: ${status}). No live transfer was sent.`);
                setDryRunPassed(true);
                setNotice('Deriv validated this transfer in dry-run mode. No money has moved. Review the recipient and amount, then choose Send real transfer when ready.');
            } else {
                setDryRunPassed(false);
                const confirmedRequestId = String(data?.request_id || data?.id || liveRequestId || '');
                setTransferStatus(status);
                setRequestId(confirmedRequestId);
                if (confirmedRequestId) sessionStorage.setItem('seven7_agent_last_transfer_request_id', confirmedRequestId);
                sessionStorage.setItem('seven7_agent_last_transfer_status', status);
                setNotice(`Deriv returned transfer status: ${status}.${data?.request_id ? ` Request ID: ${data.request_id}.` : ''} Any M-Pesa settlement remains a separate arrangement between agent and customer.`);
            }
        } catch (cause) {
            if (!dryRun && liveRequestId) setError(`The transfer request may have reached Deriv, but the response was not confirmed. Do not submit it again yet. Check request ID ${liveRequestId} using Refresh transfer status.`);
            else setError(cause instanceof Error ? cause.message : 'Deriv transfer could not be processed.');
        }
        finally { setBusy(false); }
    };

    const refreshStatus = async () => {
        if (!requestId) return;
        const token = getAgentToken();
        if (!token) { setError('Reconnect the agent payment account to check this transfer.'); return; }
        setChecking(true); setError('');
        try {
            const response = await fetch(`/api/payment-agent-transfers/${encodeURIComponent(requestId)}`, { headers: { Authorization: `Bearer ${token}` } });
            const payload = await response.json();
            if (!response.ok || payload?.errors?.length) throw new Error(messageOf(payload));
            const data = payload?.data ?? payload;
            const status = String(data?.status || 'pending');
            setTransferStatus(status);
            sessionStorage.setItem('seven7_agent_last_transfer_status', status);
            setNotice(`Deriv transfer ${requestId}: ${status}. This is the status reported by Deriv.`);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not refresh transfer status.'); }
        finally { setChecking(false); }
    };

    return (
        <main className='seven-funds'>
            <header className='seven-funds__nav'>
                <Link to='/' className='seven-funds__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                <nav><Link to='/'>Home</Link><Link to='/funds'>Customer Cashier</Link><Link to='/bot'>Trading bot</Link></nav>
                <span className='seven-funds__secure'>AGENT PAYMENT PORTAL</span>
            </header>
            <section className='seven-funds__intro'>
                <div><div className='seven-funds__eyebrow'>SEVEN 7 · DERIV PAYMENT AGENTS</div><h1>Agent deposit portal.</h1><p>Connect your own approved Deriv payment-agent account, validate a customer transfer, and submit it directly to Deriv.</p></div>
                <button onClick={connected ? () => void loadProfile() : connect} disabled={loading}>{loading ? 'Verifying…' : connected ? 'Refresh agent profile' : 'Connect as payment agent'}</button>
            </section>
            {error && <div className='seven-funds__alert seven-funds__alert--error' role='alert'>{error}</div>}
            {notice && <div className='seven-funds__alert' role='status'>{notice}</div>}
            {!connected && <section className='seven-funds__connect'><h2>Agent authorization required</h2><p>Sign in with the Deriv account that is registered and approved as a payment agent. This authorization is separate from customer payment access and from bot trading access.</p><button onClick={connect}>Authorize agent account with Deriv ↗</button></section>}
            {connected && profile && <>
                <section className='seven-funds__balances'>
                    <div className='seven-funds__section-title'><div><span>VERIFIED DERIV PROFILE</span><h2>{profile.name || profile.nickname || 'Payment agent'}</h2></div><small>{profile.status || 'Profile returned by Deriv'}</small></div>
                    <p>Agent ID: {profile.id || '—'} · Deriv nickname: {profile.nickname || 'Not returned'}</p>
                    {profile.information && <p>{profile.information}</p>}
                    <p className='seven-funds__fineprint'>The Deriv transfer endpoint remains authoritative for current eligibility, available balance, supported currency and limits. A profile response alone does not guarantee a transfer will be approved.</p>
                </section>
                <section className='seven-funds__actions'>
                    <article className='seven-funds__action-card seven-funds__action-card--deposit'>
                        <span className='seven-funds__card-label'>AGENT-INITIATED DEPOSIT</span><h2>Send funds to a customer</h2>
                        <p>Enter the customer’s Deriv nickname exactly as provided. This sends funds from the connected agent’s Deriv wallet to the customer’s Deriv wallet. SEVEN 7 never receives or holds the money.</p>
                        <label>Customer Deriv nickname<input value={nickname} onChange={event => { setNickname(event.target.value); setDryRunPassed(false); }} placeholder='Customer nickname' autoComplete='off' /></label>
                        <label>Amount<input inputMode='decimal' value={amount} onChange={event => { setAmount(event.target.value); setDryRunPassed(false); }} placeholder='Enter amount' /></label>
                        <label>Currency<select value={currency} onChange={event => { setCurrency(event.target.value); setDryRunPassed(false); }}><option value='USD'>USD</option><option value='KES'>KES</option><option value='EUR'>EUR</option><option value='GBP'>GBP</option></select></label>
                        <button disabled={busy || !validTransfer} onClick={() => void runTransfer(true)}>{busy ? 'Checking with Deriv…' : 'Validate transfer (no money moves)'}</button>
                        {dryRunPassed && <button disabled={busy} onClick={() => void runTransfer(false)}>{busy ? 'Submitting to Deriv…' : 'Send real transfer'}</button>}
                        <p className='seven-funds__fineprint'>A successful dry run only validates the request; it does not reserve funds. The live transfer is a separate action and requires your confirmation. Check recipient, amount, currency, commission and available balance before sending.</p>
                    </article>
                    <article className='seven-funds__action-card seven-funds__action-card--withdraw'>
                        <span className='seven-funds__card-label'>CUSTOMER SETTLEMENT</span><h2>M-Pesa settlement stays separate</h2>
                        <p>SEVEN 7 does not collect M-Pesa payments, operate a wallet, or settle cash on the agent’s behalf. Agree the exchange rate, fees, payment reference and settlement timing directly with the customer.</p>
                        <p>Only mark an external M-Pesa payment as settled after checking your own payment provider. The Deriv transfer status shown by SEVEN 7 is not proof of an M-Pesa payment.</p>
                    </article>
                </section>
                {requestId && <section className='seven-funds__transactions' aria-live='polite'><div className='seven-funds__section-title'><div><span>TRANSFER TRACKING</span><h2>Deriv transfer status</h2></div><small>{transferStatus}</small></div><p>Request ID: {requestId}</p><button type='button' disabled={checking} onClick={() => void refreshStatus()}>{checking ? 'Checking Deriv…' : 'Refresh transfer status'}</button></section>}
            </>}
            <footer className='seven-funds__footer'><img src='/seven7-logo.svg' alt='SEVEN 7' /><p>SEVEN 7 is a connection and transaction-tracking interface only. Deriv authorizes and processes transfers. M-Pesa settlement is separate and handled directly by the agent.</p><Link to='/funds'>Open customer Cashier ↗</Link></footer>
        </main>
    );
};

export default PaymentAgentPortal;
