import { configure } from 'mobx';
import ReactDOM from 'react-dom/client';
import App from './app/App';
// Removed AnalyticsInitializer import - analytics dependency removed
// See migrate-docs/ANALYTICS_IMPLEMENTATION_GUIDE.md for re-implementation
import {
    applyBrandFontFromConfig,
    applyDocumentTitle,
    applyFaviconFromLogo,
    applyPrimaryColorFromConfig,
} from './utils/document-branding';
import { applyReact19DomPolyfills } from './utils/react19-dom-polyfills';
import { performVersionCheck } from './utils/version-check';
import './styles/index.scss';

applyReact19DomPolyfills();

// Register a small offline shell. Trading/API responses are never cached.
if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    });
}
document.documentElement.classList.add('seven7-copy-guard');
const connectivityNotice = document.createElement('div');
connectivityNotice.className = 'seven7-connectivity-notice';
connectivityNotice.setAttribute('role', 'status');
connectivityNotice.setAttribute('aria-live', 'polite');
connectivityNotice.hidden = navigator.onLine;
document.body.appendChild(connectivityNotice);
const updateConnectivityNotice = () => {
    connectivityNotice.hidden = navigator.onLine;
    connectivityNotice.textContent = navigator.onLine
        ? 'Connection restored. Recheck your Deriv account and trade status before continuing.'
        : 'You are offline. Cached pages may be available; trading and account actions are paused until connection returns.';
};
updateConnectivityNotice();
window.addEventListener('online', updateConnectivityNotice);
window.addEventListener('offline', updateConnectivityNotice);

// Configure MobX to handle multiple instances in production builds
configure({ isolateGlobalState: true });

// Perform version check FIRST - before any other operations
performVersionCheck();

// Apply deploy-time document branding (tab title, favicon, web font, and primary color).
applyDocumentTitle();
applyFaviconFromLogo();
applyBrandFontFromConfig();
applyPrimaryColorFromConfig();

// Removed AnalyticsInitializer() call - analytics dependency removed

// App Builder preview branding (incl. PREVIEW_READY handshake) is handled by the
// src/preview/ listener, mounted from app-content only in the preview deployment
// (NEXT_PUBLIC_APP_BUILD === 'true') and stripped from standalone partner deploys.
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
