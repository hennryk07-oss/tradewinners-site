import { useCallback, useEffect, useState } from 'react';
import { initiateLogin } from '@/external/deriv-core';
import './payment-agent-directory.scss';

type Agent = {
    id: number | string;
    name?: string;
    nickname?: string;
    information?: string;
    phone_numbers?: string[];
    supported_payment_methods?: unknown[];
    payment_methods?: unknown[];
    deposit_commission?: number | null;
    withdrawal_commission?: number | null;
    withdrawal_minimum?: string | null;
    withdrawal_maximum?: string | null;
};

const PAYMENT_TOKEN_KEY = 'seven7_payment_access_token';
const PAYMENT_PENDING_KEY = 'seven7_payment_auth_pending';

const readAgents = (payload: any): Agent[] => {
    const data = payload?.data ?? payload;
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.agents)) return data.agents;
    if (Array.isArray(data?.payment_agents)) return data.payment_agents;
    return [];
};

const getPaymentMethods = (agent: Agent) => JSON.stringify(agent.payment_methods ?? agent.supported_payment_methods ?? []).toLowerCase();
const isMpesaCandidate = (agent: Agent) => {
    const methods = getPaymentMethods(agent);
    return methods.includes('m-pesa') || methods.includes('mpesa') || methods.includes('mobile_money');
};
const hasExplicitMpesa = (agent: Agent) => {
    const methods = getPaymentMethods(agent);
    return methods.includes('m-pesa') || methods.includes('mpesa');
};

