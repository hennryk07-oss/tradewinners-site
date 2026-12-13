import { extractFinalDigit } from '@/trading/central-tick-intelligence';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { recordSettledDerivTrade } from '@/trading/client-trade-journal';
import './spin-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
type Prediction = '' | 'EVEN' | 'ODD' | 'OVER' | 'UNDER' | 'RISE' | 'FALL';
type SpinSettings = { market: string; prediction: Prediction; digit: string; entryDigit: string; stake: string; stopLoss: string; takeProfit: string; accountMode: 'demo' | 'real'; muted: boolean; martingale: boolean };
type Stage = 'idle' | 'search' | 'proposal' | 'buy' | 'contract';
const defaults: SpinSettings = { market: 'R_10', prediction: '', digit: '5', entryDigit: '5', stake: '1.00', stopLoss: '20.00', takeProfit: '20.00', accountMode: 'demo', muted: false, martingale: false };

function readSettings(): SpinSettings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem('seven7_spin_bot_settings') || '{}') }; }
  catch { return defaults; }
}
function lastDigit(value: unknown, pipSize?: unknown): number | null {
  if (value === null || value === undefined) return null;
  const precision = Number(pipSize);
  return extractFinalDigit(Number(value), precision);
}
function contractFor(settings: SpinSettings): { contract_type: string; barrier?: string } {
  switch (settings.prediction) {
    case 'EVEN': return { contract_type: 'DIGITEVEN' };
    case 'ODD': return { contract_type: 'DIGITODD' };
    case 'OVER': return { contract_type: 'DIGITOVER', barrier: settings.digit };
    case 'UNDER': return { contract_type: 'DIGITUNDER', barrier: settings.digit };
    case 'RISE': return { contract_type: 'CALL' };
    case 'FALL': return { contract_type: 'PUT' };
    default: throw new Error('Choose a prediction in Settings before spinning.');
  }
}

