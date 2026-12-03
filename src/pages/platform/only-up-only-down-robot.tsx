import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { recordSettledDerivTrade } from '@/trading/client-trade-journal';
import { createOverUnderContracts } from '@/robots/only-up-only-down-engine';
import './only-up-only-down-robot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
type Mode = 'demo' | 'real';
type Side = 'over' | 'under';
type Stage = 'idle' | 'proposals' | 'buys' | 'settling';
type Pair = { proposalReqs: Map<number, Side>; proposals: Map<Side, any>; buyReqs: Map<number, Side>; contractIds: Map<Side, number>; settlementReqs: Map<number, Side>; settled: Set<Side>; pnl: Map<Side, number> };
type Settings = { market: string; duration: number; stake: string; takeProfit: string; stopLoss: string; accountMode: Mode; martingaleEnabled: boolean };
const defaults: Settings = { market: 'R_10', duration: 2, stake: '1.00', takeProfit: '20.00', stopLoss: '20.00', accountMode: 'demo', martingaleEnabled: false };
const formatMoney = (n: number, currency: string) => (n > 0 ? '+' : '') + n.toFixed(2) + ' ' + currency;
const MARTINGALE_MULTIPLIER = 1.5;
const MAX_MARTINGALE_STEPS = 4;

export default function Over1Under8Robot() {
  const [settings, setSettings] = useState<Settings>(() => { try { return { ...defaults, ...JSON.parse(localStorage.getItem('seven7_over1_under8_settings') || '{}') }; } catch { return defaults; } });
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const balanceRef = useRef<number | null>(null);
  const [connected, setConnected] = useState(false);
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [running, setRunning] = useState(false);
  const [net, setNet] = useState(0);
  const [pairs, setPairs] = useState(0);
  const [last, setLast] = useState<{ over: number; under: number } | null>(null);
  const [status, setStatus] = useState('Connect your Deriv account to get started.');
  const [error, setError] = useState('');
  const [manualReview, setManualReview] = useState(false);
  const [history, setHistory] = useState<Array<{ id: number; over: number; under: number; net: number }>>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const accountRef = useRef<DerivAccount | null>(null);
  const settingsRef = useRef(settings);
  const guardRef = useRef(new TradeIntegrityGuard());
  const stageRef = useRef<Stage>('idle');
  const pairRef = useRef<Pair | null>(null);
  const activeRef = useRef(false);
  const netRef = useRef(0);
  const reqRef = useRef(96000);
  const timerRef = useRef<number | null>(null);
  const restoringRef = useRef(false);
  const requestPairRef = useRef<() => void>(() => undefined);
  const martingaleStepsRef = useRef<{ over: number; under: number }>({ over: 0, under: 0 });

  useEffect(() => { settingsRef.current = settings; try { localStorage.setItem('seven7_over1_under8_settings', JSON.stringify(settings)); } catch { /* keep in memory */ } }, [settings]);
  useEffect(() => { accountRef.current = account; }, [account]);
  useEffect(() => { try { localStorage.setItem('seven7_over1_under8_net_' + settings.accountMode, String(net)); } catch { /* keep in memory */ } }, [net, settings.accountMode]);
  const clearTimer = () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current); timerRef.current = null; };
  const stopSafely = useCallback((message: string, review = false) => {
    activeRef.current = false; clearTimer(); stageRef.current = 'idle'; pairRef.current = null;
    setRunning(false); setReady(!review && wsRef.current?.readyState === WebSocket.OPEN); setManualReview(review); setStatus(message);
  }, []);

  const requestPair = useCallback(() => {
    const ws = wsRef.current, s = settingsRef.current;
    if (!activeRef.current || stageRef.current !== 'idle' || !ws || ws.readyState !== WebSocket.OPEN) return;
    const baseStake = Number(s.stake);
    if (!Number.isFinite(baseStake) || baseStake <= 0 || s.duration < 1 || s.duration > 7) { stopSafely('Choose a valid stake and a duration from 1–7 ticks.'); return; }
    if (!s.martingaleEnabled) martingaleStepsRef.current = { over: 0, under: 0 };
    const overStake = baseStake * (s.martingaleEnabled ? MARTINGALE_MULTIPLIER ** martingaleStepsRef.current.over : 1);
    const underStake = baseStake * (s.martingaleEnabled ? MARTINGALE_MULTIPLIER ** martingaleStepsRef.current.under : 1);
    if (!Number.isFinite(overStake + underStake) || balanceRef.current === null || overStake + underStake > balanceRef.current) {
      stopSafely('Available balance cannot cover both current stakes. Reduce stake or review Martingale progression.');
      return;
    }
    const legs = createOverUnderContracts({ market: s.market, overStake, underStake, duration: s.duration });
    const pair: Pair = { proposalReqs: new Map(), proposals: new Map(), buyReqs: new Map(), contractIds: new Map(), settlementReqs: new Map(), settled: new Set(), pnl: new Map() };
    pairRef.current = pair; stageRef.current = 'proposals';
    setStatus('Requesting fresh Over 1 and Under 8 quotes together…');
    legs.forEach(leg => {
      const id = ++reqRef.current; pair.proposalReqs.set(id, leg.side);
      ws.send(JSON.stringify({ proposal: 1, amount: leg.stake, basis: 'stake', contract_type: leg.contract_type, barrier: leg.barrier, currency: accountRef.current?.currency || 'USD', duration: s.duration, duration_unit: 't', underlying_symbol: s.market, req_id: id }));
    });
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      if (stageRef.current === 'proposals') stopSafely('Quote request timed out. No BUY was sent.');
      else if (stageRef.current !== 'idle') stopSafely('Trade confirmation timed out. Check Deriv history before restarting.', true);
    }, 20000);
  }, [stopSafely]);
  requestPairRef.current = requestPair;

  const connectAccount = useCallback(async (selected: DerivAccount, token: string) => {
    wsRef.current?.close(); setAccount(null); setReady(false); setConnecting(true); setError(''); setBalance(null); balanceRef.current = null;
    setStatus('Connecting securely to Deriv…');
    const ws = new WebSocket(await DerivWSAccountsService.fetchOTPWebSocketURL(token, selected.account_id));
    wsRef.current = ws;
    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      setConnected(true); setAccount(selected); setConnecting(false); setStatus('Checking balance and open contracts…');
      ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++reqRef.current }));
      ws.send(JSON.stringify({ portfolio: 1, req_id: ++reqRef.current }));
    };
    ws.onmessage = event => {
      if (wsRef.current !== ws) return;
      let m: any; try { m = JSON.parse(String(event.data)); } catch { return; }
      const id = Number(m.req_id), pair = pairRef.current;
      if (m.error) {
        if (pair?.proposalReqs.has(id)) stopSafely('Deriv rejected a quote: ' + (m.error.message || 'proposal error') + '. No BUY was sent.');
        else if (stageRef.current !== 'idle') stopSafely('Deriv returned an uncertain execution response. Check contract history before restarting.', true);
        else setError(m.error.message || 'Deriv request failed.');
        return;
      }
      if (m.msg_type === 'balance') { const amount = Number(m.balance?.balance); if (Number.isFinite(amount)) { balanceRef.current = amount; setBalance(amount); } }
      if (m.msg_type === 'portfolio') {
        const open = (m.portfolio?.contracts || []).filter((c: any) => Number(c.is_expired) === 0 && Number(c.is_sold) === 0);
        setReady(open.length === 0 && !manualReview);
        if (open.length) setStatus('An existing open contract must settle before starting.');
        else if (!activeRef.current) setStatus('Connected · ready for paired execution.');
      }
      if (m.msg_type === 'proposal' && pair && stageRef.current === 'proposals' && pair.proposalReqs.has(id)) {
        const side = pair.proposalReqs.get(id)!;
        const type = side === 'over' ? 'DIGITOVER' : 'DIGITUNDER';
        const barrier = side === 'over' ? 1 : 8;
        const quote = m.proposal, echo = m.echo_req || {};
        if (!quote?.id) { stopSafely('Deriv did not return a valid ' + side.toUpperCase() + ' quote.'); return; }
        const check = guardRef.current.validateProposal({ ...quote, contract_type: echo.contract_type || type, barrier: echo.barrier ?? quote.barrier ?? barrier, underlying_symbol: echo.underlying_symbol || settingsRef.current.market, duration: echo.duration ?? settingsRef.current.duration, duration_unit: echo.duration_unit || 't' }, { symbol: settingsRef.current.market, contractType: type, barrier, duration: settingsRef.current.duration, durationUnit: 't' });
        if (!check.valid) { stopSafely('Trade Integrity blocked the ' + side.toUpperCase() + ' quote: ' + check.reason); return; }
        pair.proposals.set(side, quote);
        if (pair.proposals.size === 2) {
          if (!activeRef.current) { stopSafely('Stopped before purchase. No contracts were opened.'); return; }
          const linked = accountRef.current;
          const claims = (['over', 'under'] as Side[]).map(direction => ({ accountId: linked?.account_id || '', accountType: settingsRef.current.accountMode, botId: 'over1-under8-robot', symbol: settingsRef.current.market, contractType: direction === 'over' ? 'DIGITOVER' : 'DIGITUNDER', barrier: direction === 'over' ? 1 : 8, duration: settingsRef.current.duration, proposalId: String(pair.proposals.get(direction)!.id) }));
          if (!linked || !guardRef.current.claimPurchases(claims)) { stopSafely('Trade Integrity blocked the paired purchase. No BUY was sent.'); return; }
          stageRef.current = 'buys'; setStatus('Quotes verified · buying Over 1 and Under 8 together…');
          (['over', 'under'] as Side[]).forEach(direction => {
            const buyId = ++reqRef.current; pair.buyReqs.set(buyId, direction);
            ws.send(JSON.stringify({ buy: pair.proposals.get(direction)!.id, price: Number(pair.proposals.get(direction)!.ask_price), req_id: buyId }));
          });
          clearTimer(); timerRef.current = window.setTimeout(() => { if (stageRef.current !== 'idle') stopSafely('Both purchases did not confirm in time. Check Deriv contract history.', true); }, 30000);
        }
      }
      if (m.msg_type === 'buy' && pair && stageRef.current === 'buys' && pair.buyReqs.has(id)) {
        const side = pair.buyReqs.get(id)!, contractId = Number(m.buy?.contract_id);
        if (!Number.isFinite(contractId) || contractId <= 0) { stopSafely('Deriv did not confirm the ' + side.toUpperCase() + ' contract. Review account history.', true); return; }
        pair.contractIds.set(side, contractId);
        if (pair.contractIds.size === 2) {
          stageRef.current = 'settling'; setStatus('Both digit contracts purchased · waiting for settlement…');
          (['over', 'under'] as Side[]).forEach(direction => {
            const settlementId = ++reqRef.current; pair.settlementReqs.set(settlementId, direction);
            ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: pair.contractIds.get(direction), subscribe: 1, req_id: settlementId }));
          });
        }
      }
      if (m.msg_type === 'proposal_open_contract' && pair && stageRef.current === 'settling') {
        const side = pair.settlementReqs.get(id), contract = m.proposal_open_contract;
        if (!side || !contract?.is_sold || pair.settled.has(side)) return;
        const pnl = Number(contract.profit || 0);
        if (!Number.isFinite(pnl)) { stopSafely('Invalid settlement result. Check Deriv contract history.', true); return; }
        pair.pnl.set(side, pnl); pair.settled.add(side); if (m.subscription?.id) ws.send(JSON.stringify({ forget: m.subscription.id }));
        const auth = getAuthInfo(), linked = accountRef.current;
        if (auth?.access_token && linked) {
          const now = new Date().toISOString(), boughtAt = Number(contract.purchase_time);
          void recordSettledDerivTrade({ accessToken: auth.access_token, accountId: linked.account_id, accountType: linked.account_type, strategyId: 'only-up-only-down-robot', contractId: String(contract.contract_id), contractType: String(contract.contract_type || (side === 'over' ? 'DIGITOVER' : 'DIGITUNDER')), symbol: String(contract.underlying || settingsRef.current.market), stake: Number(contract.buy_price || settingsRef.current.stake), payout: Number(contract.payout || 0), profit: pnl, status: contract.status === 'won' ? 'won' : contract.status === 'lost' ? 'lost' : 'sold', openedAt: Number.isFinite(boughtAt) && boughtAt > 0 ? new Date(boughtAt * 1000).toISOString() : now, settledAt: now });
        }
        if (pair.settled.size === 2) {
          clearTimer();
          const over = pair.pnl.get('over') || 0, under = pair.pnl.get('under') || 0, combined = over + under;
          const next = netRef.current + combined; netRef.current = next; setNet(next); setLast({ over, under }); setPairs(n => n + 1);
          setHistory(old => [{ id: Date.now(), over, under, net: combined }, ...old].slice(0, 10));
          pairRef.current = null; stageRef.current = 'idle';
          const sl = Number(settingsRef.current.stopLoss), tp = Number(settingsRef.current.takeProfit);
          let martingaleLimitHit = false;
          if (settingsRef.current.martingaleEnabled) {
            (['over', 'under'] as Side[]).forEach(direction => {
              const result = pair.pnl.get(direction) || 0;
              if (result < 0) {
                if (martingaleStepsRef.current[direction] >= MAX_MARTINGALE_STEPS) martingaleLimitHit = true;
                else martingaleStepsRef.current[direction] += 1;
              } else if (result > 0) martingaleStepsRef.current[direction] = 0;
            });
          } else martingaleStepsRef.current = { over: 0, under: 0 };
          if (next <= -sl || next >= tp) stopSafely(next >= tp ? 'Take profit reached · robot stopped.' : 'Stop-loss reached · robot stopped.');
          else if (martingaleLimitHit) stopSafely('Martingale safety limit reached after repeated losses. Review the session before restarting.');
          else if (activeRef.current) { setStatus('Pair settled · next Over 1 / Under 8 entry starting.'); requestPairRef.current(); }
          else { setRunning(false); setReady(true); setStatus('Stopped · current pair settled safely.'); }
        }
      }
    };
    ws.onerror = () => { if (wsRef.current !== ws) return; setConnected(false); setReady(false); setConnecting(false); if (stageRef.current !== 'idle') stopSafely('Connection failed during a trade. Check Deriv history.', true); else setError('Deriv connection error. Reconnect your account.'); };
    ws.onclose = () => { if (wsRef.current !== ws) return; setConnected(false); setReady(false); setConnecting(false); if (stageRef.current !== 'idle') stopSafely('Connection closed during execution. Check Deriv history.', true); else setStatus('Deriv connection closed.'); };
  }, [stopSafely]);

  const restoreConnection = useCallback(async () => {
    if (restoringRef.current || accountRef.current) return;
    restoringRef.current = true; setConnecting(true);
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) { setConnecting(false); setStatus('Authorize Deriv to connect this robot.'); return; }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv authorization expired. Reconnect your account.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const selected = accounts.find(item => item.account_type === settingsRef.current.accountMode);
      if (!selected) throw new Error('No ' + settingsRef.current.accountMode + ' Deriv account is available.');
      await connectAccount(selected, auth.access_token);
    } catch (e) { setConnecting(false); setError(e instanceof Error ? e.message : 'Could not restore Deriv connection.'); }
    finally { restoringRef.current = false; }
  }, [connectAccount]);

  useEffect(() => {
    void restoreConnection();
    const onAuth = () => { void restoreConnection(); };
    window.addEventListener('seven7-deriv-authorized', onAuth);
    return () => { window.removeEventListener('seven7-deriv-authorized', onAuth); activeRef.current = false; clearTimer(); wsRef.current?.close(); wsRef.current = null; };
  }, [restoreConnection]);

  const authorize = async () => {
    setError(''); setConnecting(true);
    try { sessionStorage.setItem('seven7_strategy_return_to', '/only-up-only-down-robot'); await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' }); }
    catch (e) { setConnecting(false); setError(e instanceof Error ? e.message : 'Could not start Deriv authorization.'); }
  };
  const changeMode = (mode: Mode) => {
    if (activeRef.current || stageRef.current !== 'idle') return;
    setSettings(s => ({ ...s, accountMode: mode }));
    const restored = (() => { try { return Number(localStorage.getItem('seven7_over1_under8_net_' + mode)) || 0; } catch { return 0; } })();
    netRef.current = restored; setNet(restored); setReady(false); setAccount(null); setBalance(null); balanceRef.current = null; wsRef.current?.close(); wsRef.current = null; setConnected(false); setStatus('Reconnect to the selected account type.');
  };
  const start = () => {
    const stake = Number(settings.stake), sl = Number(settings.stopLoss), tp = Number(settings.takeProfit);
    if (settings.duration < 1 || settings.duration > 7) { setError('Choose a duration from 1–7 ticks.'); return; }
    if (!Number.isFinite(stake) || stake <= 0 || balanceRef.current === null || stake * 2 > balanceRef.current) { setError('Available balance must cover both base contract stakes (2 × stake).'); return; }
    if (!Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp) || tp <= 0) { setError('Enter positive take-profit and stop-loss values.'); return; }
    if (!connected || !ready || !account || wsRef.current?.readyState !== WebSocket.OPEN) { setError('Connect and synchronize a Deriv account before starting.'); return; }
    if (manualReview) { setError('Manual contract review is required before restarting.'); return; }
    netRef.current = net; martingaleStepsRef.current = { over: 0, under: 0 }; activeRef.current = true; setRunning(true); setError(''); setHistory([]); setLast(null); setPairs(0); setStatus('Robot started · paired Over 1 and Under 8 execution.'); requestPair();
  };
  const stop = () => {
    activeRef.current = false; setRunning(false);
    if (stageRef.current === 'proposals') stopSafely('Stopped before purchase · no contracts were opened.');
    else if (stageRef.current === 'idle') setStatus('Robot stopped.');
    else setStatus('Stop requested · current contracts will settle; no new pair will start.');
  };
  const reset = () => { if (activeRef.current || stageRef.current !== 'idle' || manualReview) return; netRef.current = 0; martingaleStepsRef.current = { over: 0, under: 0 }; setNet(0); setHistory([]); setLast(null); setPairs(0); };
  const currency = account?.currency || 'USD';
  return <main className="ouod">
    <header className="ouod__header"><a href="/" className="ouod__brand"><span className="ouod__brand-mark">7</span><span><strong>SEVEN 7</strong><small>ROBOT WORKSPACE</small></span></a><span className="ouod__live-pill"><i />{running ? 'ROBOT ACTIVE' : connected ? 'ACCOUNT CONNECTED' : 'NOT CONNECTED'}</span></header>
    <section className="ouod__hero"><div className="ouod__orb ouod__orb--one" /><div className="ouod__orb ouod__orb--two" /><small>PAIRED DIGIT CONTRACT ROBOT</small><h1>OVER<span>1</span> / UNDER<span className="down">8</span></h1><p>Digit Over 1 + Digit Under 8 · both contracts purchased together</p></section>
    <section className="ouod__panel">
      <div className="ouod__panel-heading"><div><small>ROBOT CONTROLS</small><h2>Execution dashboard</h2></div><b>{running ? 'RUNNING' : 'READY'}</b></div>
      <div className="ouod__grid">
        <label className="ouod__field ouod__field--wide">Market<select value={settings.market} disabled={running || stageRef.current !== 'idle'} onChange={e => setSettings(s => ({ ...s, market: e.target.value }))}>{DEFAULT_MARKET_REGISTRY.map(m => <option key={m.symbol} value={m.symbol}>{m.label} · {m.symbol}</option>)}</select></label>
        <label className="ouod__field">Duration (ticks)<select value={settings.duration} disabled={running || stageRef.current !== 'idle'} onChange={e => setSettings(s => ({ ...s, duration: Number(e.target.value) }))}>{[1,2,3,4,5,6,7].map(n => <option key={n} value={n}>{n} {n === 1 ? 'tick' : 'ticks'}</option>)}</select></label>
        <label className="ouod__field">Base stake (per contract)<input type="number" min="0.01" step="0.01" value={settings.stake} disabled={running || stageRef.current !== 'idle'} onChange={e => setSettings(s => ({ ...s, stake: e.target.value }))} /></label>
        <label className="ouod__field">Martingale (1.5×)<select value={settings.martingaleEnabled ? 'on' : 'off'} disabled={running || stageRef.current !== 'idle'} onChange={e => { martingaleStepsRef.current = { over: 0, under: 0 }; setSettings(s => ({ ...s, martingaleEnabled: e.target.value === 'on' })); }}><option value="off">OFF · fixed stake</option><option value="on">ON · 1.5× after each losing leg</option></select></label>
        <label className="ouod__field">Take profit ({currency})<input type="number" min="0.01" step="0.01" value={settings.takeProfit} disabled={running || stageRef.current !== 'idle'} onChange={e => setSettings(s => ({ ...s, takeProfit: e.target.value }))} /></label>
        <label className="ouod__field">Stop-loss ({currency})<input type="number" min="0.01" step="0.01" value={settings.stopLoss} disabled={running || stageRef.current !== 'idle'} onChange={e => setSettings(s => ({ ...s, stopLoss: e.target.value }))} /></label>
        <label className="ouod__field">Account<select value={settings.accountMode} disabled={running || stageRef.current !== 'idle' || manualReview} onChange={e => changeMode(e.target.value as Mode)}><option value="demo">Demo account</option><option value="real">Real account</option></select></label>
      </div>
      <div className="ouod__directions"><div className="ouod__direction ouod__direction--up"><span>↑</span><div><strong>DIGIT OVER 1</strong><small>DIGITOVER · BARRIER 1</small></div><b>{last ? formatMoney(last.over, currency) : '—'}</b></div><div className="ouod__direction ouod__direction--down"><span>↓</span><div><strong>DIGIT UNDER 8</strong><small>DIGITUNDER · BARRIER 8</small></div><b>{last ? formatMoney(last.under, currency) : '—'}</b></div></div>
      <div className="ouod__actions"><button className="ouod__start" onClick={start} disabled={running || connecting || !connected || !ready || manualReview}>START ROBOT</button><button className="ouod__stop" onClick={stop} disabled={!running && stageRef.current === 'idle'}>STOP</button></div>
      <div className="ouod__status" role="status"><i className={running ? 'is-active' : ''} />{status}</div>
      {error && <p className="ouod__error" role="alert">{error}</p>}{manualReview && <p className="ouod__review">Manual review required. Check Deriv contract history and open positions before restarting.</p>}
      <div className="ouod__account"><span>{account ? account.account_id + ' · ' + (balance === null ? 'Balance syncing…' : balance.toFixed(2) + ' ' + currency) : 'Deriv account not connected'}</span><button onClick={authorize} disabled={connecting}>{connecting ? 'CONNECTING…' : connected ? 'REAUTHORIZE' : 'CONNECT DERIV'}</button></div>
    </section>
    <section className="ouod__profit"><div><small>SESSION PROFIT / LOSS</small><strong className={net > 0 ? 'positive' : net < 0 ? 'negative' : ''}>{formatMoney(net, currency)}</strong></div><div><small>PAIRED ENTRIES SETTLED</small><strong>{pairs}</strong></div><button onClick={reset} disabled={running || stageRef.current !== 'idle' || manualReview}>RESET P/L</button></section>
    {history.length > 0 && <section className="ouod__history"><h3>Recent paired results</h3>{history.map(row => <div key={row.id}><span>OVER 1 {formatMoney(row.over, currency)}</span><span>UNDER 8 {formatMoney(row.under, currency)}</span><strong className={row.net >= 0 ? 'positive' : 'negative'}>{formatMoney(row.net, currency)}</strong></div>)}</section>}
    <p className="ouod__footnote">Each entry buys Digit Over 1 and Digit Under 8 together. Martingale is manual and OFF by default; when enabled, each side independently increases by 1.5× after its own loss and resets after a win. Progression is capped at four increases; balance, stop-loss and take-profit protections remain active. Trading involves risk; no profit is guaranteed.</p>
  </main>;
}
