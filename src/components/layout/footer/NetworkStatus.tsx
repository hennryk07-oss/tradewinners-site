import { useEffect, useState } from 'react';
import { Tooltip } from '@deriv-com/ui';
import useNavigatorOnline from '@/hooks/useNavigatorOnline';

type ConnectionInfo = {
    effectiveType?: string;
    downlink?: number;
    rtt?: number;
    type?: string;
    addEventListener?: (event: string, callback: () => void) => void;
    removeEventListener?: (event: string, callback: () => void) => void;
};

type NetworkSnapshot = {
    online: boolean;
    quality: 0 | 1 | 2 | 3 | 4;
    qualityLabel: string;
    connectionLabel: string;
    details: string;
};

const readNetwork = (online: boolean): NetworkSnapshot => {
    if (!online) {
        return { online: false, quality: 0, qualityLabel: 'Offline', connectionLabel: 'No connection', details: 'Your device reports that it is offline. Trading and account actions need an active connection.' };
    }

    const connection = (navigator as Navigator & { connection?: ConnectionInfo; mozConnection?: ConnectionInfo; webkitConnection?: ConnectionInfo }).connection
        || (navigator as Navigator & { mozConnection?: ConnectionInfo }).mozConnection
        || (navigator as Navigator & { webkitConnection?: ConnectionInfo }).webkitConnection;
    const effectiveType = connection?.effectiveType?.toLowerCase();
    const downlink = typeof connection?.downlink === 'number' ? connection.downlink : undefined;
    const rtt = typeof connection?.rtt === 'number' ? connection.rtt : undefined;
    const rawType = connection?.type?.toLowerCase();
    const connectionLabel = rawType === 'wifi' ? 'Wi-Fi' : rawType === 'cellular' ? 'Mobile data' : rawType === 'ethernet' ? 'Ethernet' : effectiveType ? effectiveType.toUpperCase() + ' estimate' : 'Network';

    let quality: 0 | 1 | 2 | 3 | 4 = effectiveType || downlink !== undefined || rtt !== undefined ? 4 : 0;
    if (effectiveType === 'slow-2g' || effectiveType === '2g' || (rtt !== undefined && rtt >= 1000) || (downlink !== undefined && downlink < 0.15)) {
        quality = 1;
    } else if (effectiveType === '3g' || (rtt !== undefined && rtt >= 500) || (downlink !== undefined && downlink < 0.7)) {
        quality = 2;
    } else if ((rtt !== undefined && rtt >= 250) || (downlink !== undefined && downlink < 2)) {
        quality = 3;
    }
    const qualityLabel = quality === 0 ? 'Not measured' : quality === 1 ? 'Weak' : quality === 2 ? 'Fair' : quality === 3 ? 'Good' : 'Strong';
    const details = [
        connectionLabel,
        qualityLabel + ' estimated connection',
        rtt !== undefined ? 'browser-estimated latency ' + Math.round(rtt) + ' ms' : '',
        downlink !== undefined ? 'estimated downlink ' + downlink.toFixed(1) + ' Mbps' : '',
    ].filter(Boolean).join(' · ');
    return { online: true, quality, qualityLabel, connectionLabel, details };
};

const NetworkStatus = () => {
    const online = useNavigatorOnline();
    const [snapshot, setSnapshot] = useState<NetworkSnapshot>(() => readNetwork(online));

    useEffect(() => {
        const connection = (navigator as Navigator & { connection?: ConnectionInfo }).connection;
        const refresh = () => setSnapshot(readNetwork(navigator.onLine));
        refresh();
        window.addEventListener('online', refresh);
        window.addEventListener('offline', refresh);
        window.addEventListener('focus', refresh);
        connection?.addEventListener?.('change', refresh);
        return () => {
            window.removeEventListener('online', refresh);
            window.removeEventListener('offline', refresh);
            window.removeEventListener('focus', refresh);
            connection?.removeEventListener?.('change', refresh);
        };
    }, [online]);

    const label = snapshot.online
        ? snapshot.connectionLabel + ' · ' + snapshot.qualityLabel
        : 'Offline';
    return (
        <Tooltip
            as='div'
            className='app-footer__network-indicator'
            data-testid='dt_network_status'
            tooltipContent={snapshot.details + '. Signal bars are an estimate; the browser does not expose actual SIM or Wi-Fi radio strength.'}
        >
            <span className={'app-footer__network-indicator-bars app-footer__network-indicator-bars--' + snapshot.quality + (!snapshot.online ? ' is-offline' : '')} role='img' aria-label={label}>
                {[1, 2, 3, 4].map(level => (
                    <i key={level} className={level <= snapshot.quality ? 'is-active' : ''} />
                ))}
            </span>
            <span className='app-footer__network-indicator-label'>{label}</span>
        </Tooltip>
    );
};

export default NetworkStatus;
