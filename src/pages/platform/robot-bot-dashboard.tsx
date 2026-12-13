import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import './smart-trader.scss';
import './robot-bot-dashboard.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type RunResult = { id: string; status: 'queued'|'open'|'won'|'lost'|'failed'|'unknown'|'skipped'; detail: string; latency?: number; createdAt: number; contractId?: string; profit?: number };

export default function RobotBotDashboard() {
 const [mode,setMode]=useState<'demo'|'real'>('demo');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [symbol,setSymbol]=useState('R_100');
 const [stake,setStake]=useState('1.00');
 const [connected,setConnected]=useState(false);
 const [connecting,setConnecting]=useState(false);
 const [running,setRunning]=useState(false);
 const [batchActive,setBatchActive]=useState(false);
 const [balance,setBalance]=useState<number|null>(null);
 const [currency,setCurrency]=useState('USD');
 const [quote,setQuote]=useState<string>('—');
 const [digit,setDigit]=useState<number|null>(null);
 const [history,setHistory]=useState<number[]>([]);
 const [triggerCount,setTriggerCount]=useState(0);
 const [wins,setWins]=useState(0);
 const [losses,setLosses]=useState(0);
 const [netProfit,setNetProfit]=useState(0);
 const [results,setResults]=useState<RunResult[]>([]);
 const [status,setStatus]=useState('Connect your Deriv account to begin.');
 const [error,setError]=useState('');
 const socketRef=useRef<WebSocket|null>(null);
 const reconnectTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const reconnectAttemptsRef=useRef(0);
 const mountedRef=useRef(true);
 const connectRef=useRef<() => Promise<void>>(async()=>{});
 const integrityRef=useRef(new TradeIntegrityGuard());
 const tokenRef=useRef('');
 const accountRef=useRef<DerivAccount|null>(null);
 const runningRef=useRef(false);
 const lastTriggerEpochRef=useRef<number|null>(null);
 const burstInFlightRef=useRef(false);
 const openContractIdsRef=useRef<Set<string>>(new Set());
 const symbolRef=useRef(symbol);
 const stakeRef=useRef(stake);
 symbolRef.current=symbol;
 stakeRef.current=stake;

 const scheduleReconnect=useCallback(()=>{
  if(!mountedRef.current||reconnectTimerRef.current!==null)return;
  const delay=Math.min(30000,1000*Math.pow(2,reconnectAttemptsRef.current));
  reconnectAttemptsRef.current+=1;
  setConnecting(true);
  setStatus('Deriv connection lost · reconnecting in '+Math.ceil(delay/1000)+'s. Trading remains stopped.');
  reconnectTimerRef.current=setTimeout(()=>{
   reconnectTimerRef.current=null;
   if(mountedRef.current)void connectRef.current();
  },delay);
 },[]);
 const connect=useCallback(async()=>{
  if(reconnectTimerRef.current!==null){clearTimeout(reconnectTimerRef.current);reconnectTimerRef.current=null;}
  setError('');
  setConnecting(true);
  try{
   let auth=getAuthInfo();
   if(!auth?.access_token){
    sessionStorage.setItem('seven7_strategy_return_to','/robot-bot');
    await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});
    return;
   }
   if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){
    if(!auth.refresh_token)throw new Error('Deriv session expired. Reauthorize.');
    auth=await refreshAccessToken(auth.refresh_token,APP_ID);
   }
   tokenRef.current=auth.access_token;
   DerivWSAccountsService.clearCache();
   const list=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
   const selected=list.find(x=>x.account_type===mode&&x.account_id===localStorage.getItem('active_loginid'))||list.find(x=>x.account_type===mode)||null;
   if(!selected)throw new Error('No authorized '+mode.toUpperCase()+' account was found.');
   accountRef.current=selected;
   setAccount(selected);
   setCurrency(selected.currency||'USD');
   const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,selected.account_id);
   socketRef.current?.close();
   const ws=new WebSocket(url);
   socketRef.current=ws;
   ws.onopen=()=>{
    if(socketRef.current!==ws)return;
    ws.send(JSON.stringify({balance:1,subscribe:1,req_id:2}));
    ws.send(JSON.stringify({ticks:symbolRef.current,subscribe:1,req_id:3}));
    for(const contractId of openContractIdsRef.current){ws.send(JSON.stringify({proposal_open_contract:1,contract_id:Number(contractId),subscribe:1}));}
    reconnectAttemptsRef.current=0;
    setConnected(true);
    setConnecting(false);
    setStatus('Connected to Deriv live feed. Trading remains stopped until you press Start.');
   };
   ws.onmessage=event=>{
    if(socketRef.current!==ws)return;
    try{
     const msg=JSON.parse(String(event.data));
     if(msg.error){setError(String(msg.error.message||'Deriv request failed.'));return;}
     if(msg.msg_type==='proposal_open_contract'){
      const contract=msg.proposal_open_contract||{};
      const contractId=String(contract.contract_id||'');
      if(!contractId||!openContractIdsRef.current.has(contractId))return;
      if(contract.is_sold===true){
       const profit=Number(contract.profit);
       if(!Number.isFinite(profit)){setError('Deriv settlement did not include a valid profit value. Check contract history.');return;}
       const won=String(contract.status||'').toLowerCase()==='won'||profit>0;
       const lost=String(contract.status||'').toLowerCase()==='lost'||profit<0;
       const finalStatus=won?'won':lost?'lost':'lost';
       openContractIdsRef.current.delete(contractId);
       setResults(old=>old.map(item=>item.contractId===contractId?{...item,status:finalStatus,profit,detail:(won?'🏆 WON · ':'LOST · ')+(profit>=0?'+':'')+profit.toFixed(2)+' '+currency}:item));
       if(won)setWins(value=>value+1);else setLosses(value=>value+1);
       setNetProfit(value=>value+profit);
      }
      return;
     }
     if(msg.msg_type==='balance'){
      const value=Number(msg.balance?.balance);
      if(Number.isFinite(value))setBalance(value);
      if(typeof msg.balance?.currency==='string')setCurrency(msg.balance.currency);
      return;
     }
     if(msg.msg_type!=='tick'||msg.tick?.symbol!==symbolRef.current)return;
     const price=Number(msg.tick.quote),pip=Number(msg.tick.pip_size),epoch=Number(msg.tick.epoch);
     if(!Number.isFinite(price)||!Number.isInteger(pip)||pip<0||pip>10||!Number.isInteger(epoch)||Date.now()-epoch*1000>5000||epoch*1000>Date.now()+1000)return;
     const finalDigit=Number(price.toFixed(pip).replace('.','').replace(/[^0-9]/g,'').slice(-1));
     const accepted=integrityRef.current.observeTick({symbol:String(msg.tick.symbol),quote:price,epoch,digit:finalDigit});
     if(!accepted.accepted)return;
     setQuote(price.toFixed(pip));
     setDigit(finalDigit);
     setHistory(old=>[finalDigit,...old].slice(0,20));
     if(runningRef.current&&!burstInFlightRef.current&&finalDigit===9&&epoch!==lastTriggerEpochRef.current){
      lastTriggerEpochRef.current=epoch;
      void dispatchBurst(epoch);
     }
    }catch{/* Ignore malformed WebSocket messages. */}
   };
   ws.onerror=()=>{if(socketRef.current!==ws)return;setConnected(false);runningRef.current=false;setRunning(false);setStatus('Deriv connection interrupted. Trading has been stopped safely.');};
   ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);runningRef.current=false;setRunning(false);setConnecting(false);scheduleReconnect();};
  }catch(cause){
   const message=cause instanceof Error?cause.message:'Could not connect Deriv account.';
   setError(message==='Failed to fetch'?'Deriv account service is temporarily unreachable. Retrying automatically.':message);
   setStatus('Deriv connection failed · trading is stopped while connection is restored.');
   scheduleReconnect();
  }
 },[mode,scheduleReconnect]);

 const dispatchBurst=async(epoch:number)=>{
  const selected=accountRef.current,token=tokenRef.current,unitStake=Number(stakeRef.current);
  if(!selected||!token||!Number.isFinite(unitStake)||unitStake<=0){setError('Connect Deriv and enter a valid stake.');return;}
  if(burstInFlightRef.current)return;
  if(!integrityRef.current.claimPurchases([{accountId:selected.account_id,accountType:selected.account_type,botId:'robot-bot',symbol:symbolRef.current,contractType:'DIGITUNDER',barrier:7,duration:1,signalEpoch:epoch}])){
   setStatus('Duplicate trigger blocked. Waiting for the next fresh digit 9.');
   return;
  }
  burstInFlightRef.current=true;
  setBatchActive(true);
  setTriggerCount(x=>x+1);
  const prefix='robot9_'+selected.account_id+'_'+epoch+'_'+crypto.randomUUID().replace(/-/g,'');
  const queued=Array.from({length:3},(_,i)=>({id:prefix+'_'+(i+1),status:'queued' as const,detail:'Waiting for broker confirmation.',createdAt:Date.now()}));
  setResults(old=>[...queued,...old].slice(0,60));
  setStatus('Digit 9 confirmed. Submitting three Under 7 purchases from this tick.');
  const started=performance.now();
  try{
   const response=await fetch('/api/robot-bot/burst/'+selected.account_type,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({account_id:selected.account_id,symbol:symbolRef.current,stake:unitStake,quantity:3,idempotency_prefix:prefix,signal_prefix:prefix+'_signal'})});
   const raw=await response.text();
   let body:any;
   try{body=JSON.parse(raw);}catch{throw new Error('Execution service returned an invalid response ('+response.status+').');}
   const elapsed=Math.round(performance.now()-started);
   const outcomes=Array.isArray(body?.results)?body.results:[];
   setResults(old=>old.map(item=>{
    if(!item.id.startsWith(prefix+'_'))return item;
    const index=Number(item.id.slice(prefix.length+1))-1;
    const outcome=outcomes[index];
    if(!outcome)return {...item,status:response.ok||(response.status>=400&&response.status<500)?'failed':'unknown',detail:body?.detail||body?.error||body?.stopped_reason||'No broker result returned.',latency:elapsed};
    const state:RunResult['status']=outcome.order_submitted===true?'open':outcome.order?.status==='UNKNOWN'?'unknown':outcome.order?.status==='SKIPPED'?'skipped':outcome.order?.status==='REJECTED'?'failed':'failed';
    const contractId=outcome.order_submitted===true?String(outcome.contract_id||outcome.order?.contract_id||''):undefined;
    if(contractId){openContractIdsRef.current.add(contractId);try{socketRef.current?.send(JSON.stringify({proposal_open_contract:1,contract_id:Number(contractId),subscribe:1}));}catch{setError('Purchase confirmed; reconnecting contract settlement feed.');}}
    return {...item,status:state,contractId,detail:outcome.message||outcome.order?.status||body?.stopped_reason||'Broker did not confirm this purchase.',latency:elapsed};
   }));
   if(!response.ok)throw new Error(body?.detail||body?.error||'Bulk execution request failed ('+response.status+').');
   const stopReason=String(body?.stopped_reason||'');
   if(/maximum concurrent open trades|concurrent open trades reached/i.test(stopReason)){
    runningRef.current=false;setRunning(false);
    setStatus('Trading paused safely: Deriv has reached its open-contract limit. Wait for existing contracts to settle, then press Start.');
   }else setStatus((Number(body?.confirmed)||0)+' of 3 purchases confirmed'+(stopReason?' · '+stopReason:' · batch complete'));
  }catch(cause){
   const message=cause instanceof Error?cause.message:'Bulk execution outcome unknown.';
   setResults(old=>old.map(item=>item.id.startsWith(prefix+'_')&&item.status==='queued'?{...item,status:'unknown',detail:message}:item));
   runningRef.current=false;setRunning(false);
   setStatus('Trading paused safely because the execution service did not confirm the batch. Check Deriv contract history before restarting.');
   setError(message);
  }finally{burstInFlightRef.current=false;setBatchActive(false);}
 };

 const start=()=>{
  if(!connected||!account||account.account_type!==mode){setError('Connect the selected '+mode.toUpperCase()+' Deriv account first.');return;}
  if(mode==='real'&&!window.confirm('REAL ACCOUNT WARNING: this bot submits three live Under 7 contracts per trigger. The combined real stake can be lost. Confirm that you want to start on your real account.'))return;
  const amount=Number(stake);
  if(!Number.isFinite(amount)||amount<0.35){setError('Stake must be at least 0.35 per purchase.');return;}
  if(balance!==null&&amount*3>balance){setError('Total stake for the three purchases exceeds available balance.');return;}
  lastTriggerEpochRef.current=null;
  runningRef.current=true;
  setRunning(true);
  setError('');
  setStatus('Robot Bot is armed. Waiting for exact final digit 9.');
 };
 const stop=()=>{
  runningRef.current=false;
  setRunning(false);
  setStatus('Stopped. No new triggers will be accepted. An in-flight broker batch may still complete.');
 };
 const changeSymbol=(next:string)=>{
  if(runningRef.current||burstInFlightRef.current){setError('Stop Robot Bot before changing the market.');return;}
  const ws=socketRef.current;
  if(ws?.readyState===WebSocket.OPEN){ws.send(JSON.stringify({forget_all:'ticks'}));ws.send(JSON.stringify({ticks:next,subscribe:1}));}
  setSymbol(next);symbolRef.current=next;
 };

 connectRef.current=connect;
 useEffect(()=>{mountedRef.current=true;void connectRef.current();return()=>{mountedRef.current=false;runningRef.current=false;if(reconnectTimerRef.current!==null)clearTimeout(reconnectTimerRef.current);reconnectTimerRef.current=null;socketRef.current?.close();socketRef.current=null;};},[]);
 useEffect(()=>{
  if(account&&account.account_type!==mode){
   stop();socketRef.current?.close();socketRef.current=null;accountRef.current=null;
   setAccount(null);setBalance(null);setConnected(false);void connect();
  }
 },[mode]);
 const confirmed=results.filter(x=>['open','won','lost'].includes(x.status)).length;
 const failed=results.filter(x=>x.status==='failed').length;
 const unknown=results.filter(x=>x.status==='unknown').length;
 const recent=results.slice(0,12);
 const totalStake=Number(stake)>0?(Number(stake)*3).toFixed(2):'0.00';

 return <main className="robot-system">
  <header className="robot-system__top">
   <div className="robot-system__brand">
    <img src="/seven7-robot-bot-card.svg" alt="SEVEN 7 Robot Bot"/>
    <div><div className="robot-system__eyebrow">SEVEN 7 · AUTONOMOUS TRADING</div><h1>SPEED BOT</h1><p className="robot-system__subtitle">Digit 9 entry · Triple Under 7 · One-tick contracts</p></div>
   </div>
   <div className={'robot-system__connection'+(connected?' is-live':'')}><i/>{connected?'DERIV LIVE':connecting?'CONNECTING':'OFFLINE'}</div>
  </header>

  <section className="robot-system__balance">
   <div className="robot-system__balance-card robot-system__balance-card--main"><small>{mode.toUpperCase()} ACCOUNT BALANCE</small><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong><span>{account?.account_id||'Deriv account not connected'}</span></div>
   <div className="robot-system__balance-card"><small>ACCOUNT STATUS</small><strong>{connected?'CONNECTED':'NOT CONNECTED'}</strong><span>{account?.account_type?.toUpperCase()||'Select account mode'}</span></div>
   <div className="robot-system__balance-card"><small>EXECUTION MODE</small><strong>3 × UNDER 7</strong><span>Same qualifying digit-9 tick</span></div>
  </section>

  <section className="robot-system__panel robot-system__controls">
   <div className="robot-system__field"><label>ACCOUNT MODE</label><select value={mode} disabled={running||batchActive||connecting} onChange={e=>setMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account</option><option value="real">Real account</option></select></div>
   <div className="robot-system__field"><label>VOLATILITY MARKET</label><select value={symbol} disabled={running||batchActive} onChange={e=>changeSymbol(e.target.value)}>{MARKETS.map(m=><option key={m} value={m}>{m}</option>)}</select></div>
   <div className="robot-system__field"><label>STAKE PER PURCHASE ({currency})</label><input type="number" min="0.35" step="0.01" value={stake} disabled={running||batchActive} onChange={e=>setStake(e.target.value)}/></div>
   <div className="robot-system__field"><label>TOTAL STAKE PER TRIGGER ({currency})</label><input readOnly value={totalStake}/></div>
  </section>

  <div className="robot-system__actions">
   <button className="robot-system__start" type="button" onClick={start} disabled={!connected||running||connecting}>▶ START ROBOT</button>
   <button className="robot-system__stop" type="button" onClick={stop} disabled={!running}>■ EMERGENCY STOP</button>
   <button className="robot-system__reconnect" type="button" onClick={()=>{reconnectAttemptsRef.current=0;void connect();}} disabled={connecting||connected}>↻ RECONNECT</button>
  </div>
  {error&&<div className="robot-system__alert" role="alert">{error}</div>}
  <div className="robot-system__status"><i/>{status}</div>

  <section className="robot-system__main">
   <div className="robot-system__panel robot-system__live">
    <small>LIVE FINAL DIGIT · {symbol}</small>
    <div className={'robot-system__live-digit'+(digit===9?' is-trigger':'')}>{digit??'—'}</div>
    <p>LIVE QUOTE: {quote}</p>
    <p>{digit===9?'Entry digit detected':connected?'Monitoring live ticks':'Waiting for Deriv connection'}</p>
   </div>
   <div className="robot-system__panel robot-system__strategy">
    <div className="robot-system__strategy-head"><h2>ROBOT EXECUTION PLAN</h2><span className="robot-system__tag">{running?'BOT ARMED':batchActive?'PURCHASING':'READY'}</span></div>
    <div className="robot-system__flow">
     <div className={'robot-system__step'+(digit===9?' is-active':'')}><strong>9</strong><small>ENTRY TRIGGER</small></div>
     <div className={'robot-system__step'+(batchActive?' is-active':'')}><strong>× 3</strong><small>SAME-TICK ORDERS</small></div>
     <div className="robot-system__step"><strong>UNDER 7</strong><small>1 TICK EACH</small></div>
    </div>
    <p className="robot-system__strategy-note">Only an exact final digit 9 can trigger execution. One accepted tick submits a fixed batch of three DIGITUNDER barrier 7 purchases. No other digits qualify. The total stake is three times the per-purchase stake.</p>
   </div>
  </section>

  <section className="robot-system__metrics">
   <div className="robot-system__metric"><small>QUALIFIED TRIGGERS</small><strong>{triggerCount}</strong></div>
   <div className="robot-system__metric"><small>BUY CONFIRMED</small><strong className="robot-system__green">{confirmed}</strong></div>
   <div className="robot-system__metric"><small>🏆 WINS</small><strong className="robot-system__green">{wins}</strong></div>
   <div className="robot-system__metric"><small>LOSSES</small><strong className="robot-system__red">{losses}</strong></div>
   <div className="robot-system__metric"><small>NET PROFIT / LOSS</small><strong className={netProfit>=0?'robot-system__green':'robot-system__red'}>{netProfit>=0?'+':''}{netProfit.toFixed(2)} {currency}</strong></div>
   <div className="robot-system__metric"><small>FAILED</small><strong className="robot-system__red">{failed}</strong></div>
   <div className="robot-system__metric"><small>UNKNOWN</small><strong className="robot-system__red">{unknown}</strong></div>
  </section>

  <section className="robot-system__lower">
   <div className="robot-system__panel">
    <div className="robot-system__panel-head"><h2>LIVE MARKET DIGITS</h2><small>{history.length} TICKS</small></div>
    <div className="robot-system__digits">{history.length?history.slice(0,12).map((n,i)=><span key={i}>{n}</span>):<p className="robot-system__empty">Live digit history appears after connection.</p>}</div>
   </div>
   <div className="robot-system__panel">
    <div className="robot-system__panel-head"><h2>RECENT EXECUTIONS</h2><small>{results.length} PURCHASES</small></div>
    {recent.length?<div className="robot-system__table-wrap"><table className="robot-system__table"><thead><tr><th>PURCHASE</th><th>STATUS</th><th>DETAIL</th><th>LATENCY</th></tr></thead><tbody>{recent.map((item,index)=><tr key={item.id}><td>#{index+1}</td><td><span className={'robot-system__state '+(['open','won'].includes(item.status)?'robot-system__green':item.status==='failed'||item.status==='unknown'||item.status==='lost'?'robot-system__red':'')}>{item.status==='won'?'🏆 WON':item.status.toUpperCase()}</span></td><td>{item.detail}</td><td>{item.latency===undefined?'—':item.latency+' ms'}</td></tr>)}</tbody></table></div>:<p className="robot-system__empty">No purchases have been made in this session.</p>}
   </div>
  </section>
  <footer className="robot-system__foot">SEVEN 7 · ROBOT BOT · LIVE DERIV DATA · Wins appear only after Deriv confirms settlement.</footer>
 </main>;
}
