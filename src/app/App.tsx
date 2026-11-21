import { lazy, Suspense } from 'react';
import React from 'react';
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider } from 'react-router';
import { cleanupUrl, handleOAuthCallback, SMART_TRADER_APP_ID, getSmartTraderRedirectUri } from '@/external/deriv-core';
import ChunkLoader from '@/components/loader/chunk-loader';
import LocalStorageSyncWrapper from '@/components/localStorage-sync-wrapper';
import RoutePromptDialog from '@/components/route-prompt-dialog';
import { useAccountSwitching } from '@/hooks/useAccountSwitching';
import { useLanguageFromURL } from '@/hooks/useLanguageFromURL';
import { StoreProvider } from '@/hooks/useStore';
import { isPreviewMode, PREVIEW_BASE_PATH } from '@/utils/is-preview-mode';
import { localize, TranslationProvider } from '@deriv-com/translations';
import CoreStoreProvider from './CoreStoreProvider';
import i18nInstance from './i18n';
import './app-root.scss';

// Recover once from stale hashed chunks after a deployment. The per-chunk
// session key prevents infinite reloads if the asset is genuinely unavailable.
const lazyWithChunkRecovery = <T extends React.ComponentType<any>>(loader: () => Promise<{ default: T }>) =>
    lazy(async () => {
        try {
            return await loader();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const retryKey = 'seven7-chunk-retry:' + window.location.pathname + ':' + message;
            let alreadyRetried = false;
            try {
                alreadyRetried = sessionStorage.getItem(retryKey) === '1';
                if (!alreadyRetried) sessionStorage.setItem(retryKey, '1');
            } catch {
                alreadyRetried = true;
            }
            if (!alreadyRetried) window.location.reload();
            throw error;
        }
    });

const Layout = lazyWithChunkRecovery(() => import('../components/layout'));
const AppRoot = lazyWithChunkRecovery(() => import('./app-root'));
const Platform = lazyWithChunkRecovery(() => import('../pages/platform'));
const FundsDashboard = lazyWithChunkRecovery(() => import('../pages/platform/funds-dashboard'));
const BotHub = lazyWithChunkRecovery(() => import('../pages/platform/bot-hub'));
const SmartTrader = lazyWithChunkRecovery(() => import('../pages/platform/smart-trader'));
const Seven7Member = lazyWithChunkRecovery(() => import('../pages/platform/seven7-member'));
const Seven7Admin = lazyWithChunkRecovery(() => import('../pages/platform/seven7-admin'));

const SmartTraderGate = () => {
    const [access, setAccess] = React.useState<'checking' | 'allowed' | 'denied'>('checking');
    React.useEffect(() => {
        let active = true;
        fetch('/api/seven7/me', { credentials: 'same-origin', cache: 'no-store' })
            .then(response => response.ok ? response.json() : null)
            .then(data => {
                if (!active) return;
                const member = data?.member;
                setAccess(member && (member.role === 'admin' || member.membership_status === 'active') ? 'allowed' : 'denied');
            })
            .catch(() => { if (active) setAccess('denied'); });
        return () => { active = false; };
    }, []);
    if (access === 'checking') return <ChunkLoader message='Checking your SEVEN 7 membership access' />;
    if (access === 'denied') return <Navigate to='/member' replace />;
    return <SmartTrader />;
};

const LanguageHandler = ({ children }: { children: React.ReactNode }) => {
    useLanguageFromURL();
    return <>{children}</>;
};

const routerBasename = isPreviewMode() ? PREVIEW_BASE_PATH : undefined;
const DERIV_APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';

const router = createBrowserRouter(
    createRoutesFromElements(
        <Route
            path='/'
            element={
                <Suspense fallback={<ChunkLoader message={localize('Please wait as we connect you to SEVEN 7 platform')} />}>
                    <TranslationProvider defaultLang='EN' i18nInstance={i18nInstance}>
                        <LanguageHandler>
                            <StoreProvider>
                                <LocalStorageSyncWrapper>
                                    <RoutePromptDialog />
                                    <CoreStoreProvider>
                                        <Layout />
                                    </CoreStoreProvider>
                                </LocalStorageSyncWrapper>
                            </StoreProvider>
                        </LanguageHandler>
                    </TranslationProvider>
                </Suspense>
            }
        >
            <Route index element={<Platform />} />
            <Route path='member' element={<Seven7Member />} />
            <Route path='admin' element={<Seven7Admin />} />
            <Route path='funds' element={<FundsDashboard />} />
            <Route path='tools' element={<Navigate to='/bots' replace />} />
            <Route path='tools/*' element={<Navigate to='/bots' replace />} />
            <Route path='bots' element={<BotHub />} />
            <Route path='deriv' element={<AppRoot />} />
            <Route path='bots/over2' element={<Navigate to='/bots' replace />} />
            <Route path='bots/:strategyId' element={<Navigate to='/bots' replace />} />
            <Route path='smart-trader' element={<SmartTraderGate />} />
            <Route path='en/logged_inws.html' element={<Platform />} />
            <Route path='prime-bot' element={<Navigate to='/bots' replace />} />
            <Route path='bot' element={<AppRoot />} />
            <Route path='preview' element={<AppRoot />} />
        </Route>
    ),
    { basename: routerBasename }
);

