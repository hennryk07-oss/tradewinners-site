import type { AuthInfo, DerivAccount, StoredCSRFToken, StoredCodeVerifier } from '../types';

const CSRF_TOKEN_KEY = 'oauth_csrf_token';
const CODE_VERIFIER_KEY = 'oauth_code_verifier';
const AUTH_INFO_KEY = 'auth_info';
const SMART_TRADER_AUTH_INFO_KEY = 'tw_smarttrader_auth_info';
const DERIV_ACCOUNTS_KEY = 'deriv_accounts';
const ACTIVE_LOGINID_KEY = 'active_loginid';
const ACCOUNT_TYPE_KEY = 'account_type';

const TOKEN_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

// --- CSRF Token ---

export function storeCSRFToken(token: string): void {
  const stored: StoredCSRFToken = { value: token, createdAt: Date.now() };
  sessionStorage.setItem(CSRF_TOKEN_KEY, JSON.stringify(stored));
}

export function getCSRFToken(): string | null {
  const raw = sessionStorage.getItem(CSRF_TOKEN_KEY);
  if (!raw) return null;

  const stored: StoredCSRFToken = JSON.parse(raw);
  if (Date.now() - stored.createdAt > TOKEN_MAX_AGE_MS) {
    clearCSRFToken();
    return null;
  }
  return stored.value;
}

export function clearCSRFToken(): void {
  sessionStorage.removeItem(CSRF_TOKEN_KEY);
}

// --- PKCE Code Verifier ---

export function storeCodeVerifier(verifier: string): void {
  const stored: StoredCodeVerifier = { value: verifier, createdAt: Date.now() };
  sessionStorage.setItem(CODE_VERIFIER_KEY, JSON.stringify(stored));
}

export function getCodeVerifier(): string | null {
  const raw = sessionStorage.getItem(CODE_VERIFIER_KEY);
  if (!raw) return null;

  const stored: StoredCodeVerifier = JSON.parse(raw);
  if (Date.now() - stored.createdAt > TOKEN_MAX_AGE_MS) {
    clearCodeVerifier();
    return null;
  }
  return stored.value;
}

export function clearCodeVerifier(): void {
  sessionStorage.removeItem(CODE_VERIFIER_KEY);
}

// --- Auth Info ---

export function storeAuthInfo(authInfo: AuthInfo): void {
  localStorage.setItem(AUTH_INFO_KEY, JSON.stringify(authInfo));
}

export function storeSmartTraderAuthInfo(authInfo: AuthInfo): void {
  // The Smart Trader and Speed Bot Android WebViews are dedicated app
  // instances. Persist the Deriv session across WebView/activity recreation,
  // just like the main platform OAuth session.
  localStorage.setItem(SMART_TRADER_AUTH_INFO_KEY, JSON.stringify(authInfo));
}

export function getSmartTraderAuthInfo(): AuthInfo | null {
  // Migrate sessions created by older app builds, where this value lived only
  // in sessionStorage and disappeared when Android recreated the WebView.
  let raw = localStorage.getItem(SMART_TRADER_AUTH_INFO_KEY);
  if (!raw) {
    raw = sessionStorage.getItem(SMART_TRADER_AUTH_INFO_KEY);
    if (raw) {
      localStorage.setItem(SMART_TRADER_AUTH_INFO_KEY, raw);
      sessionStorage.removeItem(SMART_TRADER_AUTH_INFO_KEY);
    }
  }
  if (!raw) return null;
  try {
    const authInfo: AuthInfo = JSON.parse(raw);
    if (!authInfo.access_token || (authInfo.expires_at && Date.now() > authInfo.expires_at * 1000)) {
      clearSmartTraderAuthInfo();
      return null;
    }
    return authInfo;
  } catch {
    clearSmartTraderAuthInfo();
    return null;
  }
}

export function clearSmartTraderAuthInfo(): void {
  localStorage.removeItem(SMART_TRADER_AUTH_INFO_KEY);
  sessionStorage.removeItem(SMART_TRADER_AUTH_INFO_KEY);
}

export function getDefaultAuthInfo(): AuthInfo | null {
  const raw = localStorage.getItem(AUTH_INFO_KEY);
  if (!raw) return null;

  const authInfo: AuthInfo = JSON.parse(raw);
  if (authInfo.expires_at && Date.now() > authInfo.expires_at * 1000 && !authInfo.refresh_token) {
    return null; // Expired access token without a refresh credential
  }
  return authInfo;
}

export function getAuthInfo(): AuthInfo | null {
  const isSmartTrader = typeof window !== 'undefined' &&
    (window.location.pathname === '/smart-trader' || window.location.pathname === '/en/logged_inws.html');
  if (isSmartTrader) return getSmartTraderAuthInfo();

  return getDefaultAuthInfo();
}

export function clearAuthInfo(): void {
  const isSmartTrader = typeof window !== 'undefined' &&
    (window.location.pathname === '/smart-trader' || window.location.pathname === '/en/logged_inws.html');
  if (isSmartTrader) clearSmartTraderAuthInfo();
  else localStorage.removeItem(AUTH_INFO_KEY);
}

// --- Deriv Accounts ---

export function storeDerivAccounts(accounts: DerivAccount[]): void {
  localStorage.setItem(DERIV_ACCOUNTS_KEY, JSON.stringify(accounts));
}

export function getDerivAccounts(): DerivAccount[] | null {
  const raw = localStorage.getItem(DERIV_ACCOUNTS_KEY);
  if (!raw) return null;
  return JSON.parse(raw);
}

export function clearDerivAccounts(): void {
  localStorage.removeItem(DERIV_ACCOUNTS_KEY);
}

// --- Active Login ID (localStorage) ---

export function setActiveLoginId(loginId: string): void {
  localStorage.setItem(ACTIVE_LOGINID_KEY, loginId);
}

export function getActiveLoginId(): string | null {
  return localStorage.getItem(ACTIVE_LOGINID_KEY);
}

// --- Account Type (localStorage) ---

export function setAccountType(type: 'demo' | 'real'): void {
  localStorage.setItem(ACCOUNT_TYPE_KEY, type);
}

export function getAccountType(): string | null {
  return localStorage.getItem(ACCOUNT_TYPE_KEY);
}

// --- Clear All Auth Data ---

export function clearAllAuthData(): void {
  clearCSRFToken();
  clearCodeVerifier();
  clearAuthInfo();
  clearDerivAccounts();
  localStorage.removeItem(ACTIVE_LOGINID_KEY);
  localStorage.removeItem(ACCOUNT_TYPE_KEY);
}
