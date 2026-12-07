import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import './diamond-even-dashboard.scss';
import TargetProfitCelebration from './target-profit-celebration';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const DIAMOND_MARKETS = [
  { symbol: 'R_10', label: 'Volatility 10 Index' }, { symbol: 'R_25', label: 'Volatility 25 Index' },
  { symbol: 'R_50', label: 'Volatility 50 Index' }, { symbol: 'R_75', label: 'Volatility 75 Index' },
  { symbol: 'R_100', label: 'Volatility 100 Index' }, { symbol: '1HZ10V', label: 'Volatility 10 (1s) Index' },
  { symbol: '1HZ15V', label: 'Volatility 15 (1s) Index' }, { symbol: '1HZ25V', label: 'Volatility 25 (1s) Index' },
  { symbol: '1HZ30V', label: 'Volatility 30 (1s) Index' }, { symbol: '1HZ50V', label: 'Volatility 50 (1s) Index' },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s) Index' }, { symbol: '1HZ90V', label: 'Volatility 90 (1s) Index' },
  { symbol: '1HZ100V', label: 'Volatility 100 (1s) Index' },
];
const initialSnapshot: StrategyBotSnapshot = {
  active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD', selectedContractType: null,
  phase: 'OFFLINE', sampleCount: 0, latestDigit: null, latestParity: null, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
  completedTrades: 0, consecutiveLosses: 0, dailyNet: 0, lastReason: 'Connect a Deriv account to begin.', history: [],
};

type BotSettings = {
  stake: string;
  stopLoss: string;
  targetProfit: string;
  martingale: boolean;
};

const defaultSettings: BotSettings = {
  stake: '5.00',
  stopLoss: '20.00',
  targetProfit: '50.00',
  martingale: false,
};

