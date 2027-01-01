import { lazy, Suspense } from 'react';
import React from 'react';
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider, useSearchParams } from 'react-router';
import { cleanupUrl, handleOAuthCallback, SMART_TRADER_APP_ID, getSmartTraderRedirectUri } from '@/external/deriv-core';
import ChunkLoader from '@/components/loader/chunk-loader';
import BotDashboardLoader from '@/components/loader/bot-dashboard-loader';
import NetworkConnectionGuard from '@/components/network-connection-guard';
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
import './bot-dashboard-unified.scss';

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
const AgentPortal = lazyWithChunkRecovery(() => import('../pages/platform/payment-agent-portal'));
const BotHub = lazyWithChunkRecovery(() => import('../pages/platform/bot-hub'));
const SmartTrader = lazyWithChunkRecovery(() => import('../pages/platform/smart-trader'));
const SmartTraderAdmin = lazyWithChunkRecovery(() => import('../pages/platform/smart-trader-admin'));
const EvenOddDashboard = lazyWithChunkRecovery(() => import('../pages/platform/even-odd-dashboard'));
const DiamondEvenDashboard = lazyWithChunkRecovery(() => import('../pages/platform/diamond-even-dashboard'));
const StrategyTerminal = lazyWithChunkRecovery(() => import('../pages/platform/strategy-terminal'));
const OnlyUpOnlyDownRobot = lazyWithChunkRecovery(() => import('../pages/platform/only-up-only-down-robot'));
const RobotBotDashboard = lazyWithChunkRecovery(() => import('../pages/platform/robot-bot-dashboard'));

const DigitMatch = lazyWithChunkRecovery(() => import('../pages/platform/digit-match-dashboard'));
const ExpertTradingTerminal = lazyWithChunkRecovery(() => import('../pages/platform/expert-trading-terminal'));
const SarahAIDashboard = lazyWithChunkRecovery(() => import('../pages/platform/sarah-ai-dashboard'));
const Seven7Member = lazyWithChunkRecovery(() => import('../pages/platform/seven7-member'));
const Seven7Admin = lazyWithChunkRecovery(() => import('../pages/platform/seven7-admin'));

// Keep Smart Trader on its existing workspace, but route the Hybrid AI card
// to the dedicated parity terminal instead of the legacy SmartTrader contract UI.
const BotDashboardFrame = ({ children }: { children: React.ReactNode }) => (
    <BotDashboardLoader>{children}</BotDashboardLoader>
);

// Lite Bot reuses the original Smart Trader workspace with its own fixed Over 2 strategy.
const SmartTraderRoute = () => {
    const [searchParams] = useSearchParams();
    return searchParams.get('bot') === 'hybrid' ? <StrategyTerminal /> : <SmartTrader />;
};

const LanguageHandler = ({ children }: { children: React.ReactNode }) => {
    useLanguageFromURL();
    return <>{children}</>;
};

