import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { recordSettledDerivTrade } from '@/trading/client-trade-journal';
import { SNIPER_MARKETS } from '@/sniper-digit-match/engine';
import { analyzeSniperMarket, chooseInitialSniperDirection, nextSniperDirectionAfterSettlement, type SniperDirection, type SniperIndicatorSnapshot } from '@/sniper-digit-match/rise-fall-auto-switcher';
import './sniper-digit-match.scss';
import './smart-trader.scss';
import './bot-result-fade.scss';
import TargetProfitCelebration from './target-profit-celebration';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
type Direction = SniperDirection;
type Stage = 'idle' | 'scanning' | 'proposal' | 'buy' | 'contract';
type Trade = { contractId: string; direction: Direction; stake: number; payout: number; openedAt: number };
type HistoryTrade = Trade & { profit: number; status: string; settledAt: number };
type RequestMeta = { type: 'history' | 'ticks' | 'contracts' | 'proposal' | 'buy' | 'portfolio'; direction?: Direction };

const money = (value: number, currency: string) => (value > 0 ? '+' : '') + value.toFixed(2) + ' ' + currency;
const contractType = (direction: Direction) => direction === 'RISE' ? 'CALL' : 'PUT';

function SpeedBotAutoRiseFallContent() {
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>('demo');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [symbol, setSymbol] = useState('1HZ10V');
  const [stake, setStake] = useState('1.00');
  const [takeProfit, setTakeProfit] = useState('5.00');
  const [stopLoss, setStopLoss] = useState('5.00');
  const [maxTrades, setMaxTrades] = useState('20');
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<Stage>('idle');
  const [direction, setDirection] = useState<Direction | null>(null);
  const [lastResult, setLastResult] = useState<'WIN' | 'LOSS' | null>(null);
  const [tickCount, setTickCount] = useState(0);
  const [latestQuote, setLatestQuote] = useState('—');
  const [trades, setTrades] = useState<Trade[]>([]);
  const [history, setHistory] = useState<HistoryTrade[]>([]);
  const [net, setNet] = useState(0);
  const [tradeCount, setTradeCount] = useState(0);
  const [status, setStatus] = useState('Connect a Deriv Demo account to begin.');
  const [error, setError] = useState('');
  const [contractsReady, setContractsReady] = useState(false);
  const [reconciliationChecking, setReconciliationChecking] = useState(false);
  const [targetProfitCelebrationOpen, setTargetProfitCelebrationOpen] = useState(false);

  const socketRef = useRef<WebSocket | null>(null);
  const accountRef = useRef<DerivAccount | null>(null);
  const tokenRef = useRef('');
  const requestIdRef = useRef(0);
  const requestMetaRef = useRef(new Map<number, RequestMeta>());
  const ticksRef = useRef<number[]>([]);
  const backgroundIndicatorsRef = useRef<SniperIndicatorSnapshot | null>(null);
  const runningRef = useRef(false);
  const stageRef = useRef<Stage>('idle');
  const directionRef = useRef<Direction | null>(null);
  const activeTradeRef = useRef<Trade | null>(null);
  const pendingProposalRef = useRef<any>(null);
  const pendingDirectionRef = useRef<Direction | null>(null);
  const pendingBuyRef = useRef<number | null>(null);
  const uncertainRef = useRef(false);
  const sessionNetRef = useRef(0);
  const tradeCountRef = useRef(0);
  const consecutiveProposalFailuresRef = useRef(0);
  const consecutiveLossesRef = useRef(0);
  const sessionLossHaltRef = useRef(false);
  const requiredDirectionRef = useRef<Direction | null>(null);
  const balanceRef = useRef<number | null>(null);
  const currencyRef = useRef('USD');
  const proposalTimerRef = useRef<number | null>(null);
  const settlementTimerRef = useRef<number | null>(null);
  const winAudioRef = useRef<HTMLAudioElement | null>(null);
  const lossAudioContextRef = useRef<AudioContext | null>(null);
  const settingsRef = useRef({ symbol, stake, takeProfit, stopLoss, maxTrades });
  settingsRef.current = { symbol, stake, takeProfit, stopLoss, maxTrades };

  const setStageSafe = (next: Stage) => { stageRef.current = next; setStage(next); };
  const send = useCallback((payload: Record<string, unknown>, meta?: RequestMeta) => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const req_id = ++requestIdRef.current;
    if (meta) requestMetaRef.current.set(req_id, meta);
    try { ws.send(JSON.stringify({ ...payload, req_id })); return req_id; }
    catch { requestMetaRef.current.delete(req_id); return null; }
  }, []);

  const stop = (message: string) => {
    runningRef.current = false;
    setRunning(false);
    setStatus(message);
    if (stageRef.current === 'proposal' || stageRef.current === 'scanning') setStageSafe('idle');
  };

  const noteProposalFailure = (message: string) => {
    consecutiveProposalFailuresRef.current += 1;
    const failures = consecutiveProposalFailuresRef.current;
    if (failures >= 5) {
      stop('Five consecutive quote failures · Speed Bot paused safely. Check market availability and reconnect before restarting.');
    } else {
      setStatus(message + ' · retry ' + failures + '/5 on the next fresh tick.');
    }
  };

  const lockForReconciliation = (message: string) => {
    uncertainRef.current = true;
    const linked = accountRef.current;
    if (linked) { try { localStorage.setItem('seven7-sniper-rise-fall:' + linked.account_id + ':uncertain', '1'); } catch { /* Keep the in-memory lock if storage is unavailable. */ } }
    stop(message + ' Verify Deriv contract history before restarting.');
    setError(message + ' Automatic retry is disabled until the account is reconciled.');
  };

  const connect = useCallback(async () => {
    if (connecting || connected) return;
    setConnecting(true);
    setError('');
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to', '/sniper-digit-match');
        await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv session expired. Authorize again.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      tokenRef.current = auth.access_token;
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const selected = accounts.find(item => item.account_type === accountMode && item.account_id === localStorage.getItem('active_loginid'))
        || accounts.find(item => item.account_type === accountMode);
      if (!selected) throw new Error('No authorized Deriv ' + accountMode.toUpperCase() + ' account was found.');
      const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, selected.account_id);
      const ws = new WebSocket(url);
      socketRef.current = ws;
      accountRef.current = selected;
      try {
        const prefix = 'seven7-sniper-rise-fall:' + selected.account_id;
        uncertainRef.current = localStorage.getItem(prefix + ':uncertain') === '1' || localStorage.getItem(prefix + ':pending-buy') === '1' || !!localStorage.getItem(prefix + ':open-contract');
      } catch { /* Keep the current in-memory lock. */ }
      setAccount(selected);
      if (uncertainRef.current) setStatus('A previous order may still be open or unconfirmed · reconcile Deriv history before starting.');
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        setConnected(true);
        setConnecting(false);
        setStatus('Deriv ' + selected.account_type.toUpperCase() + ' connected · checking balance, market history and Rise/Fall availability.');
        send({ balance: 1, subscribe: 1 });
        send({ ticks_history: settingsRef.current.symbol, count: 500, end: 'latest', style: 'ticks' }, { type: 'history' });
        send({ ticks: settingsRef.current.symbol, subscribe: 1 }, { type: 'ticks' });
        send({ contracts_for: settingsRef.current.symbol }, { type: 'contracts' });
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        let message: any;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        const req = Number(message.req_id);
        const meta = requestMetaRef.current.get(req);
        if (message.error) {
          requestMetaRef.current.delete(req);
          if (meta?.type === 'proposal') {
            if (proposalTimerRef.current !== null) window.clearTimeout(proposalTimerRef.current);
            proposalTimerRef.current = null;
            setStageSafe('idle');
            noteProposalFailure('Deriv rejected the ' + (meta.direction || 'Rise/Fall') + ' quote');
            setError(message.error.message || 'Proposal rejected.');
          } else if (meta?.type === 'buy' || stageRef.current === 'buy') {
            lockForReconciliation('Deriv returned an ambiguous BUY response.');
          } else {
            setError(message.error.message || 'Deriv request failed.');
            if (meta?.type === 'contracts') setContractsReady(false);
            if (meta?.type === 'portfolio') setReconciliationChecking(false);
          }
          return;
        }

        if (message.msg_type === 'portfolio' && meta?.type === 'portfolio') {
          requestMetaRef.current.delete(req);
          setReconciliationChecking(false);
          const openContracts = Array.isArray(message.portfolio?.contracts) ? message.portfolio.contracts : [];
          if (openContracts.length > 0) {
            setError('Deriv confirms ' + openContracts.length + ' open contract(s). The safety lock remains active until every contract settles.');
            setStatus('Reconciliation found open Deriv contracts · monitoring is required before another trade.');
            return;
          }
          const confirmedByUser = window.confirm(
            'Deriv reports no open contracts. Before unlocking, open Deriv transaction history and confirm there is no recent unconfirmed purchase or unsettled contract for this Demo account. Only continue if you have checked it.'
          );
          if (!confirmedByUser) {
            setError('Safety lock retained. Check Deriv transaction history, then run reconciliation again.');
            return;
          }
          const linked = accountRef.current;
          if (linked) {
            const prefix = 'seven7-sniper-rise-fall:' + linked.account_id;
            try {
              localStorage.removeItem(prefix + ':uncertain');
              localStorage.removeItem(prefix + ':pending-buy');
              localStorage.removeItem(prefix + ':open-contract');
            } catch {
              setError('Could not clear the saved reconciliation marker. Check browser storage permissions and reconnect.');
              return;
            }
          }
          uncertainRef.current = false;
          pendingBuyRef.current = null;
          activeTradeRef.current = null;
          pendingProposalRef.current = null;
          pendingDirectionRef.current = null;
          setTrades([]);
          setError('');
          setStatus('Deriv portfolio shows no open contracts and history was confirmed by you · ready for Demo trading.');
          return;
        }

        if (message.msg_type === 'balance' && message.balance) {
          const value = Number(message.balance.balance);
          if (Number.isFinite(value)) { balanceRef.current = value; setBalance(value); }
          if (message.balance.currency) { currencyRef.current = String(message.balance.currency); setCurrency(currencyRef.current); }
        }

        if (message.msg_type === 'history' && message.history) {
          const prices = (message.history.prices || []).map(Number).filter(Number.isFinite);
          ticksRef.current = prices.slice(-500);
          setTickCount(ticksRef.current.length);
          if (prices.length) setLatestQuote(String(prices[prices.length - 1]));
          setStatus(ticksRef.current.length + '/500 verified historical prices loaded · waiting for Rise/Fall contract check.');
          requestMetaRef.current.delete(req);
        }

        if (message.msg_type === 'contracts_for' && meta?.type === 'contracts') {
          requestMetaRef.current.delete(req);
          const available = message.contracts_for?.available || [];
          const hasCall = available.some((item: any) => item.contract_type === 'CALL');
          const hasPut = available.some((item: any) => item.contract_type === 'PUT');
          setContractsReady(hasCall && hasPut);
          if (!(hasCall && hasPut)) setStatus('Rise/Fall contracts are not both available for this market. No trades will be placed.');
          else setStatus('Rise and Fall contracts verified · ready for Demo trading.');
        }

        if (message.msg_type === 'tick' && message.tick) {
          const quote = Number(message.tick.quote);
          if (!Number.isFinite(quote)) return;
          ticksRef.current = [...ticksRef.current, quote].slice(-500);
          // Recalculate MACD, RSI and tick-derived Balance of Power on a fixed
          // 100-tick window. This is background-only and never blocks execution.
          backgroundIndicatorsRef.current = analyzeSniperMarket(ticksRef.current);
          setTickCount(ticksRef.current.length);
          setLatestQuote(String(message.tick.quote));
          if (runningRef.current && stageRef.current === 'scanning' && !activeTradeRef.current && !uncertainRef.current) {
            const analyzed = chooseInitialSniperDirection(ticksRef.current.slice(-100));
            if (analyzed) {
              directionRef.current = analyzed;
              setDirection(analyzed);
              requestProposal(analyzed);
            } else {
              setStatus('Deriv scanner is checking fresh ticks · waiting for at least 60 prices and 4-of-5 indicator agreement.');
            }
          }
        }

        if (message.msg_type === 'proposal' && meta?.type === 'proposal') {
          if (proposalTimerRef.current !== null) window.clearTimeout(proposalTimerRef.current);
          proposalTimerRef.current = null;
          requestMetaRef.current.delete(req);
          const proposal = message.proposal;
          const chosen = meta.direction;
          if (!runningRef.current) { setStageSafe('idle'); setStatus('Session stopped before the quote returned · no purchase sent.'); return; }
          if (!proposal?.id || !chosen) {
            setStageSafe('idle');
            noteProposalFailure('No valid Deriv proposal returned');
            return;
          }
          consecutiveProposalFailuresRef.current = 0;
          const expectedType = contractType(chosen);
          const echo = message.echo_req || {};
          const returnedType = String(proposal.contract_type || echo.contract_type || '');
          const returnedMarket = String(proposal.underlying_symbol || proposal.symbol || echo.underlying_symbol || echo.symbol || settingsRef.current.symbol);
          const ask = Number(proposal.ask_price);
          const payout = Number(proposal.payout);
          const now = Math.floor(Date.now() / 1000);
          if ((returnedType && returnedType !== expectedType) ||
              returnedMarket !== settingsRef.current.symbol ||
              !Number.isFinite(ask) || ask <= 0 || ask > Number(settingsRef.current.stake) + 0.000001 || ask > (balanceRef.current || 0) ||
              !Number.isFinite(payout) || payout <= ask ||
              (proposal.valid_to && Number(proposal.valid_to) <= now)) {
            setStageSafe('idle');
            setStatus('Quote integrity or balance check failed · no purchase sent.');
            return;
          }
          pendingProposalRef.current = proposal;
          pendingDirectionRef.current = chosen;
          setStageSafe('buy');
          try { localStorage.setItem('seven7-sniper-rise-fall:' + (accountRef.current?.account_id || 'unknown') + ':pending-buy', '1'); } catch { /* The in-memory lock still prevents duplicate orders during this page session. */ }
          const buyReq = send({ buy: proposal.id, price: ask }, { type: 'buy', direction: chosen });
          if (buyReq === null) {
            try { localStorage.removeItem('seven7-sniper-rise-fall:' + (accountRef.current?.account_id || 'unknown') + ':pending-buy'); } catch { /* Ignore storage failures. */ }
            setStageSafe('idle');
            stop('Deriv BUY request could not be sent · no retry attempted.');
            return;
          }
          pendingBuyRef.current = buyReq;
          setStatus(chosen + ' quote approved · BUY sent once, awaiting Deriv confirmation.');
          window.setTimeout(() => {
            if (pendingBuyRef.current === buyReq) lockForReconciliation('BUY acknowledgement timed out.');
          }, 15000);
        }

        if (message.msg_type === 'buy' && meta?.type === 'buy') {
          requestMetaRef.current.delete(req);
          pendingBuyRef.current = null;
          const contractId = Number(message.buy?.contract_id);
          const proposal = pendingProposalRef.current;
          const chosen = pendingDirectionRef.current;
          if (!Number.isSafeInteger(contractId) || contractId <= 0 || !proposal || !chosen) {
            lockForReconciliation('Deriv did not confirm a valid purchased contract.');
            return;
          }
          const row: Trade = {
            contractId: String(contractId),
            direction: chosen,
            stake: Number(message.buy?.buy_price || proposal.ask_price),
            payout: Number(proposal.payout),
            openedAt: Math.floor(Date.now() / 1000),
          };
          activeTradeRef.current = row;
          try {
            const prefix = 'seven7-sniper-rise-fall:' + (accountRef.current?.account_id || 'unknown');
            localStorage.removeItem(prefix + ':pending-buy');
            localStorage.setItem(prefix + ':open-contract', row.contractId);
          } catch { /* In-memory contract tracking remains active. */ }
          setTrades([row]);
          setStageSafe('contract');
          tradeCountRef.current += 1;
          setTradeCount(tradeCountRef.current);
          setStatus(chosen + ' contract confirmed · monitoring settlement.');
          send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 });
          if (settlementTimerRef.current !== null) window.clearTimeout(settlementTimerRef.current);
          settlementTimerRef.current = window.setTimeout(() => {
            if (activeTradeRef.current?.contractId === row.contractId) lockForReconciliation('Contract settlement was not confirmed in time.');
          }, 30000);
        }

        if (message.msg_type === 'proposal_open_contract' && message.proposal_open_contract) {
          const contract = message.proposal_open_contract;
          const open = activeTradeRef.current;
          if (!open || String(contract.contract_id) !== open.contractId || !contract.is_sold) return;
          const profit = Number(contract.profit);
          if (!Number.isFinite(profit)) {
            lockForReconciliation('Deriv returned an invalid settlement value.');
            return;
          }
          if (settlementTimerRef.current !== null) window.clearTimeout(settlementTimerRef.current);
          settlementTimerRef.current = null;
          const settledAt = Math.floor(Date.now() / 1000);
          const row: HistoryTrade = {
            ...open,
            stake: Number(contract.buy_price || open.stake),
            payout: Number(contract.payout || open.payout),
            profit,
            status: String(contract.status || (profit > 0 ? 'won' : profit < 0 ? 'lost' : 'sold')),
            settledAt,
          };
          const won = profit > 0;
          if (won && winAudioRef.current) {
            const audio = winAudioRef.current;
            audio.currentTime = 0;
            audio.volume = 0.8;
            void audio.play().catch(() => { /* Browser audio is optional. */ });
          } else if (profit < 0) {
            // Soft, short descending tone for a loss; deliberately quieter than the win sound.
            try {
              const Ctx = window.AudioContext || (window as any).webkitAudioContext;
              if (Ctx) {
                const context = lossAudioContextRef.current || new Ctx();
                lossAudioContextRef.current = context;
                if (context.state === 'suspended') void context.resume();
                const oscillator = context.createOscillator();
                const gain = context.createGain();
                oscillator.type = 'sine';
                oscillator.frequency.setValueAtTime(220, context.currentTime);
                oscillator.frequency.exponentialRampToValueAtTime(165, context.currentTime + 0.24);
                gain.gain.setValueAtTime(0.0001, context.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.035, context.currentTime + 0.025);
                gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.28);
                oscillator.connect(gain);
                gain.connect(context.destination);
                oscillator.start();
                oscillator.stop(context.currentTime + 0.3);
              }
            } catch { /* Sound is optional and never blocks settlement. */ }
          }
          if (!won && profit < 0) {
            consecutiveLossesRef.current += 1;
            requiredDirectionRef.current = null;
            directionRef.current = null;
            setDirection(null);
            setLastResult('LOSS');
          } else {
            consecutiveLossesRef.current = 0;
            requiredDirectionRef.current = null;
            directionRef.current = null;
            setDirection(null);
            setLastResult(won ? 'WIN' : null);
          }
          activeTradeRef.current = null;
          try { localStorage.removeItem('seven7-sniper-rise-fall:' + (accountRef.current?.account_id || 'unknown') + ':open-contract'); } catch { /* Settlement is still tracked in memory. */ }
          pendingProposalRef.current = null;
          pendingDirectionRef.current = null;
          setTrades([]);
          setHistory(old => [row, ...old].slice(0, 50));
          sessionNetRef.current += profit;
          setNet(sessionNetRef.current);
          setStageSafe(runningRef.current ? 'scanning' : 'idle');
          const authNow = getAuthInfo();
          const linked = accountRef.current;
          if (authNow?.access_token && linked) {
            const purchaseTime = Number(contract.purchase_time);
            void recordSettledDerivTrade({
              accessToken: authNow.access_token,
              accountId: linked.account_id,
              accountType: linked.account_type,
              strategyId: 'sniper-rise-fall-auto-switcher',
              contractId: open.contractId,
              contractType: String(contract.contract_type || contractType(open.direction)),
              symbol: String(contract.underlying || settingsRef.current.symbol),
              stake: row.stake,
              payout: row.payout,
              profit,
              status: contract.status === 'won' ? 'won' : contract.status === 'lost' ? 'lost' : 'sold',
              openedAt: Number.isFinite(purchaseTime) && purchaseTime > 0 ? new Date(purchaseTime * 1000).toISOString() : new Date(open.openedAt * 1000).toISOString(),
              settledAt: new Date(settledAt * 1000).toISOString(),
            }).catch(() => undefined);
          }
          const sl = Number(settingsRef.current.stopLoss);
          const tp = Number(settingsRef.current.takeProfit);
          const max = Number(settingsRef.current.maxTrades);
          if (consecutiveLossesRef.current >= 3) {
            sessionLossHaltRef.current = true;
            stop('Three consecutive losses · Speed Bot paused for review. No further contracts will be opened.');
          }
          else if (sessionNetRef.current <= -sl) stop('Stop-loss reached · no further contracts will be opened.');
          else if (sessionNetRef.current >= tp) {
            stop('Target profit reached · session completed successfully. No further contracts will be opened.');
            setTargetProfitCelebrationOpen(true);
          }
          else if (tradeCountRef.current >= max) stop('Maximum trades per session reached.');
          else if (runningRef.current) {
            setStatus(profit < 0
              ? 'Loss settled · waiting for a new independent Deriv market signal.'
              : profit > 0
                ? 'Win settled · scanning the market again for a fresh direction.'
                : 'Contract settled without a win or loss · scanning for a fresh direction.');
          } else setStatus('Contract settled · session is stopped.');
        }
      };
      ws.onerror = () => {
        setConnected(false);
        if (stageRef.current === 'buy' || pendingBuyRef.current !== null) lockForReconciliation('WebSocket failed during purchase confirmation.');
        else if (stageRef.current === 'contract' || activeTradeRef.current) lockForReconciliation('WebSocket failed while a contract was open.');
        else stop('Deriv connection error · trading paused.');
        setError('Deriv connection error. Reconnect after checking contract history.');
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        setConnecting(false);
        setConnected(false);
        if (stageRef.current === 'buy' || pendingBuyRef.current !== null) lockForReconciliation('Connection closed during purchase confirmation.');
        else if (stageRef.current === 'contract' || activeTradeRef.current) lockForReconciliation('Connection closed while a contract was open.');
        else stop('Deriv connection closed · trading paused.');
      };
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv.');
    }
  }, [connected, connecting, send, accountMode]);

  const requestProposal = (chosen: Direction) => {
    if (sessionLossHaltRef.current) { stop('Three consecutive losses · Speed Bot remains paused until you deliberately start a new session.'); return; }
    if (!runningRef.current || (stageRef.current !== 'idle' && stageRef.current !== 'scanning') || activeTradeRef.current || uncertainRef.current) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) { stop('Deriv socket unavailable · trading paused.'); return; }
    const amount = Number(settingsRef.current.stake);
    if (!Number.isFinite(amount) || amount <= 0 || balanceRef.current === null || amount > balanceRef.current) {
      stop('Stake or available balance failed the risk check · no order sent.');
      return;
    }
    setStageSafe('proposal');
    const request = send({
      proposal: 1,
      amount,
      basis: 'stake',
      contract_type: contractType(chosen),
      currency: currencyRef.current,
      duration: 1,
      duration_unit: 't',
      // The current Deriv API schema accepts underlying_symbol only.
      // Do not include the legacy symbol alias: the new schema rejects
      // additional properties and returns "Input validation failed: symbol".
      underlying_symbol: settingsRef.current.symbol,
    }, { type: 'proposal', direction: chosen });
    if (request === null) {
      setStageSafe('idle');
      stop('Could not request a Deriv proposal · no order sent.');
    } else {
      if (proposalTimerRef.current !== null) window.clearTimeout(proposalTimerRef.current);
      proposalTimerRef.current = window.setTimeout(() => {
        if (stageRef.current === 'proposal') {
          requestMetaRef.current.delete(request);
          proposalTimerRef.current = null;
          setStageSafe('idle');
          noteProposalFailure('Rise/Fall proposal timed out');
        }
      }, 10000);
      setStatus('Checking fresh ' + chosen + ' one-tick quote.');
    }
  };

  const reconcileHistory = () => {
    if (!connected || !account || !uncertainRef.current) return;
    setError('');
    setReconciliationChecking(true);
    const request = send({ portfolio: 1 }, { type: 'portfolio' });
    if (request === null) {
      setReconciliationChecking(false);
      setError('Could not request Deriv portfolio. Reconnect and try reconciliation again.');
      return;
    }
    setStatus('Checking Deriv portfolio for open contracts before considering the safety lock.');
  };

  const start = () => {
    if (!connected || !account) { setError('Connect a Deriv ' + accountMode.toUpperCase() + ' account first.'); return; }
    if (account.account_type !== accountMode) { setError('The connected Deriv account does not match the selected account mode. Reconnect before starting.'); return; }
    if (accountMode === 'real' && !window.confirm('REAL MONEY WARNING\n\nSpeed Bot Auto Rise / Fall will submit one-tick CALL or PUT contracts on your real Deriv account. You can lose the full stake. Confirm that you want to continue on Real.')) return;
    if (uncertainRef.current) { setError('Trading locked pending contract-history reconciliation.'); return; }
    if (activeTradeRef.current || pendingBuyRef.current !== null || stageRef.current !== 'idle') { setError('A prior trade or order request is still active. Reconcile it before starting again.'); return; }
    if (!contractsReady) { setError('Deriv has not confirmed both Rise and Fall contracts for this market.'); return; }
    if (ticksRef.current.length < 60) { setError('At least 60 verified Deriv prices are required before the scanner can confirm a direction.'); return; }
    const amount = Number(stake);
    const sl = Number(stopLoss);
    const tp = Number(takeProfit);
    const max = Number(maxTrades);
    if (!Number.isFinite(amount) || amount <= 0 || balanceRef.current === null || amount > balanceRef.current) { setError('Enter a valid stake within the available ' + accountMode.toUpperCase() + ' balance.'); return; }
    if (!Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp) || tp <= 0 || !Number.isInteger(max) || max < 1 || max > 100) { setError('Set valid positive stop-loss, take-profit and a trade limit from 1 to 100.'); return; }
    directionRef.current = null;
    requiredDirectionRef.current = null;
    consecutiveLossesRef.current = 0;
    sessionLossHaltRef.current = false;
    setDirection(null);
    setLastResult(null);
    activeTradeRef.current = null;
    pendingProposalRef.current = null;
    pendingDirectionRef.current = null;
    sessionNetRef.current = 0;
    tradeCountRef.current = 0;
    consecutiveProposalFailuresRef.current = 0;
    setNet(0);
    setTradeCount(0);
    setHistory([]);
    setTrades([]);
    setError('');
    // Prime browser audio during the user's Start gesture, matching Smart Trader.
    // Audio is optional and never blocks or delays trade execution.
    try {
      if (!winAudioRef.current) {
        winAudioRef.current = new Audio('/sounds/win.mp3');
        winAudioRef.current.preload = 'auto';
        winAudioRef.current.volume = 0.8;
      }
      const audio = winAudioRef.current;
      audio.muted = true;
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (Ctx) {
        lossAudioContextRef.current = lossAudioContextRef.current || new Ctx();
        if (lossAudioContextRef.current.state === 'suspended') void lossAudioContextRef.current.resume();
      }
      void audio.play().then(() => { audio.pause(); audio.currentTime = 0; audio.muted = false; }).catch(() => { audio.muted = false; });
    } catch { /* Sound is optional and never blocks trading. */ }
    runningRef.current = true;
    setRunning(true);
    setStageSafe('scanning');
    setStatus('Deriv live scanner started · waiting for 60 verified prices and independent multi-factor confirmation before requesting a quote.');
  };

  const stopButton = () => stop('Stopped by user · no new contracts will be opened. An open contract remains monitored.');

  useEffect(() => () => {
    runningRef.current = false;
    socketRef.current?.close();
    socketRef.current = null;
    if (proposalTimerRef.current !== null) window.clearTimeout(proposalTimerRef.current);
    if (settlementTimerRef.current !== null) window.clearTimeout(settlementTimerRef.current);
  }, []);

  const wins = history.filter(item => item.profit > 0).length;
  const losses = history.filter(item => item.profit < 0).length;

  return (
    <>
    <TargetProfitCelebration
      open={targetProfitCelebrationOpen}
      botName="Speed Bot"
      description="Your session completed successfully. Your target profit has been reached, and the bot has stopped trading."
      buttonLabel="OK"
      speak={false}
      onClose={() => setTargetProfitCelebrationOpen(false)}
    />
    <main className='speed-bot-dashboard'>
      <header className='speed-bot-dashboard__header'>
        <div>
          <small>SEVEN 7 · AI TRADING WORKSPACE</small>
          <h1>SPEED BOT</h1>
          <p>DERIV LIVE DATA · CONFIRMED RISE / FALL SIGNALS</p>
        </div>
        <div className={connected ? 'speed-bot-dashboard__connection is-live' : 'speed-bot-dashboard__connection'}>
          <i />{connected ? 'DERIV CONNECTED' : connecting ? 'CONNECTING' : 'OFFLINE'}
        </div>
      </header>

      <section className='speed-bot-dashboard__account'>
        <div><small>DERIV {account?.account_type?.toUpperCase() || accountMode.toUpperCase()} BALANCE</small><strong>{balance === null ? '—' : balance.toFixed(2) + ' ' + currency}</strong><span>{account ? account.account_id : 'Connect your ' + accountMode.toUpperCase() + ' account'}</span></div>
        <button type='button' onClick={() => void connect()} disabled={connected || connecting}>{connected ? 'CONNECTED' : connecting ? 'CONNECTING…' : 'CONNECT DERIV'}</button>
      </section>

      {uncertainRef.current && <section className='speed-bot-dashboard__reconcile'>
        <button type='button' onClick={reconcileHistory} disabled={!connected || reconciliationChecking}>{reconciliationChecking ? 'CHECKING DERIV…' : 'RECONCILE CONTRACT HISTORY'}</button>
        <p>Check Deriv open positions and transaction history before clearing a previous-order safety lock.</p>
      </section>}

      <section className='speed-bot-dashboard__settings'>
        <label>DERIV ACCOUNT<select value={accountMode} disabled={connected || connecting || running} onChange={event => setAccountMode(event.target.value as 'demo' | 'real')}><option value='demo'>Demo</option><option value='real'>Real</option></select></label>
        <label>VOLATILITY MARKET<select value={symbol} disabled={running || connected} onChange={event => setSymbol(event.target.value)}>{SNIPER_MARKETS.map(market => <option key={market} value={market}>{market}</option>)}</select></label>
        <label>STAKE ({currency})<input type='number' min='0.01' step='0.01' value={stake} disabled={running} onChange={event => setStake(event.target.value)} /></label>
        <label>TAKE PROFIT ({currency})<input type='number' min='0.01' step='0.01' value={takeProfit} disabled={running} onChange={event => setTakeProfit(event.target.value)} /></label>
        <label>MAX LOSS ({currency})<input type='number' min='0.01' step='0.01' value={stopLoss} disabled={running} onChange={event => setStopLoss(event.target.value)} /></label>
        <label>MAX TRADES<input type='number' min='1' max='100' value={maxTrades} disabled={running} onChange={event => setMaxTrades(event.target.value)} /></label>
      </section>

      <div className='speed-bot-dashboard__actions'>
        <button type='button' className='is-start' onClick={start} disabled={!connected || running}>▶ START</button>
        <button type='button' className='is-stop' onClick={stopButton} disabled={!running}>■ STOP</button>
      </div>
      {error && <p role='alert' className='speed-bot-dashboard__error'>{error}</p>}

      {(stage === 'scanning' || stage === 'proposal') && running && <section className='speed-bot-dashboard__scanner' role='status' aria-live='polite'>
        <small>DERIV LIVE MARKET SCANNER</small>
        <div className='speed-bot-dashboard__radar'><div className='speed-bot-dashboard__radar-ring' /><div className='speed-bot-dashboard__radar-core'>↗</div></div>
        <h2>VERIFYING MARKET SIGNAL</h2>
        <p>Checking 60–100 live Deriv prices across trend, momentum and tick pressure. No signal means no trade.</p>
        <span>LIVE MARKET SCAN · {symbol}</span>
      </section>}

      <section className='speed-bot-dashboard__execution' aria-live='polite'>
        <div className='speed-bot-dashboard__execution-head'><small>TRADE EXECUTION</small><span>{running ? 'ACTIVE' : 'STANDBY'}</span></div>
        {direction && (running || stage !== 'idle') && <div className='speed-bot-dashboard__upcoming'>
          <small>UPCOMING</small><strong className={direction === 'RISE' ? 'is-rise' : 'is-fall'}>{direction}</strong>
          <span>{direction === 'RISE' ? '▲' : '▼'} NEXT ONE-TICK CONTRACT</span>
        </div>}
        {stage === 'buy' && <div className='speed-bot-dashboard__purchasing'><i />PURCHASING…</div>}
        {stage === 'contract' && <div className='speed-bot-dashboard__purchasing is-confirmed'>PURCHASE CONFIRMED · MONITORING TRADE</div>}
        {lastResult && <div className={'speed-bot-dashboard__result seven7-result-fade ' + (lastResult === 'WIN' ? 'is-win' : 'is-loss')}>
          {lastResult === 'WIN' ? '🏆 WIN' : 'LOSS'}
        </div>}
        {!running && stage === 'idle' && !lastResult && <p className='speed-bot-dashboard__waiting'>Press START to begin the live direction scan</p>}
        {running && stage === 'scanning' && <p className='speed-bot-dashboard__waiting'>Waiting for a fresh direction signal · no trade submitted yet</p>}
      </section>

      <section className='speed-bot-dashboard__stats'>
        <article><small>TRADES</small><strong>{tradeCount}</strong></article>
        <article><small>WINS</small><strong className='is-win-text'>{wins}</strong></article>
        <article><small>LOSSES</small><strong className='is-loss-text'>{losses}</strong></article>
        <article><small>P / L</small><strong className={net >= 0 ? 'is-win-text' : 'is-loss-text'}>{money(net, currency)}</strong></article>
      </section>

      <section className='speed-bot-dashboard__market'>
        <div><small>LIVE MARKET · {symbol}</small><strong>{latestQuote}</strong></div>
        <div><small>SESSION LIMIT</small><strong>{tradeCount} / {maxTrades}</strong></div>
        <p>One confirmed Rise or Fall contract at a time. Every entry requires a fresh Deriv-data signal; previous trade results never determine direction.</p>
      </section>

      <section className='speed-bot-dashboard__history'>
        <div className='speed-bot-dashboard__history-head'><small>SETTLED TRADES</small><span>{history.length} RECORDS</span></div>
        {history.length ? history.slice(0, 10).map(item => <div className='speed-bot-dashboard__history-row' key={item.contractId}>
          <span>{item.direction} · {item.status}</span><strong className={item.profit >= 0 ? 'is-win-text' : 'is-loss-text'}>{money(item.profit, currency)}</strong>
        </div>) : <p>No settled trades yet.</p>}
      </section>
      <footer className='speed-bot-dashboard__footer'>SEVEN 7 · SPEED BOT · DEMO EXECUTION ONLY</footer>
    </main>
    </>
  );
}

