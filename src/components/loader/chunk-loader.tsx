import { useEffect, useState } from 'react';
import './chunk-loader.scss';

type Props = { message: string; progress?: number; networkStatus?: 'checking' | 'online' | 'offline' | 'restoring' | 'socket-disconnected' };

export default function ChunkLoader({ message, progress = 1, networkStatus = 'online' }: Props) {
    const [ready, setReady] = useState(typeof document !== 'undefined' && document.readyState !== 'loading');
    useEffect(() => {
        if (document.readyState !== 'loading') { setReady(true); return; }
        const onReady = () => setReady(true);
        document.addEventListener('DOMContentLoaded', onReady, { once: true });
        return () => document.removeEventListener('DOMContentLoaded', onReady);
    }, []);
    const blocked = networkStatus === 'offline' || networkStatus === 'checking';
    const value = blocked ? Math.min(10, Math.max(1, progress)) : Math.max(1, Math.min(100, Math.round(progress)));
    const statusText = networkStatus === 'offline'
        ? 'SOCKET DISCONNECTED · Waiting for your internet connection'
        : networkStatus === 'checking' ? 'CHECKING NETWORK CONNECTION…'
        : networkStatus === 'restoring' ? 'BACK ONLINE · Reconnecting live services…'
        : networkStatus === 'socket-disconnected' ? 'DERIV SOCKET DISCONNECTED · Waiting for live market data…'
        : message || (ready ? 'Preparing your trading workspace…' : 'Loading platform resources…');
    return (
        <div className={`seven7-platform-loader${blocked ? ' seven7-platform-loader--offline' : ''}`} role='status' aria-live='polite'
            aria-label={blocked ? 'Network disconnected' : `Loading SEVEN 7, ${value} percent`}>
            <div className='seven7-platform-loader__orbit seven7-platform-loader__orbit--clockwise'><i /></div>
            <div className='seven7-platform-loader__orbit seven7-platform-loader__orbit--counterclockwise'><i /></div>
            <div className='seven7-platform-loader__core'><img src='/seven7-logo.svg' alt='SEVEN 7' /></div>
            <div className='seven7-platform-loader__analysis'><i/><i/><i/><i/><i/><i/><i/></div>
            <strong>SEVEN 7</strong>
            <div className='seven7-platform-loader__message'>{statusText}</div>
            <div className='seven7-platform-loader__progress'>
                <div className='seven7-platform-loader__progress-track'><span style={{ width: `${value}%` }} /></div>
                <b>{value}%</b>
            </div>
            <small>{blocked ? 'LIVE DATA PAUSED UNTIL NETWORK RETURNS' : 'LIVE CONNECTION · VERIFIED STARTUP'}</small>
        </div>
    );
}
