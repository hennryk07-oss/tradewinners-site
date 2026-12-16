// @ts-nocheck — vendored bot code with known upstream type gaps; see AGENTS.md
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { observer } from 'mobx-react-lite';
import { Outlet, useLocation } from 'react-router';
import { api_base } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { useDevice } from '@deriv-com/ui';
import { crypto_currencies_display_order, fiat_currencies_display_order } from '../shared';
import Footer from './footer';
import NetworkStatus from './footer/NetworkStatus';
import AppHeader from './header';
import Body from './main-body';
import './layout.scss';

const Layout = observer(() => {
    const { isDesktop } = useDevice();
    const store = useStore();
    const is_quick_strategy_active = store?.quick_strategy?.is_open;
    const isCallbackPage = window.location.pathname === '/callback';
    const { pathname } = useLocation();
    const [isRiskNoticeOpen, setIsRiskNoticeOpen] = useState(false);
    const botWorkspacePaths = ['/smart-trader', '/even-odd', '/diamond-even', '/bots/sniper-direct', '/spin-bot', '/only-up-only-down-robot', '/robot-bot', '/speed-bot', '/sniper-digit-match', '/trading', '/sarah-ai'];
    const isBotWorkspace = botWorkspacePaths.includes(pathname);

    const checkClientAccount = JSON.parse(localStorage.getItem('clientAccounts') ?? '{}');
    const getQueryParams = new URLSearchParams(window.location.search);
    const currency = getQueryParams.get('account') ?? '';
    const accountsList = JSON.parse(localStorage.getItem('accountsList') ?? '{}');
    const isClientAccountsPopulated = Object.keys(accountsList).length > 0;
    const ifClientAccountHasCurrency =
        Object.values(checkClientAccount).some((account: any) => account.currency === currency) ||
        currency === 'demo' ||
        currency === '';
    const [clientHasCurrency, setClientHasCurrency] = useState(ifClientAccountHasCurrency);
    const [isAuthenticating, setIsAuthenticating] = useState(true); // Start with true to prevent flashing

    // Expose setClientHasCurrency to window for global access
    useEffect(() => {
        (window as any).setClientHasCurrency = setClientHasCurrency;

        return () => {
            delete (window as any).setClientHasCurrency;
        };
    }, []);

    const validCurrencies = [...fiat_currencies_display_order, ...crypto_currencies_display_order];
    const query_currency = (getQueryParams.get('account') ?? '')?.toUpperCase();
    const isCurrencyValid = validCurrencies.includes(query_currency);
    const api_accounts: any[][] = [];
    let subscription: { unsubscribe: () => void };

    const validateApiAccounts = ({ data }: any) => {
        //TO do work on this with account switcher
        if (data.msg_type === 'authorize') {
            const account_list = data?.authorize?.account_list || [];
            const account_list_filter = account_list.filter((acc: any) => acc.is_disabled === 0);
            api_accounts.push(account_list_filter || []);
            const allCurrencies = new Set(Object.values(checkClientAccount).map((acc: any) => acc.currency));

            // Skip disabled accounts when checking for missing currency
            const accounts = api_accounts.flat();
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            let detected_currency = '';
            const hasMissingCurrency = accounts.some(data => {
                if (!allCurrencies.has(data.currency)) {
                    sessionStorage.setItem('query_param_currency', data.currency);
                    return true;
                }
                detected_currency = data.currency;
                return false;
            });

            let hasMissingToken = false;
            let missingTokenCurrency = '';

            for (const acc of account_list_filter) {
                if (acc.loginid && !accountsList[acc.loginid]) {
                    hasMissingToken = true;
                    missingTokenCurrency = acc.currency || '';
                    // Store the missing token's currency in session storage
                    if (missingTokenCurrency) {
                        sessionStorage.setItem('query_param_currency', missingTokenCurrency);
                    }
                    break;
                }
            }

            if (hasMissingCurrency || hasMissingToken) {
                setClientHasCurrency(false);
            } else {
                const account_list_ =
                    account_list_filter?.find((acc: { currency: string }) => acc.currency === currency) ||
                    account_list_filter?.[0];

                let session_storage_currency =
                    sessionStorage.getItem('query_param_currency') || account_list_?.currency || 'USD';

                session_storage_currency = `account=${session_storage_currency}`;
                setClientHasCurrency(true);
                if (!new URLSearchParams(window.location.search).has('account')) {
                    window.history.pushState({}, '', `${window.location.pathname}?${session_storage_currency}`);
                }

                setClientHasCurrency(true);
            }

            if (subscription) {
                subscription?.unsubscribe();
            }
        }
    };

    useEffect(() => {
        if (isCurrencyValid && api_base.api) {
            // Subscribe to the onMessage event
            const is_valid_currency = currency && validCurrencies.includes(currency.toUpperCase());
            if (!is_valid_currency) return;
            subscription = api_base.api.onMessage().subscribe(validateApiAccounts);
        }
    }, []);

    useEffect(() => {
        // Always set the currency in session storage, even if the user is not logged in
        // This ensures the currency is available on the callback page
        setIsAuthenticating(true);
        if (currency) {
            sessionStorage.setItem('query_param_currency', currency);
        }

        // Authentication is now handled by the OAuth flow
        setIsAuthenticating(false);
    }, [isClientAccountsPopulated, isCallbackPage, clientHasCurrency, currency]);

    // Add a state to track if initial authentication check is complete
    const [isInitialAuthCheckComplete, setIsInitialAuthCheckComplete] = useState(false);

    // Effect to mark initial auth check as complete after a short delay
    useEffect(() => {
        if (!isAuthenticating && !isInitialAuthCheckComplete) {
            // Wait a bit to ensure all state updates have propagated
            const timer = setTimeout(() => {
                setIsInitialAuthCheckComplete(true);
            }, 500); // Give it enough time to stabilize

            return () => clearTimeout(timer);
        }
    }, [isAuthenticating, isInitialAuthCheckComplete]);

    return (
        <div
            className={clsx('layout', {
                responsive: isDesktop,
                'quick-strategy-active': is_quick_strategy_active && !isDesktop,
            })}
        >
            {!isCallbackPage && <AppHeader isAuthenticating={isAuthenticating || !isInitialAuthCheckComplete} />}
            {!isCallbackPage && <div className='seven7-mobile-network-status'><NetworkStatus /></div>}
            {!isCallbackPage && isBotWorkspace && (
                <>
                    <button
                        type='button'
                        className='seven7-risk-notice-trigger'
                        aria-label='Read important trading risk notice'
                        aria-haspopup='dialog'
                        aria-expanded={isRiskNoticeOpen}
                        onClick={() => setIsRiskNoticeOpen(true)}
                    >
                        <span aria-hidden='true'>⚠️</span>
                        <span className='seven7-risk-notice-trigger__label'>READ</span>
                    </button>
                    {isRiskNoticeOpen && (
                        <div className='seven7-risk-notice-backdrop' onMouseDown={event => { if (event.target === event.currentTarget) setIsRiskNoticeOpen(false); }}>
                            <section className='seven7-risk-notice-dialog' role='dialog' aria-modal='true' aria-labelledby='seven7-risk-notice-title'>
                                <button type='button' className='seven7-risk-notice-close' aria-label='Close trading risk notice' onClick={() => setIsRiskNoticeOpen(false)}>×</button>
                                <div className='seven7-risk-notice-icon' aria-hidden='true'>⚠️</div>
                                <h2 id='seven7-risk-notice-title'>Important Trading Risk Notice</h2>
                                <p>SEVEN 7 provides trading tools and automation for use with your authorized Deriv account. Trading digital options and volatility products involves substantial risk and you can lose your entire stake.</p>
                                <ul>
                                    <li>No bot, signal, AI system or strategy can guarantee a win rate or profit.</li>
                                    <li>Past patterns and historical results do not predict the next market outcome.</li>
                                    <li>Test carefully on a Demo account before considering real-money trading.</li>
                                    <li>Only risk money you can afford to lose, and set limits before starting.</li>
                                    <li>Check your selected market, contract, stake and account type before enabling trading.</li>
                                </ul>
                                <p className='seven7-risk-notice-footnote'>You remain responsible for your trading decisions and account settings.</p>
                                <button type='button' className='seven7-risk-notice-acknowledge' onClick={() => setIsRiskNoticeOpen(false)}>I UNDERSTAND</button>
                            </section>
                        </div>
                    )}
                </>
            )}
            <Body>
                <Outlet />
            </Body>
            {!isCallbackPage && isDesktop && <Footer />}
        </div>
    );
});

export default Layout;