type BoundaryState = { error: Error | null };
class SniperDashboardErrorBoundary extends React.Component<React.PropsWithChildren, BoundaryState> {
  state: BoundaryState = { error: null };
  static getDerivedStateFromError(error: Error): BoundaryState { return { error }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) { console.error('[Speed Bot Auto Rise / Fall] Dashboard render failed.', error, info.componentStack); }
  render() {
    if (this.state.error) return <main className='smart-trader sniper-smart-trader' role='alert' style={{ minHeight: '60vh', padding: 24, color: '#172033', background: '#f7f9fc' }}><h1>Speed Bot Auto Rise / Fall paused safely</h1><p>The dashboard encountered a display error. No new purchase can be initiated from this screen.</p><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', padding: 12, borderRadius: 10, background: '#fff', border: '1px solid #dce5ef' }}>{this.state.error.message}</pre><button type='button' onClick={() => window.location.reload()} style={{ padding: '12px 18px', border: 0, borderRadius: 10, background: '#4338ca', color: '#fff', fontWeight: 800 }}>Reload Speed Bot Auto Rise / Fall</button></main>;
    return this.props.children;
  }
}

export default function SniperDigitMatchDashboard() {
  return <SniperDashboardErrorBoundary><SpeedBotAutoRiseFallContent /></SniperDashboardErrorBoundary>;
}
