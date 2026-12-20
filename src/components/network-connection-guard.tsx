import { useCallback, useEffect, useState, type ReactNode } from 'react';
import ChunkLoader from '@/components/loader/chunk-loader';

type NetworkState = 'checking' | 'offline' | 'restoring' | 'online';

export default function NetworkConnectionGuard({ children }: { children: ReactNode }) {
    const [state, setState] = useState<NetworkState>('checking');
    const verifyConnection = useCallback(async () => {
        if (!navigator.onLine) { setState('offline'); return; }
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 6000);
        try {
            const response = await fetch(window.location.origin + '/?seven7_network_check=' + Date.now(), {
                method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
            });
            if (!response.ok) throw new Error('Network probe failed');
            setState(current => current === 'offline' || current === 'checking' ? 'restoring' : 'online');
        } catch { setState('offline'); }
        finally { window.clearTimeout(timeout); }
    }, []);

    useEffect(() => {
        const onOffline = () => setState('offline');
        const onOnline = () => { void verifyConnection(); };
        window.addEventListener('offline', onOffline);
        window.addEventListener('online', onOnline);
        void verifyConnection();
        const interval = window.setInterval(() => { void verifyConnection(); }, 12000);
        return () => {
            window.removeEventListener('offline', onOffline);
            window.removeEventListener('online', onOnline);
            window.clearInterval(interval);
        };
    }, [verifyConnection]);

    useEffect(() => {
        if (state !== 'restoring') return;
        const timer = window.setTimeout(() => setState('online'), 700);
        return () => window.clearTimeout(timer);
    }, [state]);

    if (state !== 'online') {
        const message = state === 'offline'
            ? 'Your network is disconnected. SEVEN 7 will resume when the connection returns.'
            : state === 'restoring'
                ? 'Your network is back online. Reconnecting live market services…'
                : 'Checking your internet connection before opening SEVEN 7…';
        return <ChunkLoader message={message} stage='network' networkStatus={state} />;
    }
    return <>{children}</>;
}
