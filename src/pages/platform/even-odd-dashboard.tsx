import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import './even-odd-dashboard.scss';
import './bot-result-fade.scss';
import TargetProfitCelebration from './target-profit-celebration';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
const initialSnapshot: StrategyBotSnapshot = {
  active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD', selectedContractType: null,
  phase: 'OFFLINE', sampleCount: 0, latestDigit: null, latestParity: null, eligibleMarkets: 0, selectedMarket: null, openContractId: null,
  completedTrades: 0, consecutiveLosses: 0, dailyNet: 0, lastReason: 'Connect a Deriv account to begin.', history: [],
};

type FlashRunStats = {
  completedTrades: number;
  net: number;
  history: StrategyBotSnapshot['history'];
  lastContractId: string;
};

const emptyFlashRunStats = (): FlashRunStats => ({ completedTrades: 0, net: 0, history: [], lastContractId: '' });

type BotSettings = {
  stake: string;
  martingale: boolean;
  stopLoss: string;
  targetProfit: string;
  maxConsecutiveLosses: string;
  maxTrades: string;
};

const defaultSettings: BotSettings = {
  stake: '0.35',
  martingale: false,
  stopLoss: '',
  targetProfit: '5.00',
  maxConsecutiveLosses: '',
  maxTrades: '20',
};