const routerBasename = isPreviewMode() ? PREVIEW_BASE_PATH : undefined;
const DERIV_APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';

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
            <Route path='agent-portal' element={<AgentPortal />} />
            <Route path='tools' element={<Navigate to='/bots' replace />} />
            <Route path='tools/*' element={<Navigate to='/bots' replace />} />
            <Route path='bots' element={<BotHub />} />
            <Route path='deriv' element={<AppRoot />} />
            <Route path='xml-bot' element={<Navigate to='/lite-bot' replace />} />
            <Route path='bots/over2' element={<Navigate to='/bots' replace />} />
            <Route path='bots/sniper-direct' element={<BotDashboardFrame><StrategyTerminal /></BotDashboardFrame>} />
            <Route path='deriv-pattern-trader' element={<BotDashboardFrame><StrategyTerminal /></BotDashboardFrame>} />
            <Route path='quantum-ai' element={<Navigate to='/deriv-pattern-trader' replace />} />
            <Route path='diffx-bot' element={<Navigate to='/' replace />} />
            <Route path='apex-bot' element={<Navigate to='/' replace />} />
            <Route path='lite-bot' element={<BotDashboardFrame><SmartTrader /></BotDashboardFrame>} />
            <Route path='bots/:strategyId' element={<Navigate to='/bots' replace />} />
            <Route path='smart-trader' element={<BotDashboardFrame><SmartTraderRoute /></BotDashboardFrame>} />
            <Route path='smart-trader-admin' element={<SmartTraderAdmin />} />
            <Route path='even-odd' element={<BotDashboardFrame><EvenOddDashboard /></BotDashboardFrame>} />
            <Route path='diamond-even' element={<BotDashboardFrame><DiamondEvenDashboard /></BotDashboardFrame>} />
            <Route path='speed-bot' element={<BotDashboardFrame><SmartTrader /></BotDashboardFrame>} />
            <Route path='spin-bot' element={<Navigate to='/' replace />} />
            <Route path='only-up-only-down-robot' element={<BotDashboardFrame><OnlyUpOnlyDownRobot /></BotDashboardFrame>} />
            <Route path='robot-bot' element={<BotDashboardFrame><RobotBotDashboard /></BotDashboardFrame>} />
            <Route path='airplane-bot' element={<Navigate to='/' replace />} />
            <Route path='digit-match' element={<BotDashboardFrame><DigitMatch /></BotDashboardFrame>} />
            <Route path='sniper-digit-match' element={<Navigate to='/digit-match' replace />} />
            <Route path='classic-bot' element={<Navigate to='/lite-bot' replace />} />
            <Route path='trading' element={<BotDashboardFrame><ExpertTradingTerminal /></BotDashboardFrame>} />
            <Route path='sarah-ai' element={<BotDashboardFrame><SarahAIDashboard /></BotDashboardFrame>} />
            <Route path='candlestick-ai' element={<Navigate to='/' replace />} />
            <Route path='money-loader' element={<Navigate to='/' replace />} />
            <Route path='raise-fall' element={<Navigate to='/trading' replace />} />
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
            let postOAuthReturnTo: string | null = null;
            const agentPaymentAuthorizationPending = sessionStorage.getItem('seven7_agent_payment_auth_pending') === '1';
            const paymentAuthorizationPending = sessionStorage.getItem('seven7_payment_auth_pending') === '1' || localStorage.getItem('seven7_payment_auth_pending') === '1';
            const smartTraderAuthorizationPending = sessionStorage.getItem('tw_smarttrader_oauth_pending') === '1';
            const smartTraderReturnTo = sessionStorage.getItem('tw_smarttrader_return_to');
            const strategyReturnTo = sessionStorage.getItem('seven7_strategy_return_to');
            const allowedBotRoutes = new Set([
                '/smart-trader', '/even-odd', '/diamond-even', '/bots/sniper-direct',
                '/speed-bot', '/spin-bot', '/only-up-only-down-robot', '/robot-bot',
                '/sniper-digit-match', '/digit-match', '/trading', '/raise-fall', '/funds',
                '/quantum-ai', '/deriv-pattern-trader', '/xml-bot', '/lite-bot', '/classic-bot',
            ]);
            const requestedBotReturnTo = smartTraderAuthorizationPending
                ? (smartTraderReturnTo && allowedBotRoutes.has(smartTraderReturnTo) ? smartTraderReturnTo : '/smart-trader')
                : strategyReturnTo && allowedBotRoutes.has(strategyReturnTo) ? strategyReturnTo : null;
            const readStoredMode = (key: string, property?: string): 'demo' | 'real' | null => {
                try {
                    const raw = localStorage.getItem(key);
                    if (!raw) return null;
                    const value = property ? JSON.parse(raw)?.[property] : (() => {
                        try { return JSON.parse(raw); } catch { return raw; }
                    })();
                    return value === 'demo' || value === 'real' ? value : null;
                } catch { return null; }
            };
            const routeAccountMode = requestedBotReturnTo === '/even-odd'
                ? readStoredMode('seven7_even_odd_account_mode')
                : requestedBotReturnTo === '/diamond-even'
                    ? readStoredMode('seven7_diamond_even_account_mode')
                    : requestedBotReturnTo === '/spin-bot'
                        ? readStoredMode('seven7_spin_bot_settings', 'accountMode')
                        : requestedBotReturnTo === '/only-up-only-down-robot'
                            ? readStoredMode('seven7_over3_settings', 'accountMode')
                            : null;
            const preferredAccountType = routeAccountMode
                || (localStorage.getItem('account_type') === 'real' ? 'real' : 'demo');
            try {
                const authInfo = await handleOAuthCallback(window.location.href, agentPaymentAuthorizationPending ? {
                    clientId: DERIV_APP_ID,
                    redirectUri: window.location.origin,
                    scopes: 'payment',
                    storageKey: 'payment',
                } : paymentAuthorizationPending ? {
                    clientId: DERIV_APP_ID,
                    redirectUri: window.location.origin,
                    scopes: 'payment',
                    storageKey: 'payment',
                } : smartTraderAuthorizationPending ? {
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

                if (agentPaymentAuthorizationPending) {
                    sessionStorage.removeItem('seven7_agent_payment_auth_pending');
                    if (!authInfo.scope?.split(/[ ,]+/).includes('payment')) {
                        sessionStorage.removeItem('seven7_agent_payment_access_token');
                        sessionStorage.removeItem('seven7_agent_payment_access_token_expires_at');
                        sessionStorage.setItem('seven7_agent_payment_auth_error', 'Deriv did not grant payment permission to this agent account.');
                        window.dispatchEvent(new Event('seven7-agent-payment-auth-failed'));
                    } else {
                        sessionStorage.setItem('seven7_agent_payment_access_token', authInfo.access_token);
                        sessionStorage.setItem('seven7_agent_payment_access_token_expires_at', String(authInfo.expires_at));
                        sessionStorage.removeItem('seven7_agent_payment_auth_error');
                        window.dispatchEvent(new Event('seven7-agent-payment-authorized'));
                    }
                    const returnTo = sessionStorage.getItem('seven7_agent_payment_return_to') || '/agent-portal';
                    sessionStorage.removeItem('seven7_agent_payment_return_to');
                    // Force a real route load after OAuth. A synthetic popstate
                    // can leave the SPA on the homepage while the portal listener
                    // that should consume the authorization event is unmounted.
                    window.location.replace(returnTo);
                    return;
                }

                if (paymentAuthorizationPending) {
                    sessionStorage.removeItem('seven7_payment_auth_pending');
                    localStorage.removeItem('seven7_payment_auth_pending');
                    if (!authInfo.scope?.split(/[ ,]+/).includes('payment')) {
                        sessionStorage.removeItem('seven7_payment_access_token');
                        sessionStorage.removeItem('seven7_payment_access_token_expires_at');
                        sessionStorage.setItem('seven7_payment_auth_error', 'Deriv did not grant the payment permission. Ask the Deriv application owner to enable the payment OAuth scope, then reconnect.');
                        window.dispatchEvent(new Event('seven7-payment-auth-failed'));
                    } else {
                        sessionStorage.setItem('seven7_payment_access_token', authInfo.access_token);
                        sessionStorage.setItem('seven7_payment_access_token_expires_at', String(authInfo.expires_at));
                        sessionStorage.removeItem('seven7_payment_auth_error');
                        window.dispatchEvent(new Event('seven7-payment-authorized'));
                    }
                    const returnTo = sessionStorage.getItem('seven7_payment_return_to') || '/funds';
                    sessionStorage.removeItem('seven7_payment_return_to');
                    // Use a full document navigation just like the agent-payment
                    // callback. A synthetic popstate after replaceState can leave
                    // React Router on the homepage and the Cashier token UI stale.
                    window.location.replace(returnTo);
                    return;
                }

                const { DerivWSAccountsService } = await import('@/services/derivws-accounts.service');
                const accounts = await DerivWSAccountsService.fetchAccountsList(authInfo.access_token);

                if (accounts && accounts.length > 0) {
                    DerivWSAccountsService.storeAccounts(accounts);
                    const preferredAccount = accounts.find(account =>
                        account.account_id === localStorage.getItem('active_loginid') &&
                        account.account_type === preferredAccountType
                    ) || accounts.find(account => account.account_type === preferredAccountType)
                      || accounts.find(account => account.account_id === localStorage.getItem('active_loginid'))
                      || accounts[0];
                    localStorage.setItem('active_loginid', preferredAccount.account_id);
                    const isDemo = preferredAccount.account_type === 'demo' || preferredAccount.account_id.startsWith('VRT') || preferredAccount.account_id.startsWith('VRTC');
                    localStorage.setItem('account_type', isDemo ? 'demo' : 'real');

                    if (smartTraderAuthorizationPending) {
                        const grantedScopes = String(authInfo.scope || '').split(/[ ,]+/).filter(Boolean);
                        if (!grantedScopes.includes('trade')) throw new Error('Deriv trade permission was not granted. Reconnect and approve the Trade scope before starting Smart Trader.');
                        sessionStorage.removeItem('tw_smarttrader_oauth_pending');
                        sessionStorage.removeItem('tw_smarttrader_return_to');
                        sessionStorage.removeItem('tw_smarttrader_auth_error');
                        const { api_base } = await import('@/external/bot-skeleton');
                        await api_base.init(true);
                        postOAuthReturnTo = requestedBotReturnTo || '/smart-trader';
                        window.dispatchEvent(new Event('tw-smarttrader-authorized'));
                        return;
                    }

                    const primeReturnTo = sessionStorage.getItem('seven7_prime_return_to');
                    if (requestedBotReturnTo) {
                        const grantedScopes = String(authInfo.scope || '').split(/[ ,]+/).filter(Boolean);
                        if (!grantedScopes.includes('trade')) throw new Error('Deriv trade permission was not granted. Reconnect and approve the Trade scope before starting the selected bot.');
                        if (requestedBotReturnTo === '/diamond-even') localStorage.setItem('seven7_diamond_even_trade_authorized', '1');
                        else if (requestedBotReturnTo === '/even-odd') localStorage.setItem('seven7_even_odd_trade_authorized', '1');
                        else if (requestedBotReturnTo === '/spin-bot') localStorage.setItem('seven7_spin_bot_trade_authorized', '1');
                    }
                    sessionStorage.removeItem('seven7_strategy_return_to');
                    sessionStorage.removeItem('seven7_prime_return_to');
                    if (!requestedBotReturnTo && !primeReturnTo) {
                        const { api_base } = await import('@/external/bot-skeleton');
                        await api_base.init(true);
                    }
                    if (requestedBotReturnTo) postOAuthReturnTo = requestedBotReturnTo;
                    window.dispatchEvent(new Event('seven7-deriv-authorized'));
                } else {
                    throw new Error('Deriv did not return any active trading accounts for this application.');
                }
            } catch (error) {
                const failedStrategyReturnTo = sessionStorage.getItem('seven7_strategy_return_to');
                if (failedStrategyReturnTo && allowedBotRoutes.has(failedStrategyReturnTo)) {
                    postOAuthReturnTo = failedStrategyReturnTo;
                    sessionStorage.setItem('seven7_deriv_auth_error', error instanceof Error ? error.message : 'Deriv authorization failed.');
                    sessionStorage.removeItem('seven7_strategy_return_to');
                }
                if (sessionStorage.getItem('seven7_strategy_return_to') === '/even-odd') {
                    localStorage.removeItem('seven7_even_odd_trade_authorized');
                    window.dispatchEvent(new Event('seven7-even-odd-auth-failed'));
                }
                if (failedStrategyReturnTo === '/spin-bot') {
                    localStorage.removeItem('seven7_spin_bot_trade_authorized');
                    window.dispatchEvent(new Event('seven7-spin-bot-auth-failed'));
                }
                if (failedStrategyReturnTo === '/airplane-bot') {
                    localStorage.removeItem('seven7_airplane_bot_trade_authorized');
                    window.dispatchEvent(new Event('seven7-airplane-bot-auth-failed'));
                }
                if (sessionStorage.getItem('seven7_strategy_return_to') === '/diamond-even') {
                    localStorage.removeItem('seven7_diamond_even_trade_authorized');
                    window.dispatchEvent(new Event('seven7-diamond-even-auth-failed'));
                }
                if (smartTraderAuthorizationPending) {
                    sessionStorage.removeItem('tw_smarttrader_oauth_pending');
                    sessionStorage.removeItem('tw_smarttrader_return_to');
                    sessionStorage.setItem('tw_smarttrader_auth_error', error instanceof Error ? error.message : 'SmartTrader authorization failed.');
                    postOAuthReturnTo = requestedBotReturnTo || '/smart-trader';
                    window.dispatchEvent(new Event('tw-smarttrader-auth-failed'));
                }
                if (sessionStorage.getItem('seven7_agent_payment_auth_pending') === '1') {
                    sessionStorage.removeItem('seven7_agent_payment_auth_pending');
                    sessionStorage.removeItem('seven7_agent_payment_access_token');
                    sessionStorage.removeItem('seven7_agent_payment_access_token_expires_at');
                    sessionStorage.setItem('seven7_agent_payment_auth_error', error instanceof Error ? error.message : 'Agent payment authorization failed.');
                    const returnTo = sessionStorage.getItem('seven7_agent_payment_return_to') || '/agent-portal';
                    sessionStorage.removeItem('seven7_agent_payment_return_to');
                    // Return to the portal even on denial, expired state, or a
                    // failed token exchange so the user sees the actual error.
                    window.location.replace(returnTo);
                }
                if (sessionStorage.getItem('seven7_payment_auth_pending') === '1') {
                    sessionStorage.removeItem('seven7_payment_auth_pending');
                    localStorage.removeItem('seven7_payment_auth_pending');
                    sessionStorage.removeItem('seven7_payment_access_token');
                    sessionStorage.removeItem('seven7_payment_access_token_expires_at');
                    sessionStorage.setItem('seven7_payment_auth_error', error instanceof Error ? error.message : 'Deriv payment authorization failed.');
                    const returnTo = sessionStorage.getItem('seven7_payment_return_to') || '/funds';
                    sessionStorage.removeItem('seven7_payment_return_to');
                    // Return to the Cashier even when Deriv denies or token
                    // exchange fails, so the customer can see the error there.
                    window.location.replace(returnTo);
                }
                console.error('OAuth callback error:', error);
            } finally {
                // handleOAuthCallback already removes OAuth parameters for agent
                // callbacks. Do not rewrite the URL again while redirecting back
                // to the portal.
                if (!agentPaymentAuthorizationPending) {
                    cleanupUrl(smartTraderAuthorizationPending ? getSmartTraderRedirectUri() : window.location.origin);
                }
                if (postOAuthReturnTo) window.location.replace(postOAuthReturnTo);
            }
        };

        handleCallback();
    }, []);

    return <NetworkConnectionGuard><RouterProvider router={router} /></NetworkConnectionGuard>;
}

export default App;
