import { lazy, Suspense } from 'react';
import React from 'react';
import { createBrowserRouter, createRoutesFromElements, Route, RouterProvider } from 'react-router';
import { cleanupUrl, handleOAuthCallback } from '@/external/deriv-core';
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

const Layout = lazy(() => import('../components/layout'));
const AppRoot = lazy(() => import('./app-root'));
const Platform = lazy(() => import('../pages/platform'));
const FundsDashboard = lazy(() => import('../pages/platform/funds-dashboard'));
const BotHub = lazy(() => import('../pages/platform/bot-hub'));
const StrategyTerminal = lazy(() => import('../pages/platform/strategy-terminal'));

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
                <Suspense fallback={<ChunkLoader message={localize('Please wait while we connect to the server...')} />}>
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
            <Route path='funds' element={<FundsDashboard />} />
            <Route path='bots' element={<BotHub />} />
            <Route path='bots/:strategyId' element={<StrategyTerminal />} />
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
        if (!urlParams.has('code')) return;

        const handleCallback = async () => {
            const paymentAuthorizationPending = sessionStorage.getItem('seven7_payment_auth_pending') === '1';
            const preservedBotAuth = paymentAuthorizationPending
                ? ['auth_info', 'deriv_accounts', 'active_loginid', 'account_type'].map(key => [key, localStorage.getItem(key)] as const)
                : null;
            try {
                const authInfo = await handleOAuthCallback(window.location.href, {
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
                    localStorage.setItem('active_loginid', firstAccount.account_id);
                    const isDemo = firstAccount.account_type === 'demo' || firstAccount.account_id.startsWith('VRT') || firstAccount.account_id.startsWith('VRTC');
                    localStorage.setItem('account_type', isDemo ? 'demo' : 'real');

                    const strategyReturnTo = sessionStorage.getItem('seven7_strategy_return_to');
                    sessionStorage.removeItem('seven7_strategy_return_to');
                    if (!strategyReturnTo) {
                        const { api_base } = await import('@/external/bot-skeleton');
                        await api_base.init(true);
                    }
                    window.history.replaceState({}, '', strategyReturnTo || '/bot');
                    window.dispatchEvent(new PopStateEvent('popstate'));
                    window.dispatchEvent(new Event('seven7-deriv-authorized'));
                } else {
                    console.error('No accounts returned after authentication');
                }
            } catch (error) {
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
                cleanupUrl(window.location.origin);
            }
        };

        handleCallback();
    }, []);

    return <RouterProvider router={router} />;
}

export default App;
