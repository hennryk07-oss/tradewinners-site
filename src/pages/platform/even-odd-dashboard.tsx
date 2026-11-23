import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import './even-odd-dashboard.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const initialSnapshot: StrategyBotSnapshot = {
  active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD',
  phase: 'OFFLINE', sampleCount: 0, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
  completedTrades: 0, consecutiveLosses: 0, dailyNet: 0, lastReason: 'Connect a Deriv account to begin.', history: [],
};

type BotSettings = {
  stake: string;
  stopLoss: string;
  targetProfit: string;
  maxConsecutiveLosses: string;
  martingale: boolean;
};

const defaultSettings: BotSettings = {
  stake: '0.35',
  stopLoss: '5.00',
  targetProfit: '5.00',
  maxConsecutiveLosses: '3',
  martingale: false,
};

export default function EvenOddDashboard() {
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>(() => {
    try { return localStorage.getItem('seven7_even_odd_account_mode') === 'real' ? 'real' : 'demo'; }
    catch { return 'demo'; }
  });
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [accounts, setAccounts] = useState<DerivAccount[]>([]);
  const [snapshot, setSnapshot] = useState<StrategyBotSnapshot>(initialSnapshot);
  const [settings, setSettings] = useState<BotSettings>(defaultSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [tradeAuthorized, setTradeAuthorized] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Connect a Deriv account to begin.');
  const socketRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef<StrategyBotSession | null>(null);
  const restoringRef = useRef(false);

  const connectAccount = useCallback(async (selected: DerivAccount, accessToken: string) => {
    sessionRef.current?.stop('Switching the selected Deriv account.');
    sessionRef.current = null;
    socketRef.current?.close();
    setAccount(null);
    setConnecting(true);
    setError('');
    setStatus('Creating secure Deriv account connection…');
    try {
      const url = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, selected.account_id);
      const ws = new WebSocket(url);
      socketRef.current = ws;
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        const session = new StrategyBotSession('parity', ws, setSnapshot, selected.account_id, selected.account_type);
        sessionRef.current = session;
        session.setConnected(true);
        session.requestAccountSync();
        setAccount(selected);
        setConnecting(false);
        setStatus('Connected · checking balance and open contracts');
        try { localStorage.setItem('active_loginid', selected.account_id); } catch { /* Account selection remains active for this page. */ }
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        try {
          const message = JSON.parse(String(event.data));
          sessionRef.current?.handleMessage(message);
        } catch { /* Ignore malformed WebSocket frames. */ }
      };
      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        sessionRef.current?.setConnected(false);
        setConnecting(false);
        setError('Deriv connection failed. Reconnect and check your account authorization.');
        setStatus('Connection error');
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        sessionRef.current?.setConnected(false);
        setConnecting(false);
        setStatus('Deriv disconnected · new purchases stopped');
      };
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect to the selected Deriv account.');
      setStatus('Connection failed');
    }
  }, []);

  const restoreSession = useCallback(async () => {
    if (restoringRef.current) return;
    restoringRef.current = true;
    try {
      const auth = getAuthInfo();
      if (!auth?.access_token) {
        setStatus('Authorize Deriv with trading permission to connect.');
        return;
      }
      const list = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      setAccounts(list);
      const stored = localStorage.getItem('active_loginid');
      const selected = list.find(item => item.account_type === accountMode && item.account_id === stored)
        || list.find(item => item.account_type === accountMode);
      if (!selected) {
        setAccount(null);
        setStatus('No authorized ' + accountMode.toUpperCase() + ' account was returned by Deriv.');
        return;
      }
      await connectAccount(selected, auth.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not restore Deriv authorization.');
      setStatus('Account authorization needs attention');
    } finally {
      restoringRef.current = false;
    }
  }, [accountMode, connectAccount]);

  const authorizeAccount = useCallback(async () => {
    setError('');
    try {
      sessionStorage.setItem('seven7_strategy_return_to', '/even-odd');
      setConnecting(true);
      setStatus('Opening Deriv secure authorization…');
      await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not start Deriv authorization.');
      setStatus('Authorization failed');
    }
  }, [restoreSession]);

  useEffect(() => {
    void restoreSession();
    try { setTradeAuthorized(localStorage.getItem('seven7_even_odd_trade_authorized') === '1'); } catch { setTradeAuthorized(false); }
    const onAuthorized = () => {
      try { setTradeAuthorized(localStorage.getItem('seven7_even_odd_trade_authorized') === '1'); } catch { setTradeAuthorized(false); }
      void restoreSession();
    };
    const onAuthFailed = () => setTradeAuthorized(false);
    window.addEventListener('seven7-deriv-authorized', onAuthorized);
    window.addEventListener('seven7-even-odd-auth-failed', onAuthFailed);
    return () => {
      window.removeEventListener('seven7-deriv-authorized', onAuthorized);
      window.removeEventListener('seven7-even-odd-auth-failed', onAuthFailed);
      sessionRef.current?.stop('Flash Bot dashboard closed. Any open contract will settle normally.');
      socketRef.current?.close();
      socketRef.current = null;
      sessionRef.current = null;
    };
  }, [restoreSession]);

  const changeAccountMode = (mode: 'demo' | 'real') => {
    if (mode === accountMode || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT' || snapshot.openContractId) return;
    sessionRef.current?.stop('Changing account mode.');
    socketRef.current?.close();
    sessionRef.current = null;
    setAccount(null);
    setSnapshot(initialSnapshot);
    setAccountMode(mode);
    try { localStorage.setItem('seven7_even_odd_account_mode', mode); } catch { /* Mode remains selected until this page is closed. */ }
    setStatus('Connecting to the selected ' + mode.toUpperCase() + ' account…');
  };

  const updateSetting = (key: keyof BotSettings, value: string | boolean) => {
    setSettings(previous => ({ ...previous, [key]: value }));
  };

  const startBot = () => {
    if (!tradeAuthorized) {
      setError('Deriv Trade permission is required. Press AUTHORIZE TRADE ACCESS and approve the Trade permission before starting.');
      return;
    }
    if (!account || account.account_type !== accountMode || !sessionRef.current) {
      setError('Connect the selected Deriv account before starting the bot.');
      return;
    }
    const config = {
      stake: Number(settings.stake),
      currency: snapshot.currency,
      maxDailyLoss: Number(settings.stopLoss),
      maxDailyProfit: Number(settings.targetProfit),
      maxConsecutiveLosses: Number(settings.maxConsecutiveLosses),
      martingale: settings.martingale,
    };
    if (!Number.isFinite(config.stake) || config.stake <= 0 ||
        !Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0 ||
        !Number.isFinite(config.maxDailyProfit) || config.maxDailyProfit <= 0 ||
        !Number.isInteger(config.maxConsecutiveLosses) || config.maxConsecutiveLosses < 1 || config.maxConsecutiveLosses > 3) {
      setError('Check your stake, stop-loss, target-profit and consecutive-loss settings.');
      return;
    }
    if (accountMode === 'real' && !window.confirm(
      'REAL ACCOUNT WARNING\n\nThe Even/Odd Flash Bot can submit real Deriv contracts and lose real money. It will use the selected account and your configured risk limits. Do you explicitly want to start live execution?'
    )) return;
    setError('');
    const result = sessionRef.current.start(accountMode, config);
    setStatus(result.started ? 'BOT RUNNING · ' + accountMode.toUpperCase() : 'START BLOCKED');
    if (!result.started) setError(result.reason);
  };

  const stopBot = () => {
    sessionRef.current?.stop('STOP pressed. No new purchases will be submitted. Any accepted purchase or open contract will still be reconciled and settle normally.');
    setStatus('BOT STOPPED');
  };

  const canStart = Boolean(tradeAuthorized && snapshot.connected && snapshot.portfolioReady && snapshot.balance !== null &&
    !snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT' && !snapshot.openContractId);
  const modeAccounts = accounts.filter(item => item.account_type === accountMode);
  const phaseLabel = snapshot.phase.replace(/_/g, ' ');
  const currency = snapshot.currency || account?.currency || 'USD';

  return (
    <main className="seven-even-odd">
      <header className="seven-even-odd__topbar">
        <Link to="/" className="seven-even-odd__brand"><img src="/seven7-logo.svg" alt="SEVEN 7"/><span><b>SEVEN 7</b><small>INDEPENDENT BOT WORKSPACE</small></span></Link>
        <nav><Link to="/">Platform Home</Link><Link to="/smart-trader">SmartTrader Diamond</Link></nav>
      </header>

      <div className="seven-even-odd__content">
        <div className="seven-even-odd__eyebrow">SEVEN 7 · INDEPENDENT PARITY EXECUTION</div>
        <div className="seven-even-odd__heading">
          <div><h1>Even/Odd Flash Bot</h1><p>Dual-outcome analysis with controlled Deriv execution</p></div>
          <span className={'seven-even-odd__status ' + (snapshot.connected ? 'online' : '')}>{snapshot.connected ? '● DERIV CONNECTED' : connecting ? '● CONNECTING' : '● NOT CONNECTED'}</span>
        </div>

        <section className="seven-even-odd__account">
          <div className="seven-even-odd__account-main">
            <small>SELECTED DERIV ACCOUNT</small>
            <strong>{account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'Connect a Deriv account'}</strong>
            <span>{snapshot.portfolioReady ? 'Balance received · no open contracts detected' : snapshot.connected ? 'Checking account balance and open contracts…' : 'Secure Deriv authorization required'}</span>
            <span className={tradeAuthorized ? 'trade-ready' : 'trade-required'}>{tradeAuthorized ? 'Deriv Trade permission confirmed' : 'Trade permission required before execution can start'}</span>
          </div>
          <div className="seven-even-odd__balance"><small>ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2)} {currency}</strong></div>
          <div className="seven-even-odd__account-actions">
            <div className="seven-even-odd__account-modes">
              <button type="button" className={accountMode === 'demo' ? 'selected' : ''} onClick={() => changeAccountMode('demo')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DEMO</button>
              <button type="button" className={accountMode === 'real' ? 'selected' : ''} onClick={() => changeAccountMode('real')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>REAL</button>
            </div>
            {modeAccounts.length > 1 && <select aria-label="Select Deriv account" value={account?.account_id || ''} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'} onChange={event => {
              const selected = modeAccounts.find(item => item.account_id === event.target.value);
              const auth = getAuthInfo();
              if (selected && auth?.access_token) void connectAccount(selected, auth.access_token);
            }}>{modeAccounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_id}</option>)}</select>}
            <button type="button" onClick={() => void authorizeAccount()} disabled={connecting || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{connecting ? 'CONNECTING…' : tradeAuthorized ? 'REAUTHORIZE TRADE' : 'AUTHORIZE TRADE ACCESS'}</button>
          </div>
        </section>

        <section className="seven-even-odd__botcard">
          <div className="seven-even-odd__bothead">
            <div><span className="seven-even-odd__live-dot"/><span>EVEN ↔ ODD · AUTOMATIC CONTRACT SELECTION</span></div>
            <span className="seven-even-odd__stake">Base stake: {Number(settings.stake || 0).toFixed(2)} {currency}</span>
          </div>
          <div className="seven-even-odd__metrics">
            <article><small>BOT STATUS</small><strong>{phaseLabel}</strong></article>
            <article><small>MARKET CANDIDATES READY</small><strong>{snapshot.eligibleMarkets}/13</strong></article>
            <article><small>COMPLETED TRADES</small><strong>{snapshot.completedTrades}</strong></article>
            <article><small>CONSECUTIVE LOSSES</small><strong>{snapshot.consecutiveLosses}/{settings.maxConsecutiveLosses}</strong></article>
            <article><small>SESSION NET P/L</small><strong className={snapshot.dailyNet >= 0 ? 'positive' : 'negative'}>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {currency}</strong></article>
            <article><small>OPEN CONTRACT</small><strong>{snapshot.openContractId || 'None'}</strong></article>
          </div>
          <div className="seven-even-odd__decision">
            <div><small>ENGINE DECISION</small><strong>{snapshot.phase === 'BUYING' ? 'BUY REQUEST SUBMITTED' : snapshot.phase === 'OPEN_CONTRACT' ? 'CONTRACT OPEN · SETTLEMENT PENDING' : snapshot.active ? 'EVALUATING EVEN AND ODD' : 'READY WHEN ACCOUNT CHECKS PASS'}</strong></div>
            <div><small>MARKET SELECTED BY ENGINE</small><strong>{snapshot.selectedMarket || 'Waiting for a verified market'}</strong></div>
            <p>{snapshot.lastReason}</p>
          </div>
          <div className="seven-even-odd__actions">
            <button type="button" onClick={startBot} disabled={!canStart}>▶ START BOT</button>
            <button type="button" className="secondary" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>■ STOP BOT</button>
            <button type="button" className="secondary settings-trigger" onClick={() => setSettingsOpen(true)}>⚙ SETTINGS</button>
          </div>
          <p className="seven-even-odd__hint">The engine evaluates both DIGITEVEN and DIGITODD proposals, then may buy at most one contract when its historical holdout, fresh-price and risk checks all pass. It can also stand aside. STOP blocks new purchases; an already accepted contract must still settle.</p>
        </section>

        <section className="seven-even-odd__history">
          <div className="seven-even-odd__history-head"><div><small>TRADE RECORD</small><h2>Recent contract results</h2></div><b>{snapshot.history.length} RESULTS</b></div>
          {snapshot.history.length ? snapshot.history.map(item => (
            <div className="seven-even-odd__history-row" key={item.contractId}>
              <span><b>{item.status.toUpperCase()}</b> · {item.contractType} · {item.symbol}</span>
              <strong className={item.pnl >= 0 ? 'positive' : 'negative'}>{item.pnl >= 0 ? '+' : ''}{item.pnl.toFixed(2)} {currency}</strong>
            </div>
          )) : <p className="seven-even-odd__empty">No settled contracts yet. Start with the Demo account and review each result.</p>}
        </section>

        {error && <div className="seven-even-odd__error" role="alert">{error}</div>}
        <div className="seven-even-odd__status-line">{status}</div>
        <aside className="seven-even-odd__safety">
          <b>EXECUTION & RISK CONTROLS</b>
          <p>One open contract at a time. The bot uses fixed stake by default, stops at the configured session loss or profit target, and blocks a stake that could exceed the remaining loss budget. Optional 1.5× Martingale progression is bounded by the consecutive-loss limit and session loss budget. These limits are local to this bot session, not shared with other bots; do not run another bot on the same Deriv account at the same time. No outcome is guaranteed. Real mode requires a separate confirmation before starting.</p>
        </aside>
        <Link className="seven-even-odd__back" to="/">← Back to SEVEN 7 homepage</Link>
      </div>

      {settingsOpen && <div className="seven-even-odd__settings-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
        <section className="seven-even-odd__settings" role="dialog" aria-modal="true" aria-label="Even/Odd Flash Bot settings">
          <div className="seven-even-odd__settings-head"><div><small>EXECUTION RISK CONTROLS</small><h2>Bot Settings</h2></div><button type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings">×</button></div>
          <label>Stake per trade ({currency})<input type="number" min="0.01" step="0.01" value={settings.stake} onChange={event => updateSetting('stake', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
          <label>Session stop-loss ({currency})<input type="number" min="0.01" step="0.01" value={settings.stopLoss} onChange={event => updateSetting('stopLoss', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
          <label>Session target profit ({currency})<input type="number" min="0.01" step="0.01" value={settings.targetProfit} onChange={event => updateSetting('targetProfit', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
          <label>Maximum consecutive losses<select value={settings.maxConsecutiveLosses} onChange={event => updateSetting('maxConsecutiveLosses', event.target.value)} disabled={snapshot.active}><option value="1">1 loss</option><option value="2">2 losses</option><option value="3">3 losses</option></select></label>
          <label className="seven-even-odd__toggle"><span>Martingale progression · 1.5×</span><input type="checkbox" checked={settings.martingale} onChange={event => updateSetting('martingale', event.target.checked)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/><small>{settings.martingale ? 'ON' : 'OFF'}</small></label>
          <p>When enabled, the next stake increases by 1.5× after a loss and resets after a win. Progression is capped by the selected consecutive-loss limit and the daily loss budget. Settings cannot be changed while the bot is running. Risk limits are tracked within this bot session, not as a broker-wide account limit.</p>
          <button className="save-settings" type="button" onClick={() => setSettingsOpen(false)}>SAVE SETTINGS</button>
        </section>
      </div>}
    </main>
  );
}
