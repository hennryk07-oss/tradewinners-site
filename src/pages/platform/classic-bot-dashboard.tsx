import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import './classic-bot-dashboard.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type Mode = 'digit-match' | 'odd-only';
type Stage = 'idle' | 'scanning' | 'proposal' | 'buy' | 'contract' | 'complete';
type Trade = { id: string; digit: number; contractType: 'DIGITMATCH' | 'DIGITODD'; stake: number; profit: number | null; status: 'OPEN' | 'WON' | 'LOST'; time: string };
type Meta = { type: 'balance' | 'contracts' | 'proposal' | 'buy' | 'portfolio'; digit?: number; contractType?: 'DIGITMATCH' | 'DIGITODD' };

const money = (value: number, currency: string) => (value >= 0 ? '+' : '') + value.toFixed(2) + ' ' + currency;
const lastDigit = (quote: number, pip: number) => {
  if (!Number.isFinite(quote) || !Number.isInteger(pip) || pip < 0 || pip > 10) return null;
  const digit = Number(quote.toFixed(pip).replace('.', '').slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
};

export default function ClassicBotDashboard() {
  const [mode, setMode] = useState<Mode>('digit-match');
  const [selectedDigit, setSelectedDigit] = useState(7);
  const [symbol, setSymbol] = useState('1HZ10V');
  const [stake, setStake] = useState('0.35');
  const [accountMode, setAccountMode] = useState<'demo' | 'real'>('demo');
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [availableContracts, setAvailableContracts] = useState<string[]>([]);
  const [reconciling, setReconciling] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [quote, setQuote] = useState('—');
  const [liveDigit, setLiveDigit] = useState<number | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('Connect Deriv to prepare your Classic Bot session.');
  const [error, setError] = useState('');
  const [trades, setTrades] = useState<Trade[]>([]);
  const [sessionNet, setSessionNet] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const accountRef = useRef<DerivAccount | null>(null);
  const reqRef = useRef(0);
  const metaRef = useRef(new Map<number, Meta>());
  const runningRef = useRef(false);
  const stageRef = useRef<Stage>('idle');
  const symbolRef = useRef(symbol);
  const stakeRef = useRef(stake);
  const modeRef = useRef(mode);
  const selectedDigitRef = useRef(selectedDigit);
  const lastEpochRef = useRef<number | null>(null);
  const pendingDigitRef = useRef<number | null>(null);
  const pendingProposalRef = useRef<any>(null);
  const pendingBuyRef = useRef<number | null>(null);
  const activeContractRef = useRef<string | null>(null);
  const uncertainRef = useRef(false);
  const scanTimerRef = useRef<number | null>(null);
  const actionTimerRef = useRef<number | null>(null);
  const settledRef = useRef(0);
  const balanceRef = useRef<number | null>(null);
  const currencyRef = useRef('USD');

  symbolRef.current = symbol;
  stakeRef.current = stake;
  modeRef.current = mode;
  selectedDigitRef.current = selectedDigit;

  const setStageSafe = (next: Stage) => { stageRef.current = next; setStage(next); };
  const send = useCallback((payload: Record<string, unknown>, meta?: Meta) => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const req_id = ++reqRef.current;
    if (meta) metaRef.current.set(req_id, meta);
    try { ws.send(JSON.stringify({ ...payload, req_id })); return req_id; }
    catch { metaRef.current.delete(req_id); return null; }
  }, []);

  const stopActionTimer = () => { if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current); actionTimerRef.current = null; };
  const stopScanTimer = () => {
    if (scanTimerRef.current !== null) window.clearTimeout(scanTimerRef.current);
    scanTimerRef.current = null;
  };
  const pause = (message: string) => {
    runningRef.current = false;
    setRunning(false);
    stopScanTimer();
    if (stageRef.current === 'scanning' || stageRef.current === 'proposal') setStageSafe('idle');
    setStatus(message);
  };
  const armScanWindow = () => {
    stopScanTimer();
    scanTimerRef.current = window.setTimeout(() => {
      if (runningRef.current && stageRef.current === 'scanning') {
        pause('No qualified entry in the 30-second scan window. Session paused safely; press Start to scan again.');
      }
    }, 30000);
  };

  const connect = useCallback(async () => {
    if (connecting || connected) return;
    setConnecting(true);
    setError('');
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to', '/classic-bot');
        await initiateLogin({ clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' });
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at * 1000 - 30000) {
        if (!auth.refresh_token) throw new Error('Deriv session expired. Reconnect and authorize again.');
        auth = await refreshAccessToken(auth.refresh_token, APP_ID);
      }
      const accounts = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const preferredId = localStorage.getItem('active_loginid');
      const selected = accounts.find(item => item.account_type === accountMode && item.account_id === preferredId)
        || accounts.find(item => item.account_type === accountMode);
      if (!selected) throw new Error('No authorized ' + accountMode.toUpperCase() + ' Deriv account was found.');
      accountRef.current = selected;
      const lockKey = 'seven7-classic-bot:' + selected.account_id;
      uncertainRef.current = localStorage.getItem(lockKey + ':pending') === '1' || !!localStorage.getItem(lockKey + ':open');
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
        setStatus(uncertainRef.current ? 'An earlier Classic Bot purchase is unresolved. Check Deriv history before unlocking.' : 'Deriv connected. Checking balance and Digit Match availability.');
        send({ balance: 1, subscribe: 1 }, { type: 'balance' });
        send({ contracts_for: symbolRef.current }, { type: 'contracts' });
        send({ ticks: symbolRef.current, subscribe: 1 });
      };
      ws.onmessage = event => {
        if (socketRef.current !== ws) return;
        let msg: any;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        const req = Number(msg.req_id);
        const meta = metaRef.current.get(req);
        if (msg.error) {
          metaRef.current.delete(req);
          if (meta?.type === 'proposal') {
            stopActionTimer();
            pendingDigitRef.current = null;
            setStageSafe('scanning');
            setStatus('Deriv rejected the quote. Waiting for a new qualified tick.');
            armScanWindow();
          } else if (meta?.type === 'buy' || stageRef.current === 'buy') {
            uncertainRef.current = true;
            pause('Purchase acknowledgement was ambiguous. Trading locked; check Deriv contract history before restarting.');
          } else {
            setError(String(msg.error.message || 'Deriv request failed.'));
            if (meta?.type === 'contracts') setAvailableContracts([]);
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
          const confirmed = window.confirm('Deriv reports no open contracts. Check Deriv transaction history and confirm there is no unconfirmed Classic Bot purchase before unlocking.');
          if (!confirmed) { setStatus('Safety lock retained. Check Deriv transaction history before trying again.'); return; }
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.removeItem(lockKey + ':pending');
          localStorage.removeItem(lockKey + ':open');
          uncertainRef.current = false;
          activeContractRef.current = null;
          pendingBuyRef.current = null;
          setError('');
          setStatus('Reconciliation complete. No open contracts were found and transaction history was confirmed.');
        }
        if (msg.msg_type === 'balance' && msg.balance) {
          const value = Number(msg.balance.balance);
          if (Number.isFinite(value)) { balanceRef.current = value; setBalance(value); }
          if (msg.balance.currency) { currencyRef.current = String(msg.balance.currency); setCurrency(currencyRef.current); }
        }
        if (msg.msg_type === 'contracts_for' && meta?.type === 'contracts') {
          metaRef.current.delete(req);
          const available = msg.contracts_for?.available || [];
          const contractTypes = available.map((item: any) => String(item.contract_type || '')).filter(Boolean);
          setAvailableContracts(contractTypes);
          setStatus(contractTypes.includes('DIGITMATCH') || contractTypes.includes('DIGITODD') ? 'Digit Match and Odd contract availability checked. Configure your session and press Start.' : 'Digit Match and Odd contracts are not available for this market. No trades will be placed.');
        }
        if (msg.msg_type === 'tick' && msg.tick?.symbol === symbolRef.current) {
          const price = Number(msg.tick.quote);
          const digit = lastDigit(price, Number(msg.tick.pip_size));
          const epoch = Number(msg.tick.epoch);
          if (digit === null || !Number.isInteger(epoch) || Math.abs(Date.now() / 1000 - epoch) > 5) return;
          setQuote(String(msg.tick.quote));
          setLiveDigit(digit);
          if (!runningRef.current || stageRef.current !== 'scanning' || uncertainRef.current || activeContractRef.current || pendingBuyRef.current !== null) return;
          if (lastEpochRef.current === epoch) return;
          const qualified = modeRef.current === 'digit-match' ? digit === selectedDigitRef.current : [1,3,5,7,9].includes(digit);
          if (!qualified) return;
          lastEpochRef.current = epoch;
          stopScanTimer();
          pendingDigitRef.current = digit;
          const contractType = modeRef.current === 'odd-only' ? 'DIGITODD' : 'DIGITMATCH';
          setStatus((modeRef.current === 'odd-only' ? 'Odd digit ' : 'Selected digit ') + digit + ' confirmed. Requesting ' + contractType + ' quote.');
          setStageSafe('proposal');
          const proposalPayload: Record<string, unknown> = { proposal: 1, amount: Number(stakeRef.current), basis: 'stake', contract_type: contractType, currency: currencyRef.current, duration: 1, duration_unit: 't', underlying_symbol: symbolRef.current };
          if (contractType === 'DIGITMATCH') proposalPayload.barrier = String(digit);
          const proposalReq = send(proposalPayload, { type: 'proposal', digit, contractType });
          if (proposalReq === null) { pause('Could not request a Digit Match quote. No purchase was sent.'); return; }
          stopActionTimer();
          actionTimerRef.current = window.setTimeout(() => { if (stageRef.current === 'proposal') { pendingDigitRef.current = null; pause('Digit Match quote timed out. No purchase was sent; press Start to retry.'); } }, 10000);
        }
        if (msg.msg_type === 'proposal' && meta?.type === 'proposal') {
          metaRef.current.delete(req);
          stopActionTimer();
          const proposal = msg.proposal;
          const digit = meta.digit;
          const ask = Number(proposal?.ask_price);
          const payout = Number(proposal?.payout);
          const echo = msg.echo_req || {};
          const now = Math.floor(Date.now() / 1000);
          const valid = proposal?.id && digit !== undefined &&
            String(proposal.contract_type || echo.contract_type) === (meta.contractType || 'DIGITMATCH') &&
            String(proposal.underlying_symbol || echo.underlying_symbol) === symbolRef.current &&
            ((meta.contractType || 'DIGITMATCH') === 'DIGITODD' || Number(proposal.barrier ?? echo.barrier) === digit) &&
            Number.isFinite(ask) && ask >= 0.35 && ask <= Number(stakeRef.current) + 0.000001 &&
            Number.isFinite(payout) && payout > ask &&
            (!proposal.valid_to || Number(proposal.valid_to) > now) &&
            (balanceRef.current === null || ask <= balanceRef.current);
          if (!runningRef.current || stageRef.current !== 'proposal') {
            pendingDigitRef.current = null;
            setStageSafe('idle');
            setStatus('Session stopped before quote approval. No purchase sent.');
            return;
          }
          if (!valid) {
            pendingDigitRef.current = null;
            setStageSafe('scanning');
            setStatus('Quote integrity, stake, payout or balance check failed. No purchase sent.');
            armScanWindow();
            return;
          }
          pendingProposalRef.current = proposal;
          setStageSafe('buy');
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.setItem(lockKey + ':pending', '1');
          const buyReq = send({ buy: proposal.id, price: ask }, { type: 'buy', digit, contractType: meta.contractType || 'DIGITMATCH' });
          if (buyReq === null) {
            localStorage.removeItem(lockKey + ':pending');
            pause('Could not send the BUY request. No automatic retry was attempted.');
            return;
          }
          pendingBuyRef.current = buyReq;
          stopActionTimer();
          actionTimerRef.current = window.setTimeout(() => { if (pendingBuyRef.current === buyReq) { uncertainRef.current = true; pause('BUY acknowledgement timed out. Trading locked; verify Deriv contract history before restarting.'); } }, 15000);
          setStatus('Purchasing ' + (meta.contractType || 'DIGITMATCH') + ' · awaiting Deriv confirmation.');
        }
        if (msg.msg_type === 'buy' && meta?.type === 'buy') {
          metaRef.current.delete(req);
          stopActionTimer();
          pendingBuyRef.current = null;
          const id = Number(msg.buy?.contract_id);
          const digit = meta.digit;
          if (!Number.isSafeInteger(id) || id <= 0 || digit === undefined || !pendingProposalRef.current) {
            uncertainRef.current = true;
            pause('Deriv did not confirm a valid contract ID. Trading locked for reconciliation.');
            return;
          }
          activeContractRef.current = String(id);
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.removeItem(lockKey + ':pending');
          localStorage.setItem(lockKey + ':open', String(id));
          setTrades(old => [{ id: String(id), digit, contractType: meta.contractType || 'DIGITMATCH', stake: Number(msg.buy?.buy_price || pendingProposalRef.current.ask_price), profit: null, status: 'OPEN' as const, time: new Date().toLocaleTimeString() }, ...old].slice(0, 5));
          setStageSafe('contract');
          setStatus((meta.contractType || 'DIGITMATCH') + (meta.contractType === 'DIGITODD' ? ' odd-only contract' : ' ' + digit) + ' purchased and confirmed. Monitoring settlement.');
          send({ proposal_open_contract: 1, contract_id: id, subscribe: 1 });
          actionTimerRef.current = window.setTimeout(() => { if (activeContractRef.current === String(id)) { uncertainRef.current = true; pause('Contract settlement timed out. Check Deriv contract history before continuing.'); } }, 60000);
        }
        if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
          const contract = msg.proposal_open_contract;
          if (!activeContractRef.current || String(contract.contract_id) !== activeContractRef.current || contract.is_sold !== true) return;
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
          const id = activeContractRef.current;
          activeContractRef.current = null;
          const lockKey = 'seven7-classic-bot:' + (accountRef.current?.account_id || 'unknown');
          localStorage.removeItem(lockKey + ':open');
          pendingProposalRef.current = null;
          settledRef.current += 1;
          setTrades(old => old.map(item => item.id === id ? { ...item, profit, status: result } : item));
          setSessionNet(old => old + profit);
          if (settledRef.current >= 5) {
            runningRef.current = false;
            setRunning(false);
            setStageSafe('complete');
            stopScanTimer();
            setStatus('Five trades settled. Your Classic Bot session is complete.');
          } else if (runningRef.current) {
            setStageSafe('scanning');
            setStatus('Trade ' + settledRef.current + '/5 settled. Waiting for the next qualified digit.');
            armScanWindow();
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
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        setConnected(false);
        setConnecting(false);
        pause('Deriv connection closed. Reconnect before continuing.');
      };
    } catch (cause) {
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : 'Could not connect to Deriv.');
    }
  }, [accountMode, connected, connecting, send]);

  const start = () => {
    setError('');
    const amount = Number(stake);
    if (!connected || !account) { setError('Connect a Deriv account first.'); return; }
    if (balance === null) { setError('Wait for Deriv to confirm the current account balance before starting.'); return; }
    const requiredContract = mode === 'odd-only' ? 'DIGITODD' : 'DIGITMATCH';
    if (!availableContracts.includes(requiredContract)) { setError(requiredContract + ' is not available for this market.'); return; }
    if (!Number.isFinite(amount) || amount < 0.35) { setError('Stake must be at least 0.35 ' + currency + '.'); return; }
    if (balance !== null && amount > balance) { setError('Stake exceeds the available account balance.'); return; }
    if (uncertainRef.current || activeContractRef.current || pendingBuyRef.current !== null) { setError('An unresolved contract or purchase lock must be reconciled first.'); return; }
    if (settledRef.current >= 5) { setError('This five-trade session is complete. Choose Trade Again to begin a new session.'); return; }
    lastEpochRef.current = null;
    runningRef.current = true;
    setRunning(true);
    setStageSafe('scanning');
    setStatus('Classic Bot armed. Waiting for a qualified live digit; no random digit selection.');
    armScanWindow();
  };

  const tradeAgain = () => {
    if (activeContractRef.current || pendingBuyRef.current !== null || uncertainRef.current) return;
    settledRef.current = 0;
    setTrades([]);
    setSessionNet(0);
    setError('');
    setStageSafe('idle');
    setStatus('New five-trade session ready. Press Start when you are ready.');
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

  const changeMarket = (next: string) => {
    if (runningRef.current || activeContractRef.current || pendingBuyRef.current !== null) return;
    const ws = socketRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ forget_all: 'ticks' }));
      ws.send(JSON.stringify({ ticks: next, subscribe: 1 }));
      send({ contracts_for: next }, { type: 'contracts' });
    }
    setAvailableContracts([]);
    setSymbol(next);
    symbolRef.current = next;
    setStatus('Market changed. Verifying Digit Match availability.');
  };

  useEffect(() => () => {
    runningRef.current = false;
    stopScanTimer();
    stopActionTimer();
    socketRef.current?.close();
    socketRef.current = null;
  }, []);

  const settled = trades.filter(item => item.status !== 'OPEN').length;
  const wins = trades.filter(item => item.status === 'WON').length;
  const losses = trades.filter(item => item.status === 'LOST').length;
  const progress = Math.min(5, settled);
  const controlsLocked = running || stage === 'proposal' || stage === 'buy' || !!activeContractRef.current || pendingBuyRef.current !== null;

  return <main className="classic-bot">
    <header className="classic-bot__top">
      <Link to="/" className="classic-bot__back">← SEVEN 7 HOME</Link>
      <div className="classic-bot__brand"><span>7</span><div><small>SEVEN 7 · TRADING WORKSPACE</small><h1>CLASSIC BOT</h1><p>Digit Match · Odd-only · Five-trade session</p></div></div>
      <div className={'classic-bot__connection ' + (connected ? 'is-live' : '')}><i />{connected ? 'DERIV CONNECTED' : connecting ? 'CONNECTING' : 'NOT CONNECTED'}</div>
    </header>

    <section className="classic-bot__summary">
      <article><small>{accountMode.toUpperCase()} ACCOUNT BALANCE</small><strong>{balance === null ? '—' : balance.toFixed(2) + ' ' + currency}</strong><span>{account?.account_id || 'Connect your Deriv account'}</span></article>
      <article><small>SESSION PROFIT / LOSS</small><strong className={sessionNet >= 0 ? 'is-win' : 'is-loss'}>{money(sessionNet, currency)}</strong><span>{wins} wins · {losses} losses</span></article>
      <article><small>TRADE PROGRESS</small><strong>{progress}/5</strong><span>Settled trades</span></article>
    </section>

    <section className="classic-bot__panel classic-bot__settings">
      <div className="classic-bot__section-title"><div><small>SESSION SETTINGS</small><h2>Configure your trade</h2></div><span>MINIMUM STAKE 0.35 {currency}</span></div>
      <div className="classic-bot__fields">
        <label>ACCOUNT MODE<select value={accountMode} disabled={running || connecting || connected || !!activeContractRef.current || pendingBuyRef.current !== null} onChange={event => setAccountMode(event.target.value as 'demo' | 'real')}><option value="demo">Demo account</option><option value="real">Real account</option></select></label>
        <label>VOLATILITY MARKET<select value={symbol} disabled={controlsLocked} onChange={event => changeMarket(event.target.value)}>{MARKETS.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
        <label>TRADE MODE<select value={mode} disabled={controlsLocked} onChange={event => setMode(event.target.value as Mode)}><option value="digit-match">Digit Match</option><option value="odd-only">Odd-only</option></select></label>
        {mode === 'digit-match' ? <label>SELECT DIGIT<select value={selectedDigit} disabled={controlsLocked} onChange={event => setSelectedDigit(Number(event.target.value))}>{Array.from({length:10},(_,i)=><option key={i} value={i}>{i}</option>)}</select></label> : <label>ODD DIGITS<input value="1 · 3 · 5 · 7 · 9" readOnly /></label>}
        <label>STAKE ({currency})<input type="number" min="0.35" step="0.01" value={stake} disabled={controlsLocked} onChange={event => setStake(event.target.value)} /></label>
      </div>
      <div className="classic-bot__actions">
        {!connected ? <button className="is-primary" onClick={() => void connect()} disabled={connecting}>{connecting ? 'CONNECTING…' : 'CONNECT DERIV'}</button> : <button className="is-primary" onClick={start} disabled={running || controlsLocked && !running || stage === 'complete' || !availableContracts.includes(mode === 'odd-only' ? 'DIGITODD' : 'DIGITMATCH')}>{running ? 'SESSION RUNNING' : 'START SESSION'}</button>}
        <button className="is-stop" onClick={stop} disabled={!running}>STOP</button>
        <button className="is-secondary" onClick={tradeAgain} disabled={settled < 5 || !!activeContractRef.current || uncertainRef.current}>TRADE AGAIN</button>
        {uncertainRef.current && <button className="is-secondary" onClick={reconcile} disabled={!connected || reconciling}>{reconciling ? 'CHECKING…' : 'RECONCILE'}</button>}
      </div>
      {error && <p className="classic-bot__error" role="alert">{error}</p>}
      <p className="classic-bot__status" aria-live="polite">{status}</p>
    </section>

    <section className="classic-bot__panel classic-bot__progress">
      <div className="classic-bot__section-title"><div><small>FIVE-TRADE SESSION</small><h2>Signal progress</h2></div><strong>{settled}/5</strong></div>
      <div className="classic-bot__progress-track">{Array.from({length:5},(_,i)=><span key={i} className={i < settled ? 'is-done' : i === settled && running ? 'is-current' : ''}>{i+1}</span>)}</div>
      <div className="classic-bot__live"><div><small>LIVE MARKET DIGIT · {symbol}</small><strong>{liveDigit ?? '—'}</strong><span>Quote {quote}</span></div><div><small>EXECUTION STAGE</small><strong>{stage === 'complete' ? 'COMPLETE' : stage.toUpperCase()}</strong><span>{mode === 'odd-only' ? 'Odd digits only' : 'Selected digit ' + selectedDigit}</span></div></div>
    </section>

    <section className="classic-bot__panel classic-bot__history">
      <div className="classic-bot__section-title"><div><small>SESSION RECORD</small><h2>Trade results</h2></div><span>{trades.length} / 5 PURCHASES</span></div>
      {trades.length ? <div className="classic-bot__rows">{[...trades].reverse().map((item,index)=><article key={item.id}><span className="classic-bot__trade-no">0{index+1}</span><div><strong>{item.contractType === 'DIGITODD' ? 'DIGITODD · ODD-ONLY' : 'DIGITMATCH ' + item.digit}</strong><small>{item.time} · {item.status}</small></div><b className={item.profit === null ? '' : item.profit >= 0 ? 'is-win' : 'is-loss'}>{item.profit === null ? 'Awaiting result' : money(item.profit,currency)}</b></article>)}</div> : <p className="classic-bot__empty">Your five settled trade results will appear here.</p>}
      {stage === 'complete' && <div className="classic-bot__complete"><strong>SESSION COMPLETE</strong><span>{wins} wins · {losses} losses · {money(sessionNet,currency)}</span><button onClick={tradeAgain}>TRADE AGAIN</button><button onClick={() => { setStageSafe('idle'); setStatus('Session closed. You can start a new session when ready.'); }}>DONE</button></div>}
    </section>
    <footer className="classic-bot__footer">SEVEN 7 · CLASSIC BOT · Deriv-confirmed results only. Trading involves risk; no profit is guaranteed.</footer>
  </main>;
}
