import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type RunResult = { id: string; status: 'queued'|'buying'|'confirmed'|'failed'|'unknown'; detail: string; latency?: number };

export default function SpeedBotDashboard() {
  const [mode,setMode] = useState<'demo'|'real'>('demo');
  const [account,setAccount] = useState<DerivAccount|null>(null);
  const [accounts,setAccounts] = useState<DerivAccount[]>([]);
  const [symbol,setSymbol] = useState('R_100');
  const [stake,setStake] = useState('1');
  const [runs,setRuns] = useState('7');
  const [connected,setConnected] = useState(false);
  const [running,setRunning] = useState(false);
  const [digit,setDigit] = useState<number|null>(null);
  const [history,setHistory] = useState<number[]>([]);
  const [triggerCount,setTriggerCount] = useState(0);
  const [results,setResults] = useState<RunResult[]>([]);
  const [status,setStatus] = useState('Connect a Deriv account to start.');
  const [error,setError] = useState('');
  const socketRef = useRef<WebSocket|null>(null);
  const tokenRef = useRef('');
  const accountRef = useRef<DerivAccount|null>(null);
  const runningRef = useRef(false);
  const lastTriggerEpochRef = useRef<number|null>(null);
  const dispatchBurstRef = useRef<(epoch:number)=>void>(()=>{});\n  const symbolRef = useRef(symbol);\n  const runsRef = useRef(runs);\n  const stakeRef = useRef(stake);\n  symbolRef.current = symbol; runsRef.current = runs; stakeRef.current = stake;

  const connect = useCallback(async () => {
    let auth = getAuthInfo();
    if (!auth?.access_token) { setStatus('Authorize Deriv trade access.'); sessionStorage.setItem('seven7_strategy_return_to','/speed-bot'); await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'}); return; }
    if (auth.expires_at && Date.now() >= auth.expires_at*1000-30000) {
      if (!auth.refresh_token) throw new Error('Deriv session expired. Reauthorize.');
      auth = await refreshAccessToken(auth.refresh_token,APP_ID);
    }
    tokenRef.current = auth.access_token;
    const list = await DerivWSAccountsService.fetchAccountsList(auth.access_token);
    setAccounts(list);
    const selected = list.find(x=>x.account_type===mode) || null;
    if (!selected) throw new Error('No authorized '+mode.toUpperCase()+' account was found.');
    accountRef.current=selected; setAccount(selected);
    const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,selected.account_id);
    const ws=new WebSocket(url); socketRef.current=ws;
    ws.onopen=()=>{ if(socketRef.current!==ws)return; ws.send(JSON.stringify({ticks:symbol,subscribe:1})); setConnected(true); setStatus('Live ticks connected · waiting for digit 9.'); };
    ws.onmessage=event=>{
      if(socketRef.current!==ws)return;
      try {
        const msg=JSON.parse(String(event.data));
        if(msg.msg_type!=='tick'||msg.tick?.symbol!==symbolRef.current)return;
        const quote=Number(msg.tick.quote), pip=Number(msg.tick.pip_size);
        if(!Number.isFinite(quote)||!Number.isInteger(pip))return;
        const finalDigit=Number(quote.toFixed(pip).replace('.','').slice(-1));
        setDigit(finalDigit); setHistory(old=>[finalDigit,...old].slice(0,24));
        if(runningRef.current && finalDigit===9 && msg.tick.epoch!==lastTriggerEpochRef.current){
          lastTriggerEpochRef.current=msg.tick.epoch;
          dispatchBurstRef.current(msg.tick.epoch);
        }
      }catch{/* Ignore malformed frames. */}
    };
    ws.onerror=()=>{setConnected(false);setStatus('Deriv WebSocket error. Stop and reconnect.');};
    ws.onclose=()=>{setConnected(false);runningRef.current=false;setRunning(false);setStatus('Connection closed. Reconnect before restarting.');};
  },[mode,symbol]);

  const dispatchOne = async (epoch:number,index:number,total:number,selected:DerivAccount,token:string,unitStake:number) => {
    const started=performance.now();
    const id='speed9_'+selected.account_id+'_'+epoch+'_'+index;
    setResults(old=>old.map(x=>x.id===id?{...x,status:'buying',detail:'Sending BUY request…'}:x));
    try {
      const response=await fetch('/api/speed-bot/execute/'+selected.account_type,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({account_id:selected.account_id,symbol:symbolRef.current,stake:unitStake,idempotency_key:id,signal_id:'speed9_'+epoch+'_'+index})});
      const body=await response.json();
      const latency=Math.round(performance.now()-started);
      const status:RunResult['status']=body?.order_submitted===true?'confirmed':body?.order?.status==='UNKNOWN'?'unknown':'failed';
      setResults(old=>old.map(x=>x.id===id?{...x,status,detail:body?.message||body?.detail||('HTTP '+response.status),latency}:x));
    } catch(e) {
      setResults(old=>old.map(x=>x.id===id?{...x,status:'unknown',detail:'Network response lost. Reconcile before retrying.',latency:Math.round(performance.now()-started)}:x));
    }
  };

  const dispatchBurst = async (epoch:number) => {
    const selected=accountRef.current, token=tokenRef.current;
    const count=Math.max(1,Math.min(20,Math.floor(Number(runs)||1)));
    const unitStake=Number(stake);
    if(!selected||!token||!Number.isFinite(unitStake)||unitStake<=0){setError('Select an authorized account and valid stake.');return;}
    setTriggerCount(x=>x+1);
    const ids=Array.from({length:count},(_,i)=>({id:'speed9_'+selected.account_id+'_'+epoch+'_'+(i+1),status:'queued' as const,detail:'Queued for controlled dispatch.'}));
    setResults(old=>[...ids,...old].slice(0,80));
    setStatus('Digit 9 detected · dispatching '+count+' UNDER 8 orders.');
    // Two in-flight requests keep the burst responsive without flooding Deriv or the engine.
    let next=0;
    const worker=async()=>{while(next<count){const index=next++;await dispatchOne(epoch,index+1,count,selected,token,unitStake);}};
    await Promise.all([worker(),worker()]);
    setStatus('Burst requests completed · review each broker result below.');
  };

  dispatchBurstRef.current = (epoch:number) => { void dispatchBurst(epoch); };\n\n  const start=()=>{if(!connected||!account){setError('Connect an account first.');return;}if(!Number.isFinite(Number(stake))||Number(stake)<=0){setError('Enter a valid stake.');return;}lastTriggerEpochRef.current=null;runningRef.current=true;setRunning(true);setError('');setStatus('ARMED · same-tick trigger is digit 9.');};
  const stop=()=>{runningRef.current=false;setRunning(false);setStatus('Emergency STOP · no new bursts will be triggered. In-flight broker requests may still complete.');};
  useEffect(()=>{void connect().catch(e=>setError(e instanceof Error?e.message:'Could not connect Deriv account.'));return()=>{runningRef.current=false;socketRef.current?.close();socketRef.current=null;};},[]);
  useEffect(()=>{const ws=socketRef.current;if(ws?.readyState===WebSocket.OPEN){ws.send(JSON.stringify({forget_all:'ticks'}));ws.send(JSON.stringify({ticks:symbol,subscribe:1}));}},[symbol]);
  useEffect(()=>{if(account?.account_type!==mode){stop();socketRef.current?.close();socketRef.current=null;setConnected(false);setAccount(null);accountRef.current=null;void connect().catch(e=>setError(e instanceof Error?e.message:'Account switch failed.'));}},[mode]);
  const confirmed=results.filter(x=>x.status==='confirmed').length;
  const failed=results.filter(x=>x.status==='failed').length;
  const unknown=results.filter(x=>x.status==='unknown').length;

  return <main style={{maxWidth:1100,margin:'0 auto',padding:'28px 18px',color:'var(--text-general,#f5f7fa)'}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}><div><Link to="/" style={{color:'inherit'}}>← SEVEN 7</Link><h1 style={{margin:'12px 0 4px'}}>⚡ SPEED BOT</h1><p style={{margin:0,opacity:.75}}>Live-tick trigger · UNDER 8 · no prediction loop</p></div><span style={{padding:'8px 12px',borderRadius:20,background:connected?'#123d2a':'#49351a'}}>{connected?'LIVE CONNECTION':'DISCONNECTED'}</span></div>
    <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,marginTop:22}}>
      <label>Account mode<select value={mode} onChange={e=>setMode(e.target.value as 'demo'|'real')} style={field}><option value="demo">Demo</option><option value="real">Real</option></select></label>
      <label>Market<select value={symbol} onChange={e=>setSymbol(e.target.value)} style={field}>{MARKETS.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
      <label>Stake per run<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)} style={field}/></label>
      <label>Burst quantity<select value={runs} onChange={e=>setRuns(e.target.value)} style={field}>{['1','2','5','7','10','20'].map(x=><option key={x}>{x}</option>)}</select></label>
    </section>
    <p style={{opacity:.8}}>Account: {account?.account_id||'Not connected'} · Contract: DIGITUNDER barrier 8 · Trigger: digit 9 on the same tick</p>
    <div style={{display:'flex',gap:10,flexWrap:'wrap',margin:'16px 0'}}><button onClick={start} disabled={!connected||running} style={btn}>START BOT</button><button onClick={stop} style={{...btn,background:'#a32132'}}>EMERGENCY STOP</button><button onClick={()=>void connect().catch(e=>setError(String(e)))} style={{...btn,background:'#34445b'}}>RECONNECT</button></div>
    {error&&<p role="alert" style={{color:'#ff8181'}}>{error}</p>}<p>{status}</p>
    <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:10}}>
      {[[ 'LIVE DIGIT',digit??'—'],['TRIGGERS',triggerCount],['BUY CONFIRMED',confirmed],['FAILED',failed],['UNKNOWN',unknown],['LAST DIGITS',history.slice(0,10).join(' ')||'—']].map(([k,v])=><div key={String(k)} style={{padding:14,border:'1px solid #ffffff22',borderRadius:12}}><small style={{opacity:.65}}>{k}</small><div style={{fontSize:22,fontWeight:700,marginTop:6}}>{v}</div></div>)}
    </section>
    <h2 style={{marginTop:26}}>Execution Activity</h2>
    <p style={{opacity:.7}}>Analysis Engine checks only the incoming final digit. Timing Sniper Engine dispatches on digit 9. No predictive analysis or market-scanning loop is used.</p>
    <div style={{display:'grid',gap:8}}>{results.slice(0,40).map((x,i)=><div key={x.id} style={{display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap',padding:12,border:'1px solid #ffffff22',borderRadius:10}}><span>Run {i+1} · {x.status.toUpperCase()}</span><span>{x.detail}</span>{x.latency!==undefined&&<span>{x.latency} ms</span>}</div>)}</div>
    <p style={{fontSize:12,opacity:.65,marginTop:22}}>Execution is subject to Deriv proposal response, broker latency, account risk limits and API rate limits. An uncertain BUY is never blindly retried. Emergency STOP prevents new triggers; it cannot cancel a BUY already sent.</p>
  </main>;
}

const field:React.CSSProperties={display:'block',width:'100%',marginTop:6,padding:11,borderRadius:8,background:'#182536',color:'white',border:'1px solid #ffffff30'};
const btn:React.CSSProperties={padding:'12px 18px',border:0,borderRadius:9,background:'#147a50',color:'white',fontWeight:700,cursor:'pointer'};
