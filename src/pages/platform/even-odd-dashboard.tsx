import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import './even-odd-dashboard.scss';

const MARKETS = [
  ['R_10','Volatility 10'],['R_25','Volatility 25'],['R_50','Volatility 50'],['R_75','Volatility 75'],['R_100','Volatility 100'],
  ['1HZ10V','Volatility 10 (1s)'],['1HZ15V','Volatility 15 (1s)'],['1HZ25V','Volatility 25 (1s)'],['1HZ30V','Volatility 30 (1s)'],
  ['1HZ50V','Volatility 50 (1s)'],['1HZ75V','Volatility 75 (1s)'],['1HZ90V','Volatility 90 (1s)'],['1HZ100V','Volatility 100 (1s)'],
] as const;
type MarketStat = { symbol: string; label: string; ticks: number; even: number; odd: number; lastDigit: number | null; lastQuote: string; updated: number };
type Settings = { stake: string; stopLoss: string; target: string; martingale: boolean };
const initialStats = (): Record<string, MarketStat> => Object.fromEntries(MARKETS.map(([symbol,label]) => [symbol,{symbol,label,ticks:0,even:0,odd:0,lastDigit:null,lastQuote:'—',updated:0}]));
const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';

export default function EvenOddDashboard() {
  const [account,setAccount] = useState<DerivAccount|null>(null);
  const [accounts,setAccounts] = useState<DerivAccount[]>([]);
  const [connecting,setConnecting] = useState(false);
  const [connected,setConnected] = useState(false);
  const [balance,setBalance] = useState('—');
  const [currency,setCurrency] = useState('USD');
  const [error,setError] = useState('');
  const [running,setRunning] = useState(false);
  const [settingsOpen,setSettingsOpen] = useState(false);
  const [settings,setSettings] = useState<Settings>({stake:'3.00',stopLoss:'10.00',target:'10.00',martingale:false});
  const [strategy,setStrategy] = useState<'even'|'odd'>('even');
  const [stats,setStats] = useState<Record<string,MarketStat>>(initialStats);
  const [selectedMarket,setSelectedMarket] = useState<string>('1HZ100V');
  const [lastTickAt,setLastTickAt] = useState<string>('Waiting for scanner');
  const [status,setStatus] = useState('Connect Deriv to start the scanner');
  const [sessionPnl] = useState('—');
  const socket = useRef<WebSocket|null>(null);
  const runningRef = useRef(false);
  const reqId = useRef(10);

  const connectSocket = useCallback((url:string, selected:DerivAccount) => {
    socket.current?.close();
    const ws = new WebSocket(url);
    socket.current = ws;
    setConnecting(true);
    setStatus('Connecting securely to Deriv…');
    ws.onopen = () => {
      if(socket.current!==ws)return;
      setConnected(true); setConnecting(false); setAccount(selected);
      setStatus('Deriv account connected · scanner stopped');
      ws.send(JSON.stringify({balance:1,subscribe:1,req_id:1}));
    };
    ws.onmessage = event => {
      if(socket.current!==ws)return;
      let data:any; try{data=JSON.parse(event.data);}catch{return;}
      if(data.error){setError(data.error.message||'Deriv returned an error.');return;}
      if(data.msg_type==='balance' && data.balance){
        setBalance(Number(data.balance.balance).toFixed(2)); setCurrency(data.balance.currency||selected.currency||'USD');
      }
      if(data.msg_type==='tick' && data.tick){
        const tick=data.tick; const symbol=String(tick.symbol||''); const market=MARKETS.find(item=>item[0]===symbol);
        if(!market)return;
        const quote=Number(tick.quote); const pip=Number(tick.pip_size??2);
        const digit=Number(quote.toFixed(Math.max(0,Math.min(10,pip))).replace('.','').slice(-1));
        setStats(prev=>{
          const old=prev[symbol]||{symbol,label:market[1],ticks:0,even:0,odd:0,lastDigit:null,lastQuote:'—',updated:0};
          return {...prev,[symbol]:{...old,ticks:old.ticks+1,even:old.even+(digit%2===0?1:0),odd:old.odd+(digit%2?1:0),lastDigit:digit,lastQuote:String(tick.quote),updated:Date.now()}};
        });
        setLastTickAt(new Date().toLocaleTimeString());
      }
    };
    ws.onerror=()=>{setError('Deriv WebSocket connection failed.');setConnected(false);setConnecting(false);setStatus('Connection error');};
    ws.onclose=()=>{if(socket.current===ws){setConnected(false);setConnecting(false);if(!runningRef.current)setStatus('Deriv disconnected');}};
  },[]);

  const restoreAccount = useCallback(async()=>{
    const auth=getAuthInfo();
    if(!auth?.access_token)return;
    setConnecting(true);
    try{
      const list=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      setAccounts(list);
      const active=localStorage.getItem('active_loginid');
      const chosen=list.find(item=>item.account_id===active)||list.find(item=>item.account_type==='demo')||list[0];
      if(!chosen)throw new Error('No Deriv account was returned.');
      localStorage.setItem('active_loginid',chosen.account_id);
      const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,chosen.account_id);
      connectSocket(url,chosen);
    }catch(e){setConnecting(false);setError(e instanceof Error?e.message:'Could not connect to Deriv.');}
  },[connectSocket]);

  const connectDeriv=useCallback(async()=>{
    setError('');
    try{
      sessionStorage.setItem('seven7_strategy_return_to','/even-odd');
      await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'read'});
    }catch(e){sessionStorage.removeItem('seven7_strategy_return_to');setError(e instanceof Error?e.message:'Could not start Deriv authorization.');}
  },[]);

  const stopScanner=useCallback(()=>{
    runningRef.current=false; setRunning(false);
    const ws=socket.current;
    if(ws?.readyState===WebSocket.OPEN){ws.send(JSON.stringify({forget_all:'ticks',req_id:++reqId.current}));}
    setStatus('Scanner stopped · account remains connected');
  },[]);

  const startScanner=useCallback(()=>{
    const ws=socket.current;
    if(!connected||!ws||ws.readyState!==WebSocket.OPEN){setError('Connect your Deriv account before starting the scanner.');return;}
    setError(''); setStats(initialStats()); runningRef.current=true; setRunning(true); setStatus('Scanning all 13 Volatility Indices in the background…');
    MARKETS.forEach(([symbol])=>ws.send(JSON.stringify({ticks:symbol,subscribe:1,req_id:++reqId.current})));
  },[connected]);

  const switchAccount=useCallback(async(id:string)=>{
    const chosen=accounts.find(item=>item.account_id===id); const auth=getAuthInfo();
    if(!chosen||!auth?.access_token)return;
    stopScanner(); socket.current?.close(); setConnected(false); setAccount(chosen);
    try{localStorage.setItem('active_loginid',id);const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,id);connectSocket(url,chosen);}
    catch(e){setError(e instanceof Error?e.message:'Could not switch Deriv account.');}
  },[accounts,connectSocket,stopScanner]);

  useEffect(()=>{
    void restoreAccount();
    const onAuth=()=>void restoreAccount();
    window.addEventListener('seven7-deriv-authorized',onAuth);
    return()=>{window.removeEventListener('seven7-deriv-authorized',onAuth);runningRef.current=false;socket.current?.close();};
  },[restoreAccount]);

  const ranked=useMemo(()=>Object.values(stats).sort((a,b)=>b.ticks-a.ticks),[stats]);
  const activeMarket=stats[selectedMarket];
  const selectedLabel=MARKETS.find(item=>item[0]===selectedMarket)?.[1]||selectedMarket;
  const totalTicks=Object.values(stats).reduce((sum,item)=>sum+item.ticks,0);
  const updateSetting=(key:keyof Settings,value:string|boolean)=>setSettings(prev=>({...prev,[key]:value}));

  return <main className="seven-even-odd">
    <header className="seven-even-odd__topbar">
      <Link to="/" className="seven-even-odd__brand"><img src="/seven7-logo.svg" alt="SEVEN 7"/><span><b>SEVEN 7</b><small>INDEPENDENT EVEN/ODD WORKSPACE</small></span></Link>
      <nav><Link to="/">Platform Home</Link><Link to="/smart-trader">SmartTrader Diamond</Link></nav>
    </header>
    <div className="seven-even-odd__content">
      <div className="seven-even-odd__eyebrow">SEVEN 7 · PARITY SYSTEM</div>
      <div className="seven-even-odd__heading"><div><h1>Flash Bot</h1><p>Independent Even/Odd scanner · live Deriv market analysis</p></div><span className={'seven-even-odd__status '+(connected?'online':'')}>{connected?'● DERIV CONNECTED':connecting?'● CONNECTING':'● NOT CONNECTED'}</span></div>

      <section className="seven-even-odd__account">
        <div><small>DERIV ACCOUNT</small><strong>{account?account.account_type.toUpperCase()+' · '+account.account_id:'Connect your Deriv account'}</strong><span>{account?'Live account balance':'Secure authorization required'}</span></div>
        <div className="seven-even-odd__balance"><small>ACCOUNT BALANCE</small><strong>{balance} {currency}</strong></div>
        <div className="seven-even-odd__account-actions">
          {accounts.length>1&&<select aria-label="Deriv account" value={account?.account_id||''} onChange={e=>void switchAccount(e.target.value)}>{accounts.map(item=><option key={item.account_id} value={item.account_id}>{item.account_type.toUpperCase()} · {item.account_id}</option>)}</select>}
          <button type="button" onClick={()=>void connectDeriv()} disabled={connecting}>{connecting?'CONNECTING…':connected?'RECONNECT DERIV':'CONNECT DERIV'}</button>
        </div>
      </section>

      <section className="seven-even-odd__botcard">
        <div className="seven-even-odd__bothead"><div><span className="seven-even-odd__live-dot"/> FLASH BOT · BACKGROUND AI SCANNER</div><span className="seven-even-odd__stake">Stake setting: $ {Number(settings.stake||0).toFixed(2)}</span></div>
        <div className="seven-even-odd__summary">
          <div><span>Selected market</span><b>{selectedLabel}</b></div>
          <div><span>Parity strategy</span><b>{strategy.toUpperCase()}</b></div>
          <div><span>Latest digit</span><b>{activeMarket?.lastDigit??'Waiting for live tick'}</b></div>
          <div><span>Live quote</span><b>{activeMarket?.lastQuote||'—'}</b></div>
          <div><span>Session P/L</span><b>{sessionPnl}</b></div>
        </div>
        <div className="seven-even-odd__scanner">
          <div><div><small>AI MARKET SCANNER</small><strong>{running?'SCANNING 13 MARKETS':'SCANNER STOPPED'}</strong></div><span>{totalTicks.toLocaleString()} live ticks received</span></div>
          <p>{status}</p>
          <div className="seven-even-odd__scan-grid">{ranked.map(item=><button type="button" key={item.symbol} className={selectedMarket===item.symbol?'selected':''} onClick={()=>setSelectedMarket(item.symbol)}><b>{item.label}</b><span>{item.ticks} ticks · E {item.even} / O {item.odd}</span><small>{item.lastDigit===null?'No tick yet':'Last digit '+item.lastDigit}</small></button>)}</div>
          <small className="seven-even-odd__updated">Last live tick: {lastTickAt}</small>
        </div>
        <div className="seven-even-odd__actions"><button type="button" onClick={startScanner} disabled={!connected||running}>▶ START SCANNER</button><button type="button" className="secondary" onClick={stopScanner} disabled={!running}>■ STOP SCANNER</button><button type="button" className="secondary settings-trigger" onClick={()=>setSettingsOpen(true)}>⚙ SETTINGS</button></div>
        <p className="seven-even-odd__hint">Start and Stop control market scanning only. No trade proposals or BUY orders are submitted.</p>
      </section>

      <section className="seven-even-odd__engines">
        <article><small>AI PREDICTION ENGINE</small><h2>Parity signal analysis</h2><strong>OBSERVING · NO PREDICTION YET</strong><p>Tracks rolling even/odd distribution, digit frequency, transitions, streaks, sample freshness and market changes. Random digit outcomes are not reliably predictable from historical parity.</p></article>
        <article><small>METRICS ENGINE</small><h2>Live market metrics</h2><div><span>Markets scanned</span><b>{Object.values(stats).filter(x=>x.ticks>0).length}/13</b></div><div><span>Ticks collected</span><b>{totalTicks}</b></div><div><span>Selected market even share</span><b>{activeMarket?.ticks?((activeMarket.even/activeMarket.ticks)*100).toFixed(1)+'%':'—'}</b></div><div><span>Selected market odd share</span><b>{activeMarket?.ticks?((activeMarket.odd/activeMarket.ticks)*100).toFixed(1)+'%':'—'}</b></div></article>
        <article><small>PARITY ANALYSIS ENGINE</small><h2>Even/Odd diagnostics</h2><div><span>Even observations</span><b>{activeMarket?.even||0}</b></div><div><span>Odd observations</span><b>{activeMarket?.odd||0}</b></div><div><span>Last digit</span><b>{activeMarket?.lastDigit??'—'}</b></div><div><span>Data status</span><b>{activeMarket?.ticks?'LIVE':'WAITING'}</b></div></article>
      </section>
      <aside className="seven-even-odd__safety"><b>LIVE DATA · SCANNING ONLY</b><p>Deriv account information and live tick data are displayed after you authorize the connection. The scanner does not place trades. Stake, stop-loss, target profit and Martingale are saved as configuration only and do not control order execution. No profit or prediction is guaranteed. SmartTrader Diamond remains separate.</p></aside>
      <Link className="seven-even-odd__back" to="/">← Back to SEVEN 7 homepage</Link>
    </div>

    {settingsOpen&&<div className="seven-even-odd__settings-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSettingsOpen(false);}}><section className="seven-even-odd__settings" role="dialog" aria-modal="true" aria-label="Flash Bot settings">
      <div className="seven-even-odd__settings-head"><div><small>FLASH BOT CONTROLS</small><h2>Settings</h2></div><button type="button" onClick={()=>setSettingsOpen(false)} aria-label="Close settings">×</button></div>
      <label>Stake amount (USD)<input type="number" min="0.35" step="0.01" value={settings.stake} onChange={e=>updateSetting('stake',e.target.value)}/></label>
      <label>Stop-loss target (USD)<input type="number" min="0.01" step="0.01" value={settings.stopLoss} onChange={e=>updateSetting('stopLoss',e.target.value)}/></label>
      <label>Target profit (USD)<input type="number" min="0.01" step="0.01" value={settings.target} onChange={e=>updateSetting('target',e.target.value)}/></label>
      <label className="seven-even-odd__toggle"><span>Martingale · 1.5×</span><input type="checkbox" checked={settings.martingale} onChange={e=>updateSetting('martingale',e.target.checked)}/><small>{settings.martingale?'ON':'OFF'}</small></label>
      <label>Parity strategy<select value={strategy} onChange={e=>setStrategy(e.target.value as 'even'|'odd')}><option value="even">Even</option><option value="odd">Odd</option></select></label>
      <p>These are saved dashboard preferences for the next approved bot phase. No trades can be placed from these settings.</p>
      <button className="save-settings" type="button" onClick={()=>setSettingsOpen(false)}>SAVE SETTINGS</button>
    </section></div>}
  </main>;
}
