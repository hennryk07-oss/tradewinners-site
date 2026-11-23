import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import './even-odd-dashboard.scss';

type EngineHealth = {
    connected?: boolean;
    service?: string;
    status?: string;
    runtime?: string;
    execution_enabled?: boolean;
    error?: string;
};

export default function EvenOddDashboard() {
    const [health, setHealth] = useState<EngineHealth | null>(null);
    const [checking, setChecking] = useState(false);
    const [checkedAt, setCheckedAt] = useState<string | null>(null);

    const checkEngine = useCallback(async () => {
        setChecking(true);
        try {
            const response = await fetch('/api/even-odd/python-health', {
                method: 'GET',
                credentials: 'same-origin',
                cache: 'no-store',
            });
            const result = await response.json() as EngineHealth;
            setHealth({ ...result, connected: response.ok && result.connected === true });
            setCheckedAt(new Date().toLocaleTimeString());
        } catch {
            setHealth({ connected: false, error: 'Could not reach the SEVEN 7 Python engine health endpoint.' });
            setCheckedAt(new Date().toLocaleTimeString());
        } finally {
            setChecking(false);
        }
    }, []);

    useEffect(() => { void checkEngine(); }, [checkEngine]);

    return (
        <main className="seven-even-odd">
            <header className="seven-even-odd__topbar">
                <Link to="/" className="seven-even-odd__brand"><img src="/seven7-logo.svg" alt="SEVEN 7" /><span><b>SEVEN 7</b><small>INDEPENDENT EVEN/ODD WORKSPACE</small></span></Link>
                <nav><Link to="/">Platform Home</Link><Link to="/smart-trader">SmartTrader Diamond</Link></nav>
            </header>
            <div className="seven-even-odd__content">
                <div className="seven-even-odd__eyebrow">SEVEN 7 · PARITY ANALYSIS SERIES</div>
                <h1>Even/Odd Bot</h1>
                <p className="seven-even-odd__intro">Your separate Python-powered Even/Odd analysis workspace. This dashboard is independent from SmartTrader Diamond.</p>
                <section className="seven-even-odd__panel">
                    <div className="seven-even-odd__panel-heading"><div><small>PYTHON ENGINE CONNECTION</small><h2>Analysis service status</h2></div><span className={health?.connected ? 'is-online' : 'is-offline'}>{health?.connected ? '● ONLINE' : checking ? '● CHECKING' : '● OFFLINE'}</span></div>
                    <p>{health?.connected ? 'The separate Cloudflare Python analysis engine is responding.' : health?.error || 'Checking the Python analysis engine connection…'}</p>
                    <dl><div><dt>Service</dt><dd>{health?.service || '—'}</dd></div><div><dt>Runtime</dt><dd>{health?.runtime || '—'}</dd></div><div><dt>Execution</dt><dd>{health?.execution_enabled === false ? 'Disabled · Analysis only' : 'Not available'}</dd></div><div><dt>Last checked</dt><dd>{checkedAt || '—'}</dd></div></dl>
                    <button type="button" onClick={() => void checkEngine()} disabled={checking}>{checking ? 'CHECKING…' : 'REFRESH ENGINE STATUS'}</button>
                </section>
                <section className="seven-even-odd__notice"><b>ANALYSIS-ONLY MODE</b><p>The Python engine currently provides parity diagnostics only. It does not place trades or execute BUY orders. SmartTrader Diamond remains a separate workspace.</p></section>
                <Link className="seven-even-odd__back" to="/">← Back to SEVEN 7 homepage</Link>
            </div>
        </main>
    );
}

