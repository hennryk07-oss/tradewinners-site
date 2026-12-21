import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClassicBotEntryRotation, canExecuteDiffers9Purchase, createDiffers9ExecutionSignal, isValidDiffers9BuyConfirmation, recognizeLastDigit, resolveTickPipSize, validateDiffers9Proposal, analyzeThreeTickDirection, type Differs9ExecutionSignal } from './classic-bot-signal-engine';
import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';
import { ClassicBotMultiMarketScanner, CLASSIC_BOT_MARKETS } from './classic-bot-multi-market-scanner';
import { CLASSIC_BOT_BARRIER, CLASSIC_BOT_CONTRACT_TYPE } from '@/trading/classic-bot-contract-policy';
import { PayoutOptimizationEngine, RiskProtectionEngine, SniperBarrierEngine, TimingEngine, VolatilityIntelligenceEngine } from './classic-bot-digit-engines';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import type { ClassicBotContractType } from '@/trading/classic-bot-contract-policy';
import './classic-bot-dashboard.scss';
import TargetProfitCelebration from './target-profit-celebration';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
const MARKETS = [...CLASSIC_BOT_MARKETS];
type Stage = 'idle' | 'scanning' | 'proposal' | 'buy' | 'contract' | 'recovering' | 'complete';
type Trade = { id: string; symbol: string; target: number; contractType: ClassicBotContractType; stake: number; profit: number | null; status: 'OPEN' | 'WON' | 'LOST'; time: string };
type Meta = { type: 'balance' | 'contracts' | 'proposal' | 'buy' | 'portfolio' | 'monitor' | 'history' | 'ticks'; symbol?: string; target?: number; contractType?: ClassicBotContractType; requestedAt?: number; signalEpoch?: number; signalDigit?: number; duration?: number };

const money = (value: number, currency: string) => (value >= 0 ? '+' : '') + value.toFixed(2) + ' ' + currency;

