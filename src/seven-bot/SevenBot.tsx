import React, { useCallback, useEffect, useRef, useState } from 'react';
import { buildAuthorizationUrl, buildSignUpUrl, handleOAuthCallback, getAuthInfo, fetchAccounts, getWebSocketOTP } from '@/external/deriv-core';
import './seven-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
const PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const FALLBACK_MARKETS = [
  'R_10','R_25','R_50','R_75','R_100',
  '1HZ10V','1HZ25V','1HZ50V','1HZ75V','1HZ100V',
  '1HZ15V','1HZ30V','1HZ90V'
];

type Market = { symbol: string; name: string; digits: number[]; score: number; previous: number | null; last: number | null; tickAt: number };
type Trade = { contract_id?: number; buy_price: number; payout?: number; profit?: number; status?: string; symbol?: string };
const digitsOf = (quote: number) => {
  const s = String(quote);
  const decimals = s.includes('.') ? s.split('.')[1].length : 0;
  return Number(s.replace('.', '').slice(-1));
};
// Five independent background heuristics. These are transparent statistical
// filters, not a trained AI model and they do not predict or guarantee outcomes.
const digitPickerEngine = (d: number[]) => d.length ? d.filter(x => x >= 3 && x <= 9).length / d.length : 0;
const repetitionPatternsEngine = (d: number[]) => d.length > 1 ? d.slice(1).filter((x, i) => x === d[i]).length / (d.length - 1) : 0;
const digitProcessorEngine = (d: number[]) => d.length > 1 ? d.slice(1).filter((x, i) => (d[i] === 1 || d[i] === 2) && x >= 3 && x <= 9).length / (d.length - 1) : 0;
const digitRecognitionEngine = (d: number[]) => {
  const tail = d.slice(-20);
  const counts = Array.from({length:10}, (_, n) => tail.filter(x => x === n).length);
  return tail.length ? Math.max(...counts) / tail.length : 0;
};
const sniperTimingEngine = (d: number[]) => {
  const tail = d.slice(-8);
  const entries = tail.slice(1).filter((x, i) => (tail[i] === 1 || tail[i] === 2) && x >= 3 && x <= 9).length;
  return Math.min(1, entries / 3);
};
const scoreMarket = (digits: number[]) => {
  if (digits.length < 6) return 0;
  const score = digitPickerEngine(digits) * 30
    + repetitionPatternsEngine(digits) * 10
    + digitProcessorEngine(digits) * 35
    + digitRecognitionEngine(digits) * 10
    + sniperTimingEngine(digits) * 15;
  return Math.round(score * 100) / 100;
};

