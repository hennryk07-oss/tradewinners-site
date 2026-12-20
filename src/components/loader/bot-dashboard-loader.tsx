import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import './bot-dashboard-loader.scss';

const MINIMUM_DISPLAY_MS = 60_000;

type Props = { children: React.ReactNode };

export default function BotDashboardLoader({ children }: Props) {
    const location = useLocation();
    const [progress, setProgress] = useState(0);
    const [visible, setVisible] = useState(true);

    useEffect(() => {
        const startedAt = Date.now();
        setProgress(0);
        setVisible(true);

        const updateProgress = () => {
            const elapsed = Date.now() - startedAt;
            setProgress(Math.min(100, Math.floor((elapsed / MINIMUM_DISPLAY_MS) * 100)));
        };
        const interval = window.setInterval(updateProgress, 100);
        const timeout = window.setTimeout(() => {
            setProgress(100);
            setVisible(false);
        }, MINIMUM_DISPLAY_MS);

        return () => {
            window.clearInterval(interval);
            window.clearTimeout(timeout);
        };
    }, [location.pathname]);

    return (
        <div className='s7-unified-bot-dashboard'>
            {children}
            {visible && (
                <div className='s7-bot-startup-loader' role='status' aria-live='polite' aria-label={`Loading bot dashboard, ${progress} percent`}>
                    <div className='s7-bot-startup-loader__panel'>
                        <div className='s7-bot-startup-loader__mark' aria-hidden='true'>7</div>
                        <strong>SEVEN 7</strong>
                        <span className='s7-bot-startup-loader__label'>PREPARING BOT DASHBOARD</span>
                        <div className='s7-bot-startup-loader__value' aria-hidden='true'>{String(progress).padStart(2, '0')}<small>%</small></div>
                        <div className='s7-bot-startup-loader__track' aria-hidden='true'>
                            <span style={{ width: progress + '%' }} />
                        </div>
                        <span className='s7-bot-startup-loader__hint'>Connecting workspace · Initialising live services</span>
                    </div>
                </div>
            )}
        </div>
    );
}
