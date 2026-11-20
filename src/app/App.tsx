import { lazy, Suspense } from 'react';
import React from 'react';
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider } from 'react-router';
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
const AdvancedAnalysisLab = lazyWithChunkRecovery(() => import('../pages/platform/advanced-analysis-lab'));
const MarketRegimeIntelligence = lazyWithChunkRecovery(() => import('../pages/platform/market-regime-intelligence'));
const EntryScanner = lazyWithChunkRecovery(() => import('../pages/platform/entry-scanner'));
const FlashBot = lazyWithChunkRecovery(() => import('../flash-bot/FlashBot'));
const PrimeBot = lazyWithChunkRecovery(() => import('../pages/platform/prime-bot'));
const StrategyTerminal = lazyWithChunkRecovery(() => import('../pages/platform/strategy-terminal'));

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
            <Route path='tools' element={<AdvancedAnalysisLab />} />
            <Route path='tools/market-regime' element={<MarketRegimeIntelligence />} />
            <Route path='tools/entry-scanner' element={<EntryScanner />} />
            <Route path='bots' element={<BotHub />} />
            <Route path='bots/over2' element={<FlashBot />} />
            <Route path='bots/:strategyId' element={<StrategyTerminal />} />
            <Route path='smart-trader' element={<PrimeBot />} />
            <Route path='prime-bot' element={<Navigate to='/smart-trader' replace />} />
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
                    const primeReturnTo = sessionStorage.getItem('seven7_prime_return_to');
                    sessionStorage.removeItem('seven7_strategy_return_to');
                    sessionStorage.removeItem('seven7_prime_return_to');
                    if (!strategyReturnTo && !primeReturnTo) {
                        const { api_base } = await import('@/external/bot-skeleton');
                        await api_base.init(true);
                    }
                    window.history.replaceState({}, '', strategyReturnTo || primeReturnTo || '/bot');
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
