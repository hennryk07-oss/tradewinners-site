import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import {
  analyzeDigitMatch, canStartFlashSession, extractLastDigit, isDigitMatchQuoteEligible,
  FLASH_BOT_MAXIMUM_STAKE, FLASH_BOT_MAX_TRADES, FLASH_BOT_MINIMUM_STAKE, type DigitMatchSignal, type FlashDigitSample,
} from './flash-bot-engine';
import './flash-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
type RequestMeta = { type: 'history' | 'contracts' | 'active-symbols' | 'ticks'; symbol?: string };
type SettledTrade = { orderId?: string; contractId: string; digit: number; stake: number; profit: number; status: 'won' | 'lost' | 'sold'; openedAt: string; settledAt: string };
type Stage = 'idle' | 'searching' | 'proposal' | 'buying' | 'contract' | 'complete';
type ActiveFlashContract = { orderId: string; id: string; digit: number; stake: number; openedAt: string };
type PersistedFlashSession = { sessionId: string; stake: number; market: string; settledCount: number; net: number; trades: SettledTrade[]; activeContract: ActiveFlashContract | null; completed: boolean; dismissed?: boolean };

const money = (amount: number, currency: string) => (amount > 0 ? '+' : '') + amount.toFixed(2) + ' ' + currency;
const createSessionId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'flash-' + Date.now() + '-' + Math.random().toString(36).slice(2));