export default function EvenOddDashboard() {
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>(() => {
    try { return localStorage.getItem('seven7_even_odd_account_mode') === 'real' ? 'real' : 'demo'; }
    catch { return 'demo'; }
  });
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [accounts, setAccounts] = useState<DerivAccount[]>([]);
  const [snapshot, setSnapshot] = useState<StrategyBotSnapshot>(initialSnapshot);
  const [runStats, setRunStats] = useState<FlashRunStats>(emptyFlashRunStats);
  const runStatsRef = useRef<FlashRunStats>(emptyFlashRunStats());
  const maxTradesRef = useRef(20);
  const startingRunRef = useRef(false);
  const [settings, setSettings] = useState<BotSettings>(defaultSettings);
  maxTradesRef.current = Math.max(1, Math.min(1000, Math.floor(Number(settings.maxTrades) || 20)));
  const [selectedMarket, setSelectedMarket] = useState('1HZ10V');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [tradeAuthorized, setTradeAuthorized] = useState(false);
  const [error, setError] = useState('');
  const [, setStatus] = useState('Connect a Deriv account to begin.');
  const [activeTab, setActiveTab] = useState<'bot' | 'history'>('bot');
  const socketRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef<StrategyBotSession | null>(null);
  const winAudioRef = useRef<HTMLAudioElement | null>(null);
  const lossAudioRef = useRef<HTMLAudioElement | null>(null);

  const playFlashOutcomeSound = (outcome: 'win' | 'loss') => {
    const audio = outcome === 'win' ? winAudioRef.current : lossAudioRef.current;
    if (!audio) return;
    audio.volume = 1;
    audio.currentTime = 0;
    void audio.play().catch(() => { /* Browser autoplay restrictions must never affect trading. */ });
  };

  const primeFlashAudio = () => {
    try {
      if (!winAudioRef.current) { winAudioRef.current = new Audio('/sounds/win.mp3'); winAudioRef.current.preload = 'auto'; }
      if (!lossAudioRef.current) { lossAudioRef.current = new Audio('/sounds/loss.mp3'); lossAudioRef.current.preload = 'auto'; }
      for (const audio of [winAudioRef.current, lossAudioRef.current]) {
        if (!audio) continue;
        audio.muted = true;
        void audio.play().then(() => { audio.pause(); audio.currentTime = 0; audio.muted = false; }).catch(() => { audio.muted = false; });
      }
    } catch { /* Audio must never block trading. */ }
  };
  const restoringRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const connectionTimeoutRef = useRef<number | null>(null);
  const restoreSessionRef = useRef<() => Promise<void>>(async () => {});
  const lastMessageAtRef = useRef(Date.now());
  const [targetProfitCelebrationOpen, setTargetProfitCelebrationOpen] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [tradeOutcome, setTradeOutcome] = useState<{ kind: 'win' | 'loss'; pnl: number; contractId: string } | null>(null);
  const outcomeTimerRef = useRef<number | null>(null);
  const lastOutcomeContractRef = useRef('');
  const targetSessionWasActive = useRef(false);
  const targetCelebrationShown = useRef(false);

  const publishFlashSnapshot = useCallback((next: StrategyBotSnapshot) => {
    setSnapshot(next);
    if (startingRunRef.current) return;
    const latest = next.history[0];
    if (!latest || latest.contractId === runStatsRef.current.lastContractId) return;
    const updated: FlashRunStats = {
      completedTrades: runStatsRef.current.completedTrades + 1,
      net: runStatsRef.current.net + latest.pnl,
      history: [latest, ...runStatsRef.current.history].slice(0, 50),
      lastContractId: latest.contractId,
    };
    runStatsRef.current = updated;
    setRunStats(updated);
    if (updated.completedTrades >= maxTradesRef.current) {
      sessionRef.current?.stop('Maximum session trade count reached. No further purchases will be submitted.');
      setStatus('SESSION COMPLETE · MAXIMUM TRADE COUNT REACHED');
    }
  }, []);

  const connectAccount = useCallback(async (selected: DerivAccount, accessToken: string) => {
    if (connectionTimeoutRef.current !== null) { window.clearTimeout(connectionTimeoutRef.current); connectionTimeoutRef.current = null; }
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
      let disconnectHandled = false;
      const scheduleReconnect = () => {
        if (reconnectTimerRef.current !== null) return;
        if (!getAuthInfo()?.access_token) {
          setError('Your Deriv login is no longer available. Please authorize your account again.');
          setStatus('Deriv authorization required');
          return;
        }
        if (reconnectAttemptsRef.current >= 5) {
          setError('Deriv could not reconnect after five attempts. Open Account Settings and reauthorize if needed.');
          setStatus('Automatic reconnection paused');
          return;
        }
        const attempt = ++reconnectAttemptsRef.current;
        const delay = Math.min(30000, 1000 * (2 ** (attempt - 1)));
        setStatus('Deriv disconnected · reconnecting (' + attempt + '/5)…');
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          void restoreSessionRef.current();
        }, delay);
      };
      const handleDisconnect = (message: string) => {
        if (socketRef.current !== ws || disconnectHandled) return;
        disconnectHandled = true;
        if (connectionTimeoutRef.current !== null) { window.clearTimeout(connectionTimeoutRef.current); connectionTimeoutRef.current = null; }
        socketRef.current = null;
        sessionRef.current?.setConnected(false);
        sessionRef.current = null;
        setConnecting(false);
        setError(message + ' Attempting to restore the Deriv connection.');
        setStatus('Deriv disconnected · new purchases stopped');
        scheduleReconnect();
      };
      lastMessageAtRef.current = Date.now();
      connectionTimeoutRef.current = window.setTimeout(() => {
        if (socketRef.current === ws && ws.readyState === WebSocket.CONNECTING) {
          handleDisconnect('Deriv connection timed out.');
          try { ws.close(); } catch { /* The socket may already be closed. */ }
        }
      }, 15000);
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        if (connectionTimeoutRef.current !== null) { window.clearTimeout(connectionTimeoutRef.current); connectionTimeoutRef.current = null; }
        reconnectAttemptsRef.current = 0;
        if (reconnectTimerRef.current !== null) { window.clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
        setError('');
        const session = new StrategyBotSession('over2', ws, publishFlashSnapshot, selected.account_id, selected.account_type, 'BOTH', false, { marketSymbols: [selectedMarket], riskNamespace: 'flash-ai-under8', sharedFeed: null });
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
        lastMessageAtRef.current = Date.now();
        try {
          const message = JSON.parse(String(event.data));
          sessionRef.current?.handleMessage(message);
        } catch { /* Ignore malformed WebSocket frames. */ }
      };
      ws.onerror = () => {
        handleDisconnect('Deriv connection failed.');
        try { ws.close(); } catch { /* The socket may already be closed. */ }
      };
      ws.onclose = () => handleDisconnect('Deriv connection closed.');
    } catch (cause) {
      setConnecting(false);
      const message = cause instanceof Error ? cause.message : 'Could not connect to the selected Deriv account.';
      setError(message);
      setStatus('Connection failed · attempting recovery');
      if (getAuthInfo()?.access_token && reconnectTimerRef.current === null && reconnectAttemptsRef.current < 5) {
        const attempt = ++reconnectAttemptsRef.current;
        const delay = Math.min(30000, 1000 * (2 ** (attempt - 1)));
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          void restoreSessionRef.current();
        }, delay);
      }
    }
  }, [selectedMarket, publishFlashSnapshot]);

  const restoreSession = useCallback(async () => {
    if (restoringRef.current) return;
    restoringRef.current = true;
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        setError('Your Deriv login is unavailable. Open Account Settings and authorize your account again.');
        setStatus('Authorize Deriv with trading permission to connect.');
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30_000) {
        if (!auth.refresh_token) throw new Error('Deriv access token expired. Please reconnect your account.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      let list: DerivAccount[];
      try {
        list = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      } catch (firstError) {
        if (!auth.refresh_token) throw firstError;
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
        list = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      }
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
      if (getAuthInfo()?.access_token && reconnectTimerRef.current === null && reconnectAttemptsRef.current < 5) {
        const attempt = ++reconnectAttemptsRef.current;
        const delay = Math.min(30000, 1000 * (2 ** (attempt - 1)));
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          void restoreSessionRef.current();
        }, delay);
      }
    } finally {
      restoringRef.current = false;
    }
  }, [accountMode, connectAccount]);
  restoreSessionRef.current = restoreSession;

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
    const resumeDerivConnection = () => {
      if (document.visibilityState !== 'visible') return;
      const ws = socketRef.current;
      if (ws?.readyState === WebSocket.OPEN && Date.now() - lastMessageAtRef.current > 30_000) {
        try { ws.close(); } catch { /* The close handler will schedule a safe reconnect. */ }
        return;
      }
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimerRef.current === null) void restoreSessionRef.current();
      }
    };
    document.addEventListener('visibilitychange', resumeDerivConnection);
    window.addEventListener('focus', resumeDerivConnection);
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
      document.removeEventListener('visibilitychange', resumeDerivConnection);
      window.removeEventListener('focus', resumeDerivConnection);
      if (reconnectTimerRef.current !== null) { window.clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
      if (connectionTimeoutRef.current !== null) { window.clearTimeout(connectionTimeoutRef.current); connectionTimeoutRef.current = null; }
      sessionRef.current?.stop('Flash AI dashboard closed. Any open contract will settle normally.');
      const activeSocket = socketRef.current;
      socketRef.current = null;
      activeSocket?.close();
      sessionRef.current = null;
    };
  }, [restoreSession]);

  const changeAccountMode = (mode: 'demo' | 'real') => {
    if (mode === accountMode || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT' || snapshot.openContractId) return;
    sessionRef.current?.stop('Changing account mode.');
    const activeSocket = socketRef.current;
    socketRef.current = null;
    activeSocket?.close();
    if (reconnectTimerRef.current !== null) { window.clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    if (connectionTimeoutRef.current !== null) { window.clearTimeout(connectionTimeoutRef.current); connectionTimeoutRef.current = null; }
    reconnectAttemptsRef.current = 0;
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

  const selectFlashMarket = (market: string) => {
    if (!DEFAULT_MARKET_REGISTRY.some(item => item.symbol === market) || snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT') return;
    setSelectedMarket(market);
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !account) return;
    sessionRef.current?.stop('Switching the selected market.');
    const session = new StrategyBotSession('over2', ws, publishFlashSnapshot, account.account_id, account.account_type, 'BOTH', false, { marketSymbols: [market], riskNamespace: 'flash-ai-under8', sharedFeed: null });
    sessionRef.current = session;
    session.selectMarket(market);
    session.setConnected(true);
    session.startMarketFeed();
    session.requestAccountSync();
  };

  const resetFlashRunStats = () => {
    const lastSettledContractId = snapshot.history[0]?.contractId ?? '';
    const fresh = { ...emptyFlashRunStats(), lastContractId: lastSettledContractId };
    runStatsRef.current = fresh;
    setRunStats(fresh);
    lastOutcomeContractRef.current = lastSettledContractId;
    setTradeOutcome(null);
    if (outcomeTimerRef.current !== null) { window.clearTimeout(outcomeTimerRef.current); outcomeTimerRef.current = null; }
  };

  const startBot = () => {
    primeFlashAudio();
    if (snapshot.active) {
      setStatus('BOT ALREADY RUNNING');
      setError('Flash Bot is already running. Press STOP BOT before starting a new session.');
      return;
    }
    if (snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT' || snapshot.openContractId) {
      setError('An accepted purchase or open contract is still being processed. Wait for settlement before starting again.');
      return;
    }
    if (!tradeAuthorized) {
      setError('Deriv Trade permission is required. Press AUTHORIZE TRADE ACCESS and approve the Trade permission before starting.');
      return;
    }
    if (!account || account.account_type !== accountMode || !sessionRef.current || !snapshot.connected) {
      setError('Connect the selected Deriv account before starting the bot.');
      return;
    }
    if (!snapshot.portfolioReady || snapshot.balance === null) {
      setError('Wait for Deriv to finish syncing your balance and open contracts, then start again.');
      return;
    }
    const config = {
      stake: Number(settings.stake),
      currency: snapshot.currency,
      martingale: settings.martingale,
      ...(settings.stopLoss.trim() ? { maxDailyLoss: Number(settings.stopLoss) } : {}),
      maxDailyProfit: Number(settings.targetProfit),
      flashMode: 'MANUAL' as const,
      flashDirection: 'UNDER' as const,
      flashBarrier: 8,
      ...(settings.maxConsecutiveLosses.trim() ? { maxConsecutiveLosses: Number(settings.maxConsecutiveLosses) } : {}),
    };
    const maxTrades = Number(settings.maxTrades);
    if (!Number.isInteger(maxTrades) || maxTrades < 1 || maxTrades > 1000) {
      setError('Number of trades must be a whole number between 1 and 1000.');
      return;
    }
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
    setStopRequested(false);
    startingRunRef.current = true;
    try {
      const result = sessionRef.current.start(accountMode, config);
      if (result.started) resetFlashRunStats();
      setStatus(result.started ? 'BOT RUNNING · ' + accountMode.toUpperCase() : 'START BLOCKED');
      if (!result.started) setError(result.reason || 'Deriv has blocked the start request. Check account connection, Trade permission and portfolio sync.');
    } catch (startError) {
      setStatus('START FAILED');
      setError(startError instanceof Error ? 'Start failed: ' + startError.message : 'Start failed unexpectedly. Reconnect the Deriv account and try again.');
    } finally {
      startingRunRef.current = false;
    }
  };

  const stopBot = () => {
    const session = sessionRef.current;
    if (!session) { setError('The Deriv trading session is unavailable. No new orders can be submitted.'); return; }
    // stop() synchronously clears the execution clock and drops the active flag;
    // an already accepted buy/open contract is reconciled but never followed by another entry.
    session.stop('STOP CONFIRMED. New purchases are disabled. Any already accepted purchase or open contract will settle normally.');
    setStopRequested(true);
    setStatus('BOT STOPPED · NO NEW PURCHASES');
  };

  // Keep Start clickable while idle/running so every blocked attempt gets a visible explanation.
  // Only an in-flight purchase or an unsettled contract disables the control.
  const canStart = snapshot.phase !== 'BUYING' && snapshot.phase !== 'OPEN_CONTRACT' && !snapshot.openContractId;
  const modeAccounts = accounts.filter(item => item.account_type === accountMode);
  const currency = snapshot.currency || account?.currency || 'USD';
  const executionStatus = tradeOutcome
    ? (tradeOutcome.kind === 'win' ? 'WIN 🏆' : 'LOSS')
    : snapshot.phase === 'BUYING' ? 'PURCHASING…'
      : snapshot.phase === 'REQUESTING_QUOTES' || snapshot.active ? 'LOADING…'
        : snapshot.phase === 'OPEN_CONTRACT' ? 'TRADE OPEN · SETTLING'
          : snapshot.connected ? 'READY' : 'CONNECT DERIV';

  useEffect(() => {
    if (snapshot.phase === 'STOPPED' || snapshot.phase === 'OFFLINE') setStopRequested(false);
  }, [snapshot.phase]);

  useEffect(() => {
    const latest = snapshot.history[0];
    if (!latest || latest.contractId === lastOutcomeContractRef.current) return;
    lastOutcomeContractRef.current = latest.contractId;
    const kind = latest.pnl > 0 ? 'win' : latest.pnl < 0 ? 'loss' : null;
    if (!kind) return;
    setTradeOutcome({ kind, pnl: latest.pnl, contractId: latest.contractId });
    playFlashOutcomeSound(kind);
    if (outcomeTimerRef.current !== null) window.clearTimeout(outcomeTimerRef.current);
    outcomeTimerRef.current = window.setTimeout(() => setTradeOutcome(null), 3200);
  }, [snapshot.history]);

  useEffect(() => () => {
    if (outcomeTimerRef.current !== null) window.clearTimeout(outcomeTimerRef.current);
  }, []);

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
      <TargetProfitCelebration open={targetProfitCelebrationOpen} botName="Flash AI" buttonLabel="OK" onClose={() => setTargetProfitCelebrationOpen(false)} />
    <main className="seven-even-odd">
      <header className="seven-even-odd__topbar"><Link to="/" className="seven-even-odd__brand"><img src="/seven7-logo.svg" alt="SEVEN 7"/><span><b>SEVEN 7</b><small>FLASH BOT DASHBOARD</small></span></Link><nav><Link to="/">Platform Home</Link></nav></header>
      <div className="seven-even-odd__content">
        <section className="seven-even-odd__purple">
          <div className="seven-even-odd__flash-head"><div className="seven-even-odd__flash-title"><span className="seven-even-odd__flash-icon">ϟ</span><div><h1>Flash AI</h1><span className={'seven-even-odd__connection ' + (snapshot.connected ? 'is-online' : '')}>{snapshot.connected ? '● ONLINE' : connecting ? '● CONNECTING' : '● OFFLINE'}</span></div></div><div className="seven-even-odd__bot-status"><small>DERIV CONNECTION</small><strong className={snapshot.connected ? 'is-active' : 'is-offline'}>{snapshot.connected ? 'ACTIVE' : connecting ? 'CONNECTING' : 'OFFLINE'}</strong><span>{runStats.completedTrades + ' / ' + settings.maxTrades + ' TRADES'}</span><span>{snapshot.active ? 'BOT RUNNING' : snapshot.phase === 'BUYING' ? (stopRequested ? 'STOP REQUESTED · BUY RECONCILING' : 'BUY REQUEST IN FLIGHT') : snapshot.phase === 'OPEN_CONTRACT' ? (stopRequested || !snapshot.active ? 'STOPPING · CONTRACT SETTLING' : 'IN TRADE') : snapshot.connected ? 'BOT STOPPED · READY' : 'NOT CONNECTED'}</span></div></div>
          <div className="seven-even-odd__balance-card"><div><small>ACCOUNT BALANCE</small><strong>{snapshot.balance === null ? '—' : '$' + snapshot.balance.toFixed(2)}</strong><span>{currency}</span></div><span className="seven-even-odd__wallet-icon">▣</span></div>
          <section className="seven-even-odd__configuration" aria-labelledby="even-odd-config-title"><div className="seven-even-odd__configuration-head"><h2 id="even-odd-config-title">FLASH AI CONFIGURATION</h2><button type="button" onClick={() => setSettingsOpen(true)}>ACCOUNT SETTINGS ⚙</button></div>
            <div className="seven-even-odd__config-grid">
              <label>MARKET<select value={selectedMarket} onChange={event => selectFlashMarket(event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}>{DEFAULT_MARKET_REGISTRY.map(item => <option key={item.symbol} value={item.symbol}>{item.label} · {item.symbol}</option>)}</select></label>
              <label>STAKE ({currency})<input type="number" min="0.35" step="0.01" value={settings.stake} onChange={event => updateSetting('stake', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>MARTINGALE LEVEL · MAX LOSSES<input type="number" min="1" max="1000" step="1" placeholder="Optional" value={settings.maxConsecutiveLosses} onChange={event => updateSetting('maxConsecutiveLosses', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>TAKE PROFIT ({currency})<input type="number" min="0.01" step="0.01" value={settings.targetProfit} onChange={event => updateSetting('targetProfit', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>STOP LOSS ({currency}) · OPTIONAL<input type="number" min="0.01" step="0.01" placeholder="Leave blank for none" value={settings.stopLoss} onChange={event => updateSetting('stopLoss', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label>NUMBER OF TRADES<input type="number" min="1" max="1000" step="1" value={settings.maxTrades} onChange={event => updateSetting('maxTrades', event.target.value)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/></label>
              <label className="seven-even-odd__martingale-toggle">MARTINGALE 1.5× <input type="checkbox" checked={settings.martingale} onChange={event => updateSetting('martingale', event.target.checked)} disabled={snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT'}/> <small>{settings.martingale ? 'ON · increases stake 1.5× after a loss' : 'OFF · fixed stake'}</small></label>
            </div>
          </section>
          <div className="seven-even-odd__account-strip"><span>{account ? account.account_type.toUpperCase() + ' ACCOUNT · ' + account.account_id : 'DERIV ACCOUNT NOT CONNECTED'}</span><span>{tradeAuthorized ? 'TRADE ACCESS AUTHORIZED' : 'TRADE ACCESS REQUIRED'}</span></div>
        </section>
        <div className="seven-even-odd__run-controls"><button type="button" className="seven-even-odd__start" onClick={startBot} disabled={!canStart} aria-disabled={!canStart}>{snapshot.active ? '▶ BOT RUNNING' : canStart ? '▶ START BOT' : 'PURCHASE / SETTLEMENT IN PROGRESS'}</button><button type="button" className="seven-even-odd__stop" onClick={stopBot} disabled={stopRequested}>{stopRequested && snapshot.phase === 'OPEN_CONTRACT' ? 'STOP REQUESTED · SETTLING' : stopRequested && snapshot.phase === 'BUYING' ? 'STOP REQUESTED · CHECKING' : '□ STOP BOT'}</button></div>
        {error && <div className="seven-even-odd__error" role="alert">{error}</div>}
        {tradeOutcome && <div key={tradeOutcome.contractId} className={'seven-even-odd__trade-outcome seven7-result-fade ' + tradeOutcome.kind} role="status" aria-live="polite"><strong>{tradeOutcome.kind === 'win' ? '🏆 WIN' : '✕ LOSS'}</strong><span>{tradeOutcome.pnl > 0 ? '+' : '−'}{currency} {Math.abs(tradeOutcome.pnl).toFixed(2)}</span></div>}
        {(snapshot.active || snapshot.phase === 'BUYING' || snapshot.phase === 'REQUESTING_QUOTES' || snapshot.phase === 'OPEN_CONTRACT') && <section className="seven-even-odd__pattern-analysis" aria-live="polite" aria-label="Live Deriv market pattern analysis">
          <div className="seven-even-odd__pattern-heading">
            <div><span className="seven-even-odd__pattern-kicker">DERIV LIVE MARKET INTELLIGENCE</span><h2>Market Pattern Analysis</h2><p>Built from fresh ticks received for {selectedMarket}. Updates as the live market moves.</p></div>
            <span className={'seven-even-odd__pattern-live ' + (snapshot.connected ? 'online' : '')}><i />{snapshot.connected ? 'LIVE FEED' : 'CONNECTING'}</span>
          </div>
          <div className="seven-even-odd__pattern-grid">
            <article className="seven-even-odd__pattern-candle"><small>LIVE 5-TICK CANDLE</small><strong className={snapshot.candlestickAnalysis?.direction === 'CALL' ? 'bullish' : snapshot.candlestickAnalysis?.direction === 'PUT' ? 'bearish' : ''}>{snapshot.candlestickAnalysis?.direction === 'CALL' ? 'BULLISH · CALL BIAS' : snapshot.candlestickAnalysis?.direction === 'PUT' ? 'BEARISH · PUT BIAS' : 'WAITING FOR PATTERN'}</strong><div className="seven-even-odd__ohlc"><span><small>OPEN</small><b>{snapshot.candlestickAnalysis?.candle?.open?.toFixed(2) ?? '—'}</b></span><span><small>HIGH</small><b>{snapshot.candlestickAnalysis?.candle?.high?.toFixed(2) ?? '—'}</b></span><span><small>LOW</small><b>{snapshot.candlestickAnalysis?.candle?.low?.toFixed(2) ?? '—'}</b></span><span><small>CLOSE</small><b>{snapshot.candlestickAnalysis?.candle?.close?.toFixed(2) ?? '—'}</b></span></div></article>
            <article className="seven-even-odd__pattern-indicators"><small>TECHNICAL READINGS</small><div><span>RSI (14)</span><b>{snapshot.candlestickAnalysis?.rsi == null ? 'WARMING UP' : snapshot.candlestickAnalysis.rsi.toFixed(1)}</b></div><div><span>MACD histogram</span><b>{snapshot.candlestickAnalysis?.macdHistogram == null ? 'WARMING UP' : snapshot.candlestickAnalysis.macdHistogram.toFixed(5)}</b></div><div><span>Balance of power</span><b>{snapshot.candlestickAnalysis?.balanceOfPower == null ? 'WARMING UP' : snapshot.candlestickAnalysis.balanceOfPower.toFixed(2)}</b></div></article>
          </div>
          <div className="seven-even-odd__pattern-explanation"><span className="seven-even-odd__pattern-dot" /><div><b>{snapshot.candlestickAnalysis?.ready ? 'LIVE PATTERN READ' : 'COLLECTING LIVE MARKET DATA'}</b><p>{snapshot.candlestickAnalysis?.reason ?? 'Waiting for accepted live Deriv ticks from the selected market.'}</p></div></div>
          <div className="seven-even-odd__pattern-footnote">Pattern and indicator readings are market context only. Flash Bot trade entries remain governed by its existing verified digit strategy and Deriv execution checks.</div>
        </section>}
        <section className="seven-even-odd__white-panel">
          <div className="seven-even-odd__tabs" role="tablist" aria-label="Flash AI views"><button type="button" role="tab" aria-selected={activeTab === 'bot'} className={activeTab === 'bot' ? 'selected' : ''} onClick={() => setActiveTab('bot')}>⚙ Trading Bot</button><button type="button" role="tab" aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'selected' : ''} onClick={() => setActiveTab('history')}>Trading History</button></div>
          {activeTab === 'bot' ? <>
            <div className="seven-even-odd__primary-stat"><small>CURRENT STAKE</small><strong>{'$' + Number(settings.stake || 0).toFixed(2)}</strong></div>
            <div className="seven-even-odd__primary-stat"><small>TOTAL PROFIT</small><strong className={runStats.net >= 0 ? 'positive' : 'negative'}>{(runStats.net >= 0 ? '+' : '-') + '$' + Math.abs(runStats.net).toFixed(2)}</strong></div>
            <div className="seven-even-odd__detail-grid">
              <article><small>MARKET</small><strong>{snapshot.selectedMarket === '1HZ10V' ? 'Volatility 10 (1s) · 1HZ10V' : snapshot.selectedMarket || 'Volatility 10 (1s)'}</strong></article><article><small>VOLATILITY</small><strong>{snapshot.connected ? 'Live market feed' : 'Waiting for connection'}</strong></article><article><small>LATEST LIVE DIGIT</small><strong>{snapshot.latestDigit ?? 'Waiting for live digit'}</strong></article><article><small>EXECUTION STATUS</small><strong>{executionStatus}</strong></article><article className="wide"><small>PROFIT / LOSS</small><strong className={runStats.net >= 0 ? 'positive' : 'negative'}>{runStats.net === 0 ? '—' : (runStats.net > 0 ? '+' : '-') + '$' + Math.abs(runStats.net).toFixed(2)}</strong></article>
            </div>
            <section className="seven-even-odd__market-prices seven-even-odd__selected-market">
              <div className="seven-even-odd__market-prices-head"><div><small>SELECTED LIVE VOLATILITY INDEX</small><span>MANUALLY SELECTED MARKET ONLY</span></div><b>{snapshot.marketPrices?.find(item => item.symbol === selectedMarket)?.connection === 'SUBSCRIBED' ? 'LIVE' : 'WAITING'}</b></div>
              <div className="seven-even-odd__selected-market-readout"><div><small>LAST DIGIT</small><strong>{snapshot.latestDigit ?? '—'}</strong></div><div><small>LIVE MARKET PRICE</small><strong>{snapshot.marketPrices?.find(item => item.symbol === selectedMarket)?.latestQuote ?? 'Waiting for live tick'}</strong><span>{selectedMarket}</span></div></div>
              <div className="seven-even-odd__outcome-state"><small>OUTCOME</small><strong className={tradeOutcome ? (tradeOutcome.kind === 'win' ? 'positive' : 'negative') : ''}>{tradeOutcome ? (tradeOutcome.kind === 'win' ? 'WIN 🏆' : 'LOSS') : snapshot.active ? 'ANALYZING LIVE DIGITS…' : 'READY TO START'}</strong><span>{tradeOutcome ? (tradeOutcome.pnl >= 0 ? '+' : '−') + currency + ' ' + Math.abs(tradeOutcome.pnl).toFixed(2) : snapshot.lastReason}</span></div>
            </section>
          </> : <div className="seven-even-odd__history-view"><div className="seven-even-odd__history-title"><div><small>SETTLED CONTRACTS</small><h2>Trading History</h2></div><strong>{runStats.history.length} records</strong></div>{runStats.history.length ? runStats.history.map(item => <div className="seven-even-odd__history-row" key={item.contractId}><span><b>{item.contractType}</b><small>{item.symbol} · {item.status === 'WON' ? 'PREDICTION WON 🏆' : item.status === 'LOST' ? 'PREDICTION LOST' : item.status}</small></span><strong className={item.pnl >= 0 ? 'positive' : 'negative'}>{(item.pnl >= 0 ? '+' : '-') + '$' + Math.abs(item.pnl).toFixed(2)}</strong></div>) : <p className="seven-even-odd__empty">No settled trades yet. Completed contracts will appear here.</p>}</div>}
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