export default function SevenBot() {
  const socket = useRef<WebSocket | null>(null);
  const openSocketRef = useRef<(url?: string, authAccount?: { account_id: string; account_type: 'demo' | 'real'; currency: string }) => void>(() => {});
  const marketsRef = useRef<Record<string, Market>>({});
  const requestId = useRef(1);
  const currencyRef = useRef('USD');
  const pending = useRef<Record<number, string>>({});
  const activeTrade = useRef(false);
  const authorizedRef = useRef(false);
  const evaluateRef = useRef<(market: Market) => void>(() => {});
  const running = useRef(false);
  const cooldown = useRef(0);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [account, setAccount] = useState('');
  const [accountType, setAccountType] = useState('');
  const [status, setStatus] = useState('DISCONNECTED');
  const [runningUI, setRunningUI] = useState(false);
  const [stake, setStake] = useState('0.35');
  const [profit, setProfit] = useState(0);
  const [wins, setWins] = useState(0);
  const [losses, setLosses] = useState(0);
  const [selectedMarket, setSelectedMarket] = useState('—');
  const [prediction, setPrediction] = useState('WAITING FOR ENTRY 1 OR 2');
  const [outcome, setOutcome] = useState('—');
  const [lastDigits, setLastDigits] = useState<number[]>([]);
  const [tradeLog, setTradeLog] = useState<Trade[]>([]);
  const [error, setError] = useState('');

  const send = useCallback((payload: Record<string, unknown>) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      const req = { ...payload, req_id: requestId.current++ };
      socket.current.send(JSON.stringify(req));
      return req.req_id;
    }
    return null;
  }, []);

  const beginConnection = useCallback(async (mode: 'login' | 'signup' = 'login') => {
    setError('');
    setConnecting(true);
    setStatus('OPENING DERIV CONNECTION');
    try {
      if (!APP_ID) throw new Error('Deriv App ID is missing from the build configuration.');
      const info = await getAuthInfo();
      if (info?.access_token) {
        const accounts = await fetchAccounts(info, APP_ID);
        const demo = accounts.find(a => a.account_type === 'demo' && a.status === 'active') || accounts.find(a => a.account_type === 'demo');
        if (!demo) throw new Error('No demo Options account was found for this Deriv login.');
        const wsUrl = await getWebSocketOTP(demo.account_id, info, APP_ID);
        openSocketRef.current(wsUrl, demo);
        return;
      }
      const authConfig = { clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' };
      const url = mode === 'signup' ? await buildSignUpUrl(authConfig) : await buildAuthorizationUrl(authConfig);
      window.location.assign(url);
    } catch (e) {
      setConnecting(false);
      setStatus('CONNECTION ERROR');
      setError(e instanceof Error ? e.message : 'Could not start Deriv connection.');
    }
  }, []);

  const openSocket = useCallback((url: string = PUBLIC_WS_URL, authAccount?: { account_id: string; account_type: 'demo' | 'real'; currency: string }) => {
    if (socket.current) socket.current.close();
    const ws = new WebSocket(url);
    socket.current = ws;
    ws.onopen = () => {
      setConnected(true);
      setConnecting(false);
      if (authAccount) {
        authorizedRef.current = true;
        setAuthorized(true);
        setAccount(authAccount.account_id);
        setAccountType(authAccount.account_type === 'demo' ? 'DEMO ACCOUNT' : 'REAL ACCOUNT');
        currencyRef.current = authAccount.currency || 'USD';
        setStatus('CONNECTED TO DERIV');
      } else {
        setStatus('LIVE PUBLIC MARKET FEED');
      }
      send({ active_symbols: 'brief', product_type: 'basic' });
    };
    ws.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.error) {
        setError(msg.error.message || 'Deriv connection error');
        if (msg.msg_type === 'buy' || msg.msg_type === 'proposal') activeTrade.current = false;
        if (msg.msg_type === 'authorize') {
          authorizedRef.current = false;
        setAuthorized(false);
          setConnecting(false);
          setStatus('AUTHORIZATION FAILED');
        }
        return;
      }
      if (msg.msg_type === 'authorize') {
        // Legacy authorize responses are not expected on the OTP-authenticated API.
        authorizedRef.current = true;
        setAuthorized(true);
        setConnecting(false);
      }
      if (msg.msg_type === 'active_symbols') {
        // Keep the scan universe to the 13 requested Volatility Index symbols; do not mix in Jump indices.
        const allowed = new Set(FALLBACK_MARKETS);
        const all = (msg.active_symbols || []).filter((x: any) => allowed.has(x.symbol));
        const chosen = all.length ? all : FALLBACK_MARKETS.map(symbol => ({ symbol, display_name: symbol }));
        const map: Record<string, Market> = {};
        chosen.forEach((x: any) => {
          map[x.symbol] = { symbol: x.symbol, name: x.display_name || x.symbol, digits: [], score: 0, previous: null, last: null, tickAt: 0 };
          send({ ticks: x.symbol, subscribe: 1 });
        });
        marketsRef.current = map;
        setMarkets(Object.values(map));
      }
      if (msg.msg_type === 'tick') {
        const t = msg.tick;
        const market = marketsRef.current[t.symbol];
        if (!market) return;
        const digit = digitsOf(Number(t.quote));
        market.previous = market.last;
        market.last = digit;
        market.digits = [...market.digits, digit].slice(-50);
        market.score = scoreMarket(market.digits);
        market.tickAt = Date.now();
        setMarkets(Object.values(marketsRef.current).sort((a,b) => b.score-a.score));
        setLastDigits(market.digits.slice(-12));
        if (running.current && authorizedRef.current) evaluateRef.current(market);
      }
      if (msg.msg_type === 'proposal' && msg.proposal) {
        const symbol = pending.current[msg.req_id];
        if (!symbol) return;
        delete pending.current[msg.req_id];
        activeTrade.current = true;
        send({ buy: msg.proposal.id, price: Number(msg.proposal.ask_price) });
        setOutcome('ORDER SUBMITTED');
        setSelectedMarket(symbol);
      }
      if (msg.msg_type === 'buy' && msg.buy) {
        const trade = { contract_id: msg.buy.contract_id, buy_price: Number(msg.buy.buy_price), symbol: selectedMarket };
        setTradeLog(old => [trade, ...old].slice(0, 8));
        send({ proposal_open_contract: 1, contract_id: msg.buy.contract_id, subscribe: 1 });
      }
      if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
        const c = msg.proposal_open_contract;
        if (c.is_sold) {
          const p = Number(c.profit || 0);
          setProfit(old => old + p);
          setOutcome(p >= 0 ? 'WON' : 'LOST');
          if (p >= 0) setWins(old => old + 1); else setLosses(old => old + 1);
          activeTrade.current = false;
          setTradeLog(old => old.map((x, i) => i === 0 ? { ...x, profit: p, status: p >= 0 ? 'WON' : 'LOST', payout: Number(c.payout || 0) } : x));
        }
      }
    };
    ws.onerror = () => {
      if (socket.current !== ws) return;
      setError('Deriv WebSocket could not establish a connection. Check your network and try again.');
      setConnecting(false);
      setStatus('CONNECTION FAILED');
    };
    ws.onclose = event => {
      // Ignore close events from a socket that has already been replaced.
      if (socket.current !== ws) return;
      setConnected(false);
      authorizedRef.current = false;
      setAuthorized(false);
      setConnecting(false);
      setStatus(event.code === 1000 ? 'DISCONNECTED' : `DISCONNECTED · CODE ${event.code}`);
      if (event.code !== 1000) {
        setError(event.reason ? `Deriv closed the connection: ${event.reason}` : `Deriv closed the connection (code ${event.code}). Please reconnect.`);
      }
    };
  }, [send]);

  openSocketRef.current = openSocket;

  const evaluateSignal = useCallback((market: Market) => {
    const now = Date.now();
    if (activeTrade.current || now < cooldown.current || market.previous === null) return;
    // Entry sequence: a 1 or 2 is followed by a qualifying 3–9 tick.
    if ((market.previous === 1 || market.previous === 2) && market.last !== null && market.last >= 3 && market.last <= 9) {
      const leaders = Object.values(marketsRef.current).sort((a,b) => b.score-a.score);
      if (leaders[0]?.symbol !== market.symbol || market.score < 35) return;
      const amount = Number(stake);
      if (!Number.isFinite(amount) || amount <= 0) { setError('Enter a valid stake amount.'); return; }
      setPrediction(`OVER 2 · ENTRY ${market.previous} → ${market.last}`);
      setSelectedMarket(market.name);
      setOutcome('PRICING CONTRACT');
      cooldown.current = now + 12000;
      const id = send({ proposal: 1, amount, basis: 'stake', contract_type: 'DIGITOVER', currency: currencyRef.current, duration: 1, duration_unit: 't', underlying_symbol: market.symbol, barrier: '2' });
      if (id) pending.current[id] = market.symbol;
    }
  }, [send, stake]);
  evaluateRef.current = evaluateSignal;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('code')) {
      setConnecting(true);
      setStatus('VERIFYING DERIV LOGIN');
      handleOAuthCallback(window.location.href, { clientId: APP_ID, redirectUri: window.location.origin, scopes: 'trade' })
        .then(async info => {
          const accounts = await fetchAccounts(info, APP_ID);
          const demo = accounts.find(a => a.account_type === 'demo' && a.status === 'active') || accounts.find(a => a.account_type === 'demo');
          if (!demo) throw new Error('No demo Options account was found for this Deriv login.');
          const wsUrl = await getWebSocketOTP(demo.account_id, info, APP_ID);
          openSocket(wsUrl, demo);
        })
        .catch(e => { setError(e instanceof Error ? e.message : 'Deriv authorization failed.'); setConnecting(false); setStatus('AUTHORIZATION FAILED'); });
    } else {
      const info = getAuthInfo();
      if (info?.access_token) {
        fetchAccounts(info, APP_ID)
          .then(async accounts => {
            const demo = accounts.find(a => a.account_type === 'demo' && a.status === 'active') || accounts.find(a => a.account_type === 'demo');
            if (!demo) throw new Error('No demo Options account was found for this Deriv login.');
            const wsUrl = await getWebSocketOTP(demo.account_id, info, APP_ID);
            openSocket(wsUrl, demo);
          })
          .catch(e => { setError(e instanceof Error ? e.message : 'Could not restore Deriv connection.'); setStatus('CONNECTION ERROR'); });
      } else {
        openSocket(PUBLIC_WS_URL);
      }
    }
    return () => { socket.current?.close(); };
  }, [openSocket]);

  const start = () => {
    if (!authorized) { setError('Connect your Deriv account before starting the bot.'); return; }
    if (accountType === 'REAL ACCOUNT') { setError('Live-account trading is locked until the strategy has been verified in demo mode.'); return; }
    setError('');
    running.current = true;
    setRunningUI(true);
    setPrediction('SCANNING 13 VOLATILITY INDICES');
    setOutcome('MONITORING');
  };
  const stop = () => {
    running.current = false;
    setRunningUI(false);
    setPrediction('BOT STOPPED');
    setOutcome('—');
  };

  return <main className="seven-shell">
    <header className="seven-brand"><div className="seven-mark">7</div><div><div className="seven-name">SEVEN BOT</div><div className="seven-sub">OVER 2 · INTELLIGENT TRADING SYSTEM</div></div><span className={`seven-live ${connected ? 'on' : ''}`}>{connected ? '● CONNECTED' : '● OFFLINE'}</span></header>
    <section className="seven-hero"><div className="seven-kicker">AUTOMATED DIGIT STRATEGY</div><h1>OVER <em>2</em></h1><p>Precision entry · Digit 1 / 2 · Qualification 3–9</p></section>
    <section className="seven-dashboard">
      <div className="seven-dash-head"><span>TRADING SESSION</span><span className={runningUI ? 'running' : ''}>{runningUI ? '● RUNNING' : '● STOPPED'}</span></div>
      <div className="seven-stats">
        <div><small>SESSION P/L</small><strong className={profit >= 0 ? 'green' : 'red'}>{profit >= 0 ? '+' : ''}{profit.toFixed(2)} USD</strong></div>
        <div><small>WINS / LOSSES</small><strong><b className="green">{wins}</b> / <b className="red">{losses}</b></strong></div>
        <div><small>STAKE</small><strong><input aria-label="Stake" value={stake} onChange={e=>setStake(e.target.value)} inputMode="decimal" /></strong></div>
      </div>
      <div className="seven-divider"></div>
      <div className="seven-readout"><span>MARKET</span><b>{selectedMarket}</b></div>
      <div className="seven-readout"><span>CONTRACT</span><b>DIGIT OVER 2 · 1 TICK</b></div>
      <div className="seven-readout"><span>PREDICTION</span><b>{prediction}</b></div>
      <div className="seven-readout"><span>OUTCOME</span><b className={outcome === 'WON' ? 'green' : outcome === 'LOST' ? 'red' : ''}>{outcome}</b></div>
      <div className="seven-digits"><small>LIVE LAST DIGITS</small><div>{lastDigits.map((d,i)=><span key={i} className={d > 2 ? 'qualify' : 'entry'}>{d}</span>)}</div></div>
      <div className="seven-market-list">
        <div className="seven-market-title"><span>13-MARKET SCANNER</span><span>ENGINE SCORE</span></div>
        {markets.length ? markets.slice(0, 13).map((m, i) => <div className="seven-market-row" key={m.symbol}><span><i>{String(i + 1).padStart(2, '0')}</i>{m.name}</span><b>{m.score.toFixed(1)}</b></div>) : <div className="seven-market-empty">Waiting for live market symbols…</div>}
      </div>
      <div className="seven-status">{status}{account && <span> · {account} · {accountType}</span>}</div>
    </section>
    <section className="seven-action-panel">
      <div className="seven-controls"><button className="start" onClick={start} disabled={runningUI || !authorized}>START BOT</button><button className="stop" onClick={stop} disabled={!runningUI}>STOP BOT</button></div>
      <button className="connect-deriv" onClick={() => beginConnection('login')} disabled={connecting || authorized}>{authorized ? 'CONNECTED TO DERIV ✓' : connecting ? 'CONNECTING TO DERIV…' : 'CONNECT / RECONNECT'}</button>
      <div className="seven-auth-actions"><button onClick={() => beginConnection('login')} disabled={connecting || authorized}>LOGIN TO DERIV</button><button onClick={() => beginConnection('signup')} disabled={connecting || authorized}>SIGN UP ON DERIV</button></div>
      {error && <div className="seven-error">{error}</div>}
    </section>
    <footer className="seven-footer">SEVEN BOT · OVER 2 STRATEGY · TRADING INVOLVES RISK</footer>
  </main>;
}
