import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BulkExecutionEngine, type BulkEvent } from './modules/bulk-execution-engine';
import { recognizeDigit } from './engine';
import './bulk-engine.scss';

type Props = { socket: WebSocket|null; connected: boolean; accountType: 'demo'|'real'; balance: string; currency: string };
const REAL_BULK_ENABLED = false; // Unlock only after a verified end-to-end Demo test pass.
type Row = { signalId:string; index:number; status:string; contractId?:string; transactionId?:string; cost?:number; payout?:number; netProfit?:number; error?:string };

export default function BulkEnginePanel({socket,connected,accountType,balance,currency}:Props) {
  const [enabled,setEnabled]=useState(false);
  const [running,setRunning]=useState(false);
  const [allowReal,setAllowReal]=useState(false);
  const [market,setMarket]=useState('R_100');
  const [stake,setStake]=useState('0.35');
  const [count,setCount]=useState('3');
  const [target,setTarget]=useState('2');
  const [status,setStatus]=useState('Disabled');
  const [detected,setDetected]=useState('—');
  const [events,setEvents]=useState<string[]>([]);
  const [rows,setRows]=useState<Row[]>([]);
  const [latency,setLatency]=useState<number|null>(null);
  const [rejected,setRejected]=useState(0);
  const [duplicates,setDuplicates]=useState(0);
  const waiters=useRef(new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void;timer:number}>());
  const socketRef=useRef<WebSocket|null>(socket); socketRef.current=socket;
  const reqId=useRef(700000);
  const engineRef=useRef<BulkExecutionEngine|null>(null);
  const engineRunning=useRef(false);
  useEffect(()=>{if(accountType==='real'&&!REAL_BULK_ENABLED&&engineRunning.current){engineRef.current?.stop();engineRunning.current=false;setRunning(false);setStatus('Real Bulk Engine is locked until Demo verification passes.');}},[accountType]);
  const addEvent=useCallback((event:BulkEvent)=>{
    const line=new Date().toLocaleTimeString()+' · '+event.type.replace(/_/g,' ').toUpperCase()+(event.detail?' · '+event.detail:'');
    setEvents(old=>[line,...old].slice(0,30));
    if(event.type==='signal_detected'&&event.signal)setDetected(String(event.signal.digit));
    if(event.type==='rejected'||event.type==='batch_interrupted')setRejected(v=>v+1);
    if(event.type==='duplicate_blocked')setDuplicates(v=>v+1);
    if(event.latencyMs!==undefined)setLatency(event.latencyMs);
    if(event.records)setRows(old=>{
      const signalId=event.signal?.id||event.signalId||old[0]?.signalId;
      const next=(event.records||[]).map((r:any)=>({signalId,index:r.index,status:r.status,contractId:r.contractId,transactionId:r.transactionId,cost:r.cost,payout:r.payout,netProfit:r.netProfit,error:r.error}));
      return [...next,...old.filter(x=>x.signalId!==signalId)].slice(0,18);
    });
    if(event.type==='stopped')setStatus('Stopped');
    else if(event.type==='ready')setStatus('Scanning');
    else if(event.type==='signal_detected')setStatus('Digit entry confirmed');
    else if(event.type==='signal_skipped_busy')setStatus('Tick skipped · previous batch still executing');
    else if(event.type==='purchased')setStatus('Executing batch');
    else if(event.type==='settlement')setStatus('Settlement received');
    else if(event.type==='batch_interrupted')setStatus('Batch interrupted');
  },[]);
  const request=useCallback((payload:Record<string,unknown>)=>{
    const ws=socketRef.current;
    if(!ws||ws.readyState!==WebSocket.OPEN)return Promise.reject(new Error('Deriv WebSocket is not connected.'));
    const id=++reqId.current;
    return new Promise<any>((resolve,reject)=>{
      const timer=window.setTimeout(()=>{waiters.current.delete(id);reject(new Error('Deriv response timed out. No retry was sent to prevent duplicate purchases.'));},10000);
      waiters.current.set(id,{resolve,reject,timer});
      try{ws.send(JSON.stringify({...payload,req_id:id}));}catch(error){window.clearTimeout(timer);waiters.current.delete(id);reject(error instanceof Error?error:new Error('WebSocket send failed.'));}
    });
  },[]);
  const config=useMemo(()=>({stake:Number(stake),count:Number(count),threshold:1,market,currency,balance:Number(balance),payoutTargetMultiple:Number(target),enabled,demoOnly:!allowReal,allowReal}),[stake,count,market,currency,balance,target,enabled,allowReal]);
  useEffect(()=>{
    if(!socket)return;
    const handle=(event:MessageEvent)=>{
      let data:any;try{data=JSON.parse(String(event.data));}catch{return;}
      const id=Number(data.req_id),waiter=waiters.current.get(id);
      if(waiter&&(data.msg_type==='proposal'||data.msg_type==='buy'||data.msg_type==='balance'||data.msg_type==='proposal_open_contract'||data.error)){
        window.clearTimeout(waiter.timer);waiters.current.delete(id);
        if(data.error)waiter.reject(new Error(data.error.message||'Deriv API request failed.'));
        else waiter.resolve(data);
      }
      if(data.msg_type==='tick'&&data.tick?.symbol===market){
        const decimals=Number(data.tick.pip_size??2);
        const digit=recognizeDigit(Number(data.tick.quote),decimals);
        engineRef.current?.onTick(digit,Number(data.tick.epoch)||Date.now(),accountType);
      }
      if(data.msg_type==='proposal_open_contract'&&data.proposal_open_contract)engineRef.current?.onSettlement(data.proposal_open_contract);
    };
    socket.addEventListener('message',handle);
    return()=>{socket.removeEventListener('message',handle);for(const w of waiters.current.values()){window.clearTimeout(w.timer);w.reject(new Error('WebSocket disconnected.'));}waiters.current.clear();};
  },[socket,market,accountType]);
  useEffect(()=>{
    if(!connected||!socket||socket.readyState!==WebSocket.OPEN){
      if(engineRunning.current){engineRef.current?.stop();engineRunning.current=false;setRunning(false);setStatus('Disconnected · stopped safely');}
      return;
    }
    if(running){
      try{socket.send(JSON.stringify({ticks:market,subscribe:1,req_id:++reqId.current}));}catch{/* connection state handler will stop the engine */}
    }
  },[connected,socket,market,running]);
  const start=()=>{
    if(!enabled){setStatus('Enable the engine first');return;}
    if(!connected||!socket||socket.readyState!==WebSocket.OPEN){setStatus('Connect Deriv first');return;}
    if(accountType==='real'&&(!REAL_BULK_ENABLED||!allowReal)){setStatus('Real Bulk Engine is locked until Demo verification passes.');return;}
    if(accountType==='real'&&!window.confirm('REAL ACCOUNT: this can lose deposited funds. Activate the Bulk Engine on the real account?'))return;
    if(!engineRef.current)engineRef.current=new BulkExecutionEngine(request,config,addEvent);
    else engineRef.current.configure(config);
    try{engineRef.current.start(accountType);engineRunning.current=true;setRunning(true);setStatus('Scanning');setDetected('—');}
    catch(error){setStatus(error instanceof Error?error.message:'Unable to start engine.');}
  };
  const stop=()=>{engineRef.current?.stop();engineRunning.current=false;setRunning(false);};
  useEffect(()=>{engineRef.current?.configure(config);},[config]);
  const money=(value?:number)=>value===undefined?'—':value.toFixed(2)+' '+currency;
  return <section className="bulk-panel">
    <div className="bulk-head"><div><small>SEPARATE EXECUTION MODULE</small><h3>SEVEN 7 BULK ENGINE</h3><p>Single-tick trigger 3–9 · three Over 2 purchases</p></div><span className={accountType==='demo'?'demo':'real'}>{accountType.toUpperCase()}</span></div>
    <div className="bulk-enable"><label><input type="checkbox" checked={enabled} onChange={e=>{setEnabled(e.target.checked);if(!e.target.checked)stop();}}/> Enable Bulk Engine</label><b>{status}</b></div>
    <div className="bulk-config">
      <label>MARKET<select value={market} onChange={e=>setMarket(e.target.value)}>{['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ25V','1HZ50V','1HZ75V','1HZ100V'].map(x=><option key={x} value={x}>{x}</option>)}</select></label>
      <label>STAKE PER CONTRACT ({currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label>
      <label>BULK PURCHASE COUNT<input type="number" min="1" max="10" value={count} onChange={e=>setCount(e.target.value)}/></label>
      <label>MIN. NET PROFIT / STAKE MULTIPLE<input type="number" min="0" step="0.1" value={target} onChange={e=>setTarget(e.target.value)}/></label>
    </div>
    <p className="bulk-safety">Entry trigger: each new tick ending in 3–9 · three separate Over 2 purchases on the same qualifying trigger · fixed stake · 2× net-profit target. Digits 0–2 are ignored. No repeated-digit streak is required. No overlapping or replayed batches. Demo-only until verified.</p>
    <label className="bulk-real"><input type="checkbox" disabled={!REAL_BULK_ENABLED} checked={allowReal} onChange={e=>{if(e.target.checked&&!window.confirm('Unlocking this setting permits a future explicit real-account start. Continue?'))return;setAllowReal(e.target.checked);}}/> Allow explicit real-account activation (locked until Demo tests pass)</label>
    <div className="bulk-actions"><button disabled={!enabled||running||!connected} onClick={start}>START BULK ENGINE</button><button disabled={!running} onClick={stop}>STOP</button></div>
    <div className="bulk-stats">
      <div><small>DETECTED DIGIT</small><b>{detected}</b></div><div><small>TOTAL BULK STAKE</small><b>{(Math.max(0,Number(stake)||0)*Math.max(0,Number(count)||0)).toFixed(2)} {currency}</b></div><div><small>API LATENCY</small><b>{latency===null?'—':latency+' ms'}</b></div><div><small>REJECTED SIGNALS</small><b>{rejected}</b></div><div><small>DUPLICATES BLOCKED</small><b>{duplicates}</b></div><div><small>AVAILABLE BALANCE</small><b>{balance} {currency}</b></div>
    </div>
    <div className="bulk-subheading">PURCHASE / SETTLEMENT STATUS</div>
    {rows.length?rows.slice(0,3).map(row=><div className="bulk-row" key={row.signalId+'-'+row.index}><b>Purchase {row.index}</b><span>{row.status.toUpperCase()}</span><small>{row.contractId?'Contract '+row.contractId:row.error||money(row.cost)}</small>{row.transactionId&&<small>Transaction {row.transactionId}</small>}{row.payout!==undefined&&<small>Actual payout {money(row.payout)}</small>}{row.netProfit!==undefined&&<strong className={row.netProfit>=0?'positive':'negative'}>{money(row.netProfit)}</strong>}</div>):<p className="bulk-empty">No confirmed purchases yet.</p>}
    <div className="bulk-subheading">LIVE ACTIVITY FEED</div>
    <div className="bulk-feed">{events.length?events.map((event,i)=><p key={i}>{event}</p>):<p>Signal detected → digit confirmed → proposal validated → bulk execution → settlement confirmed.</p>}</div>
  </section>;
}
