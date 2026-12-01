import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import './even-odd-dashboard.scss';
import TargetProfitCelebration from './target-profit-celebration';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const initialSnapshot: StrategyBotSnapshot = {
  active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD', selectedContractType: null,
  phase: 'OFFLINE', sampleCount: 0, latestDigit: null, latestParity: null, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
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
  stopLoss: '',
  targetProfit: '5.00',
  maxConsecutiveLosses: '',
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
  const [sniperAnalysisDismissed, setSniperAnalysisDismissed] = useState(false);
  const [settings, setSettings] = useState<BotSettings>(defaultSettings);
  const [selectedMarket, setSelectedMarket] = useState('1HZ10V');
  const [predictionMode, setPredictionMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [manualDirection, setManualDirection] = useState<'OVER' | 'UNDER'>('OVER');
  const [manualBarrier, setManualBarrier] = useState(2);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [tradeAuthorized, setTradeAuthorized] = useState(false);
  const [error, setError] = useState('');
  const [, setStatus] = useState('Connect a Deriv account to begin.');
  const [activeTab, setActiveTab] = useState<'bot' | 'history'>('bot');
  const socketRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef<StrategyBotSession | null>(null);
  const restoringRef = useRef(false);
  const [targetProfitCelebrationOpen, setTargetProfitCelebrationOpen] = useState(false);
  const targetSessionWasActive = useRef(false);
  const targetCelebrationShown = useRef(false);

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
        const session = new StrategyBotSession('over2', ws, setSnapshot, selected.account_id, selected.account_type);
        session.selectMarket(selectedMarket);
        sessionRef.current = session;
        session.setConnected(true);
        session.startMarketFeed();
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
  }, [selectedMarket]);

  const restoreSession = useCallback(async () => {
    if (restoringRef.current) return;
    restoringRef.current = true;
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        setStatus('Authorize Deriv with trading permission to connect.');
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30_000) {
        if (!auth.refresh_token) throw new Error('Deriv access token expired. Please reconnect your account.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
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
      sessionRef.current?.stop('Flash AI dashboard closed. Any open contract will settle normally.');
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

  useEffect(() => {
    if (snapshot.active && snapshot.phase !== 'SCANNING' && snapshot.phase !== 'WAITING_FOR_PORTFOLIO') setSniperAnalysisDismissed(true);
  }, [snapshot.active, snapshot.phase]);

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
      flashMode: predictionMode,
      flashDirection: manualDirection,
      flashBarrier: manualBarrier,
      ...(settings.stopLoss.trim() ? { maxDailyLoss: Number(settings.stopLoss) } : {}),
      maxDailyProfit: Number(settings.targetProfit),
      ...(settings.maxConsecutiveLosses.trim() ? { maxConsecutiveLosses: Number(settings.maxConsecutiveLosses) } : {}),
      martingale: settings.martingale,
    };
    if (!Number.isFinite(config.stake) || config.stake <= 0 ||
        (config.maxDailyLoss !== undefined && (!Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0)) ||
        !Number.isFinite(config.maxDailyProfit) || config.maxDailyProfit <= 0 ||
        (config.maxConsecutiveLosses !== undefined && (!Number.isInteger(config.maxConsecutiveLosses) || config.maxConsecutiveLosses < 1 || config.maxConsecutiveLosses > 1000))) {
      setError('Check your stake, optional loss limits and target-profit settings.');
      return;
    }
    if (accountMode === 'real' && !window.confirm(
      'REAL ACCOUNT WARNING\n\nThe Flash AI can submit real Deriv contracts and lose real money. It will use the selected account and your configured risk limits. Do you explicitly want to start live execution?'
    )) return;
    setError('');
    const result = sessionRef.current.start(accountMode, config);
    setStatus(result.started ? 'BOT RUNNING · ' + accountMode.toUpperCase() : 'START BLOCKED');
    if (result.started) setSniperAnalysisDismissed(false);
    if (!result.started) setError(result.reason);
  };

  const stopBot = () => {
    sessionRef.current?.stop('STOP pressed. No new purchases will be submitted. Any accepted purchase or open contract will still be reconciled and settle normally.');
    setStatus('BOT STOPPED');
  };

  const canStart = Boolean(tradeAuthorized && snapshot.connected && snapshot.portfolioReady && snapshot.balance !== null &&
    !snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT' && !snapshot.openContractId);
  const modeAccounts = accounts.filter(item => item.account_type === accountMode);
  const currency = snapshot.currency || account?.currency || 'USD';

  useEffect(() => {
    if (snapshot.active) {
      targetSessionWasActive.current = true;
      targetCelebrationShown.current = false;
      return;
    }
    const target = Number(settings.targetProfit);
    if (targetSessionWasActive.current && !targetCelebrationShown.current && target > 0 &&
        snapshot.dailyNet >= target && snapshot.lastReason.toLowerCase().includes('target profit reached')) {
      targetCelebrationShown.current = true;
      setTargetProfitCelebrationOpen(true);
    }
  }, [snapshot.active, snapshot.dailyNet, snapshot.lastReason, settings.targetProfit]);

  return (
    <>
      <TargetProfitCelebration open={targetProfitCelebrationOpen} botName="Flash AI" onClose={() => setTargetProfitCelebrationOpen(false)} />
    <main className="seven-even-odd">
      <header className="seven-even-odd__topbar"><Link to="/" className="seven-even-odd__brand"><img src="/seven7-logo.svg" alt="SEVEN 7"/><span><b>SEVEN 7</b><small>FLASH AI WORKSPACE</small></span></Link><nav><Link to="/">Platform Home</Link><Link to="/smart-trader">SmartTrader Diamond</Link></nav></header>
      <div className="seven-even-odd__content">
        <section className="seven-even-odd__purple">
          <div className="seven-even-odd__flash-head"><div className="seven-even-odd__flash-title"><span className="seven-even-odd__flash-icon">ϟ</span><div><h1>Flash AI</h1><span className={'seven-even-odd__connection ' + (snapshot.connected ? 'is-online' : '')}>{snapshot.connected ? '● ONLINE' : connecting ? '● CONNECTING' : '● OFFLINE'}</span></div></div><div className="seven-even-odd__bot-status"><small>STATUS</small><strong>{snapshot.active ? 'Running' : snapshot.phase === 'BUYING' ? 'Buying' : snapshot.phase === 'OPEN_CONTRACT' ? 'In Trade' : 'Idle'}</strong></div></div>
          <div className="seven-even-odd__balance-card"><div><small>ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : '$' + snapshot.balance.toFixed(2)}</strong><span>{currency}</span></div><span className="seven-even-odd__wallet-icon">▣</span></div>
          <section className="seven-even-odd__configuration" aria-labelledby="even-odd-config-title"><div className="seven-even-odd__configuration-head"><h2 id="even-odd-config-title">FLASH AI CONFIGURATION</h2><button type="button" onClick={() => setSettingsOpen(true)}>ACCOUNT SETTINGS ⚙</button></div>
            <div className="seven-even-odd__config-grid">
              <label>VOLATILITY MARKET<select value={selectedMarket} onChange={event => { setSelectedMarket(event.target.value); sessionRef.current?.selectMarket(event.target.value); }} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{DEFAULT_MARKET_REGISTRY.map(item => <option key={item.symbol} value={item.symbol}>{item.label} · {item.symbol}</option>)}</select></label>
              <label>STAKE ({currency})<input type="number" min="0.01" step="0.01" value={settings.stake} onChange={event => updateSetting('stake', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>SESSION STOP-LOSS ({currency}) · OPTIONAL<input type="number" min="0.01" step="0.01" placeholder="Leave blank for no limit" value={settings.stopLoss} onChange={event => updateSetting('stopLoss', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>TARGET PROFIT ({currency})<input type="number" min="0.01" step="0.01" value={settings.targetProfit} onChange={event => updateSetting('targetProfit', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label className="seven-even-odd__martingale-field">MARTINGALE <span className="seven-even-odd__martingale-value">{settings.martingale ? '1.5× ON' : 'OFF'}</span><input className="seven-even-odd__martingale-toggle" type="checkbox" checked={settings.martingale} onChange={event => updateSetting('martingale', event.target.checked)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label className="seven-even-odd__loss-field">MAX CONSECUTIVE LOSSES · OPTIONAL<input type="number" min="1" max="1000" step="1" placeholder="Leave blank for no limit" value={settings.maxConsecutiveLosses} onChange={event => updateSetting('maxConsecutiveLosses', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
            </div>
          </section>
          <section className="seven-even-odd__prediction" aria-label="Flash AI prediction selection">
            <div className="seven-even-odd__prediction-head"><div><small>LIVE DIGIT PREDICTION</small><strong>Over / Under selection</strong></div><span>{predictionMode === 'AUTO' ? 'AUTO ENGINE' : 'MANUAL PICK'}</span></div>
            <div className="seven-even-odd__prediction-modes"><button type="button" className={predictionMode === 'AUTO' ? 'selected' : ''} onClick={() => setPredictionMode('AUTO')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>AUTOMATIC</button><button type="button" className={predictionMode === 'MANUAL' ? 'selected' : ''} onClick={() => setPredictionMode('MANUAL')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>MANUAL</button></div>
            {predictionMode === 'MANUAL' ? <>
              <div className="seven-even-odd__prediction-directions"><button type="button" className={manualDirection === 'OVER' ? 'selected' : ''} onClick={() => { setManualDirection('OVER'); if (manualBarrier === 9) setManualBarrier(8); }} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DIGIT OVER</button><button type="button" className={manualDirection === 'UNDER' ? 'selected' : ''} onClick={() => { setManualDirection('UNDER'); if (manualBarrier === 0) setManualBarrier(1); }} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DIGIT UNDER</button></div>
              <div className="seven-even-odd__prediction-digits" aria-label="Choose digit barrier">{Array.from({ length: 10 }, (_, digit) => <button type="button" key={digit} className={manualBarrier === digit ? 'selected' : ''} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT' || (manualDirection === 'OVER' ? digit === 9 : digit === 0)} onClick={() => setManualBarrier(digit)}>{digit}</button>)}</div>
              <p>Manual Under waits for a live digit above your selected barrier (for example, Under 7 waits for 8 or 9). Manual Over waits for digit 0 as entry confirmation. These are entry filters, not predictions.</p>
            </> : <p>Automatic mode waits for digit 0 or 8/9, requests fresh one-tick quotes for the Over 2, Under 8, Even and Odd contracts supported by the selected market, compares the valid quotes, then submits only the strongest eligible contract. Unsupported contracts are skipped; it never opens multiple contracts together.</p>}
          </section>
          <div className="seven-even-odd__account-strip"><span>{account ? account.account_type.toUpperCase() + ' ACCOUNT · ' + account.account_id : 'DERIV ACCOUNT NOT CONNECTED'}</span><span>{tradeAuthorized ? 'TRADE ACCESS AUTHORIZED' : 'TRADE ACCESS REQUIRED'}</span></div>
        </section>
        <div className="seven-even-odd__run-controls"><button type="button" className="seven-even-odd__start" onClick={startBot} disabled={!canStart}>▶ START BOT</button><button type="button" className="seven-even-odd__stop" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>□ STOP BOT</button></div>
        {error && <div className="seven-even-odd__error" role="alert">{error}</div>}
        {snapshot.active && !sniperAnalysisDismissed && <section className="seven-even-odd__sniper-analysis" role="status" aria-live="polite"><span className="seven-even-odd__sniper-orbit" aria-hidden="true"><i /></span><div><b>AI SNIPER TARGET ANALYSIS ENGINE</b><p>Scanning fresh live digits for a valid Over / Under entry signal. This panel closes automatically when the entry signal is identified.</p><div className="seven-even-odd__sniper-track"><i /></div></div></section>}
        <section className="seven-even-odd__white-panel">
          <div className="seven-even-odd__tabs" role="tablist" aria-label="Flash AI views"><button type="button" role="tab" aria-selected={activeTab === 'bot'} className={activeTab === 'bot' ? 'selected' : ''} onClick={() => setActiveTab('bot')}>⚙ Trading Bot</button><button type="button" role="tab" aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'selected' : ''} onClick={() => setActiveTab('history')}>Trading History</button></div>
          {activeTab === 'bot' ? <>
            <div className="seven-even-odd__primary-stat"><small>COMPLETED TRADES</small><strong>{snapshot.completedTrades}</strong></div>
            <div className="seven-even-odd__primary-stat"><small>CURRENT STAKE</small><strong>{'$' + Number(settings.stake || 0).toFixed(2)}</strong></div>
            <div className="seven-even-odd__primary-stat"><small>TOTAL PROFIT</small><strong className={snapshot.dailyNet >= 0 ? 'positive' : 'negative'}>{(snapshot.dailyNet >= 0 ? '+' : '-') + '$' + Math.abs(snapshot.dailyNet).toFixed(2)}</strong></div>
            <div className="seven-even-odd__detail-grid">
              <article><small>MARKET</small><strong>{snapshot.selectedMarket === '1HZ10V' ? 'Volatility 10 (1s) · 1HZ10V' : snapshot.selectedMarket || 'Volatility 10 (1s)'}</strong></article><article><small>VOLATILITY</small><strong>{snapshot.connected ? 'Live market feed' : 'Waiting for connection'}</strong></article><article><small>LATEST LIVE DIGIT</small><strong>{snapshot.latestDigit ?? 'Waiting for live digit'}</strong></article><article><small>LIVE SELECTED CONTRACT</small><strong>{snapshot.selectedContractType || (predictionMode === 'MANUAL' ? manualDirection + ' ' + manualBarrier : 'Evaluating live digits')}</strong></article><article><small>EXECUTION STATUS</small><strong>{snapshot.openContractId ? 'Contract running' : snapshot.phase === 'BUYING' ? 'Submitting buy' : 'Waiting for a fresh live quote'}</strong></article><article className="wide"><small>PROFIT / LOSS</small><strong className={snapshot.dailyNet >= 0 ? 'positive' : 'negative'}>{snapshot.dailyNet === 0 ? '—' : (snapshot.dailyNet > 0 ? '+' : '-') + '$' + Math.abs(snapshot.dailyNet).toFixed(2)}</strong></article>
            </div>
            <section className="seven-even-odd__market-prices">
              <div className="seven-even-odd__market-prices-head"><small>LIVE VOLATILITY INDEX PRICES</small><b>{snapshot.marketPrices?.filter(item => item.latestQuote !== null).length || 0} / 13 LIVE</b></div>
              <div className="seven-even-odd__market-prices-grid">
                {DEFAULT_MARKET_REGISTRY.map(item => {
                  const feed = snapshot.marketPrices?.find(price => price.symbol === item.symbol);
                  const selected = selectedMarket === item.symbol;
                  return <button type="button" key={item.symbol} className={selected ? 'selected' : ''} onClick={() => { setSelectedMarket(item.symbol); sessionRef.current?.selectMarket(item.symbol); }} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>
                    <span>{item.label}</span><b>{feed?.latestQuote !== null && feed?.latestQuote !== undefined ? String(feed.latestQuote) : '—'}</b><small>{feed?.connection === 'SUBSCRIBED' ? 'LIVE' : feed?.connection || 'WAITING'}</small>
                  </button>;
                })}
              </div>
            </section>
          </> : <div className="seven-even-odd__history-view"><div className="seven-even-odd__history-title"><div><small>SETTLED CONTRACTS</small><h2>Trading History</h2></div><strong>{snapshot.history.length} records</strong></div>{snapshot.history.length ? snapshot.history.map(item => <div className="seven-even-odd__history-row" key={item.contractId}><span><b>{item.contractType}</b><small>{item.symbol} · {item.status}</small></span><strong className={item.pnl >= 0 ? 'positive' : 'negative'}>{(item.pnl >= 0 ? '+' : '-') + '$' + Math.abs(item.pnl).toFixed(2)}</strong></div>) : <p className="seven-even-odd__empty">No settled trades yet. Completed contracts will appear here.</p>}</div>}
        </section>
        <Link className="seven-even-odd__back" to="/">← Back to SEVEN 7 homepage</Link>
      </div>
      {settingsOpen && <div className="seven-even-odd__settings-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}><section className="seven-even-odd__settings" role="dialog" aria-modal="true" aria-label="Deriv account settings">
        <div className="seven-even-odd__settings-head"><div><small>SECURE ACCOUNT CONNECTION</small><h2>Account Settings</h2></div><button type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings">×</button></div>
        <div className="seven-even-odd__account-actions"><small>DERIV ACCOUNT · {account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'NOT CONNECTED'}</small><div className="seven-even-odd__account-modes"><button type="button" className={accountMode === 'demo' ? 'selected' : ''} onClick={() => changeAccountMode('demo')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DEMO</button><button type="button" className={accountMode === 'real' ? 'selected' : ''} onClick={() => changeAccountMode('real')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>REAL</button></div>
          {modeAccounts.length > 1 && <select aria-label="Select Deriv account" value={account?.account_id || ''} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'} onChange={event => { const selected = modeAccounts.find(item => item.account_id === event.target.value); const auth = getAuthInfo(); if (selected && auth?.access_token) void connectAccount(selected, auth.access_token); }}>{modeAccounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_id}</option>)}</select>}
          <button type="button" onClick={() => void authorizeAccount()} disabled={connecting || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{connecting ? 'CONNECTING…' : tradeAuthorized ? 'REAUTHORIZE TRADE' : 'AUTHORIZE TRADE ACCESS'}</button><small>{snapshot.portfolioReady ? 'Balance synced · no open contracts' : snapshot.connected ? 'Checking balance and open contracts…' : 'Secure Deriv authorization required'}</small><small className={tradeAuthorized ? 'trade-ready' : 'trade-required'}>{tradeAuthorized ? 'Trade permission confirmed' : 'Trade permission required'}</small></div>
        <p>Connect through Deriv secure authorization. No API token is entered or displayed. Keep Demo selected while verifying execution.</p><button className="save-settings" type="button" onClick={() => setSettingsOpen(false)}>DONE</button>
      </section></div>}
    </main>
    </>
  );
}