function playClassicLossSound(context: AudioContext | null): void {
  if (!context || context.state !== 'running') return;
  const notes = [440, 349, 262];
  const startAt = context.currentTime;
  notes.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = startAt + index * 0.18;
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.12, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.25);
  });
}
export default function ClassicBotDashboard() {
  const [symbol, setSymbol] = useState('1HZ10V');
  const [stake, setStake] = useState('0.35');
  const [takeProfit, setTakeProfit] = useState('5.00');
  const [maxTrades, setMaxTrades] = useState('15');
  const [signalCountdown, setSignalCountdown] = useState<number | null>(null);
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>('demo');
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [availableContracts, setAvailableContracts] = useState<string[]>([]);
  const [marketDirectionStatus, setMarketDirectionStatus] = useState('');
  const [liveIntelligence, setLiveIntelligence] = useState<{ digit: number | null; sampleSize: number; observedOver2Rate: number; analysisScore: number; currentRunLength: number; repeatedPairs: Array<{ pattern: string; count: number }>; repeatedTriples: Array<{ pattern: string; count: number }>; autoSelectedDigit: number | null; recentDigits: number[] } | null>(null);
  const [strongestMarket, setStrongestMarket] = useState<{ symbol: string; score: number; observedRate: number; sampleSize: number } | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [aiPrediction, setAiPrediction] = useState<number | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [running, setRunning] = useState(false);
  const [, setStatus] = useState('Connect Deriv to prepare your Lite Bot session.');
  const [error, setError] = useState('');
  const [trades, setTrades] = useState<Trade[]>([]);
  const [sessionNet, setSessionNet] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activityView, setActivityView] = useState(false);
  const [martingaleEnabled, setMartingaleEnabled] = useState(false);
  const [targetProfitDialogOpen, setTargetProfitDialogOpen] = useState(false);
  const martingaleEnabledRef = useRef(false);
  const martingaleStepRef = useRef(0);
  martingaleEnabledRef.current = martingaleEnabled;
  const audioContextRef = useRef<AudioContext | null>(null);
  const winAudioRef = useRef<HTMLAudioElement | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const accountRef = useRef<DerivAccount | null>(null);
  const reqRef = useRef(0);
  const metaRef = useRef(new Map<number, Meta>());
  const runningRef = useRef(false);
  const stageRef = useRef<Stage>('idle');
  const symbolRef = useRef(symbol);
  const stakeRef = useRef(stake);
  const marketScannerRef = useRef(new ClassicBotMultiMarketScanner());
  const entryRotationRef = useRef(new ClassicBotEntryRotation());
  // Shared intelligence is observational only; Lite Bot's own strategy engine remains authoritative.
  const sharedIntelligenceRef = useRef(new TradeIntegrityGuard());
  const availableMarketsRef = useRef(new Set<string>());
  const pendingMarketRef = useRef<string | null>(null);
  const sniperTimingRef = useRef(new ClassicBotSniperTimingEngine());
  const barrierEngineRef = useRef(new SniperBarrierEngine());
  const timingEngineRef = useRef(new TimingEngine());
  const volatilityEngineRef = useRef(new VolatilityIntelligenceEngine());
  const payoutEngineRef = useRef(new PayoutOptimizationEngine());
  const riskEngineRef = useRef(new RiskProtectionEngine());
  const consecutiveLossesRef = useRef(0);
  const pendingSignalRef = useRef<Differs9ExecutionSignal | null>(null);
  const postLossAnalysisRef = useRef<{ symbol: string; quotes: number[] } | null>(null);
  const activeContractTypeRef = useRef<ClassicBotContractType>(CLASSIC_BOT_CONTRACT_TYPE);
  const predictedDigitRef = useRef<number | null>(null);
  const lastEpochRef = useRef<number | null>(null);
  const latestTickEpochRef = useRef<number | null>(null);
  const pendingTargetRef = useRef<number | null>(null);
  const pendingProposalRef = useRef<any>(null);
  const pendingBuyRef = useRef<number | null>(null);
  const activeContractRef = useRef<string | null>(null);
  const uncertainRef = useRef(false);
  const actionTimerRef = useRef<number | null>(null);
  const signalCountdownTimerRef = useRef<number | null>(null);
  const countdownRemainingRef = useRef(5);
  const countdownArmedRef = useRef(false);
  const settledRef = useRef(0);
  const sessionNetRef = useRef(0);
  const takeProfitRef = useRef(5);
  takeProfitRef.current = Number(takeProfit);
  const maxTradesRef = useRef(15);
  maxTradesRef.current = Number(maxTrades);
  const balanceRef = useRef<number | null>(null);
  const currencyRef = useRef('USD');
  const latestTickDigitRef = useRef<number | null>(null);
  const lastExecutedTickEpochRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const unmountedRef = useRef(false);
  const connectRef = useRef<(() => Promise<void>) | null>(null);
  const scheduleReconnect = () => {
    const delays = [1000, 2000, 4000];
    if (unmountedRef.current || reconnectTimerRef.current !== null) return;
    const delay = delays[reconnectAttemptsRef.current];
    if (delay === undefined) {
      setStatus('Automatic reconnection attempts are exhausted. Reconnect Deriv manually; trading remains paused.');
      return;
    }
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      if (unmountedRef.current) return;
      reconnectAttemptsRef.current += 1;
      setStatus('Deriv connection lost. Reconnecting (' + reconnectAttemptsRef.current + '/3)… Trading remains paused until you press START.');
      void connectRef.current?.();
    }, delay);
  };

  symbolRef.current = symbol;
  stakeRef.current = stake;

  const setStageSafe = (next: Stage) => { stageRef.current = next; setStage(next); };
  const validateBackendContract = async (action: 'prediction' | 'proposal' | 'proposal_received' | 'buy' | 'buy_confirmed' | 'outcome', market: string, epoch: number, proposalId?: string, price?: number, outcome?: { result: string; profit: number }, contractType: ClassicBotContractType = CLASSIC_BOT_CONTRACT_TYPE, barrier: number = CLASSIC_BOT_BARRIER): Promise<boolean> => {
    const auth = getAuthInfo();
    if (!auth?.access_token || !accountRef.current) return false;
    try {
      const response = await fetch('/api/classic-bot/guard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.access_token },
        body: JSON.stringify({
          action, account_id: accountRef.current.account_id, symbol: market,
          contract_type: contractType, barrier,
          signal_epoch: epoch, ...(action === 'buy' ? { proposal_id: proposalId, price } : {}), ...(action === 'outcome' ? outcome : {}),
        }),
      });
      const result = await response.json() as { accepted?: boolean; contract_type?: string; barrier?: number };
      return response.ok && result.accepted === true && result.contract_type === contractType && result.barrier === barrier;
    } catch { return false; }
  };

  const send = useCallback((payload: Record<string, unknown>, meta?: Meta) => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const req_id = ++reqRef.current;
    if (meta) metaRef.current.set(req_id, meta);
    try { ws.send(JSON.stringify({ ...payload, req_id })); return req_id; }
    catch { metaRef.current.delete(req_id); return null; }
  }, []);

  const stopActionTimer = () => { if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current); actionTimerRef.current = null; };
  const clearSignalCountdown = () => {
    if (signalCountdownTimerRef.current !== null) window.clearInterval(signalCountdownTimerRef.current);
    signalCountdownTimerRef.current = null;
    setSignalCountdown(null);
    countdownArmedRef.current = false;
  };
  const beginSignalCountdown = () => {
    if (signalCountdownTimerRef.current !== null || countdownArmedRef.current) return;
    countdownRemainingRef.current = 5;
    setSignalCountdown(5);
    setStatus('SIGNAL FOUND · 5-second entry countdown. Waiting for a fresh live entry tick before requesting a quote.');
    signalCountdownTimerRef.current = window.setInterval(() => {
      countdownRemainingRef.current -= 1;
      const next = countdownRemainingRef.current;
      setSignalCountdown(next > 0 ? next : 0);
      if (next <= 0) {
        if (signalCountdownTimerRef.current !== null) window.clearInterval(signalCountdownTimerRef.current);
        signalCountdownTimerRef.current = null;
        countdownArmedRef.current = true;
        setStatus('Countdown complete · signal armed. Waiting for the next fresh qualifying live tick.');
      }
    }, 1000);
  };
  const pause = (message: string) => {
    clearSignalCountdown();
    runningRef.current = false;
    setRunning(false);
    if (stageRef.current === 'scanning' || stageRef.current === 'proposal' || stageRef.current === 'recovering') { setStageSafe('idle'); setAiPrediction(null); pendingTargetRef.current = null; pendingSignalRef.current = null; pendingMarketRef.current = null; sniperTimingRef.current.clear(); }
    setStatus(message);
  };
  const connect = useCallback(async () => {
    if (connecting || connected) return;
    setConnecting(true);
    setError('');
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to', '/lite-bot');
        await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv session expired. Reconnect and authorize again.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      // A previous bot/page may have left an in-flight account-list promise tied to an older OAuth token.
      // Force this Lite Bot connection attempt to use the currently authorized Deriv session.
      DerivWSAccountsService.clearCache();
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const preferredId = localStorage.getItem('active_loginid');
      const selected = accounts.find(item => item.account_type === accountMode && item.account_id === preferredId)
        || accounts.find(item => item.account_type === accountMode);
      if (!selected) throw new Error('No authorized ' + accountMode.toUpperCase() + ' Deriv account was found.');
      accountRef.current = selected;
      const lockKey = 'seven7-classic-bot:' + selected.account_id;
      const pendingPurchase = localStorage.getItem(lockKey + ':pending') === '1';
      const openContractId = localStorage.getItem(lockKey + ':open');
      // Recovery strategy is session state, not a permanent account preference.
      // Restore it only when reconciling an actual pending/open Deriv contract.
      localStorage.removeItem(lockKey + ':recovery-mode');
      const restoredContractType = localStorage.getItem(lockKey + ':contract-type');
      const restoredBarrier = Number(localStorage.getItem(lockKey + ':barrier'));
      const lastExecutedTick = Number(localStorage.getItem(lockKey + ':last-tick:' + symbolRef.current));
      uncertainRef.current = pendingPurchase;
      lastExecutedTickEpochRef.current = Number.isSafeInteger(lastExecutedTick) && lastExecutedTick > 0 ? lastExecutedTick : null;
      if (openContractId) {
        activeContractRef.current = openContractId;
        activeContractTypeRef.current = restoredContractType === 'DIGITUNDER' || restoredContractType === 'DIGITOVER' ? restoredContractType : CLASSIC_BOT_CONTRACT_TYPE;
        pendingTargetRef.current = restoredBarrier === (activeContractTypeRef.current === 'DIGITUNDER' ? 8 : 2) ? restoredBarrier : CLASSIC_BOT_BARRIER;
      }
      setAccount(selected);
      setCurrency(selected.currency || 'USD');
      currencyRef.current = selected.currency || 'USD';
      const url = await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token, selected.account_id);
      const ws = new WebSocket(url);
      socketRef.current = ws;
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        setConnected(true);
        setConnecting(false);
        if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
        setStatus(uncertainRef.current
          ? 'An earlier Lite Bot purchase is unresolved. Check Deriv history before unlocking.'
          : activeContractRef.current
            ? 'Deriv reconnected. Restoring the open contract monitor; new trades remain paused until this contract settles.'
            : 'Deriv connected. Checking balance and contract availability.');
        send({ balance: 1, subscribe: 1 }, { type: 'balance' });
        for (const market of MARKETS) {
          send({ contracts_for: market }, { type: 'contracts', symbol: market });
          send({ ticks_history: market, count: 500, end: 'latest', style: 'ticks' }, { type: 'history', symbol: market });
          send({ ticks: market, subscribe: 1 }, { type: 'ticks', symbol: market });
        }
        if (activeContractRef.current) {
          const restoredMonitorReq = send({ proposal_open_contract: 1, contract_id: Number(activeContractRef.current), subscribe: 1 }, { type: 'monitor' });
          if (restoredMonitorReq === null) {
            uncertainRef.current = true;
            pause('Could not restore the open contract monitor after reconnect. Trading remains locked; reconcile Deriv history.');
          }
        }
      };
      ws.onmessage = async event => {
        if (socketRef.current !== ws) return;
        let msg: any;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        const req = Number(msg.req_id);
        const meta = metaRef.current.get(req);
        if (msg.error) {
          metaRef.current.delete(req);
          if (meta?.type === 'proposal') {
            stopActionTimer();
            pendingTargetRef.current = null;
            pendingSignalRef.current = null;
            pendingMarketRef.current = null;
            sniperTimingRef.current.clear();
            setAiPrediction(null);
            setStageSafe('scanning');
            setStatus('Deriv rejected the quote. Lite Bot remains armed and will check the next fresh live tick.');
          } else if (meta?.type === 'buy' || stageRef.current === 'buy') {
            uncertainRef.current = true;
            pause('Purchase acknowledgement was ambiguous. Trading locked; check Deriv contract history before restarting.');
          } else if (meta?.type === 'monitor') {
            uncertainRef.current = true;
            pause('Deriv could not restore contract monitoring. Trading remains locked until contract history is reconciled.');
          } else {
            setError(String(msg.error.message || 'Deriv request failed.'));
            if (meta?.type === 'contracts') {
              if (meta.symbol) availableMarketsRef.current.delete(meta.symbol);
              if (!meta.symbol || meta.symbol === symbolRef.current) setAvailableContracts([]);
            }
            if (meta?.type === 'portfolio') setReconciling(false);
          }
          return;
        }
        if (msg.msg_type === 'portfolio' && meta?.type === 'portfolio') {
          metaRef.current.delete(req);
          setReconciling(false);
          const openContracts = Array.isArray(msg.portfolio?.contracts) ? msg.portfolio.contracts : [];
          if (openContracts.length > 0) {
            setStatus('Deriv reports ' + openContracts.length + ' open contract(s). Wait for them to settle, then reconcile again.');
            return;
          }
          const confirmed = window.confirm('Deriv reports no open contracts. Check Deriv transaction history and confirm there is no unconfirmed Lite Bot purchase before unlocking.');
          if (!confirmed) { setStatus('Safety lock retained. Check Deriv transaction history before trying again.'); return; }
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.removeItem(lockKey + ':pending');
          localStorage.removeItem(lockKey + ':open');
          localStorage.removeItem(lockKey + ':contract-type');
          localStorage.removeItem(lockKey + ':barrier');
          localStorage.removeItem(lockKey + ':recovery-mode');
          uncertainRef.current = false;
          activeContractRef.current = null;
          activeContractTypeRef.current = CLASSIC_BOT_CONTRACT_TYPE;
          pendingBuyRef.current = null;
          pendingTargetRef.current = null;
          predictedDigitRef.current = null;
          pendingProposalRef.current = null;
          setAiPrediction(null);
          setTrades([]);
          setSessionNet(0);
          sessionNetRef.current = 0;
          settledRef.current = 0;
          runningRef.current = false;
          setRunning(false);
          setStageSafe('idle');
          stopActionTimer();
          setError('');
          setStatus('Contract check complete. Previous pending display cleared. Press START to begin a fresh session of ' + maxTradesRef.current + ' trades.');
        }
        if (msg.msg_type === 'balance' && msg.balance) {
          const value = Number(msg.balance.balance);
          if (Number.isFinite(value)) { balanceRef.current = value; setBalance(value); }
          if (msg.balance.currency) { currencyRef.current = String(msg.balance.currency); setCurrency(currencyRef.current); }
        }
        if (msg.msg_type === 'contracts_for' && meta?.type === 'contracts') {
          metaRef.current.delete(req);
          const market = String(meta.symbol || '');
          const available = msg.contracts_for?.available || [];
          const contractTypes = available.map((item: any) => String(item.contract_type || '')).filter(Boolean);
          if (contractTypes.includes('DIGITOVER')) availableMarketsRef.current.add(market);
          else availableMarketsRef.current.delete(market);
          if (market === symbolRef.current) setAvailableContracts(contractTypes);
          setStatus('Background market scan ready: ' + availableMarketsRef.current.size + '/' + MARKETS.length + ' indices support the selected digit contract.');
        }
        if (msg.msg_type === 'history' && msg.history && Array.isArray(msg.history.prices) && Array.isArray(msg.history.times) && meta?.type === 'history') {
          metaRef.current.delete(req);
          const market = String(meta.symbol || '');
          if (!MARKETS.includes(market as typeof MARKETS[number])) return;
          const prices = msg.history.prices;
          const times = msg.history.times;
          const inferredPip = Math.max(0, ...prices.map((value: unknown) => {
            const raw = String(value);
            return raw.includes('.') ? raw.split('.')[1].length : 0;
          }));
          const pip = resolveTickPipSize(msg.history.pip_size ?? msg.pip_size, inferredPip) ?? inferredPip;
          const seeded = prices.map((value: unknown, index: number) => ({
            digit: recognizeLastDigit(Number(value), pip),
            epoch: Number(times[index]),
          })).filter((item: { digit: number | null; epoch: number }) =>
            item.digit !== null && Number.isInteger(item.epoch)
          );
          if (seeded.length) {
            marketScannerRef.current.seed(market, seeded.map((item: { digit: number | null; epoch: number }) => ({ digit: Number(item.digit), epoch: item.epoch })), pip);
            setStatus('Loaded ' + seeded.length + ' real Deriv ticks for ' + market + '. Digit-pattern intelligence is warming up across all ' + MARKETS.length + ' indices; trades remain limited to your selected market.');
          }
        }
        if (msg.msg_type === 'tick' && msg.tick?.symbol) {
          const market = String(msg.tick.symbol);
          if (!MARKETS.includes(market as typeof MARKETS[number])) return;
          const price = Number(msg.tick.quote);
          const epoch = Number(msg.tick.epoch);
          if (!timingEngineRef.current.isFresh(epoch)) return;
          const processedTick = marketScannerRef.current.processTick(market, price, msg.tick.pip_size, epoch);
          if (processedTick) {
            // Feed central background intelligence while keeping the fixed
            // Digit 1 → Over 2 proposal-to-BUY path event-driven.
            sharedIntelligenceRef.current.observeTick({ symbol: market, quote: price, epoch, digit: processedTick.digit });
          }
          const digit = processedTick?.digit ?? null;
          if (digit === null) return;
          const snapshot = marketScannerRef.current.snapshot(market);
          latestTickEpochRef.current = snapshot.epoch;
          latestTickDigitRef.current = snapshot.digit;
          if (market === symbolRef.current) {
            setLiveIntelligence({ ...snapshot, recentDigits: marketScannerRef.current.recentDigits(market, 24) });
          }

          // Rank the ten markets only from fresh, real Deriv observations. A market
          // must have 80+ ticks and at least 75% observed digits above barrier 2.
          const rankedMarkets = MARKETS.map(candidate => {
            const candidateSnapshot = marketScannerRef.current.snapshot(candidate);
            const score = volatilityEngineRef.current.score({
              symbol: candidate,
              observedRate: candidateSnapshot.observedOver2Rate,
              sampleSize: candidateSnapshot.sampleSize,
              available: availableMarketsRef.current.has(candidate),
              epoch: candidateSnapshot.epoch,
            });
            return score === null ? null : {
              symbol: candidate, score,
              observedRate: candidateSnapshot.observedOver2Rate,
              sampleSize: candidateSnapshot.sampleSize,
            };
          }).filter((candidate): candidate is { symbol: string; score: number; observedRate: number; sampleSize: number } => candidate !== null)
            .sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
          const strongest = rankedMarkets[0] ?? null;
          setStrongestMarket(current => {
            if (!strongest) return current === null ? current : null;
            return current && current.symbol === strongest.symbol && current.score === strongest.score &&
              current.observedRate === strongest.observedRate && current.sampleSize === strongest.sampleSize
              ? current : strongest;
          });

          const postLoss = postLossAnalysisRef.current;
          if (runningRef.current && strongest && !postLoss && !uncertainRef.current && !activeContractRef.current &&
              pendingBuyRef.current === null && symbolRef.current !== strongest.symbol) {
            symbolRef.current = strongest.symbol;
            setSymbol(strongest.symbol);
            setMarketDirectionStatus('Weak index skipped · automatically selected strongest qualified index ' + strongest.symbol);
          }

          if (!runningRef.current || stageRef.current !== 'scanning' || uncertainRef.current ||
              activeContractRef.current || pendingBuyRef.current !== null) return;

          // Finish the existing three-fresh-tick post-loss check on its original
          // market before allowing automatic market rotation to resume.
          if (postLoss) {
            if (postLoss.symbol !== market) return;
            const quotes = [...postLoss.quotes, price].slice(-3);
            postLossAnalysisRef.current = { symbol: market, quotes };
            if (quotes.length < 3) {
              setMarketDirectionStatus('Post-loss check · collecting live tick ' + quotes.length + '/3');
              return;
            }
            const direction = analyzeThreeTickDirection(quotes);
            if (direction === null) return;
            if (direction === 'FLAT') {
              postLossAnalysisRef.current = { symbol: market, quotes: quotes.slice(-2) };
              setMarketDirectionStatus('Post-loss check · market flat; checking the next fresh tick');
              return;
            }
            postLossAnalysisRef.current = null;
            setMarketDirectionStatus('Post-loss 3-tick direction checked: ' + direction + ' · Over 2 only · waiting for digit 1');
            return;
          }

          if (!strongest) return;
          // A fresh tick from a weaker market can never arm a proposal or purchase.
          if (market !== strongest.symbol || market !== symbolRef.current || !availableMarketsRef.current.has(market)) return;
          if (!entryRotationRef.current.accepts(digit) || !processedTick?.triggerReady) return;
          if (!countdownArmedRef.current) { beginSignalCountdown(); return; }
          clearSignalCountdown();
          const executionSignal = createDiffers9ExecutionSignal(digit, epoch);
          if (executionSignal === null) return;
          const contractType: ClassicBotContractType = CLASSIC_BOT_CONTRACT_TYPE;
          const barrier = executionSignal.target;
          const selectedDuration = 3;
          if (!barrierEngineRef.current.validate(contractType, barrier)) return;
          const signalCreatedAt = Date.now();
          if (!sniperTimingRef.current.arm({ symbol: market, target: barrier, contractType, digit, epoch, createdAt: signalCreatedAt })) return;
          pendingSignalRef.current = executionSignal;
          pendingMarketRef.current = market;
          pendingTargetRef.current = barrier;
          predictedDigitRef.current = digit;
          lastExecutedTickEpochRef.current = Number(localStorage.getItem('seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown') + ':last-tick:' + market)) || null;
          setAiPrediction(null);
          setStageSafe('proposal');
          if (!barrierEngineRef.current.validate(contractType, barrier)) {
            pendingSignalRef.current = null; pendingMarketRef.current = null; pendingTargetRef.current = null;
            sniperTimingRef.current.clear(); setAiPrediction(null); setStageSafe('scanning');
            setStatus('Contract guard rejected the selected Lite Bot contract. No proposal or purchase was sent.');
            return;
          }
          setStatus('Live Deriv analysis confirmed entry digit 1 on ' + market + '. Preparing 3-tick Digit Over 2.');
          const proposalStake = Number((Number(stakeRef.current) * (martingaleEnabledRef.current ? Math.pow(1.5, martingaleStepRef.current) : 1)).toFixed(2));
          if (!Number.isFinite(proposalStake) || proposalStake <= 0 || !riskEngineRef.current.canStart(proposalStake, balanceRef.current)) { pause('The next Martingale stake exceeds the available balance or risk limit. Reduce the base stake or turn Martingale OFF.'); return; }
          const proposalPayload: Record<string, unknown> = { proposal: 1, amount: proposalStake, basis: 'stake', contract_type: contractType, barrier: String(barrier), currency: currencyRef.current, duration: selectedDuration, duration_unit: 't', underlying_symbol: market };
          const requestedAt = Date.now();
          const proposalReq = send(proposalPayload, { type: 'proposal', symbol: market, target: barrier, contractType, requestedAt, signalEpoch: epoch, signalDigit: digit, duration: selectedDuration });
          if (proposalReq === null) { pendingSignalRef.current = null; pendingMarketRef.current = null; sniperTimingRef.current.clear(); pause('Could not request a 3-tick Over 2 quote. No purchase was sent.'); return; }
          stopActionTimer();
          actionTimerRef.current = window.setTimeout(() => { if (stageRef.current === 'proposal') { pendingTargetRef.current = null; pendingSignalRef.current = null; pendingMarketRef.current = null; sniperTimingRef.current.clear(); setAiPrediction(null); setStageSafe('scanning'); setStatus('Quote response was too slow. No late purchase was sent; waiting for the next fresh digit 1 on the selected market.'); } }, 2500);
        }
        if (msg.msg_type === 'proposal' && meta?.type === 'proposal') {
          metaRef.current.delete(req);
          stopActionTimer();
          const proposal = msg.proposal;
          const target = Number(meta.target);
          const ask = Number(proposal?.ask_price);
          const payout = Number(proposal?.payout);
          const echo = msg.echo_req || {};
          const requestedAt = Number(meta.requestedAt || 0);
          const responseAgeMs = requestedAt > 0 ? Date.now() - requestedAt : Number.POSITIVE_INFINITY;
          
          const echoedSymbol = proposal?.underlying_symbol ?? proposal?.contract_details?.underlying ?? echo.underlying_symbol;
          const echoedType = proposal?.contract_type ?? proposal?.contract_details?.contract_type ?? echo.contract_type;
          // Deriv's proposal response may omit valid_to; validate freshness from the request/response round trip.
          const signalDigit = Number(meta.signalDigit);
          const signalMarket = String(meta.symbol || '');
          const latestMarketTick = marketScannerRef.current.snapshot(signalMarket);
          const requestedDuration = Number(meta.duration);
          const echoedDuration = Number(echo.duration ?? proposal?.duration);
          const durationValid = requestedDuration === 3 && echoedDuration === 3;
          const proposalValid = validateDiffers9Proposal({
            proposalId: proposal?.id,
            target,
            barrier: Number(proposal?.barrier ?? echo.barrier),
            contractType: String(echoedType || ''),
            symbol: String(echoedSymbol || ''),
            expectedSymbol: signalMarket,
            signalDigit,
            latestDigit: latestMarketTick.digit,
            latestEpoch: latestMarketTick.epoch,
            signalEpoch: Number(meta.signalEpoch),
            responseAgeMs,
            ask,
            minStake: 0.01,
            maxStake: Number(stakeRef.current),
            payout,
            balance: balanceRef.current,
          });
          const timingDecision = sniperTimingRef.current.validateProposal({
            symbol: signalMarket,
            target,
            digit: signalDigit,
            epoch: Number(meta.signalEpoch),
            contractType: meta.contractType,
            latestDigit: latestMarketTick.digit,
            latestEpoch: latestMarketTick.epoch,
            requestedAt,
            nowMs: Date.now(),
          });
          const valid = proposalValid && durationValid && timingDecision.accepted && payoutEngineRef.current.accepts(ask, payout) && barrierEngineRef.current.validate(echoedType, proposal?.barrier ?? echo.barrier ?? CLASSIC_BOT_BARRIER);
          if (!runningRef.current || stageRef.current !== 'proposal') {
            pendingTargetRef.current = null;
            pendingSignalRef.current = null;
            pendingMarketRef.current = null;
            sniperTimingRef.current.clear();
            setAiPrediction(null);
            setStageSafe('idle');
            setStatus('Session stopped before quote approval. No purchase sent.');
            return;
          }
          if (!valid) {
            pendingTargetRef.current = null;
            pendingSignalRef.current = null;
            pendingMarketRef.current = null;
            sniperTimingRef.current.clear();
            setAiPrediction(null);
            setStageSafe('scanning');
            setStatus('Entry rejected by the timing/quote guard: ' + (timingDecision.reason || 'Deriv proposal did not match the frozen target or market.') + ' No purchase was sent; waiting for the next fresh digit 1.');
            return;
          }
          const finalSignal = pendingSignalRef.current;
          const finalMarket = String(meta.symbol || '');
          const finalMarketTick = marketScannerRef.current.snapshot(finalMarket);
          const finalPurchaseGuard = finalSignal !== null && finalSignal.target === target && canExecuteDiffers9Purchase({ signal: finalSignal, latestDigit: finalMarketTick.digit, latestEpoch: finalMarketTick.epoch, lastExecutedEpoch: lastExecutedTickEpochRef.current });
          if (!finalPurchaseGuard) {
            pendingTargetRef.current = null;
            pendingSignalRef.current = null;
            pendingMarketRef.current = null;
            sniperTimingRef.current.clear();
            setAiPrediction(null);
            setStageSafe('scanning');
            setStatus('Fixed Over 2 barrier or duplicate-tick check rejected this purchase. Waiting for the next fresh live tick.');
            return;
          }
          if (!barrierEngineRef.current.validate(meta.contractType || CLASSIC_BOT_CONTRACT_TYPE, target)) {
            pendingTargetRef.current = null; pendingSignalRef.current = null; pendingMarketRef.current = null;
            sniperTimingRef.current.clear(); setAiPrediction(null); setStageSafe('scanning');
            setStatus('Fixed Over 2 contract guard rejected the signal. No purchase was sent; continuing the scan.');
            return;
          }
          // Do not wait on a second HTTP account-verification round trip after
          // Deriv has already returned a fresh, matching proposal. The authenticated
          // Deriv WebSocket remains the execution authority; the server event is
          // recorded asynchronously after BUY is sent so it cannot turn a live
          // three-tick signal into a late purchase.
          const purchaseTick = marketScannerRef.current.snapshot(finalMarket);
          const purchaseTiming = sniperTimingRef.current.validateProposal({
            symbol: finalMarket,
            target,
            digit: signalDigit,
            epoch: Number(meta.signalEpoch),
            latestDigit: purchaseTick.digit,
            latestEpoch: purchaseTick.epoch,
            requestedAt,
            contractType: meta.contractType,
            nowMs: Date.now(),
          });
          const purchaseGuard = finalSignal !== null && canExecuteDiffers9Purchase({ signal: finalSignal, latestDigit: purchaseTick.digit, latestEpoch: purchaseTick.epoch, lastExecutedEpoch: lastExecutedTickEpochRef.current });
          if (!purchaseTiming.accepted || !purchaseGuard || !barrierEngineRef.current.validate(meta.contractType || CLASSIC_BOT_CONTRACT_TYPE, target)) {
            pendingTargetRef.current = null; pendingSignalRef.current = null; pendingMarketRef.current = null;
            sniperTimingRef.current.clear(); setAiPrediction(null); setStageSafe('scanning');
            setStatus('Signal expired or changed before BUY. Stale Over 2 quote discarded; waiting for the next fresh qualifying digit.');
            return;
          }
          pendingProposalRef.current = proposal;
          setAiPrediction(signalDigit);
          setStageSafe('buy');
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.setItem(lockKey + ':pending', '1');
          lastExecutedTickEpochRef.current = Number(meta.signalEpoch);
          localStorage.setItem(lockKey + ':last-tick:' + finalMarket, String(meta.signalEpoch));
          const buyReq = send({ buy: proposal.id, price: ask }, { type: 'buy', symbol: finalMarket, target, contractType: meta.contractType || CLASSIC_BOT_CONTRACT_TYPE, signalEpoch: meta.signalEpoch, signalDigit });
          if (buyReq === null) {
            lastExecutedTickEpochRef.current = null;
            localStorage.removeItem(lockKey + ':last-tick:' + finalMarket);
            localStorage.removeItem(lockKey + ':pending');
            pause('Could not send the BUY request. No automatic retry was attempted.');
            return;
          }
          pendingBuyRef.current = buyReq;
          // Audit asynchronously: never hold an otherwise-valid live BUY behind
          // a slow Worker-to-Deriv account lookup or D1 journal write.
          void validateBackendContract('buy', finalMarket, Number(meta.signalEpoch), String(proposal.id), ask, undefined, meta.contractType || CLASSIC_BOT_CONTRACT_TYPE, target);
          stopActionTimer();
          actionTimerRef.current = window.setTimeout(() => { if (pendingBuyRef.current === buyReq) { uncertainRef.current = true; pause('BUY acknowledgement timed out. Trading locked; verify Deriv contract history before restarting.'); } }, 15000);
          setStatus('Fresh Digit 1 Over 2 signal accepted · proposal returned in ' + Math.round(timingDecision.proposalLatencyMs || 0) + ' ms · purchasing 3-tick contract.');
        }
        if (msg.msg_type === 'buy' && meta?.type === 'buy') {
          metaRef.current.delete(req);
          stopActionTimer();
          pendingBuyRef.current = null;
          const id = Number(msg.buy?.contract_id);
          const confirmedTarget = Number(meta.target);
          const confirmedDigit = Number(meta.signalDigit);
          const confirmedMarket = String(meta.symbol || '');
          const sniperPurchaseValid = sniperTimingRef.current.validatePurchase({
            symbol: confirmedMarket,
            target: confirmedTarget,
            digit: confirmedDigit,
            epoch: Number(meta.signalEpoch),
            contractType: meta.contractType,
            barrier: msg.buy?.barrier,
          });
          const confirmationValid = isValidDiffers9BuyConfirmation({
            contractId: id,
            target: confirmedTarget,
            signalDigit: confirmedDigit,
            contractType: meta.contractType,
            hasProposal: !!pendingProposalRef.current,
            barrier: msg.buy?.barrier,
          });
          if (!confirmationValid || !sniperPurchaseValid) {
            uncertainRef.current = true;
            pause('Deriv confirmation did not match the frozen signal or exact contract target. Trading locked for reconciliation.');
            return;
          }
          void validateBackendContract('buy_confirmed', confirmedMarket, Number(meta.signalEpoch), undefined, undefined, undefined, meta.contractType || CLASSIC_BOT_CONTRACT_TYPE, confirmedTarget);
          pendingSignalRef.current = null;
          pendingMarketRef.current = null;
          sniperTimingRef.current.clear();
          activeContractRef.current = String(id);
          activeContractTypeRef.current = meta.contractType || CLASSIC_BOT_CONTRACT_TYPE;
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.removeItem(lockKey + ':pending');
          localStorage.setItem(lockKey + ':open', String(id));
          localStorage.setItem(lockKey + ':contract-type', activeContractTypeRef.current);
          localStorage.setItem(lockKey + ':barrier', String(confirmedTarget));
          setTrades(old => [{ id: String(id), symbol: confirmedMarket, target: Number(meta.target), contractType: meta.contractType || CLASSIC_BOT_CONTRACT_TYPE, stake: Number(msg.buy?.buy_price || pendingProposalRef.current.ask_price), profit: null, status: 'OPEN' as const, time: new Date().toLocaleTimeString() }, ...old].slice(0, 10));
          setStageSafe('contract');
          setStatus('DIGIT OVER 2 · 3 TICKS purchased on ' + confirmedMarket + '. Monitoring settlement.');
          const monitorReq = send({ proposal_open_contract: 1, contract_id: id, subscribe: 1 }, { type: 'monitor' });
          if (monitorReq === null) {
            uncertainRef.current = true;
            pause('Contract purchase is confirmed, but settlement monitoring could not be opened. Trading locked; reconcile this contract.');
            return;
          }
          actionTimerRef.current = window.setTimeout(() => { if (activeContractRef.current === String(id)) { uncertainRef.current = true; pause('Contract settlement timed out. Check Deriv contract history before continuing.'); } }, 60000);
        }
        if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
          if (meta?.type === 'monitor') metaRef.current.delete(req);
          const contract = msg.proposal_open_contract;
          if (!activeContractRef.current || String(contract.contract_id) !== activeContractRef.current) return;
          const reportedBarrier = contract.barrier ?? contract.barrier_value;
          const reportedType = contract.contract_type;
          const contractMismatch = (reportedType !== undefined && reportedType !== activeContractTypeRef.current) ||
            (reportedBarrier !== undefined && String(reportedBarrier) !== String(pendingTargetRef.current));
          if (contractMismatch && !uncertainRef.current) {
            uncertainRef.current = true;
            runningRef.current = false;
            setRunning(false);
            const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
            localStorage.setItem(lockKey + ':pending', '1');
            setError('Deriv contract details do not match the Lite Bot prediction. Trading is locked; verify this contract in Deriv history.');
            setStatus('Contract mismatch detected. The open contract will still be monitored, but no further trades will be sent.');
          }
          const contractIsSold = contract.is_sold === true || Number(contract.is_sold) === 1;
          if (!contractIsSold) return;
          stopActionTimer();
          const profit = Number(contract.profit);
          if (!Number.isFinite(profit)) {
            uncertainRef.current = true;
            pause('Deriv settlement did not include a valid profit. Check contract history before continuing.');
            return;
          }
          const won = String(contract.status || '').toLowerCase() === 'won' || profit > 0;
          const lost = String(contract.status || '').toLowerCase() === 'lost' || profit < 0;
          const result: Trade['status'] = won ? 'WON' : lost ? 'LOST' : profit >= 0 ? 'WON' : 'LOST';
          void validateBackendContract('outcome', String(contract.underlying || symbolRef.current), Math.floor(Date.now() / 1000), undefined, undefined, { result: String(result), profit }, activeContractTypeRef.current, Number(reportedBarrier ?? pendingTargetRef.current ?? CLASSIC_BOT_BARRIER));
          const id = activeContractRef.current;
          activeContractRef.current = null;
          activeContractTypeRef.current = CLASSIC_BOT_CONTRACT_TYPE;
          pendingSignalRef.current = null;
          pendingMarketRef.current = null;
          sniperTimingRef.current.clear();
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.removeItem(lockKey + ':open');
          localStorage.removeItem(lockKey + ':contract-type');
          localStorage.removeItem(lockKey + ':barrier');
          pendingProposalRef.current = null;
          settledRef.current += 1;
          setTrades(old => old.map(item => item.id === id ? { ...item, profit, status: result } : item));
          sessionNetRef.current += profit;
          setSessionNet(sessionNetRef.current);
          entryRotationRef.current.recordOutcome(result === 'WON');
          if (result === 'WON') {
            try {
              const audio = winAudioRef.current || new Audio('/sounds/win.mp3');
              winAudioRef.current = audio;
              audio.currentTime = 0;
              audio.volume = 1;
              void audio.play().catch(() => { /* Browser audio is optional; settlement is already confirmed. */ });
            } catch { /* Sound must never affect trading or settlement handling. */ }
          }
          if (result === 'LOST') {
            consecutiveLossesRef.current += 1;
            postLossAnalysisRef.current = { symbol: String(contract.underlying || symbolRef.current), quotes: [] };
            setMarketDirectionStatus('Loss confirmed · analysing 3 fresh market ticks before the next Over 2 entry');
            if (martingaleEnabledRef.current) martingaleStepRef.current = Math.min(martingaleStepRef.current + 1, 8);
          } else {
            consecutiveLossesRef.current = 0;
            postLossAnalysisRef.current = null;
            setMarketDirectionStatus('Win confirmed · Over 2 only · waiting for the next digit 1');
            martingaleStepRef.current = 0;
          }
          const riskAllowsNextTrade = riskEngineRef.current.canContinue({ settledTrades: settledRef.current, maxTradesPerSession: maxTradesRef.current });
          if (sessionNetRef.current >= takeProfitRef.current) {
            runningRef.current = false;
            setRunning(false);
            setStageSafe('complete');
            setAiPrediction(null);
            pendingTargetRef.current = null;
            setTargetProfitDialogOpen(true);
            setStatus('TAKE PROFIT REACHED. Session completed.');
          } else if (!riskAllowsNextTrade) {
            runningRef.current = false;
            setRunning(false);
            setStageSafe('complete');
            setAiPrediction(null);
            pendingTargetRef.current = null;
            setStatus('Configured run count reached (' + settledRef.current + '/' + maxTradesRef.current + '). Session completed.');
          } else if (runningRef.current && result === 'LOST') {
            setAiPrediction(null);
            pendingTargetRef.current = null;
            setStageSafe('scanning');
            setStatus('Loss settled. Analysing three fresh ticks on ' + symbolRef.current + ' before resuming Digit Over 2 only.');
          } else if (runningRef.current) {
            setAiPrediction(null);
            pendingTargetRef.current = null;
            setStageSafe('scanning');
            setStatus('Trade ' + settledRef.current + '/' + maxTradesRef.current + ' settled (' + result + '). Searching for another live signal.');
          } else {
            setStageSafe('idle');
            setStatus('Trade settled. Session is paused; press Start to continue.');
          }
        }
      };
      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        setConnected(false);
        pause('Deriv connection interrupted. Trading stopped safely.');
        scheduleReconnect();
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        setConnected(false);
        setConnecting(false);
        pause('Deriv connection closed. Trading paused; attempting a bounded reconnection.');
        scheduleReconnect();
      };
    } catch (cause) {
      setConnecting(false);
      const message = cause instanceof Error ? cause.message : String(cause || 'Unknown connection error');
      setError(message === 'Failed to fetch'
        ? 'Could not reach Deriv account services. Check your connection, then reconnect; no trade was sent.'
        : message || 'Could not connect to Deriv.');
      if (reconnectAttemptsRef.current > 0) scheduleReconnect();
    }
  }, [accountMode, connected, connecting, send]);
  connectRef.current = connect;

  const start = () => {
    setError('');
    try {
      if (!winAudioRef.current) {
        winAudioRef.current = new Audio('/sounds/win.mp3');
        winAudioRef.current.preload = 'auto';
        winAudioRef.current.volume = 1;
      }
      const audio = winAudioRef.current;
      audio.muted = true;
      void audio.play().then(() => { audio.pause(); audio.currentTime = 0; audio.muted = false; }).catch(() => { audio.muted = false; });
    } catch { /* Audio is optional; trading must not depend on sound support. */ }
    try {
      const AudioContextConstructor = window.AudioContext;
      if (AudioContextConstructor) {
        audioContextRef.current = audioContextRef.current || new AudioContextConstructor();
        if (audioContextRef.current.state === 'suspended') void audioContextRef.current.resume();
      }
    } catch { /* Loss sound is optional and must never affect trading. */ }
    setActivityView(true);
    setSettingsOpen(false);
    const amount = Number(stake);
    if (!connected || !account) { setStatus('Connect your Deriv account in Settings to start trading.'); return; }
    if (!riskEngineRef.current.canStart(amount, balance)) { setStatus('Enter a positive stake within your available balance. Deriv will enforce the selected contract minimum.'); return; }
    if (uncertainRef.current || activeContractRef.current || pendingBuyRef.current !== null) {
      setStatus('Trading is paused while the previous Deriv contract is checked. Use CHECK CONTRACT STATUS below; no new purchase will be sent.');
      return;
    }
    const configuredTradeCount = Number(maxTrades);
    if (!Number.isInteger(configuredTradeCount) || configuredTradeCount < 1 || configuredTradeCount > 1000) { setStatus('Choose a whole number of runs between 1 and 1000.'); return; }
    maxTradesRef.current = configuredTradeCount;
    if (stageRef.current === 'complete') {
      settledRef.current = 0;
      entryRotationRef.current.reset();
      sessionNetRef.current = 0;
      martingaleStepRef.current = 0;
      setTargetProfitDialogOpen(false);
      setSessionNet(0);
      setTrades([]);
      setAiPrediction(null);
      pendingTargetRef.current = null;
      predictedDigitRef.current = null;
      setError('');
      consecutiveLossesRef.current = 0;
      postLossAnalysisRef.current = null;
      setMarketDirectionStatus('');
      localStorage.removeItem('seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown') + ':recovery-mode');
      setStatus('Fresh ' + configuredTradeCount + '-trade session reset. Existing Lite Bot strategy and contract execution are unchanged.');
    }
    if (!Number.isFinite(Number(takeProfit)) || Number(takeProfit) <= 0) { setStatus('Enter a take-profit target greater than zero.'); return; }
    clearSignalCountdown();
    lastEpochRef.current = null;
    pendingSignalRef.current = null;
    sniperTimingRef.current.clear();
    runningRef.current = true;
    setRunning(true);
    setStageSafe('scanning');
    predictedDigitRef.current = null;
    pendingTargetRef.current = null;
    setAiPrediction(null);
    setStatus('Live digit intelligence active · 500-tick history · repeat-pattern analysis · fixed Digit 1 Over 2 entry · 3 ticks.');
  };

  const stop = () => pause('Session paused. No new trade will be started; any confirmed contract will still be monitored.');
  const reconcile = () => {
    if (!connected || reconciling) return;
    setReconciling(true);
    setStatus('Checking the Deriv portfolio for open contracts…');
    if (send({ portfolio: 1 }, { type: 'portfolio' }) === null) {
      setReconciling(false);
      setStatus('Could not request the Deriv portfolio. Reconnect and try again.');
    }
  };

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (audioContextRef.current) { void audioContextRef.current.close(); audioContextRef.current = null; }
      runningRef.current = false;
      pendingSignalRef.current = null;
      sniperTimingRef.current.clear();
      stopActionTimer();
      if (signalCountdownTimerRef.current !== null) window.clearInterval(signalCountdownTimerRef.current);
      signalCountdownTimerRef.current = null;
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, []);

  const settled = trades.filter(item => item.status !== 'OPEN').length;
  const wins = trades.filter(item => item.status === 'WON').length;
  const losses = trades.filter(item => item.status === 'LOST').length;
  const progress = Math.min(settledRef.current, Math.max(1, Number(maxTrades) || 15));
  const controlsLocked = running || stage === 'proposal' || stage === 'buy' || !!activeContractRef.current || pendingBuyRef.current !== null;

  const lastTrade = trades[0] || null;
  const resultLabel = lastTrade ? (lastTrade.status === 'OPEN' ? 'Purchasing...' : lastTrade.status) : (stage === 'buy' ? 'Purchasing...' : '—');

  return <main className="classic-bot"><section className="classic-bot__screen">