export default function FlashBotDashboard() {
  const [stakeInput, setStakeInput] = useState('0.35');
  const [market, setMarket] = useState('1HZ10V');
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [portfolioReady, setPortfolioReady] = useState(false);
  const [digitMatchAvailable, setDigitMatchAvailable] = useState(false);
  const [marketAvailable, setMarketAvailable] = useState(false);
  const [latestDigit, setLatestDigit] = useState<number | null>(null);
  const [prediction, setPrediction] = useState<number | null>(null);
  const [result, setResult] = useState<'WIN' | 'LOSS' | null>(null);
  const [profit, setProfit] = useState(0);
  const [sessionProfit, setSessionProfit] = useState(0);
  const [trades, setTrades] = useState<SettledTrade[]>([]);
  const tradesRef = useRef<SettledTrade[]>([]);
  const [stage, setStage] = useState<Stage>('idle');
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('Connect your Deriv account to prepare a five-trade session.');
  const [error, setError] = useState('');
  const [needsReconciliation, setNeedsReconciliation] = useState(false);
  const [multiTabLocked, setMultiTabLocked] = useState(false);

  const socketRef = useRef<WebSocket | null>(null);
  const accountRef = useRef<DerivAccount | null>(null);
  const tokenRef = useRef('');
  const sessionSecretRef = useRef('');
  const sessionSecretSessionIdRef = useRef('');
  const requestIdRef = useRef(1000);
  const requestMetaRef = useRef(new Map<number, RequestMeta>());
  const samplesRef = useRef<FlashDigitSample[]>([]);
  const latestTickRef = useRef<FlashDigitSample | null>(null);
  const signalRef = useRef<DigitMatchSignal | null>(null);
  const runningRef = useRef(false);
  const stageRef = useRef<Stage>('idle');
  const pendingSignalEpochRef = useRef<number | null>(null);
  const activeContractRef = useRef<ActiveFlashContract | null>(null);
  const settledIdsRef = useRef(new Set<string>());
  const sessionIdRef = useRef('');
  const sessionNetRef = useRef(0);
  const settledCountRef = useRef(0);
  const scanStartedAtRef = useRef(0);
  const contractPollRef = useRef<number | null>(null);
  const portfolioOpenRef = useRef(false);
  const balanceRef = useRef<number | null>(null);
  const currencyRef = useRef('USD');
  const stakeRef = useRef(0);
  const marketRef = useRef(market);
  const sessionStorageKeyRef = useRef('');
  const tabOwnerIdRef = useRef('');
  const tabLeaseKeyRef = useRef('');
  marketRef.current = market;

  const setStageSafe = (next: Stage) => { stageRef.current = next; setStage(next); };
  const persistSessionState = (completed = false, dismissed = false) => {
    const key = sessionStorageKeyRef.current;
    if (!key || !sessionIdRef.current) return;
    const snapshot: PersistedFlashSession = {
      sessionId: sessionIdRef.current, stake: stakeRef.current, market: marketRef.current,
      settledCount: settledCountRef.current, net: sessionNetRef.current, trades: tradesRef.current,
      activeContract: activeContractRef.current, completed, dismissed,
    };
    try { localStorage.setItem(key, JSON.stringify(snapshot)); } catch { /* Server trade ledger remains the durable record. */ }
  };
  const send = useCallback((payload: Record<string, unknown>, meta?: RequestMeta) => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const req_id = ++requestIdRef.current;
    if (meta) requestMetaRef.current.set(req_id, meta);
    try { ws.send(JSON.stringify({ ...payload, req_id })); return req_id; }
    catch { requestMetaRef.current.delete(req_id); return null; }
  }, []);

  const releaseTabLease = () => {
    const key = tabLeaseKeyRef.current;
    const ownerId = tabOwnerIdRef.current;
    if (!key || !ownerId) return;
    try {
      const current = JSON.parse(localStorage.getItem(key) || 'null');
      if (current?.id === ownerId) localStorage.removeItem(key);
    } catch { /* A stale lease expires after 30 seconds. */ }
    tabLeaseKeyRef.current = '';
    tabOwnerIdRef.current = '';
  };

  const markNeedsReconciliation = (message: string) => {
    setNeedsReconciliation(true);
    setPortfolioReady(false);
    setError(message);
    try { if (accountRef.current) localStorage.setItem('seven7-flash-bot:' + accountRef.current.account_id + ':uncertain', '1'); } catch { /* Keep the in-memory safety lock. */ }
  };

  const stopNewTrades = useCallback((message: string) => {
    runningRef.current = false;
    setRunning(false);
    if (stageRef.current === 'searching' || stageRef.current === 'proposal') setStageSafe('idle');
    setStatus(message);
  }, []);

  const apiPost = useCallback(async (path: string, payload: Record<string, unknown>) => {
    const linked = accountRef.current;
    if (!linked) throw new Error('Connect the authorized Deriv account first.');
    const targetSessionId = typeof payload.session_id === 'string' ? payload.session_id : sessionIdRef.current;
    const usingSessionSecret = Boolean(sessionSecretRef.current && sessionSecretSessionIdRef.current === targetSessionId);
    let token = usingSessionSecret ? sessionSecretRef.current : tokenRef.current;
    const getDerivToken = async () => {
      let auth = getAuthInfo();
      if (auth?.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv authorization expired. Reconnect your account.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      const fresh = auth?.access_token || '';
      if (fresh) tokenRef.current = fresh;
      return fresh;
    };
    if (!token) token = await getDerivToken();
    if (!token) throw new Error('Deriv authorization expired. Reconnect your account.');
    const sendRequest = (bearer: string) => fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + bearer },
      body: JSON.stringify({ ...payload, account_id: linked.account_id, account_type: linked.account_type }),
      signal: AbortSignal.timeout(45000),
    });
    let response = await sendRequest(token);
    if (response.status === 401 && usingSessionSecret) {
      const reauthToken = await getDerivToken();
      if (reauthToken) response = await sendRequest(reauthToken);
    }
    const data: any = await response.json().catch(() => ({}));
    if (usingSessionSecret) tokenRef.current = '';
    if (!response.ok) {
      const error = new Error(data.detail || data.error || 'Flash Bot server request failed.');
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    if (typeof data.session_secret === 'string' && targetSessionId) {
      sessionSecretRef.current = data.session_secret;
      sessionSecretSessionIdRef.current = targetSessionId;
      try { localStorage.setItem('seven7-flash-bot-auth:' + linked.account_id + ':' + targetSessionId, data.session_secret); }
      catch { throw new Error('Could not save the encrypted Flash Bot session authorization.'); }
      tokenRef.current = '';
    }
    return data;
  }, []);

  const checkFlashBotReadiness = useCallback(async () => {
    const checkSessionId = sessionIdRef.current || createSessionId();
    const data = await apiPost('/api/flash-bot/session/check', {
      session_id: checkSessionId, symbol: marketRef.current, stake: sessionIdRef.current ? stakeRef.current : (Number(stakeInput) || stakeRef.current),
    });
    const readiness = data.readiness || {};
    const ready = Boolean(readiness.ready);
    portfolioOpenRef.current = !ready;
    setPortfolioReady(ready);
    setMarketAvailable(Boolean(readiness.market_available));
    setDigitMatchAvailable(Boolean(readiness.digit_match_available));
    const currentBalance = Number(data.balance);
    if (Number.isFinite(currentBalance)) { balanceRef.current = currentBalance; setBalance(currentBalance); }
    if (typeof data.currency === 'string') { currencyRef.current = data.currency; setCurrency(data.currency); }
    if (!ready) setStatus('Deriv account verified · settle existing open contracts before starting Flash Bot.');
    else setStatus('Deriv account, balance, portfolio and Digit Match availability verified by the private engine.');
    return ready;
  }, [apiPost, stakeInput]);

  const pollContract = useCallback(async (active: ActiveFlashContract, attempt = 0) => {
    if (activeContractRef.current?.id !== active.id) return;
    try {
      const data = await apiPost('/api/flash-bot/refresh', {
        session_id: sessionIdRef.current, order_id: active.orderId,
        symbol: marketRef.current, stake: active.stake,
      });
      if (data.order_status === 'SETTLED' && data.session) {
        if (contractPollRef.current !== null) { window.clearTimeout(contractPollRef.current); contractPollRef.current = null; }
        const rawProfit = Number(data.profit);
        if (!Number.isFinite(rawProfit)) {
          markNeedsReconciliation('The server ledger marked a contract settled without a valid broker profit. Reconcile before continuing.');
          stopNewTrades('Settlement value is incomplete · no result was fabricated.');
          setStageSafe('idle');
          return;
        }
        const statusValue = String(data.status || 'sold').toLowerCase();
        const settledStatus: SettledTrade['status'] = statusValue === 'won' ? 'won' : statusValue === 'lost' ? 'lost' : 'sold';
        const settledEpoch = Number(data.sell_time || data.date_expiry);
        const settledAt = Number.isFinite(settledEpoch) && settledEpoch > 0 ? new Date(settledEpoch * 1000).toISOString() : new Date().toISOString();
        const trade: SettledTrade = {
          orderId: active.orderId, contractId: active.id, digit: active.digit, stake: active.stake,
          profit: rawProfit, status: settledStatus, openedAt: active.openedAt, settledAt,
        };
        activeContractRef.current = null;
        settledIdsRef.current.add(active.id);
        settledCountRef.current = Number(data.session.settled_count);
        sessionNetRef.current = Number(data.session.total_profit);
        tradesRef.current = [...tradesRef.current.filter(item => item.contractId !== active.id), trade];
        setTrades(tradesRef.current);
        setSessionProfit(sessionNetRef.current);
        setProfit(rawProfit);
        setResult(rawProfit >= 0 ? 'WIN' : 'LOSS');
        setPrediction(null);
        pendingSignalEpochRef.current = null;
        try {
          if (accountRef.current) {
            localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy');
            localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':uncertain');
          }
        } catch { /* The Python order ledger remains authoritative. */ }
        setNeedsReconciliation(false);
        const accountReady = await checkFlashBotReadiness().catch(cause => { setError(cause instanceof Error ? cause.message : 'Could not refresh Deriv account readiness.'); return false; });
        if (!accountReady) {
          stopNewTrades('Deriv portfolio could not be verified after settlement · no next trade will be started.');
          setStageSafe('idle');
          return;
        }
        const complete = data.session.status === 'COMPLETE' || settledCountRef.current >= FLASH_BOT_MAX_TRADES;
        persistSessionState(complete);
        if (complete) {
          stopNewTrades('Five contracts settled · Flash Bot session complete. No sixth trade will be placed.');
          setStageSafe('complete');
        } else if (data.session.status === 'STOPPED') {
          stopNewTrades('The server session is stopped · the settled result has been recorded.');
          setStageSafe('idle');
        } else if (runningRef.current && data.session.status === 'RUNNING') {
          setStageSafe('searching');
          setStatus('Trade ' + settledCountRef.current + ' of 5 settled · searching for the next fresh eligible signal.');
        } else {
          setStageSafe('idle');
          setStatus('Trade settled · session is stopped. Resume only if fewer than five trades are complete.');
        }
        return;
      }
      if (data.order_status === 'OPEN') {
        setStatus('Contract confirmed by the server · waiting for Deriv settlement.');
        contractPollRef.current = window.setTimeout(() => void pollContract(active, 0), 1500);
        return;
      }
      throw new Error('The server could not confirm the Flash Bot contract state.');
    } catch (cause) {
      if (attempt < 9) {
        setStatus('Reconnecting to the server settlement ledger · no new contract will be opened.');
        contractPollRef.current = window.setTimeout(() => void pollContract(active, attempt + 1), 2000);
      } else {
        markNeedsReconciliation('Server settlement could not be confirmed after repeated checks. Reconnect and reconcile this contract before another trade.');
        stopNewTrades('Contract settlement is awaiting reconciliation · no new purchase will be sent.');
        setStageSafe('idle');
      }
    }
  }, [apiPost, checkFlashBotReadiness, stopNewTrades]);

  const executeFlashTrade = useCallback(async (signal: DigitMatchSignal) => {
    const latest = latestTickRef.current;
    if (!latest || latest.epoch !== signal.latestEpoch || !runningRef.current || activeContractRef.current) {
      pendingSignalEpochRef.current = null;
      setPrediction(null);
      setStageSafe('searching');
      setStatus('Signal expired before server validation · waiting for a fresh tick.');
      return;
    }
    setStageSafe('buying');
    setStatus('Sending the signal to the private execution engine for a fresh quote and risk approval.');
    try {
      if (!accountRef.current) throw new Error('Deriv account is not connected.');
      localStorage.setItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy', '1');
    } catch {
      markNeedsReconciliation('Could not persist the pending-order safety marker. No order will be retried.');
      stopNewTrades('Browser storage safety check failed · execution stopped.');
      setStageSafe('idle');
      return;
    }
    try {
      const data = await apiPost('/api/flash-bot/execute', {
        session_id: sessionIdRef.current,
        trade_number: settledCountRef.current + 1,
        symbol: marketRef.current,
        stake: stakeRef.current,
        barrier: signal.digit,
        expected_spot_epoch: signal.latestEpoch,
        observations: signal.observations,
        hits: signal.hits,
        history_digits: signal.historyDigits,
        history_epochs: signal.historyEpochs,
        idempotency_key: createSessionId(),
        signal_id: sessionIdRef.current + '_' + signal.latestEpoch,
      });
      const order = data.order || {};
      const contractId = String(data.contract_id || order.contract_id || '');
      const orderId = String(order.order_id || '');
      if ((!data.order_submitted && !contractId) || !contractId || !orderId) {
        try { if (accountRef.current) localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); } catch { /* Keep the existing uncertainty marker if storage is unavailable. */ }
        pendingSignalEpochRef.current = null;
        setPrediction(null);
        if (['OPEN','UNKNOWN','SUBMITTING'].includes(String(order.status))) {
          markNeedsReconciliation('The execution engine has a pending or unknown order. Reconcile the server ledger before retrying.');
          stopNewTrades('Order outcome is uncertain · no duplicate purchase will be sent.');
          setStageSafe('idle');
        } else {
          setStageSafe('searching');
          setStatus(data.message || 'The server did not submit a purchase · waiting for another eligible signal.');
        }
        return;
      }
      const purchaseEpoch = Number(data.purchase_time);
      const openedAt = Number.isFinite(purchaseEpoch) && purchaseEpoch > 0 ? new Date(purchaseEpoch * 1000).toISOString() : (typeof order.created_at === 'string' ? order.created_at : new Date().toISOString());
      const active: ActiveFlashContract = { orderId, id: contractId, digit: signal.digit, stake: stakeRef.current, openedAt };
      activeContractRef.current = active;
      try { if (accountRef.current) localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); } catch { markNeedsReconciliation('The server confirmed a contract but the browser could not clear its pending marker.'); }
      pendingSignalEpochRef.current = null;
      persistSessionState(false);
      setStageSafe('contract');
      setStatus('Server confirmed one Digit Match purchase · monitoring the durable order ledger.');
      void pollContract(active);
    } catch (cause) {
      pendingSignalEpochRef.current = null;
      const statusCode = (cause as Error & { status?: number }).status;
      if (!statusCode || statusCode >= 500 || (cause instanceof Error && cause.name === 'TimeoutError')) {
        markNeedsReconciliation('The execution request did not return a definitive result. Check the server order ledger before retrying.');
        stopNewTrades('Purchase outcome is uncertain · no automatic retry will be sent.');
        setStageSafe('idle');
      } else {
        try { if (accountRef.current) localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); } catch { /* The error is still shown. */ }
        setPrediction(null);
        setStageSafe('searching');
        setStatus(cause instanceof Error ? cause.message : 'The server rejected the signal without submitting a purchase.');
      }
    }
  }, [apiPost, pollContract, stopNewTrades]);

  const requestMarketFeed = useCallback((symbol: string) => {
    samplesRef.current = [];
    latestTickRef.current = null;
    setLatestDigit(null);
    setPrediction(null);
    setDigitMatchAvailable(false);
    setMarketAvailable(false);
    send({ active_symbols: 'brief' }, { type: 'active-symbols', symbol });
    send({ ticks_history: symbol, count: 1000, end: 'latest', style: 'ticks' }, { type: 'history', symbol });
    send({ ticks: symbol, subscribe: 1 }, { type: 'ticks', symbol });
    send({ contracts_for: symbol }, { type: 'contracts', symbol });
  }, [send]);

  const restoreServerSession = useCallback(async () => {
    if (!sessionIdRef.current || !accountRef.current) return;
    const data = await apiPost('/api/flash-bot/session/status', {
      session_id: sessionIdRef.current, symbol: marketRef.current, stake: stakeRef.current,
    });
    const session = data.session;
    if (!session || !Array.isArray(session.orders)) throw new Error('The server could not restore the previous Flash Bot session.');
    settledCountRef.current = Number(session.settled_count);
    sessionNetRef.current = Number(session.total_profit);
    const settledTrades: SettledTrade[] = session.orders.filter((order: any) => order.status === 'SETTLED' && order.contract_id && Number.isFinite(Number(order.profit))).map((order: any) => ({
      orderId: String(order.order_id), contractId: String(order.contract_id), digit: Number(order.digit),
      stake: Number(order.stake), profit: Number(order.profit),
      status: order.outcome === 'won' ? 'won' : order.outcome === 'lost' ? 'lost' : 'sold',
      openedAt: String(order.created_at || new Date().toISOString()),
      settledAt: String(order.settled_at || new Date().toISOString()),
    }));
    tradesRef.current = settledTrades;
    setTrades(settledTrades);
    setSessionProfit(sessionNetRef.current);
    const lastTrade = settledTrades[settledTrades.length - 1];
    setProfit(lastTrade?.profit || 0);
    setResult(lastTrade ? (lastTrade.profit >= 0 ? 'WIN' : 'LOSS') : null);
    settledIdsRef.current = new Set(settledTrades.map(trade => trade.contractId));
    const unresolved = session.orders.find((order: any) => ['PENDING','OPEN','UNKNOWN'].includes(order.status));
    if (unresolved) {
      if (unresolved.contract_id && ['OPEN','UNKNOWN'].includes(unresolved.status)) {
        activeContractRef.current = {
          orderId: String(unresolved.order_id), id: String(unresolved.contract_id),
          digit: Number(unresolved.digit), stake: Number(unresolved.stake),
          openedAt: String(unresolved.created_at || new Date().toISOString()),
        };
        setStageSafe('contract');
        setStatus('Server restored an unresolved contract · reconciling its broker settlement.');
      } else {
        activeContractRef.current = null;
        markNeedsReconciliation('The server has a pending or unknown BUY without a confirmed contract ID. Verify Deriv transaction history before any new purchase.');
        stopNewTrades('Unresolved server order · Flash Bot will not retry or submit another trade.');
        setStageSafe('idle');
      }
    } else {
      activeContractRef.current = null;
      if (session.status === 'COMPLETE' || settledCountRef.current >= FLASH_BOT_MAX_TRADES) setStageSafe('complete');
      else setStageSafe('idle');
      setStatus(session.status === 'COMPLETE' ? 'Five broker settlements restored · session complete.' : 'Previous server session restored · press Resume Session when ready.');
    }
    persistSessionState(session.status === 'COMPLETE' || settledCountRef.current >= FLASH_BOT_MAX_TRADES);
  }, [apiPost, stopNewTrades]);

  const connect = useCallback(async () => {
    if (connecting || connected) return;
    setConnecting(true);
    setError('');
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to', '/flash-bot');
        await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv authorization expired. Reconnect your account.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      tokenRef.current = auth.access_token;
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      if (!accounts.length) throw new Error('Deriv returned no authorized trading accounts.');
      const storedId = (() => { try { return localStorage.getItem('active_loginid'); } catch { return null; } })();
      const selected = accounts.find(item => item.account_id === storedId) || accounts.find(item => item.account_type === 'demo') || accounts[0];
      const leaseKey = 'seven7-flash-bot:' + selected.account_id + ':tab-owner';
      const ownerId = (() => {
        try {
          const existing = sessionStorage.getItem('seven7-flash-bot-tab-id');
          if (existing) return existing;
          const created = createSessionId();
          sessionStorage.setItem('seven7-flash-bot-tab-id', created);
          return created;
        } catch { return createSessionId(); }
      })();
      try {
        const existingLease = JSON.parse(localStorage.getItem(leaseKey) || 'null');
        if (existingLease?.id && existingLease.id !== ownerId && Date.now() - Number(existingLease.at || 0) < 30000) {
          setMultiTabLocked(true);
          throw new Error('Flash Bot is already connected in another browser tab for this Deriv account. Close that tab or wait for its safety lease to expire.');
        }
        localStorage.setItem(leaseKey, JSON.stringify({ id: ownerId, at: Date.now() }));
        tabLeaseKeyRef.current = leaseKey;
        tabOwnerIdRef.current = ownerId;
        setMultiTabLocked(false);
      } catch (leaseError) {
        if (leaseError instanceof Error && leaseError.message.startsWith('Flash Bot is already connected')) throw leaseError;
        throw new Error('Flash Bot could not establish its cross-tab safety lock. Enable browser storage before connecting.');
      }
      accountRef.current = selected;
      setAccount(selected);
      sessionStorageKeyRef.current = 'seven7-flash-bot-session:' + selected.account_id;
      try {
        setNeedsReconciliation(localStorage.getItem('seven7-flash-bot:' + selected.account_id + ':uncertain') === '1' || localStorage.getItem('seven7-flash-bot:' + selected.account_id + ':pending-buy') === '1');
        const savedRaw = localStorage.getItem(sessionStorageKeyRef.current);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw) as PersistedFlashSession;
          if (saved && !saved.dismissed && typeof saved.sessionId === 'string' && Number.isFinite(saved.stake) && Array.isArray(saved.trades) && Number.isInteger(saved.settledCount)) {
            sessionIdRef.current = saved.sessionId;
            const savedSessionSecret = localStorage.getItem('seven7-flash-bot-auth:' + selected.account_id + ':' + saved.sessionId);
            if (savedSessionSecret) { sessionSecretRef.current = savedSessionSecret; sessionSecretSessionIdRef.current = saved.sessionId; }
            stakeRef.current = saved.stake;
            settledCountRef.current = Math.min(FLASH_BOT_MAX_TRADES, saved.settledCount);
            sessionNetRef.current = Number(saved.net) || 0;
            tradesRef.current = saved.trades;
            settledIdsRef.current = new Set(saved.trades.map(trade => trade.contractId));
            activeContractRef.current = saved.activeContract || null;
            marketRef.current = saved.market || marketRef.current;
            setMarket(marketRef.current);
            setStakeInput(saved.stake.toFixed(2));
            setTrades(saved.trades);
            setSessionProfit(sessionNetRef.current);
            const lastTrade = saved.trades[saved.trades.length - 1];
            setProfit(lastTrade?.profit || 0);
            setResult(lastTrade ? (lastTrade.status === 'won' ? 'WIN' : 'LOSS') : null);
            if (saved.completed && !saved.dismissed) setStageSafe('complete');
            else if (saved.activeContract) setStageSafe('contract');
            setStatus(saved.activeContract ? 'Restored session · reconciling the previously confirmed contract.' : 'Previous session restored · reconnect and resume only after account checks.');
          }
        }
      } catch { setNeedsReconciliation(true); }
      if (sessionIdRef.current) {
        try { await restoreServerSession(); }
        catch (cause) { markNeedsReconciliation('Previous server session could not be restored. Verify Deriv transaction history before restarting.'); setError(cause instanceof Error ? cause.message : 'Could not restore the server session.'); }
      }
      await checkFlashBotReadiness();
      const ws = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=' + encodeURIComponent(APP_ID));
      socketRef.current = ws;

      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        setConnected(true);
        setConnecting(false);
        setStatus('Connected to Deriv live market feed · account checks completed by the private engine.');
        requestMarketFeed(marketRef.current);
        if (activeContractRef.current) {
          void pollContract(activeContractRef.current);
        }
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        let message: any;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        const reqId = Number(message.req_id);
        const meta = requestMetaRef.current.get(reqId);
        if (message.error) {
          requestMetaRef.current.delete(reqId);
          setError(message.error.message || 'Deriv market-data request failed.');
          if (meta?.type === 'contracts') setDigitMatchAvailable(false);
          if (meta?.type === 'active-symbols') setMarketAvailable(false);
          return;
        }

        if (message.msg_type === 'active_symbols' && meta?.type === 'active-symbols') {
          requestMetaRef.current.delete(reqId);
          if (meta.symbol !== marketRef.current) return;
          const symbols = Array.isArray(message.active_symbols) ? message.active_symbols : [];
          const selectedMarket = symbols.find((item: any) => item.symbol === meta.symbol);
          setMarketAvailable(!!selectedMarket && (selectedMarket.exchange_is_open === true || selectedMarket.exchange_is_open === 1) && selectedMarket.is_trading_suspended !== true && selectedMarket.is_trading_suspended !== 1);
        }
        if (message.msg_type === 'contracts_for' && meta?.type === 'contracts') {
          requestMetaRef.current.delete(reqId);
          if (meta.symbol !== marketRef.current) return;
          const available = Array.isArray(message.contracts_for?.available) ? message.contracts_for.available : [];
          setDigitMatchAvailable(available.some((item: any) => item.contract_type === 'DIGITMATCH'));
        }
        if (message.msg_type === 'history' && meta?.type === 'history') {
          requestMetaRef.current.delete(reqId);
          if (meta.symbol !== marketRef.current) return;
          const prices: (number | string)[] = message.history?.prices || [];
          const times: number[] = message.history?.times || [];
          const precision = Number(message.pip_size);
          if (Number.isInteger(precision) && precision >= 0 && prices.length === times.length) {
            const restored = prices.map((quote, index) => {
              const digit = extractLastDigit(quote, precision);
              return digit === null ? null : { digit, epoch: Number(times[index]), quote: Number(quote) };
            }).filter((sample): sample is FlashDigitSample => !!sample && Number.isFinite(sample.epoch) && Number.isFinite(sample.quote));
            samplesRef.current = restored.slice(-1000);
            const latest = samplesRef.current[samplesRef.current.length - 1];
            if (latest) { latestTickRef.current = latest; setLatestDigit(latest.digit); }
            setStatus('Loaded ' + samplesRef.current.length + ' genuine historical ticks · waiting for a fresh live tick.');
          } else {
            setError('Deriv history did not include usable price precision. No trade will be placed.');
          }
        }
        if (message.msg_type === 'tick' && message.tick) {
          const tick = message.tick;
          if (String(tick.symbol || '') !== marketRef.current) return;
          const precision = Number(tick.pip_size);
          const digit = extractLastDigit(tick.quote, precision);
          const epoch = Number(tick.epoch);
          const quote = Number(tick.quote);
          if (digit === null || !Number.isFinite(epoch) || !Number.isFinite(quote)) return;
          const sample = { digit, epoch, quote };
          const previous = latestTickRef.current;
          if (previous && epoch <= previous.epoch) return;
          latestTickRef.current = sample;
          samplesRef.current = [...samplesRef.current, sample].slice(-1000);
          setLatestDigit(digit);
          if (!runningRef.current || activeContractRef.current || stageRef.current === 'proposal' || stageRef.current === 'buying') return;
          if (Date.now() - scanStartedAtRef.current > 30000) {
            stopNewTrades('No eligible Digit Match signal was found within 30 seconds · session paused safely. Start a new session when ready.');
            return;
          }
          const signal = analyzeDigitMatch(samplesRef.current);
          if (!signal || signal.latestEpoch !== epoch || pendingSignalEpochRef.current === epoch) {
            setPrediction(null);
            setStageSafe('searching');
            setStatus(signal ? 'Searching for a fresh eligible signal…' : 'Searching… collecting enough genuine tick history.');
            return;
          }
          pendingSignalEpochRef.current = epoch;
          setPrediction(signal.digit);
          setStageSafe('proposal');
          setStatus('Candidate ' + signal.digit + ' found · sending it to the private execution engine.');
          void executeFlashTrade(signal);
        }

      };
      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        stopNewTrades('Deriv connection error · all new purchases are stopped.');
        setError('Connection interrupted. Any confirmed contract remains monitored if the socket is still available.');
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        setConnected(false);
        setConnecting(false);
        stopNewTrades('Deriv disconnected · new purchases stopped.');
      };
    } catch (cause) {
      releaseTabLease();
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv.');
    }
  }, [checkFlashBotReadiness, connected, connecting, executeFlashTrade, pollContract, requestMarketFeed, restoreServerSession, send, stopNewTrades]);

  const startSession = async () => {
    setError('');
    if (!connected || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      setError('Connect your Deriv account first.');
      return;
    }
    if (multiTabLocked) { setError('Flash Bot is locked by another browser tab for this Deriv account.'); return; }
    if (needsReconciliation) { setError('Safety lock active. Verify Deriv transaction history and clear the lock before starting.'); return; }
    if (activeContractRef.current) { setError('A previously confirmed contract is still being reconciled. Wait for its verified settlement.'); return; }
    if (!portfolioReady || portfolioOpenRef.current) { setError('Wait until Deriv confirms the account has no open contracts.'); return; }
    if (!marketAvailable) { setError('The selected market is not confirmed active by Deriv.'); return; }
    if (!digitMatchAvailable) { setError('Digit Match is not confirmed as available for the selected market.'); return; }
    if (settledCountRef.current >= FLASH_BOT_MAX_TRADES) { setError('This session already completed five trades. Choose Trade again to start a fresh session.'); return; }
    const stake = Number(stakeInput);
    const validation = canStartFlashSession(stake, balanceRef.current, currencyRef.current);
    if (!validation.valid) { setError(validation.reason); return; }
    stakeRef.current = stake;
    sessionNetRef.current = 0;
    settledCountRef.current = 0;
    settledIdsRef.current = new Set();
    tradesRef.current = [];
    setTrades([]);
    setSessionProfit(0);
    setProfit(0);
    setResult(null);
    setPrediction(null);
    sessionIdRef.current = createSessionId();
    setConnecting(true);
    try {
      const started = await apiPost('/api/flash-bot/session/start', {
        session_id: sessionIdRef.current, symbol: marketRef.current, stake,
      });
      if (!started.session || started.session.status !== 'RUNNING') throw new Error('The server did not confirm a running five-trade session.');
      const serverBalance = Number(started.balance);
      if (Number.isFinite(serverBalance)) { balanceRef.current = serverBalance; setBalance(serverBalance); }
      if (typeof started.currency === 'string') { currencyRef.current = started.currency; setCurrency(started.currency); }
      persistSessionState(false);
      scanStartedAtRef.current = Date.now();
      pendingSignalEpochRef.current = null;
      setRunning(true);
      runningRef.current = true;
      setStageSafe('searching');
      setStatus('Private execution engine confirmed the session · searching live ticks for an eligible Digit Match signal.');
    } catch (cause) {
      sessionIdRef.current = '';
      setRunning(false);
      runningRef.current = false;
      setStageSafe('idle');
      setError(cause instanceof Error ? cause.message : 'Flash Bot session could not be started.');
    } finally { setConnecting(false); }
  };

  const stopSession = () => {
    persistSessionState(false);
    pendingSignalEpochRef.current = null;
    stopNewTrades('Session stopped · no new trades will be placed. Any confirmed contract will still be monitored until settlement.');
    if (sessionIdRef.current && accountRef.current) {
      void apiPost('/api/flash-bot/session/stop', { session_id: sessionIdRef.current, symbol: marketRef.current, stake: stakeRef.current })
        .catch(cause => setError(cause instanceof Error ? cause.message : 'Server stop request could not be confirmed.'));
    }
    if (!activeContractRef.current) setStageSafe('idle');
  };

  const checkDerivPortfolio = () => {
    if (!connected) { setError('Reconnect Deriv before checking account readiness.'); return; }
    setPortfolioReady(false);
    void checkFlashBotReadiness().catch(cause => setError(cause instanceof Error ? cause.message : 'Could not refresh Deriv account readiness.'));
  };

  const clearReconciliationLock = async () => {
    if (!accountRef.current || !connected) return;
    try {
      if (sessionIdRef.current) {
        const server = await apiPost('/api/flash-bot/session/status', {
          session_id: sessionIdRef.current, symbol: marketRef.current, stake: stakeRef.current,
        });
        const unresolved = (server.session?.orders || []).some((order: any) => ['PENDING','OPEN','UNKNOWN'].includes(order.status));
        if (unresolved) {
          markNeedsReconciliation('The server ledger still contains a pending or unresolved order. Do not clear the lock or retry.');
          setError('The server still has an unresolved order. Reconcile that contract before continuing.');
          return;
        }
      }
      const ready = await checkFlashBotReadiness();
      if (!ready) { setError('Deriv still reports an open contract. The safety lock remains active.'); return; }
      const confirmed = window.confirm('Have you checked your Deriv transaction history and confirmed there is no unconfirmed purchase or unsettled contract?');
      if (!confirmed) return;
      localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':uncertain');
      localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy');
      setNeedsReconciliation(false);
      setError('');
      setStatus('Server ledger and Deriv portfolio reconciled · safety lock cleared.');
    } catch (cause) {
      markNeedsReconciliation('Reconciliation could not be confirmed by the server. The safety lock remains active.');
      setError(cause instanceof Error ? cause.message : 'Could not reconcile the Flash Bot order ledger.');
    }
  };


  const resumeSession = async () => {
    if (!connected || !portfolioReady || !marketAvailable || !digitMatchAvailable || activeContractRef.current || needsReconciliation || multiTabLocked) {
      setError('Reconnect and verify the account, market and any open contract before resuming.');
      return;
    }
    if (settledCountRef.current >= FLASH_BOT_MAX_TRADES || sessionNetRef.current <= -stakeRef.current * FLASH_BOT_MAX_TRADES || !sessionIdRef.current) {
      setError('This session has reached its trade or loss limit. Start a new session instead.');
      return;
    }
    setConnecting(true);
    try {
      const resumed = await apiPost('/api/flash-bot/session/start', {
        session_id: sessionIdRef.current, symbol: marketRef.current, stake: stakeRef.current,
      });
      if (!resumed.session || resumed.session.status !== 'RUNNING') throw new Error('The server did not resume this Flash Bot session.');
      settledCountRef.current = Number(resumed.session.settled_count);
      sessionNetRef.current = Number(resumed.session.total_profit);
      setSessionProfit(sessionNetRef.current);
      persistSessionState(false);
      scanStartedAtRef.current = Date.now();
      runningRef.current = true;
      setRunning(true);
      setPrediction(null);
      setError('');
      setStageSafe('searching');
      setStatus('Server session resumed · waiting for a fresh eligible Digit Match signal.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Flash Bot session could not be resumed.');
    } finally { setConnecting(false); }
  };

  const tradeAgain = () => {
    persistSessionState(true, true);
    if (!connected || !portfolioReady || !marketAvailable || !digitMatchAvailable || needsReconciliation || multiTabLocked) {
      setError('Reconnect and verify the account and market before starting another session.');
      return;
    }
    settledCountRef.current = 0;
    sessionNetRef.current = 0;
    sessionIdRef.current = '';
    settledIdsRef.current = new Set();
    tradesRef.current = [];
    setTrades([]);
    setSessionProfit(0);
    setProfit(0);
    setResult(null);
    setPrediction(null);
    setError('');
    setStatus('New session ready · no trade has been placed yet.');
    setStageSafe('idle');
  };

  const changeMarket = (next: string) => {
    if (runningRef.current || activeContractRef.current) return;
    setMarket(next);
    if (connected) requestMarketFeed(next);
  };

  useEffect(() => {
    if (!connected || !tabLeaseKeyRef.current || !tabOwnerIdRef.current) return;
    const key = tabLeaseKeyRef.current;
    const ownerId = tabOwnerIdRef.current;
    const heartbeat = () => {
      try {
        const current = JSON.parse(localStorage.getItem(key) || 'null');
        if (current?.id && current.id !== ownerId) {
          setMultiTabLocked(true);
          stopNewTrades('Another tab took control of this Deriv account · Flash Bot stopped new purchases.');
          try { socketRef.current?.close(); } catch { /* Socket may already be closed. */ }
          return;
        }
        localStorage.setItem(key, JSON.stringify({ id: ownerId, at: Date.now() }));
      } catch {
        setMultiTabLocked(true);
        stopNewTrades('Cross-tab safety lock is unavailable · Flash Bot stopped new purchases.');
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue);
        if (next?.id && next.id !== ownerId) {
          setMultiTabLocked(true);
          stopNewTrades('Another tab took control of this Deriv account · Flash Bot stopped new purchases.');
          try { socketRef.current?.close(); } catch { /* Socket may already be closed. */ }
        }
      } catch { /* Ignore malformed lease updates. */ }
    };
    const timer = window.setInterval(heartbeat, 10000);
    window.addEventListener('storage', onStorage);
    return () => { window.clearInterval(timer); window.removeEventListener('storage', onStorage); };
  }, [connected, stopNewTrades]);

  useEffect(() => {
    return () => {
      releaseTabLease();
      if (contractPollRef.current !== null) window.clearTimeout(contractPollRef.current);
      runningRef.current = false;
      const ws = socketRef.current;
      socketRef.current = null;
      if (ws) { try { ws.close(); } catch { /* Socket may already be closed. */ } }
    };
  }, []);

  const progress = Math.min(100, trades.length / FLASH_BOT_MAX_TRADES * 100);
  const sessionComplete = stage === 'complete';

  return <main className="flash-bot-page">
    <header className="flash-bot-header">
      <Link to="/" className="flash-bot-back">‹ SEVEN 7</Link>
      <div className="flash-bot-brand"><strong>Flash Bot</strong><span>DERIV · DIGIT MATCH</span></div>
      <span className={'flash-bot-connection ' + (connected ? 'is-live' : '')}>{connected ? '● CONNECTED' : connecting ? 'CONNECTING' : 'OFFLINE'}</span>
    </header>

    {!sessionComplete && stage === 'idle' && trades.length === 0 && <section className="flash-bot-start-card">
      <div className="flash-bot-mark">ϟ</div>
      <p className="flash-bot-kicker">FIVE-TRADE AUTOMATED SESSION</p>
      <h1>Start trading with Flash Bot</h1>
      <p className="flash-bot-muted">Connect Deriv, choose your market and enter a fixed stake. Flash Bot will only buy a fresh, validated Digit Match quote.</p>
      <button className="flash-bot-connect" onClick={() => void connect()} disabled={connecting || connected}>{connected ? 'DERIV ACCOUNT CONNECTED' : connecting ? 'CONNECTING…' : 'CONNECT DERIV ACCOUNT'}</button>
      {account && <p className="flash-bot-account">{account.account_id} · {account.account_type.toUpperCase()} · {balance === null ? 'Balance syncing…' : balance.toFixed(2) + ' ' + currency}</p>}
      {connected && !portfolioReady && <button className="flash-bot-secondary" onClick={checkDerivPortfolio}>CHECK DERIV OPEN CONTRACTS</button>}
      {needsReconciliation && portfolioReady && <button className="flash-bot-secondary" onClick={clearReconciliationLock}>I CHECKED DERIV HISTORY — CLEAR SAFETY LOCK</button>}
      <p className="flash-bot-live-line"><i className={connected ? 'is-live' : ''}/><span>{status}</span></p>
      <label className="flash-bot-label" htmlFor="flash-stake">Stake Amount ({currency})</label>
      <div className="flash-bot-stake-field"><span>{currency}</span><input id="flash-stake" type="number" inputMode="decimal" min={FLASH_BOT_MINIMUM_STAKE} max={FLASH_BOT_MAXIMUM_STAKE} step="0.01" value={stakeInput} onChange={event => setStakeInput(event.target.value)} disabled={running || !!activeContractRef.current}/></div>
      <label className="flash-bot-label" htmlFor="flash-market">Market</label>
      <select id="flash-market" value={market} onChange={event => changeMarket(event.target.value)} disabled={running || !!activeContractRef.current}>
        {DEFAULT_MARKET_REGISTRY.map(item => <option key={item.symbol} value={item.symbol}>{item.label} ({item.symbol})</option>)}
      </select>
      <div className="flash-bot-readiness"><span>Account portfolio</span><b>{portfolioReady ? 'READY' : 'WAITING'}</b><span>Market status</span><b>{marketAvailable ? 'ACTIVE' : 'CHECKING'}</b><span>Digit Match</span><b>{digitMatchAvailable ? 'AVAILABLE' : 'CHECKING'}</b></div>
      <button className="flash-bot-primary" onClick={startSession} disabled={!connected || connecting || !portfolioReady || !marketAvailable || !digitMatchAvailable || needsReconciliation || multiTabLocked}>START FIVE-TRADE SESSION</button>
      <p className="flash-bot-small">Minimum stake 0.35 · Fixed stake · One open contract · No martingale</p>
    </section>}

    {(running || trades.length > 0 || stage === 'contract') && !sessionComplete && <section className="flash-bot-dashboard">
      <div className="flash-bot-session-top"><div><p className="flash-bot-kicker">ACTIVE SESSION</p><h1>Flash Bot</h1></div><span className="flash-bot-stake-badge">Stake: {stakeRef.current.toFixed(2)} {currency}</span></div>
      <div className="flash-bot-rows">
        <div><span>Market</span><strong>{DEFAULT_MARKET_REGISTRY.find(item => item.symbol === market)?.label || market}</strong></div>
        <div><span>Trade Type</span><strong>Digit Match</strong></div>
        <div><span>Prediction</span><strong className="flash-bot-prediction">{prediction === null ? (running ? 'Searching…' : '—') : prediction}</strong></div>
        <div><span>Result</span><strong className={result === 'WIN' ? 'is-win' : result === 'LOSS' ? 'is-loss' : ''}>{result || '--'}</strong></div>
        <div><span>Profit</span><strong className={profit > 0 ? 'is-win' : profit < 0 ? 'is-loss' : ''}>{money(profit, currency)}</strong></div>
      </div>
      <div className="flash-bot-total"><span>Total Profit</span><strong className={sessionProfit > 0 ? 'is-win' : sessionProfit < 0 ? 'is-loss' : ''}>{money(sessionProfit, currency)}</strong></div>
      <div className="flash-bot-progress"><div className="flash-bot-progress-label"><span>Signal progress</span><strong>{trades.length}/{FLASH_BOT_MAX_TRADES}</strong></div><div className="flash-bot-progress-track"><span style={{ width: progress + '%' }}/></div></div>
      <div className="flash-bot-live-line"><i className={running ? 'is-live' : ''}/><span>{status}</span></div>
      {error && <p className="flash-bot-error" role="alert">{error}</p>}
      {!connected && <button className="flash-bot-connect" onClick={() => void connect()} disabled={connecting}>{connecting ? 'CONNECTING…' : 'RECONNECT DERIV'}</button>}
      {connected && !portfolioReady && <button className="flash-bot-secondary" onClick={checkDerivPortfolio}>CHECK DERIV OPEN CONTRACTS</button>}
      {needsReconciliation && portfolioReady && <button className="flash-bot-secondary" onClick={clearReconciliationLock}>I CHECKED DERIV HISTORY — CLEAR SAFETY LOCK</button>}
      <button className="flash-bot-stop" onClick={stopSession} disabled={!running && !activeContractRef.current}>STOP SESSION</button>
      {!running && !activeContractRef.current && trades.length > 0 && trades.length < FLASH_BOT_MAX_TRADES && <button className="flash-bot-primary" onClick={resumeSession}>RESUME SESSION</button>}
      <div className="flash-bot-history"><h2>Session trades</h2>{trades.map((trade, index) => <div key={trade.contractId}><span>Trade {index + 1} · Digit {trade.digit}</span><b className={trade.profit >= 0 ? 'is-win' : 'is-loss'}>{money(trade.profit, currency)}</b></div>)}</div>
    </section>}

    {sessionComplete && <section className="flash-bot-complete">
      <div className="flash-bot-check">✓</div><p className="flash-bot-kicker">SESSION RESULTS</p><h1>Trading Session Complete</h1>
      <div className="flash-bot-result-grid"><div><span>Total Trades</span><strong>{trades.length}</strong></div><div><span>Success Rate</span><strong>{trades.length ? Math.round(trades.filter(trade => trade.status === 'won').length / trades.length * 100) : 0}%</strong></div><div><span>Total Profit</span><strong className={sessionProfit >= 0 ? 'is-win' : 'is-loss'}>{money(sessionProfit, currency)}</strong></div></div>
      <p className="flash-bot-muted">Five contracts have settled. The session is closed and no sixth trade can be placed.</p>
      <div className="flash-bot-complete-actions"><button className="flash-bot-primary" onClick={tradeAgain}>TRADE AGAIN</button><button className="flash-bot-secondary" onClick={() => { persistSessionState(true, true); tradesRef.current = []; settledCountRef.current = 0; sessionNetRef.current = 0; settledIdsRef.current = new Set(); sessionIdRef.current = ''; setTrades([]); setSessionProfit(0); setProfit(0); setResult(null); setPrediction(null); setError(''); setStageSafe('idle'); setStatus('Ready for a new stake and session.'); }}>DONE</button></div>
    </section>}

    {error && stage === 'idle' && <p className="flash-bot-error flash-bot-error--outside" role="alert">{error}</p>}
    <footer className="flash-bot-footer">Flash Bot uses a documented historical-frequency filter, not a guaranteed prediction. Trading can result in loss.</footer>
  </main>;
}
