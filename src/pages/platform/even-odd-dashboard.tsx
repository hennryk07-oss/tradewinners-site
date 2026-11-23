import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import './even-odd-dashboard.scss';

type Health = { connected?: boolean; service?: string; status?: string; runtime?: string; execution_enabled?: boolean; error?: string };
type Layer = { id: number; name: string; status: 'PASS' | 'WARN' | 'BLOCK'; detail: string; blocking?: boolean };
type SelfTest = { passed?: boolean; self_test?: boolean; sample_source?: string; real_market_data_used?: boolean; deriv_account_used?: boolean; trade_placed?: boolean; execution_enabled?: boolean; received_layers?: number; report?: { layers?: Layer[]; passed?: number; warnings?: number; blocked?: number; ready?: boolean }; error?: string };
const MARKETS = [
  ['R_10','Volatility 10'],['R_25','Volatility 25'],['R_50','Volatility 50'],['R_75','Volatility 75'],['R_100','Volatility 100'],
  ['1HZ10V','Volatility 10 (1s)'],['1HZ15V','Volatility 15 (1s)'],['1HZ25V','Volatility 25 (1s)'],['1HZ30V','Volatility 30 (1s)'],
  ['1HZ50V','Volatility 50 (1s)'],['1HZ75V','Volatility 75 (1s)'],['1HZ90V','Volatility 90 (1s)'],['1HZ100V','Volatility 100 (1s)'],
] as const;

