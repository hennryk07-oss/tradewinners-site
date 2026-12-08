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
type RequestMeta = { type: 'balance' | 'portfolio' | 'history' | 'contracts' | 'active-symbols' | 'ticks'; symbol?: string };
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
    const token = tokenRef.current;
    if (!linked || !token) throw new Error('Connect the authorized Deriv account first.');
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ ...payload, account_id: linked.account_id, account_type: linked.account_type }),
      signal: AbortSignal.timeout(45000),
    });
    const data: any = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.detail || data.error || 'Flash Bot server request failed.');
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    return data;
  }, []);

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
        const settledAt = new Date().toISOString();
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
  }, [apiPost, stopNewTrades]);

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
      const data = await apiPost('/api/flash-bot/execute', {
        session_id: sessionIdRef.current,
        trade_number: settledCountRef.current + 1,
        symbol: marketRef.current,
        stake: stakeRef.current,
        barrier: signal.digit,
        expected_spot_epoch: signal.latestEpoch,
        observations: signal.observations,
        hits: signal.hits,
        idempotency_key: createSessionId(),
        signal_id: sessionIdRef.current + '_' + signal.latestEpoch,
      });
      const order = data.order || {};
      const contractId = String(data.contract_id || order.contract_id || '');
      const orderId = String(order.order_id || '');
      if ((!data.order_submitted && !contractId) || !contractId || !orderId) {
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
      const openedAt = typeof order.created_at === 'string' ? order.created_at : new Date().toISOString();
      const active: ActiveFlashContract = { orderId, id: contractId, digit: signal.digit, stake: stakeRef.current, openedAt };
      activeContractRef.current = active;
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
      const wsUrl = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, selected.account_id);
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;
      accountRef.current = selected;
      setAccount(selected);
      sessionStorageKeyRef.current = 'seven7-flash-bot-session:' + selected.account_id;
      try {
        setNeedsReconciliation(localStorage.getItem('seven7-flash-bot:' + selected.account_id + ':uncertain') === '1');
        const savedRaw = localStorage.getItem(sessionStorageKeyRef.current);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw) as PersistedFlashSession;
          if (saved && !saved.dismissed && typeof saved.sessionId === 'string' && Number.isFinite(saved.stake) && Array.isArray(saved.trades) && Number.isInteger(saved.settledCount)) {
            sessionIdRef.current = saved.sessionId;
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
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        setConnected(true);
        setConnecting(false);
        setStatus('Connected to Deriv · verifying account, open contracts and Digit Match availability.');
        send({ balance: 1, subscribe: 1 }, { type: 'balance' });
        send({ portfolio: 1 }, { type: 'portfolio' });
        requestMarketFeed(marketRef.current);
        if (activeContractRef.current) {
          send({ proposal_open_contract: 1, contract_id: Number(activeContractRef.current.id), subscribe: 1 }, { type: 'open-contract' });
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
          if (meta?.type === 'proposal') {
            pendingSignalEpochRef.current = null;
            setStageSafe('searching');
            setStatus('Deriv rejected the proposal · waiting for a new eligible signal.');
            setError(message.error.message || 'Deriv proposal failed.');
          } else if (meta?.type === 'buy' || stageRef.current === 'buying') {
            stopNewTrades('BUY response is uncertain · no retry will be sent until Deriv contract history is reconciled.');
            markNeedsReconciliation(message.error.message || 'Deriv returned an ambiguous purchase response.');
          } else {
            setError(message.error.message || 'Deriv request failed.');
            if (meta?.type === 'contracts') setDigitMatchAvailable(false);
            if (meta?.type === 'active-symbols') setMarketAvailable(false);
            if (meta?.type === 'portfolio') setPortfolioReady(false);
            if (meta?.type === 'open-contract') markNeedsReconciliation('Deriv could not reconcile the previously confirmed contract. Check transaction history before restarting.');
          }
          return;
        }

        if (message.msg_type === 'balance' && message.balance) {
          const value = Number(message.balance.balance);
          if (Number.isFinite(value)) { balanceRef.current = value; setBalance(value); }
          if (message.balance.currency) { currencyRef.current = String(message.balance.currency); setCurrency(currencyRef.current); }
        }
        if (message.msg_type === 'portfolio' && meta?.type === 'portfolio') {
          requestMetaRef.current.delete(reqId);
          const openContracts = Array.isArray(message.portfolio?.contracts) ? message.portfolio.contracts : [];
          portfolioOpenRef.current = openContracts.length > 0;
          setPortfolioReady(openContracts.length === 0);
          if (openContracts.length) {
            stopNewTrades('Deriv reports an existing open contract · settle or reconcile it before starting Flash Bot.');
            setError('An existing contract was found. Flash Bot will not place another order.');
          } else {
            setStatus((() => { try { return localStorage.getItem('seven7-flash-bot:' + selected.account_id + ':uncertain') === '1'; } catch { return true; } })() ? 'No open contracts found · verify recent transaction history before clearing the safety lock.' : 'Account is clear · choose your stake and start a five-trade session.');
          }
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
          signalRef.current = signal;
          pendingSignalEpochRef.current = epoch;
          setPrediction(signal.digit);
          setStageSafe('proposal');
          setStatus('Candidate ' + signal.digit + ' found · validating a live one-tick Digit Match quote.');
          const req = send({
            proposal: 1, amount: stakeRef.current, basis: 'stake', contract_type: 'DIGITMATCH',
            currency: currencyRef.current, duration: 1, duration_unit: 't', symbol: marketRef.current, barrier: signal.digit,
          }, { type: 'proposal', signal });
          if (req !== null) {
            if (proposalTimeoutRef.current !== null) window.clearTimeout(proposalTimeoutRef.current);
            proposalTimeoutRef.current = window.setTimeout(() => {
              proposalTimeoutRef.current = null;
              if (stageRef.current === 'proposal' && pendingSignalEpochRef.current === signal.latestEpoch) {
                pendingSignalEpochRef.current = null;
                setPrediction(null);
                setStageSafe('searching');
                setStatus('Deriv quote timed out · no purchase was sent; waiting for another fresh tick.');
              }
            }, 2500);
          }
          if (req === null) {
            pendingSignalEpochRef.current = null;
            setStageSafe('searching');
            setStatus('Deriv connection is unavailable · no purchase was sent.');
          }
        }
        if (message.msg_type === 'proposal' && meta?.type === 'proposal') {
          requestMetaRef.current.delete(reqId);
          if (proposalTimeoutRef.current !== null) { window.clearTimeout(proposalTimeoutRef.current); proposalTimeoutRef.current = null; }
          const quote = message.proposal;
          const signal = meta.signal;
          const latest = latestTickRef.current;
          if (!quote || !signal || !latest) {
            pendingSignalEpochRef.current = null;
            setStageSafe('searching');
            return;
          }
          const eligibility = isDigitMatchQuoteEligible({
            signal, quoteId: String(quote.id || ''), contractType: String(quote.contract_type || ''),
            barrier: quote.barrier, askPrice: Number(quote.ask_price), payout: Number(quote.payout),
            spotEpoch: Number(quote.spot_time), latestTickEpoch: latest.epoch,
            nowEpoch: Math.floor(Date.now() / 1000), stake: stakeRef.current,
          });
          if (!eligibility.eligible) {
            pendingSignalEpochRef.current = null;
            setPrediction(null);
            setStageSafe('searching');
            setStatus(eligibility.reason);
            return;
          }
          if (pendingSignalEpochRef.current !== signal.latestEpoch || !runningRef.current || settledCountRef.current >= FLASH_BOT_MAX_TRADES || activeContractRef.current) {
            pendingSignalEpochRef.current = null;
            setPrediction(null);
            setStageSafe('searching');
            setStatus('Signal expired or session stopped before purchase · no buy was sent.');
            return;
          }
          if (balanceRef.current === null || balanceRef.current < Number(quote.ask_price)) {
            pendingSignalEpochRef.current = null;
            setPrediction(null);
            setStageSafe('idle');
            stopNewTrades('Account balance is insufficient for the live quote · session paused.');
            setError('No purchase was sent because the current Deriv balance does not cover the fixed stake.');
            return;
          }
          setStageSafe('buying');
          setStatus('Quote validated · submitting one Digit Match purchase.');
          try { if (accountRef.current) localStorage.setItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy', '1'); } catch { markNeedsReconciliation('Browser storage is unavailable to protect this purchase from duplicate retries.'); return; }
          const buyReq = send({ buy: quote.id, price: Number(quote.ask_price) }, { type: 'buy', signal });
          if (buyReq !== null) {
            if (buyTimeoutRef.current !== null) window.clearTimeout(buyTimeoutRef.current);
            buyTimeoutRef.current = window.setTimeout(() => {
              buyTimeoutRef.current = null;
              if (stageRef.current === 'buying' && !activeContractRef.current) {
                stopNewTrades('BUY acknowledgement timed out · purchase status is uncertain. No retry will be sent.');
                setStageSafe('idle');
                setPortfolioReady(false);
                markNeedsReconciliation('Check Deriv transaction history and open contracts before clearing the safety lock.');
              }
            }, 5000);
          }
          if (buyReq === null) {
            try { if (accountRef.current) localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); } catch { /* Safety lock remains conservative. */ }
            stopNewTrades('Deriv connection closed before purchase confirmation · reconcile before retrying.');
            setError('Purchase confirmation was not received.');
          }
        }
        if (message.msg_type === 'buy' && meta?.type === 'buy') {
          requestMetaRef.current.delete(reqId);
          if (buyTimeoutRef.current !== null) { window.clearTimeout(buyTimeoutRef.current); buyTimeoutRef.current = null; }
          try { if (accountRef.current) localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); } catch { /* The in-memory contract lock remains active. */ }
          const contractId = String(message.buy?.contract_id || '');
          const signal = meta.signal;
          if (!contractId || !signal) {
            stopNewTrades('Deriv purchase response was incomplete · do not retry until contract history is reconciled.');
            markNeedsReconciliation('No confirmed contract ID was returned. Check Deriv transaction history and open contracts.');
            return;
          }
          const purchaseEpoch = Number(message.buy?.purchase_time);
          const openedAt = Number.isFinite(purchaseEpoch) && purchaseEpoch > 0 ? new Date(purchaseEpoch * 1000).toISOString() : new Date().toISOString();
          activeContractRef.current = { id: contractId, digit: signal.digit, stake: stakeRef.current, openedAt };
          persistSessionState(false);
          setStageSafe('contract');
          setStatus('Purchase confirmed · monitoring Deriv contract ' + contractId + '.');
          send({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1 }, { type: 'open-contract' });
        }
        if (message.msg_type === 'proposal_open_contract' && message.proposal_open_contract) {
          const contract = message.proposal_open_contract;
          const active = activeContractRef.current;
          if (!active || String(contract.contract_id) !== active.id) return;
          if (contract.is_sold !== 1 && contract.is_sold !== true) return;
          if (settledIdsRef.current.has(active.id)) return;
          settledIdsRef.current.add(active.id);
          const rawProfit = Number(contract.profit);
          if (!Number.isFinite(rawProfit)) {
            stopNewTrades('Deriv marked the contract sold but did not provide a valid profit value. Session is paused for reconciliation.');
            markNeedsReconciliation('Settlement profit was missing; no result was fabricated.');
            return;
          }
          const statusValue = String(contract.status || '').toLowerCase();
          const settledStatus: SettledTrade['status'] = statusValue === 'won' ? 'won' : statusValue === 'lost' ? 'lost' : 'sold';
          const settlementEpoch = Number(contract.sell_time || contract.date_expiry || contract.date_settlement);
          const settledAt = Number.isFinite(settlementEpoch) && settlementEpoch > 0 ? new Date(settlementEpoch * 1000).toISOString() : new Date().toISOString();
          const trade: SettledTrade = {
            contractId: active.id, digit: active.digit, stake: active.stake, profit: rawProfit,
            status: settledStatus, openedAt: active.openedAt, settledAt,
          };
          activeContractRef.current = null;
          try { if (accountRef.current) { localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':uncertain'); } } catch { /* Settlement is still recorded from Deriv. */ }
          setNeedsReconciliation(false);
          send({ portfolio: 1 }, { type: 'portfolio' });
          sessionNetRef.current += rawProfit;
          settledCountRef.current += 1;
          setSessionProfit(sessionNetRef.current);
          setProfit(rawProfit);
          setResult(settledStatus === 'won' ? 'WIN' : 'LOSS');
          tradesRef.current = [...tradesRef.current, trade];
          setTrades(tradesRef.current);
          persistSettlement(trade);
          setPrediction(null);
          pendingSignalEpochRef.current = null;
          if (settledCountRef.current >= FLASH_BOT_MAX_TRADES) {
            persistSessionState(true);
            stopNewTrades('Five contracts settled · Flash Bot session complete. No sixth trade will be placed.');
            setStageSafe('complete');
            if (accountRef.current && tokenRef.current) void fetch('/api/trading/events', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + tokenRef.current }, body: JSON.stringify({ account_id: accountRef.current.account_id, event_id: 'flash-bot-' + sessionIdRef.current + '-completed', event_type: 'session_stopped', details: { strategy_id: 'flash-bot-digit-match', session_id: sessionIdRef.current, completed_trades: settledCountRef.current, total_profit: sessionNetRef.current, reason: 'five_settled_trades' } }) }).catch(() => undefined);
          } else if (sessionNetRef.current <= -stakeRef.current * FLASH_BOT_MAX_TRADES) {
            persistSessionState(false);
            stopNewTrades('Maximum session loss reached · no further trades will be opened.');
            setStageSafe('idle');
          } else if (runningRef.current) {
            persistSessionState(false);
            setStageSafe('searching');
            setStatus('Trade ' + settledCountRef.current + ' of 5 settled · searching for the next fresh eligible signal.');
          } else {
            persistSessionState(false);
            setStageSafe('idle');
            setStatus('Trade settled · session is stopped. Press Start to resume only if fewer than five trades are complete.');
          }
        }
      };
      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        if (stageRef.current === 'buying' || activeContractRef.current) markNeedsReconciliation('Connection failed while a purchase or contract may be active. Reconcile Deriv history before restarting.');
        stopNewTrades('Deriv connection error · all new purchases are stopped.');
        setError('Connection interrupted. Any confirmed contract remains monitored if the socket is still available.');
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        if (stageRef.current === 'buying' || activeContractRef.current) markNeedsReconciliation('Deriv disconnected while a purchase or contract may be active. Reconcile history before restarting.');
        setConnected(false);
        setConnecting(false);
        stopNewTrades('Deriv disconnected · new purchases stopped.');
      };
    } catch (cause) {
      releaseTabLease();
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv.');
    }
  }, [connected, connecting, persistSettlement, requestMarketFeed, send, stopNewTrades]);

  const startSession = () => {
    setError('');
    if (!connected || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      setError('Connect your Deriv account first.');
      return;
    }
    if (multiTabLocked) {
      setError('Flash Bot is locked by another browser tab for this Deriv account.');
      return;
    }
    if (needsReconciliation) {
      setError('Safety lock active. Verify Deriv transaction history and clear the lock before starting.');
      return;
    }
    if (activeContractRef.current) {
      setError('A previously confirmed contract is still being reconciled. Wait for its verified settlement.');
      return;
    }
    if (!portfolioReady || portfolioOpenRef.current) {
      setError('Wait until Deriv confirms the account has no open contracts.');
      return;
    }
    if (!marketAvailable) {
      setError('The selected market is not confirmed active by Deriv.');
      return;
    }
    if (!digitMatchAvailable) {
      setError('Digit Match is not confirmed as available for the selected market.');
      return;
    }
    if (settledCountRef.current >= FLASH_BOT_MAX_TRADES) {
      setError('This session already completed five trades. Choose Trade again to start a fresh session.');
      return;
    }
    const stake = Number(stakeInput);
    const validation = canStartFlashSession(stake, balanceRef.current, currencyRef.current);
    if (!validation.valid) { setError(validation.reason); return; }
    stakeRef.current = stake;
    sessionNetRef.current = 0;
    settledCountRef.current = 0;
    settledIdsRef.current = new Set();
    sessionIdRef.current = createSessionId();
    if (accountRef.current && tokenRef.current) {
      void fetch('/api/trading/events', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + tokenRef.current }, body: JSON.stringify({ account_id: accountRef.current.account_id, event_id: 'flash-bot-' + sessionIdRef.current + '-started', event_type: 'session_started', details: { strategy_id: 'flash-bot-digit-match', session_id: sessionIdRef.current, market: marketRef.current, contract_type: 'DIGITMATCH', stake, trade_limit: FLASH_BOT_MAX_TRADES, algorithm: 'rolling-digit-frequency-v1' } }) }).catch(() => undefined);
    }
    scanStartedAtRef.current = Date.now();
    pendingSignalEpochRef.current = null;
    tradesRef.current = [];
    setTrades([]);
    persistSessionState(false);
    setSessionProfit(0);
    setProfit(0);
    setResult(null);
    setPrediction(null);
    setRunning(true);
    runningRef.current = true;
    setStageSafe('searching');
    setStatus('Flash Bot is searching live ticks for an eligible Digit Match candidate.');
  };

  const stopSession = () => {
    persistSessionState(false);
    if (proposalTimeoutRef.current !== null) { window.clearTimeout(proposalTimeoutRef.current); proposalTimeoutRef.current = null; }
    pendingSignalEpochRef.current = null;
    stopNewTrades('Session stopped · no new trades will be placed. Any confirmed contract will still be monitored until settlement.');
    if (!activeContractRef.current) setStageSafe('idle');
  };

  const checkDerivPortfolio = () => {
    if (!connected || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      setError('Reconnect Deriv before checking open contracts.');
      return;
    }
    setPortfolioReady(false);
    send({ portfolio: 1 }, { type: 'portfolio' });
    setStatus('Checking Deriv open contracts before allowing another purchase.');
  };

  const clearReconciliationLock = () => {
    if (!accountRef.current || !portfolioReady || portfolioOpenRef.current) return;
    const confirmed = window.confirm('Have you checked your Deriv transaction history and confirmed that there is no unconfirmed purchase or unsettled contract? Only clear this lock if you have verified it.');
    if (!confirmed) return;
    try { localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':uncertain'); localStorage.removeItem('seven7-flash-bot:' + accountRef.current.account_id + ':pending-buy'); } catch { setError('Could not clear the saved safety lock.'); return; }
    setNeedsReconciliation(false);
    setError('');
    setStatus('Safety lock cleared after your manual Deriv history check.');
  };

  const resumeSession = () => {
    if (!connected || !portfolioReady || !marketAvailable || !digitMatchAvailable || activeContractRef.current || needsReconciliation || multiTabLocked) {
      setError('Reconnect and verify the account, market and any open contract before resuming.');
      return;
    }
    if (settledCountRef.current >= FLASH_BOT_MAX_TRADES || sessionNetRef.current <= -stakeRef.current * FLASH_BOT_MAX_TRADES) {
      setError('This session has reached its trade or loss limit. Start a new session instead.');
      return;
    }
    scanStartedAtRef.current = Date.now();
    runningRef.current = true;
    setRunning(true);
    setPrediction(null);
    setError('');
    setStageSafe('searching');
    setStatus('Session resumed · waiting for a fresh eligible Digit Match signal.');
  };

  const tradeAgain = () => {
    persistSessionState(true, true);
    if (!connected || !portfolioReady || !marketAvailable || !digitMatchAvailable || needsReconciliation || multiTabLocked) {
      setError('Reconnect and verify the account and market before starting another session.');
      return;
    }
    settledCountRef.current = 0;
    sessionNetRef.current = 0;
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
      runningRef.current = false;
      const ws = socketRef.current;
      socketRef.current = null;
      if (proposalTimeoutRef.current !== null) window.clearTimeout(proposalTimeoutRef.current);
      if (buyTimeoutRef.current !== null) window.clearTimeout(buyTimeoutRef.current);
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
