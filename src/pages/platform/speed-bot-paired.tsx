import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { StrategyBotSession, type StrategyBotSnapshot } from '@/flash-bot/intelligence/strategy-bot-session';
import { sharedMarketFeed } from '@/trading/shared-market-feed-client';
import { SNIPER_MARKETS } from '@/sniper-digit-match/engine';
import './sniper-digit-match.scss';
import './smart-trader.scss';
import TargetProfitCelebration from './target-profit-celebration';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';

const initialSnapshot: StrategyBotSnapshot = {
  active: false, connected: false, portfolioReady: false, balance: null, currency: 'USD',
  phase: 'OFFLINE', sampleCount: 0, eligibleMarkets: 0, selectedMarket: null,
  openContractId: null, openContractIds: [], completedTrades: 0, consecutiveLosses: 0,
  dailyNet: 0, lastReason: 'Connect a Deriv account to begin.', history: [],
};

const money = (value: number, currency: string) =>
  (value > 0 ? '+' : '') + value.toFixed(2) + ' ' + currency;

export default function SpeedBotPairedDashboard() {
  const [snapshot, setSnapshot] = useState<StrategyBotSnapshot>(initialSnapshot);
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>('demo');
  const [connecting, setConnecting] = useState(false);
  const [symbol, setSymbol] = useState('R_50');
  const [stake, setStake] = useState('1.00');
  const [martingaleEnabled, setMartingaleEnabled] = useState(false);
  const [takeProfit, setTakeProfit] = useState('8.00');
  const [stopLoss, setStopLoss] = useState('89.00');
  const [maxTrades, setMaxTrades] = useState('20');
  const [status, setStatus] = useState('Connect a Deriv account to begin.');
  const [error, setError] = useState('');
  const [celebrationOpen, setCelebrationOpen] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef<StrategyBotSession | null>(null);
  const restoringRef = useRef(false);
  const restoreSessionRef = useRef<() => Promise<void>>(async () => undefined);
  const maxTradesRef = useRef(20);
  const maxTradesHaltedRef = useRef(false);
  const profitTargetHaltedRef = useRef(false);
  const takeProfitRef = useRef(8);
  const stopLossRef = useRef(89);
  const sessionBaselineRef = useRef({ dailyNet: 0, completedTrades: 0 });
  const sessionStartedRef = useRef(false);
  const seenSettlementIdsRef = useRef(new Set<string>());
  const sessionTradeIdsRef = useRef(new Set<string>());
  const audioContextRef = useRef<AudioContext | null>(null);
  const winAudioRef = useRef<HTMLAudioElement | null>(null);

  maxTradesRef.current = Math.max(1, Number(maxTrades) || 20);
  takeProfitRef.current = Math.max(0.01, Number(takeProfit) || 8);
  stopLossRef.current = Math.max(0.01, Number(stopLoss) || 89);

  const connectAccount = useCallback(async (selected: DerivAccount, accessToken: string, market: string) => {
    sessionRef.current?.stop('Replacing the selected Deriv account connection.');
    sessionRef.current = null;
    const previous = socketRef.current;
    socketRef.current = null;
    previous?.close();
    setConnecting(true);
    sessionStartedRef.current = false;
    setSnapshot(current => ({ ...current, connected: false, portfolioReady: false, phase: 'OFFLINE', lastReason: 'Reconnecting the selected ' + selected.account_type.toUpperCase() + ' market and rechecking open contracts.' }));
    setError('');
    setStatus('GENERATING SECURE DERIV ' + selected.account_type.toUpperCase() + ' LINK');
    try {
      const url = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, selected.account_id);
      const ws = new WebSocket(url);
      socketRef.current = ws;
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        const session = new StrategyBotSession(
          'over2',
          ws,
          next => {
            setSnapshot(next);
            if (!sessionStartedRef.current) sessionBaselineRef.current = { dailyNet: next.dailyNet, completedTrades: next.completedTrades };
            const sessionNet = next.dailyNet - sessionBaselineRef.current.dailyNet;
            const sessionTrades = next.completedTrades - sessionBaselineRef.current.completedTrades;
            for (const settled of next.history || []) {
              if (seenSettlementIdsRef.current.has(settled.contractId)) continue;
              seenSettlementIdsRef.current.add(settled.contractId);
              sessionTradeIdsRef.current.add(settled.contractId);
              if (settled.pnl > 0) {
                const winAudio = winAudioRef.current;
                if (winAudio) {
                  winAudio.volume = 1;
                  winAudio.currentTime = 0;
                  void winAudio.play().catch(() => undefined);
                }
                continue;
              }
              const context = audioContextRef.current;
              if (!context || settled.pnl >= 0) continue;
              void context.resume().then(() => {
                const now = context.currentTime;
                const gain = context.createGain();
                const oscillator = context.createOscillator();
                oscillator.connect(gain);
                gain.connect(context.destination);
                gain.gain.setValueAtTime(0.0001, now);
                if (settled.pnl < 0) {
                  oscillator.type = 'sine';
                  oscillator.frequency.setValueAtTime(220, now);
                  oscillator.frequency.exponentialRampToValueAtTime(164.81, now + 0.22);
                  gain.gain.exponentialRampToValueAtTime(0.035, now + 0.025);
                  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
                  oscillator.start(now);
                  oscillator.stop(now + 0.3);
                }
              }).catch(() => undefined);
            }
            if (sessionStartedRef.current && !maxTradesHaltedRef.current && sessionTrades >= maxTradesRef.current * 2) {
              maxTradesHaltedRef.current = true;
              sessionRef.current?.stop('Maximum paired trading cycles reached. Both contracts per cycle have been counted; session stopped.');
            }
            if (sessionStartedRef.current && !profitTargetHaltedRef.current &&
                sessionNet >= takeProfitRef.current && sessionTrades > 0 && sessionTrades % 2 === 0 &&
                (next.openContractIds?.length || 0) === 0 && next.phase !== 'BUYING' &&
                next.phase !== 'OPEN_CONTRACT' && !next.lastReason.toLowerCase().includes('partial')) {
              // The target belongs to this run, not the persisted daily P/L ledger.
              // Stop only after both legs of the paired cycle have settled.
              profitTargetHaltedRef.current = true;
              sessionRef.current?.stop('This Speed Bot run reached its profit target. Both paired contracts have settled; trading stopped.');
              setCelebrationOpen(true);
            }
            if (sessionNet <= -stopLossRef.current && sessionTrades > 0 && !next.active) {
              setStatus('Maximum loss reached · paired execution stopped.');
            }
          },
          selected.account_id,
          selected.account_type,
          'BOTH',
          false,
          { sharedFeed: sharedMarketFeed, marketSymbols: [market], loadHistory: false, riskNamespace: 'sniper-direct' },
        );
        session.selectMarket(market);
        sessionRef.current = session;
        session.setConnected(true);
        session.requestAccountSync();
        setAccount(selected);
        setConnecting(false);
        setStatus('DERIV ' + selected.account_type.toUpperCase() + ' CONNECTED · checking account balance and open positions.');
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        try { sessionRef.current?.handleMessage(JSON.parse(String(event.data))); }
        catch { /* Ignore malformed WebSocket frames. */ }
      };
      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        sessionRef.current?.setConnected(false);
        setConnecting(false);
        setStatus('DERIV CONNECTION ERROR · trading paused.');
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        sessionRef.current?.setConnected(false);
        setConnecting(false);
        setStatus('DERIV DISCONNECTED · reconnect and reconcile before restarting.');
      };
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not create the Deriv Demo connection.');
      setStatus('CONNECTION FAILED');
    }
  }, []);

  const restoreSession = useCallback(async () => {
    if (restoringRef.current || account || connecting) return;
    restoringRef.current = true;
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        setStatus('AUTHORIZE DERIV ' + accountMode.toUpperCase() + ' ACCOUNT');
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv access token expired. Authorize again.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const selected = accounts.find(item => item.account_type === accountMode && item.account_id === localStorage.getItem('active_loginid'))
        || accounts.find(item => item.account_type === accountMode);
      if (!selected) {
        setStatus('NO AUTHORIZED ' + accountMode.toUpperCase() + ' ACCOUNT FOUND');
        setError('Authorize a Deriv ' + accountMode.toUpperCase() + ' account with trade permission.');
        return;
      }
      await connectAccount(selected, auth.access_token, symbol);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not restore the Deriv Demo session.');
    } finally {
      restoringRef.current = false;
    }
  }, [account, connecting, connectAccount, symbol, accountMode]);

  // Keep the latest restore callback without tying the socket lifetime to
  // account/connecting/symbol state changes. The previous dependency-based
  // effect cleanup closed the WebSocket immediately after account state updated,
  // which could prevent the portfolio response from arriving.
  restoreSessionRef.current = restoreSession;

  useEffect(() => {
    const handleRestore = () => { void restoreSessionRef.current(); };
    void handleRestore();
    window.addEventListener('seven7-deriv-authorized', handleRestore);
    return () => {
      window.removeEventListener('seven7-deriv-authorized', handleRestore);
      sessionRef.current?.stop('Speed Bot dashboard closed. Open contracts remain monitored by Deriv.');
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
    };
  }, []);

  const connect = async () => {
    if (connecting) return;
    try {
    let auth = getAuthInfo();
    if (!auth?.access_token) {
      sessionStorage.setItem('seven7_strategy_return_to', '/sniper-digit-match');
      setConnecting(true);
      try { await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' }); }
      catch (cause) {
        setConnecting(false);
        setError(cause instanceof Error ? cause.message : 'Deriv authorization could not be started.');
      }
      return;
    }
    if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
      if (!auth.refresh_token) { setError('Deriv session expired. Authorize again.'); return; }
      auth = await refreshAccessToken(auth.refresh_token, APP_ID);
    }
    const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
    const selected = accounts.find(item => item.account_type === accountMode && item.account_id === localStorage.getItem('active_loginid'))
      || accounts.find(item => item.account_type === accountMode);
    if (!selected) { setError('No authorized Deriv ' + accountMode.toUpperCase() + ' account was found.'); return; }
    await connectAccount(selected, auth.access_token, symbol);
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv Demo.');
    }
  };

  const stakeAmount = Number(stake);
  const stakeMinorUnits = Math.round(stakeAmount * 100);
  const overStake = Math.ceil(stakeMinorUnits / 2) / 100;
  const underStake = Math.floor(stakeMinorUnits / 2) / 100;

  const start = () => {
    if (connecting) { setError('Deriv ' + accountMode.toUpperCase() + ' is reconnecting. Wait for the account and portfolio check to finish.'); return; }
    if (!account || !sessionRef.current) {
      setError('The displayed account link was out of sync with the trading session. Reconnecting to Deriv ' + accountMode.toUpperCase() + ' and checking open contracts now.');
      setStatus('RESTORING DERIV ' + accountMode.toUpperCase() + ' TRADING SESSION');
      void connect();
      return;
    }
    if (!account || account.account_type !== accountMode) { setError('The connected account does not match the selected account mode. Reconnect before starting.'); return; }
    if (accountMode === 'real' && !window.confirm('REAL MONEY WARNING\n\nSpeed Bot paired mode submits both Over 2 and Under 7 one-tick contracts on your real Deriv account. Both stakes are real money and may be lost. Confirm that you want to continue on Real.')) return;
    const loss = Number(stopLoss);
    const target = Number(takeProfit);
    const limit = Number(maxTrades);
    if (!Number.isFinite(stakeAmount) || stakeAmount < 1 || Math.abs(stakeAmount * 100 - stakeMinorUnits) > 0.000001 ||
        !Number.isFinite(loss) || loss <= 0 || !Number.isFinite(target) || target <= 0 ||
        !Number.isInteger(limit) || limit < 1 || limit > 100) {
      setError('Enter a total pair stake of at least 1.00 with up to two decimal places, valid positive profit/loss limits, and a cycle limit from 1 to 100.');
      return;
    }
    if (snapshot.balance !== null && stakeAmount > snapshot.balance) {
      setError('The total paired stake exceeds the available Deriv account balance.');
      return;
    }
    if (snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT' || (snapshot.openContractIds?.length || 0) > 0) {
      setError('A paired order or contract is still active. Wait for both legs to settle or reconcile the account.');
      return;
    }
    maxTradesHaltedRef.current = false;
    profitTargetHaltedRef.current = false;
    sessionBaselineRef.current = { dailyNet: snapshot.dailyNet, completedTrades: snapshot.completedTrades };
    sessionStartedRef.current = true;
    seenSettlementIdsRef.current = new Set((snapshot.history || []).map(item => item.contractId));
    sessionTradeIdsRef.current.clear();
    if (typeof window !== 'undefined') {
      try {
        if (!winAudioRef.current) {
          winAudioRef.current = new Audio('/sounds/win.mp3');
          winAudioRef.current.preload = 'auto';
          winAudioRef.current.volume = 1;
        }
        // Prime the same Smart Trader win asset during the Start gesture so
        // mobile browsers permit playback when Deriv confirms a winning leg.
        const audio = winAudioRef.current;
        audio.muted = true;
        void audio.play().then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        }).catch(() => { audio.muted = false; });
      } catch { /* Sound is optional and must never affect trading. */ }
    }
    if (typeof window !== 'undefined' && window.AudioContext) {
      try {
        audioContextRef.current ??= new window.AudioContext();
        void audioContextRef.current.resume();
      } catch { /* Soft loss tone is optional and must never affect trading. */ }
    }
    setError('');
    const result = sessionRef.current.start(accountMode, {
      stake: stakeAmount,
      currency: snapshot.currency,
      maxDailyLoss: loss,
      // Speed Bot no longer blocks a restart solely because of a prior losing streak.
      // The configured daily max-loss, balance, portfolio, and paired-order safeguards remain active.
      flashMode: 'PAIRED',
      martingale: martingaleEnabled,
    });
    setStatus(result.started ? 'RUNNING · OVER 2 + UNDER 7 PAIRED MODE' : 'START BLOCKED');
    if (!result.started) setError(result.reason);
  };

  const stop = () => {
    sessionRef.current?.stop('Stopped by user. No new paired orders will be opened; accepted contracts will still be monitored.');
    setStatus('STOPPED · monitoring any accepted contracts until settlement.');
  };

  const changeMarket = (next: string) => {
    if (snapshot.phase === 'BUYING' || snapshot.phase === 'OPEN_CONTRACT' || (snapshot.openContractIds?.length || 0) > 0) return;
    if (snapshot.active) sessionRef.current?.stop('Market changed by user. The current scan was stopped before reconnecting; no pending purchase was retained.');
    setSymbol(next);
    if (account) {
      const auth = getAuthInfo();
      if (auth?.access_token) void connectAccount(account, auth.access_token, next);
    }
  };

  const liveQuote = snapshot.marketPrices?.find(item => item.symbol === symbol)?.latestQuote;
  const history = snapshot.history || [];
  const sessionHistory = history.filter(item => sessionTradeIdsRef.current.has(item.contractId));
  const wins = sessionHistory.filter(item => item.pnl > 0).length;
  const losses = sessionHistory.filter(item => item.pnl < 0).length;
  const scanning = snapshot.active && ['SCANNING', 'REQUESTING_QUOTES'].includes(snapshot.phase);
  const buying = snapshot.phase === 'BUYING';
  const open = snapshot.phase === 'OPEN_CONTRACT';
  const sessionNet = snapshot.dailyNet - sessionBaselineRef.current.dailyNet;
  const sessionCompletedTrades = Math.max(0, snapshot.completedTrades - sessionBaselineRef.current.completedTrades);
  const cycleCount = Math.floor(sessionCompletedTrades / 2);

  return (
    <>
      <TargetProfitCelebration
        open={celebrationOpen}
        botName="Speed Bot"
        description="Your paired trading session reached its profit target and has stopped."
        buttonLabel="OK"
        speak={false}
        onClose={() => setCelebrationOpen(false)}
      />
      <main className='speed-bot-dashboard'>
        <header className='speed-bot-dashboard__header'>
          <div>
            <small>SEVEN 7 · AI TRADING WORKSPACE</small>
            <h1>SPEED BOT</h1>
            <p>OVER 2 + UNDER 7 · PAIRED ONE-TICK CONTRACTS</p>
          </div>
          <div className={snapshot.connected ? 'speed-bot-dashboard__connection is-live' : 'speed-bot-dashboard__connection'}>
            <i />{snapshot.connected ? 'DERIV CONNECTED' : connecting ? 'CONNECTING' : 'OFFLINE'}
          </div>
        </header>

        <section className='speed-bot-dashboard__account'>
          <div><small>DERIV {account?.account_type?.toUpperCase() || accountMode.toUpperCase()} BALANCE</small><strong>{snapshot.balance === null ? '—' : snapshot.balance.toFixed(2) + ' ' + snapshot.currency}</strong><span>{account?.account_id || 'Connect your ' + accountMode.toUpperCase() + ' account'}</span></div>
          <button type='button' onClick={() => void connect()} disabled={snapshot.connected || connecting}>{snapshot.connected ? 'CONNECTED' : connecting ? 'CONNECTING…' : 'CONNECT DERIV'}</button>
        </section>

        <section className='speed-bot-dashboard__settings'>
          <label>DERIV ACCOUNT<select value={accountMode} disabled={snapshot.connected || connecting || snapshot.active || buying || open || (snapshot.openContractIds?.length || 0) > 0} onChange={event => setAccountMode(event.target.value as 'demo' | 'real')}><option value='demo'>Demo</option><option value='real'>Real</option></select></label>
          <label>VOLATILITY MARKET<select value={symbol} disabled={buying || open || (snapshot.openContractIds?.length || 0) > 0} onChange={event => changeMarket(event.target.value)}>{SNIPER_MARKETS.map(market => <option key={market} value={market}>{market}</option>)}</select></label>
          <label>TOTAL STAKE PER PAIR ({snapshot.currency})<input type='number' min='1' step='0.01' value={stake} disabled={snapshot.active || buying || open} onChange={event => setStake(event.target.value)} /></label>
          <label>OVER 2 STAKE ({snapshot.currency})<input type='number' value={overStake.toFixed(2)} readOnly disabled /></label>
          <label>UNDER 7 STAKE ({snapshot.currency})<input type='number' value={underStake.toFixed(2)} readOnly disabled /></label>
          <label>TAKE PROFIT (USD)<input type='number' min='0.01' step='0.01' value={takeProfit} disabled={snapshot.active} onChange={event => setTakeProfit(event.target.value)} /></label>
          <label>MAX LOSS (USD)<input type='number' min='0.01' step='0.01' value={stopLoss} disabled={snapshot.active} onChange={event => setStopLoss(event.target.value)} /></label>
          <label>MAX TRADING CYCLES<input type='number' min='1' max='100' value={maxTrades} disabled={snapshot.active} onChange={event => setMaxTrades(event.target.value)} /></label>
        </section>

        <section className='speed-bot-dashboard__martingale' aria-label='Martingale settings'>
          <div>
            <strong>MARTINGALE · 1.5×</strong>
            <small>{martingaleEnabled ? 'ON · next paired stake increases by 1.5× after a losing pair' : 'OFF · base paired stake remains unchanged'}</small>
          </div>
          <label className='speed-bot-dashboard__switch'>
            <input type='checkbox' checked={martingaleEnabled} disabled={snapshot.active || buying || open || (snapshot.openContractIds?.length || 0) > 0} onChange={event => setMartingaleEnabled(event.target.checked)} />
            <span />
          </label>
          <b>{martingaleEnabled ? 'ON' : 'OFF'}</b>
        </section>

        <div className='speed-bot-dashboard__actions'>
          <button type='button' className='is-start' onClick={start} disabled={connecting || !snapshot.connected || snapshot.active || buying || open}>▶ START</button>
          <button type='button' className='is-stop' onClick={stop} disabled={!snapshot.active}>■ STOP</button>
        </div>
        {error && <p role='alert' className='speed-bot-dashboard__error'>{error}</p>}
        <p className='speed-bot-dashboard__waiting'>{status}</p>

        {scanning && <section className='speed-bot-dashboard__scanner' role='status' aria-live='polite'>
          <small>DERIV LIVE MARKET SCANNER</small>
          <div className='speed-bot-dashboard__radar'><div className='speed-bot-dashboard__radar-ring' /><div className='speed-bot-dashboard__radar-core'>↗</div></div>
          <h2>VERIFYING LIVE ENTRY DIGIT</h2>
          <p>Waiting for a fresh Deriv tick ending in 3, 4, 5 or 6. Both one-tick quotes are requested together when the trigger appears.</p>
          <span>LIVE MARKET SCAN · {symbol} · {snapshot.sampleCount} TICKS</span>
        </section>}

        <section className='speed-bot-dashboard__execution' aria-live='polite'>
          <div className='speed-bot-dashboard__execution-head'><small>PAIRED TRADE EXECUTION</small><span>{snapshot.active ? 'ACTIVE' : 'STANDBY'}</span></div>
          {buying && <div className='speed-bot-dashboard__purchasing'><i />PURCHASING OVER 2 + UNDER 7…</div>}
          {open && <div className='speed-bot-dashboard__purchasing is-confirmed'>BOTH CONTRACTS CONFIRMED · MONITORING SETTLEMENT</div>}
          {snapshot.lastReason && <p className='speed-bot-dashboard__waiting'>{snapshot.lastReason}</p>}
          {!snapshot.active && !buying && !open && !snapshot.lastReason && <p className='speed-bot-dashboard__waiting'>Press START to begin paired live scanning</p>}
        </section>

        <section className='speed-bot-dashboard__stats'>
          <article><small>PAIRED CYCLES</small><strong>{cycleCount}</strong></article>
          <article><small>WINNING LEGS</small><strong className='is-win-text'>{wins}</strong></article>
          <article><small>LOSING LEGS</small><strong className='is-loss-text'>{losses}</strong></article>
          <article><small>COMBINED P / L</small><strong className={sessionNet >= 0 ? 'is-win-text' : 'is-loss-text'}>{money(sessionNet, snapshot.currency)}</strong></article>
        </section>

        <section className='speed-bot-dashboard__market'>
          <div><small>LIVE MARKET · {symbol}</small><strong>{liveQuote === null || liveQuote === undefined ? (snapshot.latestDigit ?? '—') : liveQuote}</strong></div>
          <div><small>SESSION LIMIT</small><strong>{cycleCount} / {maxTrades}</strong></div>
          
        </section>

        <section className='speed-bot-dashboard__history'>
          <div className='speed-bot-dashboard__history-head'><small>SETTLED CONTRACT LEGS</small><span>{sessionHistory.length} RECORDS</span></div>
          {sessionHistory.length ? sessionHistory.slice(0, 10).map(item => <div className='speed-bot-dashboard__history-row' key={item.contractId}>
            <span>{item.contractType} · {item.status}</span><strong className={item.pnl >= 0 ? 'is-win-text' : 'is-loss-text'}>{money(item.pnl, snapshot.currency)}</strong>
          </div>) : <p>No settled contracts yet.</p>}
        </section>
        <footer className='speed-bot-dashboard__footer'>SEVEN 7 · SPEED BOT · {account?.account_type?.toUpperCase() || accountMode.toUpperCase()} EXECUTION</footer>
      </main>
    </>
  );
}