export default function EvenOddDashboard() {
  const [health, setHealth] = useState<Health | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [market, setMarket] = useState('1HZ100V');
  const [strategy, setStrategy] = useState<'even' | 'odd'>('even');
  const [stake, setStake] = useState('3.00');
  const [test, setTest] = useState<SelfTest | null>(null);
  const [testing, setTesting] = useState(false);
  const marketLabel = useMemo(() => MARKETS.find(item => item[0] === market)?.[1] || market, [market]);

  const checkEngine = useCallback(async () => {
    setChecking(true);
    try {
      const response = await fetch('/api/even-odd/python-health', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
      const result = await response.json() as Health;
      setHealth({ ...result, connected: response.ok && result.connected === true });
      setCheckedAt(new Date().toLocaleTimeString());
    } catch {
      setHealth({ connected: false, error: 'Could not reach the SEVEN 7 Python engine health endpoint.' });
      setCheckedAt(new Date().toLocaleTimeString());
    } finally { setChecking(false); }
  }, []);

  const runEngineTest = useCallback(async () => {
    setTesting(true);
    setTest(null);
    try {
      const response = await fetch('/api/even-odd/python-self-test', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}),
      });
      const result = await response.json() as SelfTest;
      if (!response.ok) throw new Error(result.error || 'Engine test could not complete. Owner access may be required.');
      setTest(result);
    } catch (error) {
      setTest({ passed: false, error: error instanceof Error ? error.message : 'Python engine test failed.' });
    } finally { setTesting(false); }
  }, []);

  useEffect(() => { void checkEngine(); }, [checkEngine]);

  const layers = test?.report?.layers || [];
  const progress = layers.length ? Math.round((layers.filter(layer => layer.status === 'PASS').length / 18) * 100) : 0;

  return (
    <main className="seven-even-odd">
      <header className="seven-even-odd__topbar">
        <Link to="/" className="seven-even-odd__brand"><img src="/seven7-logo.svg" alt="SEVEN 7" /><span><b>SEVEN 7</b><small>INDEPENDENT EVEN/ODD WORKSPACE</small></span></Link>
        <nav><Link to="/">Platform Home</Link><Link to="/smart-trader">SmartTrader Diamond</Link></nav>
      </header>

      <div className="seven-even-odd__content">
        <div className="seven-even-odd__eyebrow">SEVEN 7 · PARITY SYSTEM</div>
        <div className="seven-even-odd__heading"><div><h1>Flash Bot</h1><p>Independent Even/Odd system dashboard · Python analysis</p></div><span className={health?.connected ? 'seven-even-odd__status online' : 'seven-even-odd__status'}>{health?.connected ? '● ENGINE ONLINE' : checking ? '● CONNECTING' : '● ENGINE OFFLINE'}</span></div>

        <section className="seven-even-odd__botcard">
          <div className="seven-even-odd__bothead"><div><span className="seven-even-odd__live-dot" /> FLASH BOT</div><span className="seven-even-odd__stake">Stake: $ {Number(stake || 0).toFixed(2)}</span></div>
          <div className="seven-even-odd__summary">
            <div><span>Market</span><b>{marketLabel}</b></div>
            <div><span>Strategy</span><b>{strategy === 'even' ? 'Even' : 'Odd'}</b></div>
            <div><span>Prediction</span><b>Awaiting analysis</b></div>
            <div><span>Result</span><b className="muted">—</b></div>
            <div><span>Latest trade P/L</span><b>$0.00</b></div>
          </div>
          <div className="seven-even-odd__total"><span>Recorded total profit</span><b>—</b><small>No settled trades recorded in this workspace yet</small></div>
          <div className="seven-even-odd__progress"><div><span>18-layer diagnostic progress</span><b>{layers.length ? layers.filter(layer => layer.status === 'PASS').length + '/18 passed' : 'Not run'}</b></div><div className="seven-even-odd__track"><i style={{ width: progress + '%' }} /></div></div>
        </section>

        <section className="seven-even-odd__controls">
          <div className="seven-even-odd__section-title"><div><small>BOT CONFIGURATION</small><h2>Analysis settings</h2></div><span>READ-ONLY MODE</span></div>
          <div className="seven-even-odd__fields">
            <label>Market<select value={market} onChange={event => setMarket(event.target.value)}>{MARKETS.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>Parity strategy<select value={strategy} onChange={event => setStrategy(event.target.value as 'even' | 'odd')}><option value="even">Even</option><option value="odd">Odd</option></select></label>
            <label>Stake reference (USD)<input inputMode="decimal" type="number" min="0.35" step="0.01" value={stake} onChange={event => setStake(event.target.value)} /></label>
          </div>
          <p className="seven-even-odd__hint">These are dashboard settings only. The selected market and stake are not connected to a live order, and changing them cannot place a trade.</p>
          <div className="seven-even-odd__actions"><button type="button" onClick={() => void runEngineTest()} disabled={testing || !health?.connected}>{testing ? 'RUNNING PYTHON TEST…' : 'RUN 18-LAYER PYTHON TEST'}</button><button className="secondary" type="button" onClick={() => void checkEngine()} disabled={checking}>{checking ? 'CHECKING…' : 'REFRESH ENGINE'}</button></div>
          {test?.error && <p className="seven-even-odd__error">{test.error}</p>}
          {test && !test.error && <p className={test.passed ? 'seven-even-odd__testnote success' : 'seven-even-odd__testnote'}>{test.passed ? 'Python self-test passed.' : 'Python self-test did not pass.'} Synthetic test data only · no Deriv account · no trade placed.</p>}
        </section>

        <section className="seven-even-odd__diagnostics">
          <div className="seven-even-odd__section-title"><div><small>PYTHON ENGINE</small><h2>18-layer diagnostic report</h2></div><span>{layers.length ? layers.length + ' CHECKS' : 'AWAITING TEST'}</span></div>
          {layers.length ? <div className="seven-even-odd__layers">{layers.map(layer => <article key={layer.id}><span className="seven-even-odd__layer-id">{String(layer.id).padStart(2,'0')}</span><div><b>{layer.name}</b><p>{layer.detail}</p></div><strong className={'layer-' + layer.status.toLowerCase()}>{layer.status}</strong></article>)}</div> : <div className="seven-even-odd__empty">Run the protected Python self-test to display all 18 diagnostic checks. It uses synthetic test ticks, not live market data.</div>}
          {test?.report && <div className="seven-even-odd__counts"><span><b>{test.report.passed ?? 0}</b> Passed</span><span><b>{test.report.warnings ?? 0}</b> Warnings</span><span><b>{test.report.blocked ?? 0}</b> Blocked</span></div>}
        </section>

        <section className="seven-even-odd__engine">
          <div><small>PYTHON ENGINE CONNECTION</small><h2>Service status</h2><p>{health?.connected ? 'The separate Cloudflare Python analysis engine is responding.' : health?.error || 'Checking the Python analysis engine…'}</p></div>
          <dl><div><dt>Service</dt><dd>{health?.service || '—'}</dd></div><div><dt>Runtime</dt><dd>{health?.runtime || '—'}</dd></div><div><dt>Execution</dt><dd>{health?.execution_enabled === false ? 'Disabled · analysis only' : 'Unavailable'}</dd></div><div><dt>Last checked</dt><dd>{checkedAt || '—'}</dd></div></dl>
        </section>
        <aside className="seven-even-odd__safety"><b>EXECUTION LOCKED · ANALYSIS ONLY</b><p>The Python service is read-only and cannot place BUY orders. No live prediction, trade result, or profit is fabricated here. The 18 checks assess sample quality and safety; they do not guarantee or predict random digit outcomes. SmartTrader Diamond remains completely separate.</p></aside>
        <Link className="seven-even-odd__back" to="/">← Back to SEVEN 7 homepage</Link>
      </div>
    </main>
  );
}
