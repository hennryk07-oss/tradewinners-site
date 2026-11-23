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
  numberOfRuns: string;
};

const defaultSettings: BotSettings = {
  stake: '0.35',
  stopLoss: '5.00',
  targetProfit: '5.00',
  maxConsecutiveLosses: '3',
  martingale: false,
  numberOfRuns: '10',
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
  const [activeTab, setActiveTab] = useState<'bot' | 'history'>('bot');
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
      maxTrades: Number(settings.numberOfRuns),
    };
    if (!Number.isFinite(config.stake) || config.stake <= 0 ||
        !Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0 ||
        !Number.isFinite(config.maxDailyProfit) || config.maxDailyProfit <= 0 ||
        !Number.isInteger(config.maxConsecutiveLosses) || config.maxConsecutiveLosses < 1 || config.maxConsecutiveLosses > 3 ||
        !Number.isInteger(config.maxTrades) || config.maxTrades < 1 || config.maxTrades > 100) {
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
  const phaseLabel = snapshot.active ? 'Running' : snapshot.phase === 'OFFLINE' ? 'Offline' : 'Idle';
  const currency = snapshot.currency || account?.currency || 'USD';
  const latestTrade = snapshot.history[0];
  const currentStake = Number(settings.stake) * (settings.martingale ? Math.pow(1.5, Math.min(snapshot.consecutiveLosses, 2)) : 1);
  const progress = Math.min(100, snapshot.completedTrades / Math.max(1, Number(settings.numberOfRuns)) * 100);

  return (
    <main className="seven-even-odd">
      <section className="flash-purple">
        <header className="flash-header">
          <div className="flash-brand"><span className="flash-bolt">ϟ</span><div><h1>Flash Bot</h1><p><i className={snapshot.connected ? 'online' : ''}/> {snapshot.connected ? 'ONLINE' : 'OFFLINE'}</p></div></div>
          <div className="flash-status"><small>STATUS</small><strong>{phaseLabel}</strong></div>
        </header>

        <div className="flash-timers">
          <article><small>COOLDOWN</small><strong><span>◷</span>0m 0s</strong></article>
          <article><small>SESSION RESET</small><strong><span>↻</span>{snapshot.completedTrades}/{settings.numberOfRuns} runs</strong></article>
        </div>

        <div className="flash-tabs">
          <button className={activeTab === 'bot' ? 'selected' : ''} onClick={() => setActiveTab('bot')}>⚙ Trading Bot</button>
          <button className={activeTab === 'history' ? 'selected' : ''} onClick={() => setActiveTab('history')}>Trading History</button>
        </div>

        {activeTab === 'bot' ? <>
          <section className="flash-balance">
            <div><small>ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2)}</strong><span>{currency}</span></div>
            <b className="wallet-icon">▣</b>
          </section>

          <section className="flash-config">
            <h2>CONFIGURATION</h2>
            <div className="flash-account">
              <div><small>DERIV ACCOUNT</small><strong>{account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'NOT CONNECTED'}</strong></div>
              <div className="flash-mode">
                <button type="button" className={accountMode === 'demo' ? 'selected' : ''} onClick={() => changeAccountMode('demo')} disabled={snapshot.active || Boolean(snapshot.openContractId)}>DEMO</button>
                <button type="button" className={accountMode === 'real' ? 'selected' : ''} onClick={() => changeAccountMode('real')} disabled={snapshot.active || Boolean(snapshot.openContractId)}>REAL</button>
              </div>
              {modeAccounts.length > 1 && <select aria-label="Deriv account" value={account?.account_id || ''} onChange={event => { const selected = modeAccounts.find(item => item.account_id === event.target.value); const auth = getAuthInfo(); if (selected && auth?.access_token) void connectAccount(selected, auth.access_token); }} disabled={snapshot.active || Boolean(snapshot.openContractId)}>{modeAccounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_id}</option>)}</select>}
              {(!tradeAuthorized || !account) && <button className="flash-authorize" type="button" onClick={() => void authorizeAccount()} disabled={connecting}>{connecting ? 'CONNECTING…' : 'AUTHORIZE DERIV'}</button>}
            </div>
            <div className="flash-fields">
              <label>STAKE ({currency})<input type="number" min="0.01" step="0.01" value={settings.stake} onChange={event => updateSetting('stake', event.target.value)} disabled={snapshot.active || Boolean(snapshot.openContractId)}/></label>
              <label>NUMBER OF RUNS<input type="number" min="1" max="100" step="1" value={settings.numberOfRuns} onChange={event => updateSetting('numberOfRuns', event.target.value)} disabled={snapshot.active || Boolean(snapshot.openContractId)}/></label>
              <label>TARGET PROFIT ({currency})<input type="number" min="0.01" step="0.01" value={settings.targetProfit} onChange={event => updateSetting('targetProfit', event.target.value)} disabled={snapshot.active || Boolean(snapshot.openContractId)}/></label>
              <label>MARTINGALE<select value={settings.martingale ? '1.5x' : 'off'} onChange={event => updateSetting('martingale', event.target.value === '1.5x')} disabled={snapshot.active || Boolean(snapshot.openContractId)}><option value="off">OFF</option><option value="1.5x">1.5x</option></select></label>
              <label className="wide">MAX CONSECUTIVE LOSSES<select value={settings.maxConsecutiveLosses} onChange={event => updateSetting('maxConsecutiveLosses', event.target.value)} disabled={snapshot.active || Boolean(snapshot.openContractId)}><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
            </div>
            <p className="flash-risk-note">Fixed stake and loss protection remain active. Martingale progression, when enabled, is capped at 1.5× and by your loss limit.</p>
          </section>
        </> : <section className="flash-config flash-history">
          <h2>TRADING HISTORY</h2>
          {snapshot.history.length ? snapshot.history.map((trade, index) => <div className="flash-history-row" key={trade.contractId + index}><span><b>{trade.contractType}</b><small>{trade.symbol} · {trade.status}</small></span><strong className={trade.pnl >= 0 ? 'positive' : 'negative'}>{trade.pnl >= 0 ? '+' : ''}{trade.pnl.toFixed(2)} {currency}</strong></div>) : <p>No completed trades yet.</p>}
        </section>}
      </section>

      <div className="flash-controls">
        <button type="button" className="flash-start" onClick={startBot} disabled={!canStart}>▷ Start Bot</button>
        <button type="button" className="flash-stop" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>□ Stop Bot</button>
      </div>

      <section className="flash-white">
        <div className="flash-progress"><small>SESSION PROGRESS</small><strong>{snapshot.completedTrades} / {settings.numberOfRuns}</strong><div><span style={{width: progress + '%'}}/></div></div>
        <div className="flash-summary">
          <article><small>CURRENT STAKE</small><strong>{currentStake.toFixed(2)} {currency}</strong></article>
          <article><small>TOTAL PROFIT</small><strong className={snapshot.dailyNet >= 0 ? 'positive' : 'negative'}>{snapshot.dailyNet >= 0 ? '+' : ''}{snapshot.dailyNet.toFixed(2)} {currency}</strong></article>
        </div>
        <div className="flash-details">
          <article><small>MARKET</small><strong>{snapshot.selectedMarket || 'Continuous Indices'}</strong></article>
          <article><small>VOLATILITY</small><strong>{snapshot.active ? 'Scanning…' : snapshot.connected ? 'Ready' : 'Offline'}</strong></article>
          <article><small>TRADE TYPE</small><strong>Digit Parity</strong></article>
          <article><small>CONTRACT</small><strong>{latestTrade?.contractType || 'EVEN ↔ ODD'}</strong></article>
          <article><small>PREDICTION</small><strong className="prediction">{snapshot.phase === 'BUYING' ? 'Submitting…' : snapshot.active ? 'Evaluating…' : 'Waiting…'}</strong></article>
          <article><small>OUTCOME</small><strong>{latestTrade ? latestTrade.status.toUpperCase() : 'Waiting…'}</strong></article>
          <article className="wide"><small>PROFIT / LOSS</small><strong className={latestTrade ? (latestTrade.pnl >= 0 ? 'positive' : 'negative') : ''}>{latestTrade ? (latestTrade.pnl >= 0 ? '+' : '') + latestTrade.pnl.toFixed(2) + ' ' + currency : '---'}</strong></article>
        </div>
      </section>

      {error && <div className="flash-error" role="alert">{error}</div>}
      <p className="flash-footer-status" role="status" aria-live="polite">{status}</p>
      <Link className="flash-home" to="/">← Back to SEVEN 7 homepage</Link>
    </main>
  );
}}