export default function DiamondEvenDashboard() {
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>(() => {
    try { return localStorage.getItem('seven7_diamond_even_account_mode') === 'real' ? 'real' : 'demo'; }
    catch { return 'demo'; }
  });
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [accounts, setAccounts] = useState<DerivAccount[]>([]);
  const [snapshot, setSnapshot] = useState<StrategyBotSnapshot>(initialSnapshot);
  const [settings, setSettings] = useState<BotSettings>(defaultSettings);
  const [selectedSymbol, setSelectedSymbol] = useState('R_10');
  const selectedSymbolRef = useRef('R_10');
  const [liveQuote, setLiveQuote] = useState<number | null>(null);
  const [quotePipSize, setQuotePipSize] = useState<number>(2);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settlementNotice, setSettlementNotice] = useState<{ id: string; pnl: number } | null>(null);
  const settlementTimerRef = useRef<number | null>(null);
  const winAudioRef = useRef<HTMLAudioElement | null>(null);
  const lossAudioContextRef = useRef<AudioContext | null>(null);
  const seenTradeCountRef = useRef<number | null>(null);
  const sessionBaselineRef = useRef({ dailyNet: 0, completedTrades: 0 });
  const sessionHistoryBaselineRef = useRef<Set<string>>(new Set());
  const sessionStartedRef = useRef(false);
  const profitTargetHaltedRef = useRef(false);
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
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);

  const connectAccount = useCallback(async (selected: DerivAccount, accessToken: string) => {
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    sessionRef.current?.stop('Switching the selected Deriv account.');
    sessionRef.current = null;
    const previousSocket = socketRef.current;
    socketRef.current = null;
    previousSocket?.close();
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
        reconnectAttemptsRef.current = 0;
        const session = new StrategyBotSession('differs9', ws, setSnapshot, selected.account_id, selected.account_type, 'BOTH', true);
        sessionRef.current = session;
        session.selectMarket(selectedSymbolRef.current);
        session.setConnected(true);
        session.requestAccountSync();
        setAccount(selected);
        setConnecting(false);
        setStatus('Connected · checking balance and open contracts');
        try { localStorage.setItem('seven7_diamond_even_active_loginid', selected.account_id); } catch { /* Account selection remains active for this page. */ }
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        try {
          const message = JSON.parse(String(event.data));
          if (message.msg_type === 'tick' && message.tick?.symbol === selectedSymbolRef.current) {
            const quote = Number(message.tick.quote);
            if (Number.isFinite(quote)) { setLiveQuote(quote); if (Number.isInteger(Number(message.tick.pip_size))) setQuotePipSize(Number(message.tick.pip_size)); }
          }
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
        setStatus('Deriv connection interrupted · attempting secure reconnect');
        // A fresh OTP URL is requested on every retry. The bot is not auto-started
        // after reconnect; portfolio reconciliation and an explicit Start are required.
        if (reconnectAttemptsRef.current < 5) {
          reconnectAttemptsRef.current += 1;
          const delay = Math.min(1500 * reconnectAttemptsRef.current, 8000);
          reconnectTimerRef.current = window.setTimeout(() => {
            reconnectTimerRef.current = null;
            if (socketRef.current === ws) void connectAccount(selected, accessToken);
          }, delay);
        } else {
          setStatus('Deriv could not reconnect after five attempts. Reauthorize or reconnect the account.');
        }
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
      const stored = localStorage.getItem('seven7_diamond_even_active_loginid');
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

  useEffect(() => {
    selectedSymbolRef.current = selectedSymbol;
    setLiveQuote(null);
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ ticks: selectedSymbol, subscribe: 1 }));
  }, [selectedSymbol, account]);

  const authorizeAccount = useCallback(async () => {
    setError('');
    try {
      sessionStorage.setItem('seven7_strategy_return_to', '/diamond-even');
      setConnecting(true);
      setStatus('Opening Deriv secure authorization…');
      await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not start Deriv authorization.');
      setStatus('Authorization failed');
    }
  }, [restoreSession]);

  useEffect(() => () => {
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    sessionRef.current?.stop('Diamond Bot dashboard closed.');
    socketRef.current?.close();
    socketRef.current = null;
  }, []);

  useEffect(() => {
    void restoreSession();
    try { setTradeAuthorized(localStorage.getItem('seven7_diamond_even_trade_authorized') === '1'); } catch { setTradeAuthorized(false); }
    const onAuthorized = () => {
      try { setTradeAuthorized(localStorage.getItem('seven7_diamond_even_trade_authorized') === '1'); } catch { setTradeAuthorized(false); }
      void restoreSession();
    };
    const onAuthFailed = () => setTradeAuthorized(false);
    window.addEventListener('seven7-deriv-authorized', onAuthorized);
    window.addEventListener('seven7-diamond-even-auth-failed', onAuthFailed);
    return () => {
      window.removeEventListener('seven7-deriv-authorized', onAuthorized);
      window.removeEventListener('seven7-diamond-even-auth-failed', onAuthFailed);
      sessionRef.current?.stop('Diamond Bot dashboard closed. Any open contract will settle normally.');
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
    try { localStorage.setItem('seven7_diamond_even_account_mode', mode); } catch { /* Mode remains selected until this page is closed. */ }
    setStatus('Connecting to the selected ' + mode.toUpperCase() + ' account…');
  };

  const updateSetting = (key: keyof BotSettings, value: string | boolean) => {
    setSettings(previous => ({ ...previous, [key]: value }));
  };

  const resetLossLock = () => {
    if (!sessionRef.current || !account) return;
    if (!window.confirm('RESET CONSECUTIVE-LOSS LOCK?\n\nThis acknowledges the previous losing streak only. It does NOT erase today’s recorded profit/loss or raise the daily stop-loss. Trading will not restart automatically; you must press START BOT separately.')) return;
    const config = {
      stake: Number(settings.stake), currency: snapshot.currency,
      maxDailyLoss: Number(settings.stopLoss), maxDailyProfit: Number(settings.targetProfit),
      maxConsecutiveLosses: 2, martingale: settings.martingale,
    };
    const result = sessionRef.current.resetConsecutiveLossLock(accountMode, config);
    setError(result.reset ? '' : result.reason);
    setStatus(result.reset ? 'LOSS LOCK RESET · BOT STILL STOPPED' : 'RISK RESET BLOCKED');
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
      maxConsecutiveLosses: 2, // One bounded 1.5× step at most when Martingale is manually enabled.
      martingale: settings.martingale,
    };
    if (!Number.isFinite(config.stake) || config.stake <= 0 ||
        !Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0 ||
        !Number.isFinite(Number(settings.targetProfit)) || Number(settings.targetProfit) <= 0) {
      setError('Check your stake, stop-loss, target-profit and consecutive-loss settings.');
      return;
    }
    if (accountMode === 'real' && !window.confirm(
      'REAL ACCOUNT WARNING\n\nThe Diamond Bot can submit real one-tick DIGITDIFF barrier 9 contracts on your real Deriv account and lose real money. It will use the selected account and your configured risk limits. Do you explicitly want to start live execution?'
    )) return;
    setError('');
    // Prime SmartTrader's existing win sound during the user's Start gesture.
    try {
      if (!winAudioRef.current) { winAudioRef.current = new Audio('/sounds/win.mp3'); winAudioRef.current.preload = 'auto'; winAudioRef.current.volume = 1; }
      const audio = winAudioRef.current; audio.muted = true;
      if (typeof window !== 'undefined' && 'AudioContext' in window) { lossAudioContextRef.current = lossAudioContextRef.current || new AudioContext(); if (lossAudioContextRef.current.state === 'suspended') void lossAudioContextRef.current.resume(); }
      void audio.play().then(() => { audio.pause(); audio.currentTime = 0; audio.muted = false; }).catch(() => { audio.muted = false; });
    } catch { /* Sound is optional and never blocks trading. */ }
    const result = sessionRef.current.start(accountMode, config);
    setStatus(result.started ? 'BOT RUNNING · ' + accountMode.toUpperCase() : 'START BLOCKED');
    if (!result.started) {
      setError(result.reason);
      return;
    }
    sessionBaselineRef.current = { dailyNet: snapshot.dailyNet, completedTrades: snapshot.completedTrades };
    sessionHistoryBaselineRef.current = new Set(snapshot.history.map(item => item.contractId));
    sessionStartedRef.current = true;
    profitTargetHaltedRef.current = false;
    seenTradeCountRef.current = snapshot.completedTrades;
  };

  useEffect(() => {
    if (seenTradeCountRef.current === null) {
      seenTradeCountRef.current = snapshot.completedTrades;
      return;
    }
    if (snapshot.completedTrades <= seenTradeCountRef.current) return;
    seenTradeCountRef.current = snapshot.completedTrades;
    const latest = snapshot.history[0];
    if (latest && latest.pnl > 0) {
      setSettlementNotice({ id: latest.contractId, pnl: latest.pnl });
      if (settlementTimerRef.current !== null) window.clearTimeout(settlementTimerRef.current);
      settlementTimerRef.current = window.setTimeout(() => setSettlementNotice(null), 2600);
      if (winAudioRef.current) { const audio = winAudioRef.current; audio.currentTime = 0; audio.volume = 1; void audio.play().catch(() => {}); }
    } else if (latest && latest.pnl < 0) {
      try { const context = lossAudioContextRef.current || new AudioContext(); lossAudioContextRef.current = context; if (context.state === 'suspended') void context.resume(); const oscillator = context.createOscillator(), gain = context.createGain(); oscillator.type = 'sawtooth'; oscillator.frequency.setValueAtTime(260,context.currentTime); oscillator.frequency.exponentialRampToValueAtTime(105,context.currentTime+.32); gain.gain.setValueAtTime(.0001,context.currentTime); gain.gain.exponentialRampToValueAtTime(.12,context.currentTime+.025); gain.gain.exponentialRampToValueAtTime(.0001,context.currentTime+.36); oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime+.38); } catch {}
    }
  }, [snapshot.completedTrades, snapshot.history]);

  useEffect(() => () => { if (settlementTimerRef.current !== null) window.clearTimeout(settlementTimerRef.current); }, []);

  const stopBot = () => {
    sessionRef.current?.stop('STOP pressed. No new purchases will be submitted. Any accepted purchase or open contract will still be reconciled and settle normally.');
    setStatus('BOT STOPPED');
  };

  const canStart = Boolean(tradeAuthorized && snapshot.connected && snapshot.portfolioReady && snapshot.balance !== null &&
    !snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT' && !snapshot.openContractId);
  const modeAccounts = accounts.filter(item => item.account_type === accountMode);
  const currency = snapshot.currency || account?.currency || 'USD';
  const sessionNet = sessionStartedRef.current ? snapshot.dailyNet - sessionBaselineRef.current.dailyNet : 0;
  const sessionTrades = sessionStartedRef.current ? Math.max(0, snapshot.completedTrades - sessionBaselineRef.current.completedTrades) : 0;
  const sessionHistory = sessionStartedRef.current
    ? snapshot.history.filter(item => !sessionHistoryBaselineRef.current.has(item.contractId))
    : [];

  useEffect(() => {
    const target = Number(settings.targetProfit);
    if (!sessionStartedRef.current || profitTargetHaltedRef.current || !snapshot.active ||
        target <= 0 || sessionTrades < 1 || sessionNet < target ||
        snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT') return;
    profitTargetHaltedRef.current = true;
    sessionRef.current?.stop('This Diamond Bot run reached its profit target. The settled trade is recorded and the bot has stopped.');
    setTargetProfitCelebrationOpen(true);
  }, [snapshot.active, snapshot.dailyNet, snapshot.completedTrades, snapshot.phase, sessionNet, sessionTrades, settings.targetProfit]);

  return (
    <>
      <TargetProfitCelebration open={targetProfitCelebrationOpen} botName="Diamond Bot" onClose={() => setTargetProfitCelebrationOpen(false)} />
    <main className="seven-diamond-even">
      <header className="seven-diamond-even__topbar"><Link to="/" className="seven-diamond-even__brand"><img src="/seven7-logo.svg" alt="SEVEN 7"/><span><b>SEVEN 7</b><small>DIAMOND BOT WORKSPACE</small></span></Link><nav><Link to="/">Platform Home</Link><Link to="/smart-trader">SmartTrader Diamond</Link></nav></header>
      <div className="seven-diamond-even__content">
        <section className="seven-diamond-even__purple">
          <div className="seven-diamond-even__flash-head"><div className="seven-diamond-even__flash-title"><span className="seven-diamond-even__flash-icon">💎</span><div><h1>Diamond Bot</h1><span className={'seven-diamond-even__connection ' + (snapshot.connected ? 'is-online' : '')}>{snapshot.connected ? '● ONLINE' : connecting ? '● CONNECTING' : '● OFFLINE'}</span></div></div><div className="seven-diamond-even__bot-status"><small>STATUS</small><strong>{snapshot.active ? 'Running' : snapshot.phase === 'BUYING' ? 'Buying' : snapshot.phase === 'OPEN_CONTRACT' ? 'In Trade' : snapshot.phase === 'STOPPED' ? 'Stopped' : snapshot.connected ? 'Ready' : connecting ? 'Connecting' : 'Offline'}</strong></div></div>
          <div className="seven-diamond-even__balance-card"><div><small>ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2) + ' ' + currency}</strong><span>{currency}</span></div><span className="seven-diamond-even__wallet-icon">▣</span></div>
          <section className="seven-diamond-even__configuration" aria-labelledby="diamond-differs-config-title"><div className="seven-diamond-even__configuration-head"><h2 id="diamond-differs-config-title">DIAMOND BOT CONFIGURATION</h2><button type="button" onClick={() => setSettingsOpen(true)}>ACCOUNT SETTINGS ⚙</button></div>
            <div className="seven-diamond-even__config-grid">
              <label>STAKE ({currency})<input type="number" min="0.01" step="0.01" value={settings.stake} onChange={event => updateSetting('stake', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>SESSION STOP-LOSS ({currency})<input type="number" min="0.01" step="0.01" value={settings.stopLoss} onChange={event => updateSetting('stopLoss', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>TARGET PROFIT ({currency})<input type="number" min="0.01" step="0.01" value={settings.targetProfit} onChange={event => updateSetting('targetProfit', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label className="seven-diamond-even__martingale-field">MARTINGALE <strong className="seven-diamond-even__martingale-value">{settings.martingale ? '1.5× ON · MAX ONE STEP' : 'OFF · FIXED STAKE'}</strong><input className="seven-diamond-even__martingale-toggle" type="checkbox" checked={settings.martingale} onChange={event => updateSetting('martingale', event.target.checked)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>

            </div>
          </section>
          <div className="seven-diamond-even__account-strip"><span>{account ? account.account_type.toUpperCase() + ' ACCOUNT · ' + account.account_id : 'DERIV ACCOUNT NOT CONNECTED'}</span><span>{tradeAuthorized ? 'TRADE ACCESS AUTHORIZED' : 'TRADE ACCESS REQUIRED'}</span></div>
        </section>
        {settlementNotice && <div key={settlementNotice.id} className="seven-diamond-even__win-banner" aria-live="polite"><strong>🏆 WIN +{currency} {settlementNotice.pnl.toFixed(2)}</strong><span>Trade settled successfully</span></div>}
        <div className="seven-diamond-even__run-controls"><button type="button" className="seven-diamond-even__start" onClick={startBot} disabled={!canStart}>▶ START BOT</button><button type="button" className="seven-diamond-even__stop" onClick={stopBot} disabled={!snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT'}>□ STOP BOT</button>{snapshot.consecutiveLosses >= 2 && !snapshot.active && snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT' && !snapshot.openContractId && <button type="button" className="seven-diamond-even__start" onClick={resetLossLock} disabled={!tradeAuthorized || !snapshot.connected || !snapshot.portfolioReady}>ACKNOWLEDGE &amp; RESET LOSS LOCK</button>}</div>
        {error && <div className="seven-diamond-even__error" role="alert">{error}</div>}
        <section className="seven-diamond-even__white-panel">
          <div className="seven-diamond-even__tabs" role="tablist" aria-label="Diamond Bot views"><button type="button" role="tab" aria-selected={activeTab === 'bot'} className={activeTab === 'bot' ? 'selected' : ''} onClick={() => setActiveTab('bot')}>⚙ Trading Bot</button><button type="button" role="tab" aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'selected' : ''} onClick={() => setActiveTab('history')}>Trading History</button></div>
          {activeTab === 'bot' ? <>
            <section className={'seven-diamond-even__sniper ' + (snapshot.active ? 'is-scanning' : '') + (snapshot.phase === 'BUYING' ? ' is-buying' : '')} aria-live="polite">
              <div className="seven-diamond-even__sniper-orbit" role="img" aria-label={snapshot.active ? 'Diamond scanner animation running' : 'Diamond scanner animation idle'}><span className="orbit-clockwise"/><span className="orbit-counterclockwise"/><b>💎</b></div>
              {(snapshot.phase === 'BUYING' || snapshot.phase === 'REQUESTING_QUOTES') && <div className="seven-diamond-even__trade-loader" aria-label="Trade processing"/>}
              {snapshot.phase === 'REQUESTING_QUOTES' && <div className="seven-diamond-even__signal-found" role="status"><strong>✓ ENTRY DIGIT 9 CONFIRMED</strong><span>Requesting one fresh one-tick DIGITDIFF quote · barrier 9</span></div>}
              {snapshot.phase === 'BUYING' && <div className="seven-diamond-even__signal-found is-buying" role="status"><strong>EXECUTING · {snapshot.selectedContractType || 'DIGITDIFF 9'}</strong><span>Validated quote accepted · submitting one contract</span></div>}
            </section>
            <div className="seven-diamond-even__session-stats"><div><small>SESSION PROFIT / LOSS</small><strong className={sessionNet >= 0 ? 'positive' : 'negative'}>{sessionNet >= 0 ? '+' : '−'}{currency} {Math.abs(sessionNet).toFixed(2)}</strong></div><div><small>ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : currency + ' ' + snapshot.balance.toFixed(2)}</strong></div><div><small>COMPLETED TRADES</small><strong>{sessionTrades}</strong></div></div>
            <section className="seven-diamond-even__market-picker" aria-label="Market selection">
              <label htmlFor="diamond-market-select">MARKET · VOLATILITY INDEX</label>
              <select id="diamond-market-select" value={selectedSymbol} onChange={event => { selectedSymbolRef.current = event.target.value; setSelectedSymbol(event.target.value); sessionRef.current?.selectMarket(event.target.value); }} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>
                {DIAMOND_MARKETS.map(item => <option key={item.symbol} value={item.symbol}>{item.label}</option>)}
              </select>
              <div className="seven-diamond-even__live-price"><span><small>LIVE CURRENT PRICE</small><b>{DIAMOND_MARKETS.find(item => item.symbol === selectedSymbol)?.label}</b></span><strong>{liveQuote === null ? 'Waiting for live tick…' : liveQuote.toFixed(quotePipSize)}</strong><em>{liveQuote === null ? 'CONNECTING' : '● LIVE'}</em></div>
            </section>
          </> : <div className="seven-diamond-even__history-view"><div className="seven-diamond-even__history-title"><div><small>SETTLED CONTRACTS</small><h2>Trading History</h2></div><strong>{sessionHistory.length} records</strong></div>{sessionHistory.length ? sessionHistory.map(item => <div className="seven-diamond-even__history-row" key={item.contractId}><span><b>{item.contractType === 'DIGITDIFF' ? 'DIFFERS 9' : item.contractType}</b><small>{item.symbol} · {item.status}</small></span><strong className={item.pnl >= 0 ? 'positive' : 'negative'}>{(item.pnl >= 0 ? '+' : '-') + currency + ' ' + Math.abs(item.pnl).toFixed(2)}</strong></div>) : <p className="seven-diamond-even__empty">No settled trades yet. Completed contracts will appear here.</p>}</div>}
        </section>
        <Link className="seven-diamond-even__back" to="/">← Back to SEVEN 7 homepage</Link>
      </div>
      {settingsOpen && <div className="seven-diamond-even__settings-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}><section className="seven-diamond-even__settings" role="dialog" aria-modal="true" aria-label="Deriv account settings">
        <div className="seven-diamond-even__settings-head"><div><small>SECURE ACCOUNT CONNECTION</small><h2>Account Settings</h2></div><button type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings">×</button></div>
        <div className="seven-diamond-even__account-actions"><small>DERIV ACCOUNT · {account ? account.account_type.toUpperCase() + ' · ' + account.account_id : 'NOT CONNECTED'}</small><div className="seven-diamond-even__account-modes"><button type="button" className={accountMode === 'demo' ? 'selected' : ''} onClick={() => changeAccountMode('demo')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>DEMO</button><button type="button" className={accountMode === 'real' ? 'selected' : ''} onClick={() => changeAccountMode('real')} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>REAL</button></div>
          {modeAccounts.length > 1 && <select aria-label="Select Deriv account" value={account?.account_id || ''} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'} onChange={event => { const selected = modeAccounts.find(item => item.account_id === event.target.value); const auth = getAuthInfo(); if (selected && auth?.access_token) void connectAccount(selected, auth.access_token); }}>{modeAccounts.map(item => <option key={item.account_id} value={item.account_id}>{item.account_id}</option>)}</select>}
          <button type="button" onClick={() => void authorizeAccount()} disabled={connecting || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{connecting ? 'CONNECTING…' : tradeAuthorized ? 'REAUTHORIZE TRADE' : 'AUTHORIZE TRADE ACCESS'}</button><small>{snapshot.portfolioReady ? 'Balance synced · no open contracts' : snapshot.connected ? 'Checking balance and open contracts…' : 'Secure Deriv authorization required'}</small><small className={tradeAuthorized ? 'trade-ready' : 'trade-required'}>{tradeAuthorized ? 'Trade permission confirmed' : 'Trade permission required'}</small></div>
        <p>Connect through Deriv secure authorization. No API token is entered or displayed. Diamond Bot is isolated from SmartTrader Diamond and Flash AI. It waits for the exact verified live entry digit 9, then requests a fresh one-tick DIGITDIFF contract with barrier 9. The contract wins if the next tick ends in 0–8 and loses if it ends in 9; this is not a guaranteed prediction. Martingale is optional, manually controlled, and capped at one 1.5× step by the two-loss stop. Keep Demo selected while verifying execution. Martingale is optional, manually controlled, and capped at one 1.5× step by the two-loss stop. Keep Demo selected while verifying execution.</p><button className="save-settings" type="button" onClick={() => setSettingsOpen(false)}>DONE</button>
      </section></div>}
    </main>
    </>
  );
}