<header className="classic-bot__screen-head"><h1>LITE BOT</h1><button className="classic-bot__gear" onClick={()=>setSettingsOpen(true)}>⚙ SETTINGS</button></header>

<section className="classic-bot__intelligence" aria-label="Live background digit intelligence">
  <header><div><strong>LIVE DIGIT INTELLIGENCE</strong><small>Background engines · real Deriv observations</small></div><span className="classic-bot__intelligence-live">{liveIntelligence ? "● LIVE" : "○ WAITING FOR LIVE DATA"}</span></header>
  <div className="classic-bot__intelligence-grid">
    <div><small>LAST DIGIT</small><strong>{liveIntelligence?.digit ?? '—'}</strong></div>
    <div><small>FETCHED SAMPLE</small><strong>{liveIntelligence?.sampleSize ?? 'Waiting'}</strong></div>
    <div><small>OBSERVED OVER 2</small><strong>{liveIntelligence ? (liveIntelligence.observedOver2Rate * 100).toFixed(1) + '%' : '—'}</strong></div>
    <div><small>ANALYSIS SCORE</small><strong>{liveIntelligence ? liveIntelligence.analysisScore + '/100' : '—'}</strong></div>
    <div><small>DIGIT RUN</small><strong>{liveIntelligence?.currentRunLength ?? 0}</strong></div>
    <div><small>AUTO PICK</small><strong>{liveIntelligence?.autoSelectedDigit == null ? '—' : 'Digit ' + liveIntelligence.autoSelectedDigit}</strong></div>
  </div>
  <div className="classic-bot__digit-strip"><small>RECENT LIVE DIGITS</small><div>{(liveIntelligence?.recentDigits ?? []).map((digit, index) => <i key={index}>{digit}</i>)}</div></div>
  <div className="classic-bot__pattern-summary"><span><b>REPEATED PAIRS</b> {liveIntelligence?.repeatedPairs.slice(0, 3).map(item => item.pattern + ' ×' + item.count).join(' · ') || 'Collecting observations'}</span><span><b>REPEATED TRIPLES</b> {liveIntelligence?.repeatedTriples.slice(0, 3).map(item => item.pattern + ' ×' + item.count).join(' · ') || 'Collecting observations'}</span></div>
  <div className="classic-bot__strongest-market"><div><small>STRONGEST QUALIFIED INDEX · 10-MARKET SCAN</small><strong>{strongestMarket?.symbol ?? 'WAITING FOR STRONG LIVE DATA'}</strong></div><div><small>DIGIT STRENGTH</small><strong>{strongestMarket ? strongestMarket.score + '/100' : '—'}</strong></div><div><small>OBSERVED OVER 2</small><strong>{strongestMarket ? (strongestMarket.observedRate * 100).toFixed(1) + '%' : '—'}</strong></div><p>Weak or stale indices are skipped. Qualification requires at least 80 real ticks, a fresh Deriv feed, available Digit Over contracts and a 75%+ observed Over-2 rate. Only the strongest qualified index can arm an entry.</p></div>
  <p>Real-tick fetching, digit recognition, repetition patterns (pairs, triples, alternating sequences and runs), digit picking, automatic market selection, the 5-second signal countdown and stale-signal checks run in the background. Existing Lite Bot contract and recovery execution rules remain unchanged.</p>