function App() {
    useAccountSwitching();

    React.useEffect(() => {
        const urlParams = new URLSearchParams(window.location.search);
        if (!urlParams.has('code') && !urlParams.has('error')) return;

        const handleCallback = async () => {
            const paymentAuthorizationPending = sessionStorage.getItem('seven7_payment_auth_pending') === '1';
            const smartTraderAuthorizationPending = sessionStorage.getItem('tw_smarttrader_oauth_pending') === '1';
            const preservedBotAuth = paymentAuthorizationPending
                ? ['auth_info', 'deriv_accounts', 'active_loginid', 'account_type'].map(key => [key, localStorage.getItem(key)] as const)
                : null;
            try {
                const authInfo = await handleOAuthCallback(window.location.href, smartTraderAuthorizationPending ? {
                    clientId: SMART_TRADER_APP_ID,
                    redirectUri: getSmartTraderRedirectUri(),
                    scopes: 'trade',
                    tokenExchangeUrl: '/api/deriv/oauth/token',
                    storageKey: 'smart-trader',
                } : {
                    clientId: DERIV_APP_ID,
                    redirectUri: window.location.origin,
                    scopes: 'trade',
                });

                if (paymentAuthorizationPending) {
                    sessionStorage.removeItem('seven7_payment_auth_pending');
                    if (!authInfo.scope?.split(/[ ,]+/).includes('payment')) {
                        sessionStorage.setItem('seven7_payment_auth_error', 'Deriv did not grant the payment permission. Ask the Deriv application owner to enable the payment OAuth scope, then reconnect.');
                        window.dispatchEvent(new Event('seven7-payment-auth-failed'));
                    } else {
                        sessionStorage.setItem('seven7_payment_access_token', authInfo.access_token);
                        sessionStorage.removeItem('seven7_payment_auth_error');
                        window.dispatchEvent(new Event('seven7-payment-authorized'));
                    }
                    const returnTo = sessionStorage.getItem('seven7_payment_return_to') || '/#payment-agents';
                    sessionStorage.removeItem('seven7_payment_return_to');
                    window.history.replaceState({}, '', returnTo);
                    window.dispatchEvent(new PopStateEvent('popstate'));
                    return;
                }

                const { DerivWSAccountsService } = await import('@/services/derivws-accounts.service');
                const accounts = await DerivWSAccountsService.fetchAccountsList(authInfo.access_token);

                if (accounts && accounts.length > 0) {
                    DerivWSAccountsService.storeAccounts(accounts);
                    const firstAccount = accounts.find(account => account.account_type === 'demo') || accounts[0];
                    // Link this Deriv account to the currently signed-in SEVEN 7 member when a member session exists.
                    // Failure is intentionally non-blocking and never affects Deriv authorization or trade execution.
                    fetch('/api/seven7/link-deriv', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', Authorization: `Bearer ${authInfo.access_token}` }, body: JSON.stringify({ account_id: firstAccount.account_id }) }).catch(() => undefined);
                    localStorage.setItem('active_loginid', firstAccount.account_id);
                    const isDemo = firstAccount.account_type === 'demo' || firstAccount.account_id.startsWith('VRT') || firstAccount.account_id.startsWith('VRTC');
                    localStorage.setItem('account_type', isDemo ? 'demo' : 'real');

                    if (smartTraderAuthorizationPending) {
                        sessionStorage.removeItem('tw_smarttrader_oauth_pending');
                        sessionStorage.removeItem('tw_smarttrader_auth_error');
                        const { api_base } = await import('@/external/bot-skeleton');
                        await api_base.init(true);
                        window.history.replaceState({}, '', '/smart-trader');
                        window.dispatchEvent(new PopStateEvent('popstate'));
                        window.dispatchEvent(new Event('tw-smarttrader-authorized'));
                        return;
                    }

                    const strategyReturnTo = sessionStorage.getItem('seven7_strategy_return_to');
                    const primeReturnTo = sessionStorage.getItem('seven7_prime_return_to');
                    sessionStorage.removeItem('seven7_strategy_return_to');
                    sessionStorage.removeItem('seven7_prime_return_to');
                    if (!strategyReturnTo && !primeReturnTo) {
                        const { api_base } = await import('@/external/bot-skeleton');
                        await api_base.init(true);
                    }
                    window.history.replaceState({}, '', strategyReturnTo || primeReturnTo || '/bots');
                    window.dispatchEvent(new PopStateEvent('popstate'));
                    window.dispatchEvent(new Event('seven7-deriv-authorized'));
                } else {
                    throw new Error('Deriv did not return any active trading accounts for this application.');
                }
            } catch (error) {
                if (smartTraderAuthorizationPending) {
                    sessionStorage.removeItem('tw_smarttrader_oauth_pending');
                    sessionStorage.setItem('tw_smarttrader_auth_error', error instanceof Error ? error.message : 'SmartTrader authorization failed.');
                    window.history.replaceState({}, '', '/smart-trader');
                    window.dispatchEvent(new PopStateEvent('popstate'));
                    window.dispatchEvent(new Event('tw-smarttrader-auth-failed'));
                }
                if (sessionStorage.getItem('seven7_payment_auth_pending') === '1') {
                    sessionStorage.removeItem('seven7_payment_auth_pending');
                    sessionStorage.setItem('seven7_payment_auth_error', error instanceof Error ? error.message : 'Deriv payment authorization failed.');
                    window.dispatchEvent(new Event('seven7-payment-auth-failed'));
                }
                console.error('OAuth callback error:', error);
            } finally {
                // Payment-only OAuth must never replace or clear the bot's existing trade session.
                preservedBotAuth?.forEach(([key, value]) => {
                    if (value === null) localStorage.removeItem(key);
                    else localStorage.setItem(key, value);
                });
                cleanupUrl(smartTraderAuthorizationPending ? getSmartTraderRedirectUri() : window.location.origin);
            }
        };

        handleCallback();
    }, []);

    return <RouterProvider router={router} />;
}

export default App;
