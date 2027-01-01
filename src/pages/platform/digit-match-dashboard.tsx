import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken, SMART_TRADER_APP_ID } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { recordSettledDerivTrade } from '@/trading/client-trade-journal';
import {
  analyzeSniperTargets, buildDigitMatchProposalRequest, normalizeSniperTicks,
  recognizeLastDigit, supportsOneTickDigitMatch, type DigitProposal, type SniperTick,
} from '@/sniper-digit-match/engine';
import './sniper-digit-match.scss';
import './smart-trader.scss';

const APP_ID = SMART_TRADER_APP_ID;
const DIGIT_MATCH_MARKETS = ['R_10', 'R_25', 'R_50', 'R_75', 'R_100', '1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V'] as const;
const money = (value: number, currency: string) => (value > 0 ? '+' : '') + value.toFixed(2) + ' ' + currency;
type Candidate = { digit: number; conservativeExpectedNet: number | null; holdoutRate: number; reason: string };
type HistoryItem = { id: string; digit: number; pnl: number; status: string };

export default function DigitMatchDashboard() {
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [active, setActive] = useState(false);
  const [market, setMarket] = useState<string>('R_50');
  const [stake, setStake] = useState('0.35');
  const [takeProfit, setTakeProfit] = useState('8');
  const [stopLoss, setStopLoss] = useState('10');
  const [maxTrades, setMaxTrades] = useState('20');
  const [balance, setBalance] = useState<number | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [ticks, setTicks] = useState<SniperTick[]>([]);
  const [latestDigit, setLatestDigit] = useState<number | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [status, setStatus] = useState('Connect your Deriv Demo account to begin.');
  const [error, setError] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [net, setNet] = useState(0);
  const [wins, setWins] = useState(0);
  const [losses, setLosses] = useState(0);
  const [openContract, setOpenContract] = useState<string | null>(null);
  const [reconciliationRequired, setReconciliationRequired] = useState(false);
  const [digitMatchAvailable, setDigitMatchAvailable] = useState(false);
  const [portfolioReady, setPortfolioReady] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const authToken = useRef<string>('');
  const ticksRef = useRef<SniperTick[]>([]);
  const sequence = useRef(0);
  const proposalBatch = useRef<{ pending: number; byDigit: Partial<Record<number, DigitProposal>>; requestDigits: Map<number, number> } | null>(null);
  const scanning = useRef(false);
  const sessionStarted = useRef(false);
  const seenContracts = useRef(new Set<string>());
  const lastScanSequence = useRef(0);
  const sessionNet = useRef(0);
  const predictionLockRef = useRef<{ digit: number; confirmations: number; lastSequence: number } | null>(null);
  const activeTradeMetaRef = useRef<{ digit: number; stake: number; payout: number; openedAt: string; symbol: string } | null>(null);
  const lockedDigitRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const accountRef = useRef<DerivAccount | null>(null);
  const openContractRef = useRef<string | null>(null);
  const marketRef = useRef(market);
  const stakeRef = useRef(stake);
  const completedRef = useRef(0);
  const pipSizeRef = useRef<number | null>(null);
  const takeProfitRef = useRef(takeProfit);
  const stopLossRef = useRef(stopLoss);
  const maxTradesRef = useRef(maxTrades);
  const connectingRef = useRef(false);
  const connectRef = useRef<() => Promise<void>>(async () => undefined);
  const stopSessionRef = useRef<(reason: string) => Promise<void>>(async () => undefined);
  activeRef.current = active;
  accountRef.current = account;
  connectingRef.current = connecting;
  openContractRef.current = openContract;
  marketRef.current = market;
  stakeRef.current = stake;
  takeProfitRef.current = takeProfit;
  stopLossRef.current = stopLoss;
  maxTradesRef.current = maxTrades;

  const send = useCallback((payload: Record<string, unknown>) => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Deriv connection is not ready.');
    ws.send(JSON.stringify(payload));
  }, []);

  const callApi = useCallback(async (path: string, body: Record<string, unknown>) => {
    const response = await fetch(path, {
      method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + authToken.current },
      credentials: 'same-origin', body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Digit Match service returned ' + response.status + '.');
    return data as Record<string, unknown>;
  }, []);

  const stopSession = useCallback(async (reason: string) => {
    activeRef.current = false;
    setActive(false);
    sessionStarted.current = false;
    scanning.current = false;
    try {
      if (accountRef.current) await callApi('/api/digit-match/session/demo/stop', { account_id: accountRef.current.account_id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not stop the Python session.');
    }
    setStatus(reason + ' Existing contracts remain monitored until settlement.');
  }, [callApi]);

  const requestProposalBatch = useCallback((selectedAccount: DerivAccount) => {
    if (scanning.current || openContractRef.current || ticksRef.current.length < 500 || sequence.current - lastScanSequence.current < 25) return;
    scanning.current = true;
    lastScanSequence.current = sequence.current;
    const batch = { pending: 10, byDigit: {} as Partial<Record<number, DigitProposal>>, requestDigits: new Map<number, number>() };
    proposalBatch.current = batch;
    for (let digit = 0; digit <= 9; digit++) {
      const reqId = 7000 + digit;
      batch.requestDigits.set(reqId, digit);
      send({ ...buildDigitMatchProposalRequest({ symbol: marketRef.current, stake: Number(stakeRef.current), currency: selectedAccount.currency, digit: digit as 0|1|2|3|4|5|6|7|8|9 }), req_id: reqId });
    }
    setStatus('Evaluating all ten digits against fresh one-tick Deriv payouts.');
  }, [market, stake, openContract, send]);

  const connect = useCallback(async () => {
    if (connecting) return;
    setConnecting(true); setError('');
    scanning.current = false; proposalBatch.current = null;
    setPortfolioReady(false); setDigitMatchAvailable(false);
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to', '/digit-match');
        await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv session expired. Reconnect and authorize again.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      authToken.current = auth.access_token;
      let accounts: DerivAccount[];
      try { accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token); }
      catch (fetchError) {
        if (!(fetchError instanceof Error) || !/401/.test(fetchError.message) || !auth.refresh_token) throw fetchError;
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
        authToken.current = auth.access_token;
        accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      }
      const selected = accounts.find(item => item.account_type === 'demo' && item.account_id === localStorage.getItem('active_loginid'))
        || accounts.find(item => item.account_type === 'demo');
      if (!selected) throw new Error('No Deriv Demo account with trading authorization was found.');
      const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, selected.account_id);
      const ws = new WebSocket(url);
      socket.current = ws;
      ws.onopen = () => {
        if (socket.current !== ws) return;
        accountRef.current = selected; setAccount(selected); setCurrency(selected.currency); setConnected(true); setConnecting(false);
        const reconciliationKey = 'seven7-digit-match:' + selected.account_id + ':reconcile';
        const reconciliationPending = localStorage.getItem(reconciliationKey) === '1';
        setReconciliationRequired(reconciliationPending);
        if (reconciliationPending) setError('A previous execution result needs manual reconciliation in Deriv transaction history before trading can resume.');
        setStatus('Deriv Demo connected. Loading genuine market history and account balance.');
        send({ balance: 1, subscribe: 1, req_id: 2 });
        send({ portfolio: 1, subscribe: 1, req_id: 5 });
        send({ ticks_history: market, count: 700, end: 'latest', style: 'ticks', subscribe: 1, req_id: 3 });
        send({ contracts_for: market, req_id: 4 });
      };
      ws.onmessage = event => {
        if (socket.current !== ws) return;
        let message: Record<string, any>;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message.error) {
          if (proposalBatch.current && message.echo_req?.req_id >= 7000) {
            proposalBatch.current.pending--;
            if (proposalBatch.current.pending <= 0) { proposalBatch.current = null; scanning.current = false; }
          }
          setError(String(message.error.message || 'Deriv returned an error.'));
          return;
        }
        if (message.msg_type === 'contracts_for' && message.contracts_for) {
          const available = supportsOneTickDigitMatch(message.contracts_for.available || []);
          setDigitMatchAvailable(available);
          if (!available) setStatus('This market does not confirm one-tick DIGITMATCH availability. No trades will be sent.');
        }
        if (message.msg_type === 'portfolio' && message.portfolio) {
          const openPositions = Array.isArray(message.portfolio.contracts) ? message.portfolio.contracts : [];
          const clear = openPositions.length === 0;
          setPortfolioReady(clear);
          if (!clear && !openContractRef.current) setStatus('Deriv reports ' + openPositions.length + ' existing open contract(s). New entries are blocked until they settle.');
        }
        if (message.msg_type === 'balance' && message.balance) {
          setBalance(Number(message.balance.balance)); setCurrency(String(message.balance.currency || selected.currency));
        }
        if (message.msg_type === 'history' && message.history) {
          const prices: string[] = message.history.prices || [];
          const times: number[] = message.history.times || [];
          const reportedPip = Number(message.pip_size ?? message.history.pip_size);
          const pip = Number.isInteger(reportedPip) && reportedPip >= 0 && reportedPip <= 10 ? reportedPip : Math.max(0, ...prices.map(value => (String(value).split('.')[1] || '').length));
          pipSizeRef.current = pip;
          const parsed = prices.map((value, i) => {
            const quote = Number(value);
            try { return { quote, epoch: Number(times[i]), digit: recognizeLastDigit(quote, pip) }; } catch { return null; }
          }).filter((item): item is SniperTick => Boolean(item && Number.isFinite(item.quote) && Number.isSafeInteger(item.epoch)));
          ticksRef.current = normalizeSniperTicks(parsed, 700);
          setTicks(ticksRef.current); setLatestDigit(ticksRef.current.length ? ticksRef.current[ticksRef.current.length - 1].digit : null);
          setStatus('Historical ticks loaded. Waiting for the live stream to complete the evidence window.');
        }
        if (message.msg_type === 'tick' && message.tick) {
          const rawQuote = String(message.tick.quote);
          const pipCandidate = message.tick.pip_size ?? pipSizeRef.current;
          const reportedPip = pipCandidate == null ? Number.NaN : Number(pipCandidate);
          const pip = Number.isInteger(reportedPip) && reportedPip >= 0 && reportedPip <= 10 ? reportedPip : (rawQuote.split('.')[1] || '').length;
          pipSizeRef.current = pip;
          try {
            const next = { quote: Number(message.tick.quote), epoch: Number(message.tick.epoch), digit: recognizeLastDigit(Number(message.tick.quote), pip) };
            ticksRef.current = normalizeSniperTicks([...ticksRef.current, next], 700);
            sequence.current++;
            setTicks(ticksRef.current); setLatestDigit(next.digit);
            if (activeRef.current && accountRef.current) requestProposalBatch(accountRef.current);
          } catch { /* Invalid quotes are ignored; only broker ticks enter the analysis window. */ }
        }
        if (message.msg_type === 'proposal' && message.proposal) {
          const batch = proposalBatch.current;
          const reqId = Number(message.echo_req?.req_id);
          const digit = batch?.requestDigits.get(reqId);
          if (batch && digit !== undefined) {
            const proposal = message.proposal;
            batch.byDigit[digit] = {
              id: String(proposal.id), contract_type: String(proposal.contract_type),
              underlying_symbol: String(proposal.underlying ?? message.echo_req?.underlying_symbol ?? marketRef.current), barrier: String(proposal.barrier ?? message.echo_req?.barrier),
              ask_price: Number(proposal.ask_price), payout: Number(proposal.payout),
              spot_time: Number(proposal.spot_time), valid_to: proposal.valid_to == null ? null : Number(proposal.valid_to),
            };
            batch.pending--;
            if (batch.pending === 0) {
              const analysis = analyzeSniperTargets({
                ticks: ticksRef.current, proposals: batch.byDigit, mode: 'single',
                minimumSamples: 500, maximumSamples: 700, maximumTargets: 1,
                symbol: marketRef.current, stake: Number(stakeRef.current), nowEpoch: Math.floor(Date.now() / 1000),
              });
              const best = analysis.selectedTargets[0];
              setCandidate(best ? { digit: best.digit, conservativeExpectedNet: best.conservativeExpectedNet, holdoutRate: best.holdoutRate, reason: best.reason } : null);
              let repeatedPredictionConfirmed = false;
              if (best) {
                let predictionLock = predictionLockRef.current;
                if (predictionLock && predictionLock.digit === best.digit && sequence.current - predictionLock.lastSequence >= 25) {
                  predictionLock.confirmations += 1;
                  predictionLock.lastSequence = sequence.current;
                } else {
                  predictionLock = { digit: best.digit, confirmations: 1, lastSequence: sequence.current };
                  predictionLockRef.current = predictionLock;
                  lockedDigitRef.current = null;
                }
                repeatedPredictionConfirmed = predictionLock.confirmations >= 2;
                if (repeatedPredictionConfirmed) lockedDigitRef.current = best.digit;
              } else {
                predictionLockRef.current = null;
                lockedDigitRef.current = null;
              }
              scanning.current = false; proposalBatch.current = null;
              if (best && repeatedPredictionConfirmed && lockedDigitRef.current === best.digit && activeRef.current && accountRef.current && !openContractRef.current) {
                void (async () => {
                  try {
                    if (!sessionStarted.current) {
                      await callApi('/api/digit-match/session/demo/start', { account_id: accountRef.current!.account_id });
                      sessionStarted.current = true;
                    }
                    const id = 'dm_' + accountRef.current!.account_id + '_' + Date.now() + '_' + best.digit;
                    const selectedProposal = batch.byDigit[best.digit];
                    activeTradeMetaRef.current = { digit: best.digit, stake: Number(stakeRef.current), payout: Number(selectedProposal?.payout || 0), openedAt: new Date().toISOString(), symbol: marketRef.current };
                    setStatus('Qualified digit ' + best.digit + ' found. Submitting one risk-gated Demo contract.');
                    const result = await callApi('/api/digit-match/execute/demo', {
                      account_id: accountRef.current!.account_id, symbol: marketRef.current, contract_type: 'DIGITMATCH',
                      stake: Number(stakeRef.current), duration: 1, duration_unit: 't', barrier: best.digit,
                      idempotency_key: id, signal_id: 'sig_' + id, max_trades_per_session: Number(maxTradesRef.current),
                    });
                    const contractId = String(result.contract_id || '');
                    if (!contractId) throw new Error('The engine did not confirm a contract ID. Reconcile the Deriv account before retrying.');
                    seenContracts.current.add(contractId); openContractRef.current = contractId; setOpenContract(contractId);
                    send({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1, req_id: 90 });
                    setStatus('Digit Match contract confirmed by the execution engine. Monitoring broker settlement.');
                  } catch (cause) {
                    activeRef.current = false; setActive(false); setReconciliationRequired(true);
                    try { if (accountRef.current) localStorage.setItem('seven7-digit-match:' + accountRef.current.account_id + ':reconcile', '1'); } catch { /* Keep the in-memory safety lock. */ }
                    void stopSessionRef.current('Digit Match execution outcome needs reconciliation.');
                    setError(cause instanceof Error ? cause.message : 'Digit Match execution failed safely.');
                    setStatus('Automatic trading is halted. Check Deriv portfolio and transaction history before restarting.');
                  }
                })();
              } else if (best && activeRef.current) {
                const confirmations = predictionLockRef.current?.confirmations || 1;
                setStatus('Digit ' + best.digit + ' prediction confirmed ' + confirmations + '/2 times. Waiting for the repeated signal before execution.');
              } else {
                setStatus('No digit passed the independent holdout and live payout checks. Waiting for more genuine ticks.');
              }
            }
          }
        }
        if (message.msg_type === 'proposal_open_contract' && message.proposal_open_contract) {
          const contract = message.proposal_open_contract;
          if (contract.is_sold || contract.status === 'won' || contract.status === 'lost') {
            const id = String(contract.contract_id);
            if (seenContracts.current.has(id)) {
              seenContracts.current.delete(id); openContractRef.current = null; setOpenContract(null);
              const pnl = Number(contract.profit || 0);
              const meta = activeTradeMetaRef.current;
              const tradeStatus = ['won', 'lost', 'sold'].includes(String(contract.status)) ? String(contract.status) as 'won' | 'lost' | 'sold' : pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'sold';
              if (meta && accountRef.current) void recordSettledDerivTrade({
                accessToken: authToken.current, accountId: accountRef.current.account_id, accountType: 'demo',
                strategyId: 'sniper-digit-match', contractId: id, contractType: 'DIGITMATCH', symbol: meta.symbol,
                stake: Number(contract.buy_price || meta.stake), payout: Number(contract.payout || meta.payout),
                profit: pnl, status: tradeStatus, openedAt: meta.openedAt, settledAt: new Date().toISOString(),
              });
              activeTradeMetaRef.current = null;
              setHistory(current => [{ id, digit: meta?.digit ?? Number(contract.barrier), pnl, status: String(contract.status || 'settled') }, ...current].slice(0, 20));
              setNet(current => current + pnl); sessionNet.current += pnl;
              if (pnl > 0) setWins(current => current + 1); else if (pnl < 0) setLosses(current => current + 1);
              completedRef.current++;
              if (sessionNet.current >= Number(takeProfitRef.current)) void stopSession('Take-profit target reached.');
              else if (sessionNet.current <= -Number(stopLossRef.current)) void stopSession('Stop-loss limit reached.');
              else if (completedRef.current >= Number(maxTradesRef.current)) void stopSession('Maximum trade count reached.');
              else setStatus('Contract settled by Deriv. Waiting for the next qualified digit.');
            }
          }
        }
      };
      ws.onerror = () => { if (socket.current === ws) { activeRef.current = false; setActive(false); setConnected(false); setConnecting(false); setStatus('Deriv connection error. Trading paused.'); } };
      ws.onclose = () => { if (socket.current === ws) { activeRef.current = false; setConnected(false); setActive(false); setConnecting(false); if (openContractRef.current && accountRef.current) { setReconciliationRequired(true); try { localStorage.setItem('seven7-digit-match:' + accountRef.current.account_id + ':reconcile', '1'); } catch { /* Keep the in-memory safety lock. */ } } void stopSessionRef.current('Deriv disconnected.'); setStatus('Deriv disconnected. Reconnect and reconcile before restarting.'); } };
    } catch (cause) {
      setConnecting(false); setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv Demo.');
    }
  }, [connecting, market, send, active, account, requestProposalBatch, callApi, openContract, takeProfit, stopLoss, maxTrades, history.length, stopSession]);

  connectRef.current = connect;
  stopSessionRef.current = stopSession;
  useEffect(() => {
    const restore = () => { if (!accountRef.current && !connectingRef.current) void connectRef.current(); };
    window.addEventListener('seven7-deriv-authorized', restore);
    return () => {
      window.removeEventListener('seven7-deriv-authorized', restore);
      if (activeRef.current) void stopSessionRef.current('Dashboard closed.');
      if (openContractRef.current && accountRef.current) { try { localStorage.setItem('seven7-digit-match:' + accountRef.current.account_id + ':reconcile', '1'); } catch { /* Keep the next connection fail-safe when storage is available. */ } }
      const ws = socket.current; socket.current = null; ws?.close();
    };
  }, []);

  const start = async () => {
    if (!account || !connected) { setError('Connect a Deriv Demo account first.'); return; }
    if (reconciliationRequired) {
      const confirmed = window.confirm('SAFETY CHECK: Open Deriv portfolio and transaction history for this Demo account. Confirm there is no open, pending, or unconfirmed purchase. Clear the safety lock only after you have checked both.');
      if (!confirmed) return;
      try { localStorage.removeItem('seven7-digit-match:' + account.account_id + ':reconcile'); } catch { setError('Could not clear the reconciliation marker.'); return; }
      setReconciliationRequired(false);
    }
    if (!portfolioReady) { setError('Wait until Deriv confirms there are no open contracts on this account.'); return; }
    if (!digitMatchAvailable) { setError('Deriv has not confirmed one-tick DIGITMATCH availability for this market.'); return; }
    const amount = Number(stake), target = Number(takeProfit), loss = Number(stopLoss), limit = Number(maxTrades);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000 || balance === null || amount > balance ||
        !Number.isFinite(target) || target <= 0 || !Number.isFinite(loss) || loss <= 0 ||
        !Number.isInteger(limit) || limit < 1 || limit > 20) {
      setError('Wait for a synchronized Deriv balance, then enter a valid stake within that balance, positive profit/loss limits, and a trade limit from 1 to 20.'); return;
    }
    sessionNet.current = 0; completedRef.current = 0; predictionLockRef.current = null; lockedDigitRef.current = null; setNet(0); setWins(0); setLosses(0); setHistory([]); setCandidate(null); setError('');
    sessionStarted.current = false; activeRef.current = true; setActive(true);
    setStatus('Digit Match is active. Building a 500-tick evidence window before requesting any purchase.');
  };

  const stop = () => { activeRef.current = false; setActive(false); void stopSession('Stopped by you.'); };
  const changeMarket = (value: string) => {
    if (activeRef.current || openContractRef.current) return;
    setMarket(value); ticksRef.current = []; setTicks([]); setLatestDigit(null); setCandidate(null); sequence.current = 0; pipSizeRef.current = null;
    if (connected) {
      try { send({ forget_all: 'ticks' }); send({ ticks_history: value, count: 700, end: 'latest', style: 'ticks', subscribe: 1, req_id: 3 }); send({ contracts_for: value, req_id: 4 }); setDigitMatchAvailable(false); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not switch market.'); }
    }
  };

  return (
    <main className='speed-bot-dashboard'>
      <header className='speed-bot-dashboard__header'>
        <div><small>SEVEN 7 · AI TRADING WORKSPACE</small><h1>DIGIT MATCH</h1><p>0–9 INTELLIGENCE · SINGLE TARGET · ONE-TICK DIGITMATCH</p></div>
        <div className={connected ? 'speed-bot-dashboard__connection is-live' : 'speed-bot-dashboard__connection'}><i />{connected ? 'DERIV DEMO CONNECTED' : connecting ? 'CONNECTING' : 'OFFLINE'}</div>
      </header>
      <section className='speed-bot-dashboard__account'>
        <div><small>DERIV DEMO BALANCE</small><strong>{balance === null ? '—' : balance.toFixed(2) + ' ' + currency}</strong><span>{account?.account_id || 'Connect your Demo account'}</span></div>
        <button type='button' onClick={() => void connect()} disabled={connecting || connected}>{connected ? 'CONNECTED' : connecting ? 'CONNECTING…' : 'CONNECT DERIV'}</button>
      </section>
      <section className='speed-bot-dashboard__settings'>
        <label>ACCOUNT MODE<select value='demo' disabled><option value='demo'>Demo · initial testing</option></select></label>
        <label>VOLATILITY MARKET<select value={market} disabled={active || Boolean(openContract)} onChange={event => changeMarket(event.target.value)}>{DIGIT_MATCH_MARKETS.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
        <label>STAKE ({currency})<input type='number' min='0.35' step='0.01' value={stake} disabled={active} onChange={event => setStake(event.target.value)} /></label>
        <label>TAKE PROFIT ({currency})<input type='number' min='0.01' step='0.01' value={takeProfit} disabled={active} onChange={event => setTakeProfit(event.target.value)} /></label>
        <label>STOP LOSS ({currency})<input type='number' min='0.01' step='0.01' value={stopLoss} disabled={active} onChange={event => setStopLoss(event.target.value)} /></label>
        <label>MAXIMUM TRADES<input type='number' min='1' max='20' step='1' value={maxTrades} disabled={active} onChange={event => setMaxTrades(event.target.value)} /></label>
      </section>
      <div className='speed-bot-dashboard__actions'>
        <button type='button' className='is-start' onClick={() => void start()} disabled={!connected || !portfolioReady || !digitMatchAvailable || active || connecting || Boolean(openContract)}>▶ START</button>
        <button type='button' className='is-stop' onClick={stop} disabled={!active}>■ STOP</button>
      </div>
      {reconciliationRequired && <p role='alert' className='speed-bot-dashboard__error'>SAFETY LOCK · Verify Deriv open positions and transaction history before restarting.</p>}
      {error && <p role='alert' className='speed-bot-dashboard__error'>{error}</p>}
      <p className='speed-bot-dashboard__waiting'>{status}</p>
      <section className='speed-bot-dashboard__scanner'>
        <small>LIVE DIGIT INTELLIGENCE</small>
        <h2>{active ? 'ANALYSING 0–9 DIGITS' : 'STANDBY'}</h2>
        <p>{ticks.length} genuine Deriv ticks collected · latest digit <strong>{latestDigit ?? '—'}</strong> · portfolio {portfolioReady ? 'clear' : 'checking / open position'}</p>
        <span>ONE-TICK DIGITMATCH · ONE QUALIFIED TARGET AT A TIME</span>
      </section>
      <section className='speed-bot-dashboard__execution'>
        <div className='speed-bot-dashboard__execution-head'><small>QUALIFIED TARGET</small><span>{candidate ? 'SIGNAL FOUND' : 'WAITING'}</span></div>
        {candidate ? <p>Digit {candidate.digit} · forward holdout {(candidate.holdoutRate * 100).toFixed(1)}% · expected net {candidate.conservativeExpectedNet?.toFixed(3) ?? '—'} {currency}</p> : <p>No digit is selected until independent forward-test evidence and a fresh Deriv payout both qualify.</p>}
        {openContract && <p>OPEN CONTRACT · {openContract}</p>}
      </section>
      <section className='speed-bot-dashboard__stats'>
        <article><small>SESSION TRADES</small><strong>{history.length}</strong></article>
        <article><small>WINS</small><strong className='is-win-text'>{wins}</strong></article>
        <article><small>LOSSES</small><strong className='is-loss-text'>{losses}</strong></article>
        <article><small>NET P / L</small><strong className={net >= 0 ? 'is-win-text' : 'is-loss-text'}>{money(net, currency)}</strong></article>
      </section>
      <section className='speed-bot-dashboard__market'><div><small>LIVE MARKET · {market}</small><strong>{latestDigit ?? '—'}</strong></div><div><small>ROLLING WINDOW</small><strong>{ticks.length} / 700</strong></div></section>
      <section className='speed-bot-dashboard__history'>
        <div className='speed-bot-dashboard__history-head'><small>SETTLED DIGIT MATCH CONTRACTS</small><span>{history.length} RECORDS</span></div>
        {history.length ? history.map(item => <div className='speed-bot-dashboard__history-row' key={item.id}><span>DIGITMATCH {item.digit} · {item.status}</span><strong className={item.pnl >= 0 ? 'is-win-text' : 'is-loss-text'}>{money(item.pnl, currency)}</strong></div>) : <p>No settled contracts yet.</p>}
      </section>
      <footer className='speed-bot-dashboard__footer'>SEVEN 7 · DIGIT MATCH · DEMO EXECUTION ONLY</footer>
    </main>
  );
}
