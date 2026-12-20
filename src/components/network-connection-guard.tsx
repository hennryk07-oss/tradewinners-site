import { useCallback, useEffect, useState, type ReactNode } from 'react';
import ChunkLoader from '@/components/loader/chunk-loader';

type NetworkState = 'checking' | 'offline' | 'restoring' | 'online';

const STARTUP_STAGES = [
    { id: 'network' as const, message: 'Network connected. Preparing SEVEN 7…' },
    { id: 'platform' as const, message: 'Opening the SEVEN 7 platform…' },
    { id: 'deriv' as const, message: 'Preparing your Deriv connection…' },
    { id: 'market' as const, message: 'Preparing live market data…' },
    { id: 'workspace' as const, message: 'Workspace ready. Opening your dashboard…' },
] as const;

// This short visual hand-off is not a Deriv/API readiness gate. Actual socket
// status is handled by the trading app and must never delay dashboard access.
const STAGE_DURATION_MS = 280;

export default function NetworkConnectionGuard({ children }: { children: ReactNode }) {
    const [state, setState] = useState<NetworkState>('checking');
    const [stageIndex, setStageIndex] = useState(0);
    const [startupComplete, setStartupComplete] = useState(false);

    const verifyConnection = useCallback(async () => {
        if (!navigator.onLine) {
            setStartupComplete(false);
            setStageIndex(0);
            setState('offline');
            return;
        }
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 6000);
        try {
            const response = await fetch(window.location.origin + '/?seven7_network_check=' + Date.now(), {
                method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
            });
            if (!response.ok) throw new Error('Network probe failed');
            setState(current => current === 'offline' ? 'restoring' : 'online');
        } catch {
            setStartupComplete(false);
            setStageIndex(0);
            setState('offline');
        } finally {
            window.clearTimeout(timeout);
        }
    }, []);

    useEffect(() => {
        const onOffline = () => {
            setStartupComplete(false);
            setStageIndex(0);
            setState('offline');
        };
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
        const timer = window.setTimeout(() => {
            setStageIndex(0);
            setStartupComplete(false);
            setState('online');
        }, 350);
        return () => window.clearTimeout(timer);
    }, [state]);

    useEffect(() => {
        if (state !== 'online' || startupComplete) return;
        setStageIndex(0);
        let current = 0;
        const timer = window.setInterval(() => {
            current += 1;
            if (current >= STARTUP_STAGES.length) {
                window.clearInterval(timer);
                setStageIndex(STARTUP_STAGES.length - 1);
                setStartupComplete(true);
                return;
            }
            setStageIndex(current);
        }, STAGE_DURATION_MS);
        return () => window.clearInterval(timer);
    }, [state, startupComplete]);

    if (state !== 'online' || !startupComplete) {
        const stage = STARTUP_STAGES[stageIndex];
        const message = state === 'offline'
            ? 'SOCKET DISCONNECTED · Waiting for your internet connection'
            : state === 'restoring'
                ? 'BACK ONLINE · Reconnecting live services…'
                : state === 'checking'
                    ? 'Checking your internet connection…'
                    : stage.message;
        return (
            <ChunkLoader
                message={message}
                stage={state === 'offline' || state === 'checking' ? 'network' : stage.id}
                networkStatus={state}
            />
        );
    }

    return <>{children}</>;
}