const PaymentAgentDirectory = () => {
    const [currency, setCurrency] = useState('USD');
    const [agents, setAgents] = useState<Agent[]>([]);
    const [connected, setConnected] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [loaded, setLoaded] = useState(false);

    const connect = useCallback(async () => {
        const clientId = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
        if (!clientId) {
            setError('Deriv application ID is not configured for this website.');
            return;
        }
        sessionStorage.setItem(PAYMENT_PENDING_KEY, '1');
        try {
            await initiateLogin({
                clientId,
                redirectUri: window.location.origin,
                scopes: 'payment',
            });
        } catch {
            sessionStorage.removeItem(PAYMENT_PENDING_KEY);
            setError('Could not start Deriv payment authorization. Please try again.');
        }
    }, []);

    const loadAgents = useCallback(async (selectedCurrency = currency) => {
        const token = sessionStorage.getItem(PAYMENT_TOKEN_KEY);
        if (!token) {
            setConnected(false);
            setError('Connect Deriv payment access first. This is a separate permission from bot trading access.');
            return;
        }
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`/api/payment-agents?currency=${encodeURIComponent(selectedCurrency)}&country=ke&page=1&per_page=50`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const payload = await response.json();
            if (response.status === 403) {
                throw new Error('Deriv did not grant payment access. The Deriv application must have the payment OAuth scope enabled.');
            }
            if (!response.ok) throw new Error(payload?.error || payload?.errors?.[0]?.detail?.message || 'Could not load Deriv payment agents.');
            setAgents(readAgents(payload).filter(isMpesaCandidate));
            setConnected(true);
            setLoaded(true);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Unable to load payment agents.');
            setAgents([]);
        } finally {
            setLoading(false);
        }
    }, [currency]);

    useEffect(() => {
        const token = sessionStorage.getItem(PAYMENT_TOKEN_KEY);
        const storedError = sessionStorage.getItem('seven7_payment_auth_error');
        if (storedError) setError(storedError);
        if (token) {
            setConnected(true);
            void loadAgents(currency);
        }
        const handleAuthorization = () => {
            setConnected(true);
            setError('');
            void loadAgents(currency);
        };
        const handleAuthorizationFailure = () => {
            setConnected(false);
            setError(sessionStorage.getItem('seven7_payment_auth_error') || 'Deriv payment authorization failed.');
        };
        window.addEventListener('seven7-payment-authorized', handleAuthorization);
        window.addEventListener('seven7-payment-auth-failed', handleAuthorizationFailure);
        return () => {
            window.removeEventListener('seven7-payment-authorized', handleAuthorization);
            window.removeEventListener('seven7-payment-auth-failed', handleAuthorizationFailure);
        };
    }, [currency, loadAgents]);

    const changeCurrency = (next: string) => {
        setCurrency(next);
        setLoaded(false);
        setAgents([]);

    };

    return (
        <section className='seven-pa' id='payment-agents'>
            <div className='seven-pa__heading'>
                <div>
                    <div className='seven-platform__eyebrow'>DERIV PAYMENT AGENTS</div>
                    <h2>M-Pesa agent directory.</h2>
                    <p>Find active Deriv-listed agents serving Kenya. Deriv categorises some agents as mobile-money providers but does not always name M-Pesa specifically; confirm M-Pesa with the agent before paying.</p>
                </div>
                <span className='seven-pa__status'>{connected ? 'DERIV CONNECTED' : 'AUTHORIZATION REQUIRED'}</span>
            </div>
            <div className='seven-pa__toolbar'>
                <label>
                    Wallet currency
                    <select value={currency} onChange={event => changeCurrency(event.target.value)}>
                        <option value='USD'>USD</option>
                        <option value='KES'>KES</option>
                        <option value='EUR'>EUR</option>
                        <option value='GBP'>GBP</option>
                    </select>
                </label>
                <div className='seven-pa__actions'>
                    <button type='button' className='seven-pa__connect' onClick={connect}>Connect Deriv payments</button>
                    <button type='button' className='seven-pa__refresh' disabled={loading || !connected} onClick={() => void loadAgents()}> {loading ? 'Loading…' : 'Refresh agents'} </button>
                </div>
            </div>
            {error && <div className='seven-pa__message seven-pa__message--error' role='alert'>{error}</div>}
            {loading && <div className='seven-pa__message'>Loading current agent listings from Deriv…</div>}
            {!loading && loaded && agents.length === 0 && (
                <div className='seven-pa__message'>Deriv returned no Kenya agents listing mobile money for {currency}. Try another wallet currency or refresh later.</div>
            )}
            {!connected && !error && <div className='seven-pa__message'>Connect your Deriv account using the payment permission to view verified agents. Your existing bot trading login remains separate.</div>}
            <div className='seven-pa__grid'>
                {agents.map(agent => (
                    <article className='seven-pa__agent' key={agent.id}>
                        <div className='seven-pa__agent-top'>
                            <span className='seven-pa__mpesa'>{hasExplicitMpesa(agent) ? 'M-PESA LISTED' : 'MOBILE MONEY · VERIFY M-PESA'}</span>
                            <span className='seven-pa__agent-id'>AGENT #{agent.id}</span>
                        </div>
                        <h3>{agent.name || agent.nickname || 'Deriv Payment Agent'}</h3>
                        {agent.nickname && <p className='seven-pa__nickname'>Deriv nickname: <b>{agent.nickname}</b></p>}
                        <p>{agent.information || 'Deriv-listed payment agent.'}</p>
                        {agent.phone_numbers?.length ? <p className='seven-pa__phone'>Contact: {agent.phone_numbers.join(' · ')}</p> : null}
                        <p className='seven-pa__terms'>Deposit fee: {agent.deposit_commission == null ? 'Ask agent' : `${agent.deposit_commission}%`} · Withdrawal fee: {agent.withdrawal_commission == null ? 'Ask agent' : `${agent.withdrawal_commission}%`}</p>
                        <p className='seven-pa__terms'>Withdrawal limits: {agent.withdrawal_minimum || 'Not listed'} – {agent.withdrawal_maximum || 'Not listed'} {currency}</p>
                        <div className='seven-pa__agent-foot'>Confirm the exchange rate, fees, limits and settlement time with the agent before proceeding.</div>
                    </article>
                ))}
            </div>
            <p className='seven-pa__disclaimer'>SEVEN 7 does not hold customer funds or guarantee an agent’s settlement. Deriv controls eligibility and transaction approval. M-Pesa settlement is arranged directly with the selected approved agent. A mobile-money label alone does not prove M-Pesa support.</p>
        </section>
    );
};

export default PaymentAgentDirectory;
