import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import './sniper-digit-match.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type RunResult = { id: string; status: 'queued'|'confirmed'|'failed'|'unknown'; detail: string; latency?: number; createdAt: number };

export default function RobotBotDashboard() {
  const [mode,setMode] = useState<'demo'|'real'>('demo');
  const [account,setAccount] = useState<DerivAccount|null>(null);
  const [symbol,setSymbol] = useState('R_100');
  const [stake,setStake] = useState('1.00');
  const [connected,setConnected] = useState(false);
  const [connecting,setConnecting] = useState(false);
  const [running,setRunning] = useState(false);
  const [balance,setBalance] = useState<number|null>(null);
  const [currency,setCurrency] = useState('USD');
  const [digit,setDigit] = useState<number|null>(null);
  const [history,setHistory] = useState<number[]>([]);
  const [triggerCount,setTriggerCount] = useState(0);
  const [results,setResults] = useState<RunResult[]>([]);
  const [status,setStatus] = useState('Connect your Deriv account to begin.');
  const [error,setError] = useState('');
  const socketRef = useRef<WebSocket|null>(null);
  const integrityRef = useRef(new TradeIntegrityGuard());
  const tokenRef = useRef('');
  const accountRef = useRef<DerivAccount|null>(null);
  const runningRef = useRef(false);
  const lastTriggerEpochRef = useRef<number|null>(null);
  const burstInFlightRef = useRef(false);
  const symbolRef = useRef(symbol);
  const stakeRef = useRef(stake);
  symbolRef.current = symbol;
  stakeRef.current = stake;

  const connect = useCallback(async () => {
    setError('');
    setConnecting(true);
    try {
      let auth = getAuthInfo();
      if (!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to','/robot-bot');
        await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});
        return;
      }
      if (auth.expires_at && Date.now() >= auth.expires_at*1000-30000) {
        if (!auth.refresh_token) throw new Error('Deriv session expired. Reauthorize.');
        auth = await refreshAccessToken(auth.refresh_token,APP_ID);
      }
      tokenRef.current = auth.access_token;
      const list = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const selected = list.find(x=>x.account_type===mode && x.account_id===localStorage.getItem('active_loginid'))
        || list.find(x=>x.account_type===mode) || null;
      if (!selected) throw new Error('No authorized '+mode.toUpperCase()+' account was found.');
      accountRef.current=selected;
      setAccount(selected);
      setCurrency(selected.currency || 'USD');
      const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,selected.account_id);
      socketRef.current?.close();
      const ws=new WebSocket(url);
      socketRef.current=ws;
      ws.onopen=()=>{
        if(socketRef.current!==ws)return;
        ws.send(JSON.stringify({authorize:auth.access_token,req_id:1}));
        ws.send(JSON.stringify({balance:1,subscribe:1,req_id:2}));
        ws.send(JSON.stringify({ticks:symbolRef.current,subscribe:1,req_id:3}));
        setConnected(true);
        setConnecting(false);
        setStatus('DERIV CONNECTED · waiting for a fresh digit 9 tick.');
      };
      ws.onmessage=event=>{
        if(socketRef.current!==ws)return;
        try {
          const msg=JSON.parse(String(event.data));
          if(msg.error){
            setError(String(msg.error.message || 'Deriv request failed.'));
            if(msg.msg_type==='authorize'||msg.msg_type==='balance')setStatus('DERIV ACCOUNT CHECK FAILED');
            return;
          }
          if(msg.msg_type==='balance'){
            const value=Number(msg.balance?.balance);
            if(Number.isFinite(value))setBalance(value);
            if(typeof msg.balance?.currency==='string')setCurrency(msg.balance.currency);
            return;
          }
          if(msg.msg_type!=='tick'||msg.tick?.symbol!==symbolRef.current)return;
          const quote=Number(msg.tick.quote), pip=Number(msg.tick.pip_size), epoch=Number(msg.tick.epoch);
          if(!Number.isFinite(quote)||!Number.isInteger(pip)||pip<0||pip>10||!Number.isInteger(epoch)||Date.now()-epoch*1000>5000||epoch*1000>Date.now()+1000)return;
          const finalDigit=Number(quote.toFixed(pip).replace('.','').replace(/[^0-9]/g,'').slice(-1));
          const integrityTick=integrityRef.current.observeTick({symbol:String(msg.tick.symbol),quote,epoch,digit:finalDigit});
          if(!integrityTick.accepted)return;
          setDigit(finalDigit);
          setHistory(old=>[finalDigit,...old].slice(0,20));
          if(runningRef.current&&!burstInFlightRef.current&&finalDigit===9&&epoch!==lastTriggerEpochRef.current){
            lastTriggerEpochRef.current=epoch;
            void dispatchBurst(epoch);
          }
        }catch{/* Ignore malformed WebSocket messages. */}
      };
      ws.onerror=()=>{setConnected(false);setStatus('DERIV CONNECTION ERROR · reconnect before restarting.');setConnecting(false);};
      ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);runningRef.current=false;setRunning(false);setConnecting(false);setStatus('DERIV DISCONNECTED · reconnect before restarting.');};
    } catch(cause) {
      setConnecting(false);
      setError(cause instanceof Error?cause.message:'Could not connect Deriv account.');
      setStatus('CONNECTION FAILED');
    }
  },[mode]);

  const dispatchBurst = async (epoch:number) => {
    const selected=accountRef.current, token=tokenRef.current;
    const quantity=3;
    const unitStake=Number(stakeRef.current);
    if(!selected||!token||!Number.isFinite(unitStake)||unitStake<=0){setError('Enter a valid stake and connect an account.');return;}
    if(burstInFlightRef.current)return;
    if(!integrityRef.current.claimPurchases([{accountId:selected.account_id,accountType:selected.account_type,botId:'robot-bot',symbol:symbolRef.current,contractType:'DIGITUNDER',barrier:8,duration:1,signalEpoch:epoch}])){
      setStatus('Duplicate digit-9 trigger blocked by Trade Integrity.');
      return;
    }
    burstInFlightRef.current=true;
    setTriggerCount(x=>x+1);
    const prefix='robot9_'+selected.account_id+'_'+epoch+'_'+crypto.randomUUID().replace(/-/g,'');
    const queued=Array.from({length:quantity},(_,i)=>({id:prefix+'_'+(i+1),status:'queued' as const,detail:'Waiting for broker confirmation.',createdAt:Date.now()}));
    setResults(old=>[...queued,...old].slice(0,60));
    setStatus('DIGIT 9 CONFIRMED · submitting three Under 8 purchases.');
    const started=performance.now();
    try{
      const response=await fetch('/api/speed-bot/burst/'+selected.account_type,{
        method:'POST',
        headers:{'content-type':'application/json',authorization:'Bearer '+token},
        body:JSON.stringify({account_id:selected.account_id,symbol:symbolRef.current,stake:unitStake,quantity,idempotency_prefix:prefix,signal_prefix:prefix+'_signal'})
      });
      const raw=await response.text();
      let body: any;
      try{body=JSON.parse(raw);}catch{throw new Error('Execution service returned an invalid response ('+response.status+').');}
      const elapsed=Math.round(performance.now()-started);
      const outcomes=Array.isArray(body?.results)?body.results:[];
      setResults(old=>old.map(item=>{
        if(!item.id.startsWith(prefix+'_'))return item;
        const index=Number(item.id.slice(prefix.length+1))-1;
        const outcome=outcomes[index];
        if(!outcome)return {...item,status:response.ok?'failed':'unknown',detail:body?.detail||body?.error||body?.stopped_reason||'No broker result returned.',latency:elapsed};
        const state:RunResult['status']=outcome.order_submitted===true?'confirmed':outcome.order?.status==='UNKNOWN'?'unknown':'failed';
        return {...item,status:state,detail:outcome.message||outcome.order?.status||body?.stopped_reason||'Broker did not confirm this purchase.',latency:elapsed};
      }));
      if(!response.ok)throw new Error(body?.detail||body?.error||'Bulk execution request failed ('+response.status+').');
      setStatus((Number(body?.confirmed)||0)+' of 3 purchases confirmed'+(body?.stopped_reason?' · '+body.stopped_reason:' · batch complete'));
    }catch(cause){
      const message=cause instanceof Error?cause.message:'Bulk execution outcome unknown.';
      setResults(old=>old.map(item=>item.id.startsWith(prefix+'_')&&item.status==='queued'?{...item,status:'unknown',detail:message}:item));
      setStatus('EXECUTION NOT CONFIRMED · check Deriv contract history before restarting.');
      setError(message);
    }finally{
      burstInFlightRef.current=false;
    }
  };

  const start=()=>{
    if(!connected||!account){setError('Connect Deriv first.');return;}
    const amount=Number(stake);
    if(!Number.isFinite(amount)||amount<=0){setError('Enter a valid stake per purchase.');return;}
    if(balance!==null&&amount*3>balance){setError('The total three-purchase stake exceeds the available account balance.');return;}
    lastTriggerEpochRef.current=null;
    runningRef.current=true;
    setRunning(true);
    setError('');
    setStatus('ARMED · exact last digit 9 · three Under 8 purchases from one tick.');
  };
  const stop=()=>{
    runningRef.current=false;
    setRunning(false);
    setStatus('STOPPED · no new triggers will be accepted. An in-flight broker batch may still complete.');
  };
  const changeSymbol=(next:string)=>{
    if(runningRef.current||burstInFlightRef.current){setError('Stop the bot before changing the market.');return;}
    const ws=socketRef.current;
    if(ws?.readyState===WebSocket.OPEN){
      ws.send(JSON.stringify({forget_all:'ticks'}));
      ws.send(JSON.stringify({ticks:next,subscribe:1}));
    }
    setSymbol(next);
    symbolRef.current=next;
  };

  useEffect(()=>{void connect();return()=>{runningRef.current=false;socketRef.current?.close();socketRef.current=null;};},[]);
  useEffect(()=>{
    if(account&&account.account_type!==mode){
      stop();
      socketRef.current?.close();
      socketRef.current=null;
      accountRef.current=null;
      setAccount(null);
      setBalance(null);
      setConnected(false);
      void connect();
    }
  },[mode]);
  const confirmed=results.filter(x=>x.status==='confirmed').length;
  const failed=results.filter(x=>x.status==='failed').length;
  const unknown=results.filter(x=>x.status==='unknown').length;
  const latestResults=results.slice(0,12);

  return <main className="speed-bot-dashboard">
    <header className="speed-bot-dashboard__header">
      <div>
        <small>SEVEN 7 · AI TRADING WORKSPACE</small>
        <h1>ROBOT BOT</h1>
        <p>DIGIT 9 · TRIPLE UNDER 8 · ONE-TICK EXECUTION</p>
      </div>
      <div className={connected?'speed-bot-dashboard__connection is-live':'speed-bot-dashboard__connection'}><i/>{connected?'DERIV CONNECTED':connecting?'CONNECTING':'OFFLINE'}</div>
    </header>

    <section className="speed-bot-dashboard__account">
      <div><small>DERIV {mode.toUpperCase()} BALANCE</small><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong><span>{account?.account_id||'Connect your Deriv account'}</span></div>
      <button type="button" onClick={()=>void connect()} disabled={connected||connecting}>{connected?'CONNECTED':connecting?'CONNECTING…':'CONNECT DERIV'}</button>
    </section>

    <section className="speed-bot-dashboard__settings">
      <label>ACCOUNT MODE<select value={mode} disabled={running||burstInFlightRef.current} onChange={e=>setMode(e.target.value as 'demo'|'real')}><option value="demo">Demo</option><option value="real">Real</option></select></label>
      <label>VOLATILITY MARKET<select value={symbol} disabled={running||burstInFlightRef.current} onChange={e=>changeSymbol(e.target.value)}>{MARKETS.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
      <label>STAKE PER PURCHASE ({currency})<input type="number" min="0.35" step="0.01" value={stake} disabled={running||burstInFlightRef.current} onChange={e=>setStake(e.target.value)}/></label>
      <label>TOTAL STAKE PER TRIGGER ({currency})<input type="text" readOnly value={(Number(stake)>0?(Number(stake)*3).toFixed(2):'0.00')}/></label>
    </section>

    <div className="speed-bot-dashboard__actions">
      <button type="button" className="is-start" onClick={start} disabled={!connected||running||connecting}>▶ START</button>
      <button type="button" className="is-stop" onClick={stop} disabled={!running}>■ STOP</button>
    </div>
    {error&&<p role="alert" className="speed-bot-dashboard__error">{error}</p>}
    <p className="speed-bot-dashboard__waiting">{status}</p>

    <section className="speed-bot-dashboard__execution">
      <div className="speed-bot-dashboard__execution-head"><small>ROBOT BOT EXECUTION</small><span>{running?'ARMED':burstInFlightRef.current?'PURCHASING':'STANDBY'}</span></div>
      <div className="speed-bot-dashboard__purchasing">
        <i/>{burstInFlightRef.current?'PURCHASING THREE UNDER 8 CONTRACTS…':running?'WAITING FOR DIGIT 9…':'READY · DIGIT 9 → THREE UNDER 8 PURCHASES'}
      </div>
      <p className="speed-bot-dashboard__waiting">Trigger: exact final digit 9 · Contract: DIGITUNDER barrier 8 · Duration: 1 tick</p>
    </section>

    <section className="speed-bot-dashboard__stats">
      <article><small>LIVE DIGIT</small><strong>{digit??'—'}</strong></article>
      <article><small>TRIGGERS</small><strong>{triggerCount}</strong></article>
      <article><small>CONFIRMED</small><strong className="is-win-text">{confirmed}</strong></article>
      <article><small>FAILED / UNKNOWN</small><strong className="is-loss-text">{failed+unknown}</strong></article>
    </section>

    <section className="speed-bot-dashboard__market">
      <div><small>LIVE MARKET · {symbol}</small><strong>{digit??'—'}</strong></div>
      <div><small>LAST DIGITS</small><strong>{history.slice(0,10).join(' ')||'—'}</strong></div>
      <p>Three purchases use the same qualifying digit-9 tick. Total stake per trigger is three times the stake shown above.</p>
    </section>

    <section className="speed-bot-dashboard__history">
      <div className="speed-bot-dashboard__history-head"><small>EXECUTION HISTORY</small><span>{results.length} PURCHASES</span></div>
      {latestResults.length?latestResults.map((item,index)=><div className="speed-bot-dashboard__history-row" key={item.id}>
        <span>Purchase {index+1} · {item.status.toUpperCase()}<small>{item.detail}{item.latency!==undefined?' · '+item.latency+' ms':''}</small></span>
        <strong className={item.status==='confirmed'?'is-win-text':item.status==='failed'||item.status==='unknown'?'is-loss-text':''}>{item.status.toUpperCase()}</strong>
      </div>):<p>No purchases yet.</p>}
    </section>
    <footer className="speed-bot-dashboard__footer">SEVEN 7 · ROBOT BOT</footer>
  </main>;
}