</section>
<label className="classic-bot__market-select">MARKET · SELECTED / AUTO-STRONGEST WHEN RUNNING<select value={symbol} disabled={running||connecting||!!activeContractRef.current||pendingBuyRef.current!==null} onChange={e=>{setSymbol(e.target.value);setMarketDirectionStatus('');postLossAnalysisRef.current=null;}}>{MARKETS.map(market=><option key={market} value={market}>{market.replace('R_','Volatility ') + ' Index'}</option>)}</select><small>10 real Deriv indices scanned · weak indices skipped · strongest qualified index selected automatically while running.</small></label>
<div className="classic-bot__signal"><div className="classic-bot__signal-heading"><span>SESSION RUNS</span><label>NUMBER OF RUNS<input aria-label="Number of runs" type="number" min="1" max="1000" step="1" value={maxTrades} disabled={controlsLocked} onChange={e=>setMaxTrades(e.target.value)}/></label><strong>{progress}/{maxTrades}</strong></div><div className="classic-bot__signal-track"><i style={{width:(progress/Math.max(1,Number(maxTrades)||15)*100)+'%'}}/></div><small>Enter your target number of runs here before pressing START. Lite Bot counts every settled trade.</small></div>
{!activityView ? <section className="classic-bot__welcome"><button className="classic-bot__start" onClick={()=>{if(!connected){setSettingsOpen(true);setError('Connect Deriv in Settings before starting.');return;}start();}} disabled={connecting||running}>START</button><small>{connected?'● DERIV CONNECTED':'○ DERIV NOT CONNECTED'}</small>{error&&<p className="classic-bot__error">{error}</p>}</section> : <>
<div className="classic-bot__readout"><div><span>Market:</span><strong>{(lastTrade?.symbol || symbol).replace('R_','Volatility ')+' Index'}</strong></div><div><span>Prediction:</span><strong>{aiPrediction === null ? (running ? 'Searching...' : '—') : 'Digit ' + aiPrediction}</strong></div><div><span>Result:</span><strong className={lastTrade?.status==='WON'?'is-win':lastTrade?.status==='LOST'?'is-loss':''}>{lastTrade?.status==='WON'?'WIN 🏆':resultLabel}</strong></div><div><span>Profit:</span><strong className={lastTrade?.profit==null?'':lastTrade.profit>=0?'is-win':'is-loss'}>{lastTrade?.profit==null?'0.00':money(lastTrade.profit,currency)}</strong></div><div className="classic-bot__total"><span>Total Profit:</span><strong className={sessionNet>=0?'is-win':'is-loss'}>{money(sessionNet,currency)}</strong></div></div>
<div className="classic-bot__controls">{running?<button className="is-stop" onClick={stop}>STOP</button>:<button className="is-primary" onClick={start} disabled={!connected||controlsLocked}>START</button>}{(uncertainRef.current||activeContractRef.current||pendingBuyRef.current!==null)&&<button className="is-secondary" onClick={reconcile} disabled={!connected||reconciling}>{reconciling?'CHECKING…':'CHECK CONTRACT STATUS'}</button>}</div>
<section className={'classic-bot__ai-analysis '+(running && stage !== 'buy' && stage !== 'contract' ? 'is-scanning' : '')+(signalCountdown !== null && signalCountdown > 0 ? ' is-signal-found' : '')} aria-live="polite">
<div className="classic-bot__scanner" aria-hidden="true"><i className="classic-bot__scanner-ring classic-bot__scanner-ring--clockwise"/><i className="classic-bot__scanner-ring classic-bot__scanner-ring--counter"/><i className="classic-bot__scanner-core">7</i><i className="classic-bot__scanner-spark">✦</i></div>
<div className="classic-bot__scanner-copy"><strong>{stage === 'buy' || stage === 'contract' ? 'PURCHASING' : signalCountdown !== null && signalCountdown > 0 ? 'SIGNAL FOUND' : postLossAnalysisRef.current ? 'POST-LOSS ANALYSIS' : running ? (countdownArmedRef.current ? 'SIGNAL ARMED' : 'AI ANALYZING') : connected ? 'AI READY' : 'CONNECT DERIV'}</strong><span>{stage === 'buy' || stage === 'contract' ? 'Digit Over 2 · 3 ticks' : signalCountdown !== null && signalCountdown > 0 ? 'SIGNAL CONFIRMED · PREPARING LIVE ENTRY' : postLossAnalysisRef.current ? marketDirectionStatus || 'Collecting 3 fresh ticks to assess market direction' : running ? (countdownArmedRef.current ? 'Signal window armed · waiting for a new live entry digit 1' : marketDirectionStatus || 'Live digit recognition · repetition patterns · digit picker · selected-market Over 2 scan') : 'Awaiting start'}</span></div>
</section>

{error&&<p className="classic-bot__error">{error}</p>}<footer className="classic-bot__screen-foot"><span>{connected?'DERIV CONNECTED':'NOT CONNECTED'} · {account?.account_id||'ACCOUNT NOT LINKED'}</span><span><strong className="classic-bot__balance">{balance===null?'Balance —':balance.toFixed(2)+' '+currency}</strong></span></footer>
</>}