export default function SpinBot() {
  const [settings, setSettings] = useState<SpinSettings>(readSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [connected, setConnected] = useState(false);
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [isSpinning, setIsSpinning] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [wheelRotation, setWheelRotation] = useState(0);
  const [liveTick, setLiveTick] = useState<{ digit: number; quote: string } | null>(null);
  const [result, setResult] = useState<{ digit: number | null; won: boolean; pnl: number } | null>(null);
  const [sessionNet, setSessionNet] = useState(() => { try { return Number(localStorage.getItem('seven7_spin_bot_net_' + settings.accountMode)) || 0; } catch { return 0; } });
  const sessionNetRef = useRef(sessionNet);
  const [martingaleLosses, setMartingaleLosses] = useState(() => { try { return Math.max(0, Number(localStorage.getItem('seven7_spin_bot_martingale_losses_' + settings.accountMode)) || 0); } catch { return 0; } });
  const martingaleLossesRef = useRef(martingaleLosses);
  const restoringRef = useRef(false);
  const [wheelFast, setWheelFast] = useState(false);
  const [sessionStopped, setSessionStopped] = useState(() => { try { return localStorage.getItem('seven7_spin_bot_stopped_' + settings.accountMode) === '1'; } catch { return false; } });
  const [manualReviewRequired, setManualReviewRequired] = useState(false);
  const [status, setStatus] = useState('Connect a Deriv account in Settings');
  const socketRef = useRef<WebSocket | null>(null);
  const integrityRef = useRef(new TradeIntegrityGuard());
  const accountRef = useRef<DerivAccount | null>(null);
  const settingsRef = useRef(settings);
  const busyRef = useRef(false);
  const stageRef = useRef<Stage>('idle');
  const requestIdRef = useRef(93000);
  const audioRef = useRef<AudioContext | null>(null);
  const soundTimerRef = useRef<number | null>(null);
  const rotationRef = useRef(0);
  const directionRef = useRef(1);
  const resultTimeoutRef = useRef<number | null>(null);
  const tradeTimeoutRef = useRef<number | null>(null);
  const searchSubscriptionRef = useRef<string | null>(null);
  const autoRunRef = useRef(false);
  const startSearchRef = useRef<() => void>(() => undefined);

  useEffect(() => { settingsRef.current = settings; try { localStorage.setItem('seven7_spin_bot_settings', JSON.stringify(settings)); } catch { /* Settings remain available in this page. */ } }, [settings]);
  useEffect(() => { accountRef.current = account; }, [account]);
  useEffect(() => { try { localStorage.setItem('seven7_spin_bot_net_' + settings.accountMode, String(sessionNet)); localStorage.setItem('seven7_spin_bot_stopped_' + settings.accountMode, sessionStopped ? '1' : '0'); localStorage.setItem('seven7_spin_bot_martingale_losses_' + settings.accountMode, String(martingaleLosses)); } catch { /* Risk state remains active in memory for this page. */ } }, [sessionNet, sessionStopped, martingaleLosses, settings.accountMode]);

  const stopSpinSound = useCallback(() => {
    if (soundTimerRef.current !== null) window.clearInterval(soundTimerRef.current);
    soundTimerRef.current = null;
  }, []);

  const playTick = useCallback((frequency = 740, duration = 0.035) => {
    if (settingsRef.current.muted) return;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      const ctx = audioRef.current || new Ctx();
      audioRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      // A short sine-wave pitch glide creates a soft whistle/chirp instead of the old click tone.
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(Math.max(180, frequency * 0.72), ctx.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(220, frequency * 1.28), ctx.currentTime + duration * 0.82);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.055, ctx.currentTime + Math.min(0.025, duration * 0.22));
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      oscillator.connect(gain); gain.connect(ctx.destination);
      oscillator.start(); oscillator.stop(ctx.currentTime + duration + 0.01);
    } catch { /* Audio is optional; trade execution must not depend on it. */ }
  }, []);

  const playResultSound = useCallback((won: boolean) => {
    if (settingsRef.current.muted) return;
    playTick(won ? 880 : 190, won ? 0.24 : 0.32);
    if (won) window.setTimeout(() => playTick(1175, 0.2), 140);
  }, [playTick]);

  const startSpinSound = useCallback(() => {
    stopSpinSound();
    let beat = 0;
    soundTimerRef.current = window.setInterval(() => {
      beat += 1;
      playTick(beat % 4 === 0 ? 1040 : 680 + (beat % 5) * 55, 0.025);
    }, 78);
  }, [playTick, stopSpinSound]);

  const connectSelectedAccount = useCallback(async (selected: DerivAccount, accessToken: string) => {
    socketRef.current?.close();
    setAccount(null); setReady(false); setConnecting(true); setError('');
    setStatus('Connecting securely to Deriv…');
    try {
      const url = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, selected.account_id);
      const ws = new WebSocket(url);
      socketRef.current = ws;
      ws.onopen = () => {
        if (socketRef.current !== ws) return;
        setConnected(true);
        setAccount(selected);
        setConnecting(false);
        setStatus('Checking balance and open contracts…');
        ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++requestIdRef.current }));
        ws.send(JSON.stringify({ portfolio: 1, req_id: ++requestIdRef.current }));
        // Keep the wheel synchronized with the selected market's real Deriv tick stream.
        ws.send(JSON.stringify({ ticks: settingsRef.current.market, subscribe: 1, req_id: ++requestIdRef.current }));
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        let message: any;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message.error) {
          const messageText = message.error.message || 'Deriv rejected the request.';
          if (stageRef.current === 'search') {
            autoRunRef.current = false; stageRef.current = 'idle'; setIsSearching(false);
            searchSubscriptionRef.current = null; setError(messageText); setStatus('Live tick search stopped'); setSettingsOpen(true);
          } else if (stageRef.current === 'idle') {
            setError(messageText); setSettingsOpen(true);
          } else if (stageRef.current === 'proposal') {
            busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false);
            setError(messageText); setStatus('Trade was not opened'); setSettingsOpen(true);
          } else {
            // Once BUY has been sent, an error may leave its acknowledgement ambiguous.
            // Pause the session rather than risk sending a duplicate purchase.
            setSessionStopped(true); setManualReviewRequired(true); busyRef.current = false; stageRef.current = 'idle';
            stopSpinSound(); setWheelFast(false); setIsSpinning(false);
            setError(messageText + ' Check Deriv contract history before resetting.'); setSettingsOpen(true);
          }
          if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
          tradeTimeoutRef.current = null;
          return;
        }
        if (message.msg_type === 'tick') {
          if (message.subscription?.id) searchSubscriptionRef.current = String(message.subscription.id);
          const tick = message.tick;
          const actualDigit = lastDigit(tick?.quote, tick?.pip_size);
          if (actualDigit !== null) setLiveTick({ digit: actualDigit, quote: String(tick.quote) });
          if (stageRef.current === 'search' && autoRunRef.current) {
            const triggerDigit = Number(settingsRef.current.entryDigit);
            if (actualDigit !== null && actualDigit === triggerDigit) {
              stageRef.current = 'idle';
              setIsSearching(false);
              setStatus(`Entry digit ${actualDigit} confirmed on live Deriv tick · placing trade`);
              spinRef.current?.();
            }
          }
        }
        if (message.msg_type === 'balance') {
          const amount = Number(message.balance?.balance);
          if (Number.isFinite(amount)) setBalance(amount);
        }
        if (message.msg_type === 'portfolio') {
          const contracts = message.portfolio?.contracts || [];
          // A contract is still open only when Deriv reports BOTH flags as false/zero.
          // The previous OR condition also classified already-sold contracts as open.
          const openContracts = contracts.filter((item: any) => item && item.is_expired !== 1 && item.is_sold !== 1 && item.is_expired !== true && item.is_sold !== true);
          setReady(openContracts.length === 0);
          setManualReviewRequired(openContracts.length > 0);
          setStatus(openContracts.length ? 'An existing open contract must settle before spinning' : 'Ready to spin');
        }
        if (message.msg_type === 'proposal' && stageRef.current === 'proposal') {
          const proposal = message.proposal;
          if (!proposal?.id) {
            busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true);
            if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
            setError('Deriv did not return a valid trade proposal.'); return;
          }
          const expectedContract = contractFor(settingsRef.current);
          const echo = message.echo_req || {};
          const receivedProposal = { ...proposal,
            contract_type: echo.contract_type || expectedContract.contract_type,
            underlying_symbol: echo.underlying_symbol || settingsRef.current.market,
            barrier: echo.barrier ?? expectedContract.barrier,
            duration: echo.duration ?? 1,
            duration_unit: echo.duration_unit || 't',
          };
          const integrityCheck = integrityRef.current.validateProposal(receivedProposal, {
            symbol: settingsRef.current.market,
            contractType: expectedContract.contract_type,
            ...(expectedContract.barrier !== undefined ? { barrier: expectedContract.barrier } : {}),
            duration: 1,
            durationUnit: 't',
          });
          const accountId = accountRef.current?.account_id || '';
          const claimed = integrityCheck.valid && !!accountId && integrityRef.current.claimPurchases([{
            accountId, accountType: settingsRef.current.accountMode, botId: 'spin-bot',
            symbol: settingsRef.current.market, contractType: expectedContract.contract_type,
            ...(expectedContract.barrier !== undefined ? { barrier: expectedContract.barrier } : {}),
            duration: 1, proposalId: String(proposal.id),
          }]);
          if (!claimed) {
            busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true);
            if (message.subscription?.id) ws.send(JSON.stringify({ forget: message.subscription.id }));
            setError('Trade Integrity rejected this quote or purchase claim. No BUY was sent. ' + (integrityCheck.reason || 'Check account connection and quote freshness.'));
            return;
          }
          stageRef.current = 'buy';
          if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
          tradeTimeoutRef.current = window.setTimeout(() => {
            if (stageRef.current !== 'buy') return;
            setSessionStopped(true); setManualReviewRequired(true); busyRef.current = false; stageRef.current = 'idle';
            stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true);
            setError('BUY acknowledgement timed out. Check Deriv contract history before attempting another spin.');
          }, 12000);
          ws.send(JSON.stringify({ buy: proposal.id, price: Number(proposal.ask_price || settingsRef.current.stake), req_id: ++requestIdRef.current }));
        }
        if (message.msg_type === 'buy' && stageRef.current === 'buy') {
          const contractId = message.buy?.contract_id;
          if (!contractId) {
            setSessionStopped(true); setManualReviewRequired(true); busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true);
            setError('Deriv did not confirm the purchased contract. Check contract history before another spin.'); return;
          }
          stageRef.current = 'contract';
          if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
          tradeTimeoutRef.current = window.setTimeout(() => {
            if (stageRef.current !== 'contract') return;
            setSessionStopped(true); setManualReviewRequired(true); busyRef.current = false; stageRef.current = 'idle';
            stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true);
            setError('Contract settlement is taking longer than expected. Check Deriv contract status before another spin.');
          }, 30000);
          setStatus('Contract open · waiting for settlement');
          ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1, req_id: ++requestIdRef.current }));
        }
        if (message.msg_type === 'proposal_open_contract' && stageRef.current === 'contract') {
          const contract = message.proposal_open_contract;
          if (!contract || !contract.is_sold) return;
          const pnl = Number(contract.profit || 0);
          const auth = getAuthInfo();
          const linked = accountRef.current;
          if (auth?.access_token && linked) {
            const now = new Date().toISOString();
            const purchaseTime = Number(contract.purchase_time);
            void recordSettledDerivTrade({
              accessToken: auth.access_token, accountId: linked.account_id, accountType: linked.account_type,
              strategyId: 'spin-bot', contractId: String(contract.contract_id),
              contractType: String(contract.contract_type || 'UNKNOWN'),
              symbol: String(contract.underlying || settingsRef.current.market),
              stake: Number(contract.buy_price || settingsRef.current.stake),
              payout: Number(contract.payout || 0), profit: pnl,
              status: contract.status === 'won' ? 'won' : contract.status === 'lost' ? 'lost' : 'sold',
              openedAt: Number.isFinite(purchaseTime) && purchaseTime > 0 ? new Date(purchaseTime * 1000).toISOString() : now,
              settledAt: now,
            });
          }
          const won = contract.status === 'won' || pnl > 0;
          const digit = lastDigit(contract.exit_tick_display_value ?? contract.exit_spot_display_value ?? contract.exit_spot, contract.pip_size);
          if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
          tradeTimeoutRef.current = null;
          const nextNet = sessionNetRef.current + pnl;
          sessionNetRef.current = nextNet;
          if (pnl > 0) {
            martingaleLossesRef.current = 0;
            setMartingaleLosses(0);
          } else if (pnl < 0 && settingsRef.current.martingale) {
            setMartingaleLosses(previous => { const next = previous + 1; martingaleLossesRef.current = next; return next; });
          }
          setSessionNet(nextNet);
          if (digit !== null) {
            const delta = directionRef.current > 0
              ? (360 * 7 + ((360 - digit * 36) % 360))
              : -(360 * 7 + digit * 36);
            rotationRef.current += delta;
            setWheelRotation(rotationRef.current);
          } else {
            setSessionStopped(true); setManualReviewRequired(true);
            setError('Deriv settled the contract but did not return its final tick digit. Check the contract details before another spin.');
            setSettingsOpen(true);
          }
          setWheelFast(false);
          stopSpinSound();
          busyRef.current = false;
          stageRef.current = 'idle';
          setReady(true);
          setStatus(won ? 'WIN · contract settled' : 'LOSS · contract settled');
          // Render the confirmed Deriv settlement immediately; wheel landing is visual only.
          if (resultTimeoutRef.current !== null) window.clearTimeout(resultTimeoutRef.current);
          resultTimeoutRef.current = null;
          setResult({ digit, won, pnl });
          setIsSpinning(false);
          playResultSound(won);
          if (message.subscription?.id) ws.send(JSON.stringify({ forget: message.subscription.id }));
          const sl = Number(settingsRef.current.stopLoss);
          const tp = Number(settingsRef.current.takeProfit);
          const riskLimitReached = (Number.isFinite(sl) && sl > 0 && nextNet <= -sl) || (Number.isFinite(tp) && tp > 0 && nextNet >= tp);
          if (riskLimitReached) {
            autoRunRef.current = false;
            setSessionStopped(true);
            setIsSearching(false);
            setStatus(nextNet <= -sl ? 'Stop loss reached · spinning paused' : 'Take profit reached · spinning paused');
          } else if (won && autoRunRef.current && digit !== null) {
            // A fresh tick search starts only after Deriv confirms a win; losses never trigger recovery trades.
            window.setTimeout(() => { if (autoRunRef.current) startSearchRef.current(); }, 900);
          } else {
            autoRunRef.current = false;
          }
        }
      };
      ws.onerror = () => {
        if (socketRef.current !== ws) return;
        setConnected(false); setReady(false); setConnecting(false); setError('Deriv connection error. Reconnect from Settings.'); setSettingsOpen(true);
        if (stageRef.current === 'search') { autoRunRef.current = false; stageRef.current = 'idle'; setIsSearching(false); }
        if (busyRef.current && stageRef.current === 'proposal') { busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); }
        else if (busyRef.current) { setSessionStopped(true); setManualReviewRequired(true); busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true); setError('Connection failed during a trade. Check Deriv contract history before another spin; automatic retry is disabled.'); }
        if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        setConnected(false); setReady(false); setConnecting(false); setStatus('Deriv connection closed');
        if (stageRef.current === 'search') { autoRunRef.current = false; stageRef.current = 'idle'; setIsSearching(false); }
        if (busyRef.current) { setError('Connection closed during a trade. Check Deriv account contract history before trying again; no automatic retry was sent.'); setSessionStopped(true); setManualReviewRequired(true); setSettingsOpen(true); busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); }
        if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
      };
    } catch (cause) {
      setConnecting(false); setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv.'); setStatus('Connection failed');
    }
  }, [playResultSound, stopSpinSound]);

  const restoreConnection = useCallback(async () => {
    if (restoringRef.current || accountRef.current) return;
    restoringRef.current = true;
    setConnecting(true); setError('');
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) { setConnecting(false); setStatus('Authorize Deriv in Settings to connect'); return; }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv authorization expired. Reconnect in Settings.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const selected = accounts.find(item => item.account_type === settingsRef.current.accountMode);
      if (!selected) throw new Error('No ' + settingsRef.current.accountMode + ' Deriv account is available for this authorization.');
      await connectSelectedAccount(selected, auth.access_token);
    } catch (cause) {
      setConnecting(false); setError(cause instanceof Error ? cause.message : 'Could not restore Deriv connection.');
    } finally { restoringRef.current = false; }
  }, [connectSelectedAccount]);

  useEffect(() => {
    void restoreConnection();
    const onAuthorized = () => { void restoreConnection(); };
    window.addEventListener('seven7-deriv-authorized', onAuthorized);
    return () => {
      window.removeEventListener('seven7-deriv-authorized', onAuthorized);
      stopSpinSound();
      autoRunRef.current = false;
      if (searchSubscriptionRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ forget: searchSubscriptionRef.current }));
      if (resultTimeoutRef.current !== null) window.clearTimeout(resultTimeoutRef.current);
      if (tradeTimeoutRef.current !== null) window.clearTimeout(tradeTimeoutRef.current);
      socketRef.current?.close(); socketRef.current = null;
      try { void audioRef.current?.close(); } catch { /* Ignore audio cleanup errors. */ }
    };
  }, [restoreConnection, stopSpinSound]);

  const authorize = async () => {
    setError(''); setConnecting(true);
    try {
      sessionStorage.setItem('seven7_strategy_return_to', '/spin-bot');
      await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
    } catch (cause) {
      setConnecting(false); setError(cause instanceof Error ? cause.message : 'Could not start Deriv authorization.');
    }
  };

  const updateSetting = <K extends keyof SpinSettings,>(key: K, value: SpinSettings[K]) => {
    setSettings(current => ({ ...current, [key]: value }));
    if (key === 'market' && socketRef.current?.readyState === WebSocket.OPEN) {
      if (searchSubscriptionRef.current) socketRef.current.send(JSON.stringify({ forget: searchSubscriptionRef.current }));
      searchSubscriptionRef.current = null;
      setLiveTick(null);
      socketRef.current.send(JSON.stringify({ ticks: String(value), subscribe: 1, req_id: ++requestIdRef.current }));
    }
    if (key === 'stake' || (key === 'martingale' && value === false)) {
      martingaleLossesRef.current = 0;
      setMartingaleLosses(0);
    }
  };

  const targetDigits = (() => {
    if (!settings.prediction) return new Set<number>();
    const digit = Number(settings.digit);
    if (settings.prediction === 'EVEN') return new Set([0, 2, 4, 6, 8]);
    if (settings.prediction === 'ODD') return new Set([1, 3, 5, 7, 9]);
    if (settings.prediction === 'OVER') return new Set(Array.from({ length: 9 }, (_, i) => i + 1).filter(n => n > digit));
    if (settings.prediction === 'UNDER') return new Set(Array.from({ length: 10 }, (_, i) => i).filter(n => n < digit));
    return new Set([digit]);
  })();

  const spinRef = useRef<(() => void) | null>(null);
  const spin = () => {
    if (busyRef.current || isSpinning) return;
    if (!settings.prediction) { setError('Open Settings and choose a prediction first.'); setSettingsOpen(true); return; }
    if (!connected || !ready || !account || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      setError('Connect and synchronize a Deriv account in Settings before spinning.'); setSettingsOpen(true); return;
    }
    if (sessionStopped) { setError('Your stop-loss or take-profit limit has been reached. Reset the session in Settings before continuing.'); setSettingsOpen(true); return; }
    const baseStake = Number(settings.stake);
    const stake = settings.martingale ? Number((baseStake * Math.pow(1.5, martingaleLossesRef.current)).toFixed(2)) : baseStake;
    const sl = Number(settings.stopLoss), tp = Number(settings.takeProfit);
    if (!Number.isFinite(baseStake) || baseStake <= 0 || !Number.isFinite(stake) || stake <= 0 || balance === null || stake > balance) {
      setError(settings.martingale && stake > (balance ?? 0)
        ? `Next Martingale stake (${stake.toFixed(2)} ${account?.currency || 'USD'}) exceeds available balance. Reduce the base stake or turn Martingale off.`
        : 'Enter a valid stake within your available account balance in Settings.');
      setSettingsOpen(true); return;
    }
    if (!Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp) || tp <= 0) { setError('Set positive stop-loss and take-profit amounts in Settings.'); setSettingsOpen(true); return; }
    if ((settings.prediction === 'OVER' && Number(settings.digit) > 8) || (settings.prediction === 'UNDER' && Number(settings.digit) < 1)) {
      setError('Over requires a barrier from 0–8; Under requires a barrier from 1–9.'); setSettingsOpen(true); return;
    }
    let contract: { contract_type: string; barrier?: string };
    try { contract = contractFor(settings); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Choose a prediction.'); return; }
    busyRef.current = true; stageRef.current = 'proposal';
    setError(''); setResult(null); setIsSpinning(true); setWheelFast(true); setStatus('Requesting a fresh Deriv quote…');
    directionRef.current *= -1;
    startSpinSound();
    tradeTimeoutRef.current = window.setTimeout(() => {
      if (stageRef.current !== 'proposal') return;
      busyRef.current = false; stageRef.current = 'idle'; stopSpinSound(); setWheelFast(false); setIsSpinning(false); setSettingsOpen(true);
      setError('Deriv quote request timed out. No purchase was sent; you can try again after checking your connection.');
    }, 12000);
    const request: Record<string, unknown> = {
      proposal: 1, amount: stake, basis: 'stake', contract_type: contract.contract_type,
      currency: account.currency || 'USD', duration: 1, duration_unit: 't', underlying_symbol: settings.market,
      req_id: ++requestIdRef.current,
    };
    if (contract.barrier !== undefined) request.barrier = contract.barrier;
    socketRef.current!.send(JSON.stringify(request));
  };

  spinRef.current = spin;

  const startSearch = () => {
    if (isSearching || busyRef.current || isSpinning) return;
    if (!settingsRef.current.prediction) { setError('Open Settings and choose a prediction first.'); setSettingsOpen(true); return; }
    if (!connected || !ready || !account || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) { setError('Connect and synchronize a Deriv account in Settings before starting.'); setSettingsOpen(true); return; }
    if (sessionStopped || manualReviewRequired) { setError('Resolve the session risk or contract review requirement in Settings before starting.'); setSettingsOpen(true); return; }
    autoRunRef.current = true;
    stageRef.current = 'search';
    setError(''); setResult(null); setIsSearching(true); setStatus(`SEARCHING… waiting for live Deriv digit ${settingsRef.current.entryDigit}`);
    // The live Deriv tick subscription is already active; wait on that same stream.
  };
  startSearchRef.current = startSearch;

  const resetSession = () => { if (busyRef.current || isSpinning || isSearching || manualReviewRequired) return; sessionNetRef.current = 0; setSessionNet(0); setSessionStopped(false); martingaleLossesRef.current = 0; setMartingaleLosses(0); setResult(null); setError(''); setStatus('Session risk limits reset'); };
  const changeAccountMode = (mode: 'demo' | 'real') => {
    if (busyRef.current || manualReviewRequired) return;
    const restoredNet = (() => { try { return Number(localStorage.getItem('seven7_spin_bot_net_' + mode)) || 0; } catch { return 0; } })();
    const restoredStop = (() => { try { return localStorage.getItem('seven7_spin_bot_stopped_' + mode) === '1'; } catch { return false; } })();
    const restoredMartingaleLosses = (() => { try { return Math.max(0, Number(localStorage.getItem('seven7_spin_bot_martingale_losses_' + mode)) || 0); } catch { return 0; } })();
    sessionNetRef.current = restoredNet; setSessionNet(restoredNet); setSessionStopped(restoredStop);
    martingaleLossesRef.current = restoredMartingaleLosses; setMartingaleLosses(restoredMartingaleLosses);
    setSettings(current => ({ ...current, accountMode: mode }));
    setReady(false); setAccount(null); setBalance(null);
    socketRef.current?.close(); socketRef.current = null; setConnected(false);
    setStatus('Reconnect to the selected account type');
  };

  return (
    <main className="seven-spin">
      <button className="seven-spin__settings-trigger" type="button" aria-label="Open settings" onClick={() => setSettingsOpen(true)}>⚙</button>
      <div className="seven-spin__stage">
        <div className="seven-spin__pointer" aria-hidden="true" />
        <div className={`seven-spin__wheel ${wheelFast ? 'is-spinning' : ''}`} style={{ transform: `rotate(${wheelRotation}deg)` }}>
          {Array.from({ length: 10 }, (_, digit) => (
            <span key={digit} className={`seven-spin__digit ${settings.prediction ? (targetDigits.has(digit) ? 'is-target' : 'is-other') : ''} ${liveTick?.digit === digit ? 'is-live-digit' : ''}`} style={{ transform: `rotate(${digit * 36}deg) translateY(-132px) rotate(-${digit * 36}deg)` }}>{digit}</span>
          ))}
        </div>
        <button className={`seven-spin__center ${result ? (result.won ? 'is-win' : 'is-loss') : ''}`} type="button" onClick={startSearch} disabled={isSpinning || isSearching || connecting} aria-label="Start live digit search">
          <strong className="seven-spin__live-digit-value">{liveTick ? liveTick.digit : '—'}</strong>
          <span>{isSearching ? 'SEARCHING…' : isSpinning ? 'SPINNING' : result ? (result.won ? 'WIN 🏆' : 'LOSS') : 'START'}</span>
        </button>
      </div>
      <p className={`seven-spin__live-status ${isSearching ? 'is-searching' : ''}`} aria-live="polite">{liveTick ? `LIVE DERIV · ${settings.market} · quote ${liveTick.quote} · last digit ${liveTick.digit}` : 'Waiting for live Deriv ticks…'}{isSearching ? ` · waiting for entry digit ${settings.entryDigit}` : ''}</p>
      {result && (
        <section className={`seven-spin__result-dashboard ${result.won ? 'is-win' : 'is-loss'}`} aria-live="polite" aria-atomic="true">
          <div className="seven-spin__result-heading">
            <strong>{result.won ? 'WIN 🏆' : 'LOSS'}</strong>
            <span>{result.digit === null ? 'Contract settled' : `Settled digit · ${result.digit}`}</span>
          </div>
          <div className="seven-spin__profit-roll">
            <span className="seven-spin__profit-label">{result.won ? 'PROFIT MADE' : 'AMOUNT LOST'}</span>
            <strong key={`${result.pnl}-${result.digit}`}>
              {result.pnl > 0 ? '+' : ''}{result.pnl.toFixed(2)} {account?.currency || 'USD'}
            </strong>
          </div>
          <div className="seven-spin__session-total">
            <span>SESSION PROFIT / LOSS</span>
            <strong>{sessionNet > 0 ? '+' : ''}{sessionNet.toFixed(2)} {account?.currency || 'USD'}</strong>
          </div>
        </section>
      )}
      {settingsOpen && (
        <div className="seven-spin__scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
          <section className="seven-spin__settings" role="dialog" aria-modal="true" aria-labelledby="seven-spin-settings-title">
            <header><h2 id="seven-spin-settings-title">Spin Bot Settings</h2><button type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings">×</button></header>
            <div className="seven-spin__settings-body">
              <label>Market<select disabled={isSearching || isSpinning} value={settings.market} onChange={event => updateSetting('market', event.target.value)}>{DEFAULT_MARKET_REGISTRY.map(market => <option key={market.symbol} value={market.symbol}>{market.label} ({market.symbol})</option>)}</select></label>
              <label>Prediction / Contract type<select disabled={isSearching || isSpinning} value={settings.prediction} onChange={event => updateSetting('prediction', event.target.value as Prediction)}><option value="">Choose prediction</option><option value="EVEN">Even</option><option value="ODD">Odd</option><option value="OVER">Over</option><option value="UNDER">Under</option><option value="RISE">Rise</option><option value="FALL">Fall</option></select></label>
              <label>Entry trigger digit<select disabled={isSearching || isSpinning} value={settings.entryDigit} onChange={event => updateSetting('entryDigit', event.target.value)}>{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={String(digit)}>{digit}</option>)}</select></label>
              {(settings.prediction === 'OVER' || settings.prediction === 'UNDER') && <label>Contract barrier<select disabled={isSearching || isSpinning} value={settings.digit} onChange={event => updateSetting('digit', event.target.value)}>{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={String(digit)}>{digit}</option>)}</select></label>}
              <div className="seven-spin__fields">
                <label>Stake amount<input type="number" min="0.01" step="0.01" value={settings.stake} onChange={event => updateSetting('stake', event.target.value)} /></label>
                <label>Stop loss<input type="number" min="0.01" step="0.01" value={settings.stopLoss} onChange={event => updateSetting('stopLoss', event.target.value)} /></label>
                <label>Take profit<input type="number" min="0.01" step="0.01" value={settings.takeProfit} onChange={event => updateSetting('takeProfit', event.target.value)} /></label>
              </div>
              <div className="seven-spin__martingale">
                <label className="seven-spin__check"><input type="checkbox" checked={settings.martingale} onChange={event => updateSetting('martingale', event.target.checked)} /> Martingale · 1.5×</label>
                <span>{settings.martingale ? `ON · next stake ${Number((Number(settings.stake) * Math.pow(1.5, martingaleLosses)).toFixed(2)) || 0} ${account?.currency || 'USD'} after ${martingaleLosses} consecutive loss${martingaleLosses === 1 ? '' : 'es'}` : 'OFF · every spin uses the base stake'}</span>
                <small>When enabled, the next stake increases by 1.5× after a loss and resets to the base stake after a win. Turn it on or off manually.</small>
              </div>
              <label>Account<select value={settings.accountMode} disabled={manualReviewRequired || isSearching || isSpinning} onChange={event => changeAccountMode(event.target.value as 'demo' | 'real')}><option value="demo">Demo account</option><option value="real">Real account</option></select></label>
              <label className="seven-spin__check"><input type="checkbox" checked={settings.muted} onChange={event => updateSetting('muted', event.target.checked)} /> Mute spin and result sounds</label>
              <div className="seven-spin__account">
                <strong>{account ? (account.account_id + ' · ' + (balance === null ? 'Balance syncing' : balance.toFixed(2) + ' ' + account.currency)) : status}</strong>
                <span>{connected && ready ? `Connected · live entry digit ${settings.entryDigit} · Deriv settlement confirms result` : 'Deriv connection required · live tick entry'}</span>
                <button type="button" onClick={authorize} disabled={connecting}>{connecting ? 'CONNECTING…' : connected ? 'REAUTHORIZE DERIV' : 'CONNECT DERIV'}</button>
              </div>
              <div className="seven-spin__risk"><span>Session P/L: {sessionNet.toFixed(2)} {account?.currency || 'USD'}</span><span>{sessionStopped ? 'Risk limit reached' : 'Stop loss and take profit pause new spins'}</span><button type="button" onClick={resetSession} disabled={manualReviewRequired || isSpinning || isSearching}>Reset session limits</button>{manualReviewRequired && <strong>Manual contract review required before resetting.</strong>}</div>
              {error && <p className="seven-spin__error">{error}</p>}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