{settingsOpen&&<div className="classic-bot__settings-backdrop"><section className="classic-bot__settings-dialog"><header><h2>SETTINGS</h2><button onClick={()=>setSettingsOpen(false)}>×</button></header><label>STAKE AMOUNT ({currency})<input type="number" min="0.01" step="0.01" value={stake} disabled={controlsLocked} onChange={e=>setStake(e.target.value)}/><small>Enter a positive stake; Deriv may enforce a higher minimum for the selected contract.</small></label><label>NUMBER OF RUNS<input type="number" min="1" max="1000" step="1" value={maxTrades} disabled={controlsLocked} onChange={e=>setMaxTrades(e.target.value)}/><small>Lite Bot will keep scanning and executing until this many runs settle, unless your take-profit target is reached or a connection/contract safety lock requires a pause.</small></label><label>TAKE PROFIT ({currency})<input type="number" min="0.01" step="0.01" value={takeProfit} disabled={controlsLocked} onChange={e=>setTakeProfit(e.target.value)}/><small>Stop the bot when session profit reaches {Number(takeProfit)>0?money(Number(takeProfit),currency):'a valid target'}.</small></label><label>MARTINGALE · 1.5×<select value={martingaleEnabled ? 'on' : 'off'} disabled={controlsLocked} onChange={e=>{const enabled=e.target.value==='on';martingaleEnabledRef.current=enabled;setMartingaleEnabled(enabled);if(!enabled)martingaleStepRef.current=0;}}><option value="off">OFF · fixed stake</option><option value="on">ON · next stake ×1.5 after a loss</option></select><small>{martingaleEnabled?'ON · each confirmed loss increases the next stake by 1.5×; a win resets to base stake.':'OFF · fixed base stake on every trade.'}</small></label><p className="classic-bot__fixed-contract">FIXED CONTRACT · DIGIT OVER 2 · BARRIER 2</p><label>ACCOUNT<select value={accountMode} disabled={running||connecting||connected} onChange={e=>setAccountMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account</option><option value="real">Real account</option></select></label>{!connected?<button className="classic-bot__connect" onClick={()=>{reconnectAttemptsRef.current=0;if(reconnectTimerRef.current!==null)window.clearTimeout(reconnectTimerRef.current);reconnectTimerRef.current=null;void connect();}} disabled={connecting}>{connecting?'CONNECTING…':'CONNECT DERIV'}</button>:<p>● CONNECTED · {account?.account_id}</p>}<button className="classic-bot__save" onClick={()=>{setSettingsOpen(false);setError('');}}>SAVE SETTINGS</button></section></div>}
<TargetProfitCelebration open={targetProfitDialogOpen} botName="LITE BOT" onClose={()=>setTargetProfitDialogOpen(false)} mode="target" description={'Congratulations! Your session target profit of '+money(Number(takeProfit),currency)+' has been reached. Trading is stopped. Collect your profit and press OK to close.'} buttonLabel="OK" speak />
</section></main>;
}
