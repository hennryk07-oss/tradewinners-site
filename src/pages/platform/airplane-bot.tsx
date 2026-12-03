import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import './airplane-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
type Strategy = 'OVER'|'UNDER'|'RISE'|'FALL'|'ONLY_UP'|'ONLY_DOWN'|'EVEN'|'ODD';
type Row = { enabled:boolean; strategy:Strategy; market:string; barrier:string; ticks:number; stake:string; martingale:boolean };
type FlightStage = 'parked'|'taxi'|'airborne'|'crashed';
type ContractResult = { row:number; strategy:Strategy; market:string; pnl:number; status:string; contractId:string };
type Batch = {
 rows:Row[]; proposals:Map<number,any>; proposalErrors:string[]; proposalReqs:Map<number,number>;
 buyReqs:Map<number,number>; buyReplies:Set<number>; contractRows:Map<string,number>;
 settled:Set<string>; results:ContractResult[]; hadAmbiguousBuy:boolean; startedAt:number;
};
const choices: {value:Strategy;label:string}[]=[
 {value:'OVER',label:'Over'},{value:'UNDER',label:'Under'},{value:'RISE',label:'Rise'},
 {value:'FALL',label:'Fall'},{value:'ONLY_UP',label:'Only Up'},{value:'ONLY_DOWN',label:'Only Down'},
 {value:'EVEN',label:'Even'},{value:'ODD',label:'Odd'}
];
const initialRows=():Row[]=>Array.from({length:8},(_,i)=>({enabled:i===0,strategy:'OVER',market:'R_100',barrier:'5',ticks:2,stake:'1.00',martingale:false}));
const timed=(s:Strategy)=>['RISE','FALL','ONLY_UP','ONLY_DOWN'].includes(s);
const contractFor=(row:Row)=> {
 switch(row.strategy) {
  case 'OVER': return {contract_type:'DIGITOVER',barrier:row.barrier,duration:1};
  case 'UNDER': return {contract_type:'DIGITUNDER',barrier:row.barrier,duration:1};
  case 'EVEN': return {contract_type:'DIGITEVEN',duration:1};
  case 'ODD': return {contract_type:'DIGITODD',duration:1};
  case 'RISE': case 'ONLY_UP': return {contract_type:'CALL',duration:row.ticks};
  case 'FALL': case 'ONLY_DOWN': return {contract_type:'PUT',duration:row.ticks};
  default: throw new Error('Unsupported contract type.');
 }
};
const readJson=(key:string,fallback:any)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
const money=(n:number,currency:string)=>((n>0?'+':'')+n.toFixed(2)+' '+currency);

export default function AirplaneBot() {
 const [rows,setRows]=useState<Row[]>(()=>readJson('seven7_airplane_rows',initialRows()));
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [accountMode,setAccountMode]=useState<'demo'|'real'>(()=>readJson('seven7_airplane_mode','demo'));
 const [stage,setStage]=useState<FlightStage>(()=>readJson('seven7_airplane_crashed_'+accountMode,false)?'crashed':'parked');
 const [status,setStatus]=useState('Connect Deriv, configure contracts, then start a flight manually.');
 const [stopLoss,setStopLoss]=useState('20');
 const [takeProfit,setTakeProfit]=useState('20');
 const [crashAfter,setCrashAfter]=useState('4');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [balance,setBalance]=useState<number|null>(null);
 const [connected,setConnected]=useState(false);
 const [ready,setReady]=useState(false);
 const [connecting,setConnecting]=useState(false);
 const [error,setError]=useState('');
 const [muted,setMuted]=useState(false);
 const [sessionNet,setSessionNet]=useState(()=>readJson('seven7_airplane_net_'+accountMode,0));
 const [lossStreak,setLossStreak]=useState(()=>readJson('seven7_airplane_losses_'+accountMode,0));
 const [flightCount,setFlightCount]=useState(()=>readJson('seven7_airplane_flights_'+accountMode,0));
 const [results,setResults]=useState<ContractResult[]>([]);
 const [martingaleLosses,setMartingaleLosses]=useState<number[]>(()=>readJson('seven7_airplane_martingale_'+accountMode,Array(8).fill(0)));
 const [turbo,setTurbo]=useState(0);
 const [manualReview,setManualReview]=useState(false);
 const [riskStopped,setRiskStopped]=useState(()=>readJson('seven7_airplane_risk_stopped_'+accountMode,false));
 const socketRef=useRef<WebSocket|null>(null);
 const balanceRef=useRef<number|null>(balance);
 const riskSettingsRef=useRef({stopLoss,takeProfit,crashAfter});
 const accountRef=useRef<DerivAccount|null>(null);
 const rowsRef=useRef(rows);
 const busyRef=useRef(false);
 const phaseRef=useRef<'idle'|'proposals'|'buys'|'settling'>('idle');
 const batchRef=useRef<Batch|null>(null);
 const reqIdRef=useRef(74000);
 const timeoutRef=useRef<number|null>(null);
 const restoringRef=useRef(false);
 const soundRef=useRef<AudioContext|null>(null);
 const soundTimerRef=useRef<number|null>(null);
 const mutedRef=useRef(muted);
 const netRef=useRef(sessionNet);
 const lossRef=useRef(lossStreak);
 const martingaleRef=useRef(martingaleLosses);
 const riskRef=useRef(riskStopped);
 const manualRef=useRef(manualReview);

 useEffect(()=>{rowsRef.current=rows;localStorage.setItem('seven7_airplane_rows',JSON.stringify(rows));},[rows]);
 useEffect(()=>{mutedRef.current=muted;},[muted]);
 useEffect(()=>{netRef.current=sessionNet;localStorage.setItem('seven7_airplane_net_'+accountMode,JSON.stringify(sessionNet));},[sessionNet,accountMode]);
 useEffect(()=>{lossRef.current=lossStreak;localStorage.setItem('seven7_airplane_losses_'+accountMode,JSON.stringify(lossStreak));},[lossStreak,accountMode]);
 useEffect(()=>{martingaleRef.current=martingaleLosses;localStorage.setItem('seven7_airplane_martingale_'+accountMode,JSON.stringify(martingaleLosses));},[martingaleLosses,accountMode]);
 useEffect(()=>{riskRef.current=riskStopped;localStorage.setItem('seven7_airplane_risk_stopped_'+accountMode,JSON.stringify(riskStopped));},[riskStopped,accountMode]);
 useEffect(()=>{manualRef.current=manualReview;},[manualReview]);
 useEffect(()=>{accountRef.current=account;},[account]);
 useEffect(()=>{localStorage.setItem('seven7_airplane_flights_'+accountMode,JSON.stringify(flightCount));},[flightCount,accountMode]);
 useEffect(()=>{localStorage.setItem('seven7_airplane_crashed_'+accountMode,JSON.stringify(stage==='crashed'));},[stage,accountMode]);
 useEffect(()=>{balanceRef.current=balance;},[balance]);
 useEffect(()=>{riskSettingsRef.current={stopLoss,takeProfit,crashAfter};},[stopLoss,takeProfit,crashAfter]);
 const clearTimeoutRef=()=>{if(timeoutRef.current!==null)window.clearTimeout(timeoutRef.current);timeoutRef.current=null;};
 const stopSound=useCallback(()=>{if(soundTimerRef.current!==null)window.clearInterval(soundTimerRef.current);soundTimerRef.current=null;},[]);
 const beep=useCallback((frequency:number,duration:number)=>{if(mutedRef.current)return;try{const Ctx=window.AudioContext||(window as any).webkitAudioContext;if(!Ctx)return;const ctx=soundRef.current||new Ctx();soundRef.current=ctx;if(ctx.state==='suspended')void ctx.resume();const osc=ctx.createOscillator();const gain=ctx.createGain();osc.type='sine';osc.frequency.setValueAtTime(frequency,ctx.currentTime);gain.gain.setValueAtTime(.0001,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.035,ctx.currentTime+.04);gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+duration);osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+duration+.01);}catch{/* audio is decorative */}},[]);
 const radio=useCallback((kind:'taxi'|'takeoff'|'land'|'crash')=>{if(mutedRef.current)return;const phrase={taxi:'SEVEN 7 Flight, Tower. Taxi to holding point Runway Two Seven via Taxiway Alpha. Hold short of Runway Two Seven.',takeoff:'SEVEN 7 Flight, Tower. Runway Two Seven, cleared for takeoff. Maintain runway heading.',land:'SEVEN 7 Flight, Tower. Flight complete. Vacate Runway Two Seven via Taxiway Alpha and taxi to stand.',crash:'SEVEN 7 Flight, Tower. Flight terminated. Stop operations and return to stand.'}[kind];if('speechSynthesis'in window){try{window.speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(phrase);utterance.rate=kind==='taxi'?.92:kind==='takeoff'?.98:1;utterance.pitch=1.02;window.speechSynthesis.speak(utterance);}catch{/* speech optional */}}},[]);
 const setFlightStage=(next:FlightStage)=>{setStage(next);};
 const failSafe=(message:string,uncertain:boolean)=>{clearTimeoutRef();stopSound();busyRef.current=false;phaseRef.current='idle';setError(message);setStatus(uncertain?'Trade status needs manual review':'Flight stopped before any purchase was confirmed');if(uncertain){setManualReview(true);setRiskStopped(true);setReady(false);}setFlightStage('parked');};
 const send=useCallback((payload:Record<string,unknown>)=>{const ws=socketRef.current;if(!ws||ws.readyState!==WebSocket.OPEN)throw new Error('Deriv connection is not open. Reconnect before starting a flight.');ws.send(JSON.stringify(payload));},[]);
 const finishBatch=useCallback(()=>{
  const batch=batchRef.current;if(!batch||batch.settled.size!==batch.contractRows.size)return;
  clearTimeoutRef();stopSound();busyRef.current=false;phaseRef.current='idle';setReady(true);
  const total=batch.results.reduce((sum,item)=>sum+item.pnl,0);
  const nextNet=netRef.current+total;netRef.current=nextNet;setSessionNet(nextNet);
  const nextLoss=total<0?lossRef.current+1:total>0?0:lossRef.current;lossRef.current=nextLoss;setLossStreak(nextLoss);
  setFlightCount(n=>n+1);setResults(batch.results);
  if(total>0)setTurbo(n=>Math.min(5,n+1));else if(total<0)setTurbo(n=>Math.max(0,n-1));
  const updated=[...martingaleRef.current];
  batch.results.forEach(result=>{const row=rowsRef.current[result.row];if(!row?.martingale)return;updated[result.row]=result.pnl<0?updated[result.row]+1:result.pnl>0?0:updated[result.row];});
  martingaleRef.current=updated;setMartingaleLosses(updated);
  setStatus('Batch settled · press Start Flight when you are ready for another flight.');
  setFlightStage('parked');radio('land');beep(total>0?920:total<0?220:520,.28);
  const sl=Number(riskSettingsRef.current.stopLoss),tp=Number(riskSettingsRef.current.takeProfit),crash=nextLoss>=Number(riskSettingsRef.current.crashAfter);
  if((Number.isFinite(sl)&&sl>0&&nextNet<=-sl)||(Number.isFinite(tp)&&tp>0&&nextNet>=tp)){riskRef.current=true;setRiskStopped(true);setStatus(nextNet<=-sl?'Session stop-loss reached · new flights locked':'Session take-profit reached · new flights locked');}
  if(crash){setFlightStage('crashed');setStatus('FLIGHT CRASHED · consecutive loss limit reached · manual restart required');radio('crash');}
  batchRef.current=null;
 },[beep,stopSound,radio]);

 const connectAccount=useCallback(async(selected:DerivAccount,token:string)=>{
  socketRef.current?.close();setAccount(null);setReady(false);setConnecting(true);setError('');setStatus('Connecting securely to Deriv…');
  const url=await DerivWSAccountsService.fetchOTPWebSocketURL(token,selected.account_id);
  const ws=new WebSocket(url);socketRef.current=ws;
  ws.onopen=()=>{if(socketRef.current!==ws)return;setConnected(true);setAccount(selected);setConnecting(false);setStatus('Synchronizing balance and open contracts…');ws.send(JSON.stringify({balance:1,subscribe:1,req_id:++reqIdRef.current}));ws.send(JSON.stringify({portfolio:1,req_id:++reqIdRef.current}));};
  ws.onmessage=event=>{
   if(socketRef.current!==ws)return;let msg:any;try{msg=JSON.parse(String(event.data));}catch{return;}
   if(msg.error){
    const req=Number(msg.req_id);const batch=batchRef.current;
    if(phaseRef.current==='proposals'&&batch&&batch.proposalReqs.has(req)){batch.proposalErrors.push(msg.error.message||'A selected contract proposal was rejected.');batch.proposals.set(batch.proposalReqs.get(req)!,null);if(batch.proposals.size===batch.rows.length)failSafe(batch.proposalErrors.join(' · '),false);return;}
    if(phaseRef.current==='buys'&&batch&&batch.buyReqs.has(req)){batch.hadAmbiguousBuy=true;batch.buyReplies.add(batch.buyReqs.get(req)!);setManualReview(true);setRiskStopped(true);setError((msg.error.message||'Deriv returned an uncertain BUY response.')+' Check Deriv contract history. No retry will be sent.');if(batch.buyReplies.size===batch.rows.length&&batch.contractRows.size===0)failSafe('A BUY response was uncertain. Review Deriv contract history before another flight.',true);return;}
    if(phaseRef.current==='settling'){failSafe((msg.error.message||'Contract update failed.')+' Check open contracts and contract history before restarting.',true);return;}
    setError(msg.error.message||'Deriv request failed.');return;
   }
   if(msg.msg_type==='balance'){const value=Number(msg.balance?.balance);if(Number.isFinite(value)){balanceRef.current=value;setBalance(value);}}
   if(msg.msg_type==='portfolio'){const open=(msg.portfolio?.contracts||[]).filter((c:any)=>c.is_expired===0||c.is_sold===0);setReady(open.length===0&&!busyRef.current&&!manualRef.current);if(open.length){setManualReview(true);setRiskStopped(true);setError('An existing open contract was found. Review it in Deriv before starting a flight.');}}
   if(msg.msg_type==='proposal'&&phaseRef.current==='proposals'){
    const batch=batchRef.current;if(!batch)return;const req=Number(msg.req_id),rowIndex=batch.proposalReqs.get(req);if(rowIndex===undefined)return;
    if(!msg.proposal?.id){batch.proposalErrors.push('Deriv returned an invalid proposal for contract '+(rowIndex+1));batch.proposals.set(rowIndex,null);}else batch.proposals.set(rowIndex,msg.proposal);
    if(batch.proposals.size===batch.rows.length){
     clearTimeoutRef();
     if(batch.proposalErrors.length||batch.rows.some((_,i)=>!batch.proposals.get(i)?.id)){failSafe(batch.proposalErrors.join(' · ')||'At least one quote was invalid. No purchases were sent.',false);return;}
     const total=batch.rows.reduce((sum,row,i)=>sum+Number(batch.proposals.get(i).ask_price||0),0);
     if(balanceRef.current===null||total>balanceRef.current){failSafe('The combined batch stake exceeds the available balance. No purchases were sent.',false);return;}
     phaseRef.current='buys';setStatus('Tower clearance received · takeoff · submitting the selected batch…');radio('takeoff');setFlightStage('airborne');
     batch.rows.forEach((_,index)=>{const proposal=batch.proposals.get(index);const reqId=++reqIdRef.current;batch.buyReqs.set(reqId,index);try{send({buy:proposal.id,price:Number(proposal.ask_price),req_id:reqId});}catch(error){batch.hadAmbiguousBuy=true;batch.buyReplies.add(index);setManualReview(true);setRiskStopped(true);setError(error instanceof Error?error.message:'Connection failed during batch purchase.');}});
     timeoutRef.current=window.setTimeout(()=>{if(phaseRef.current==='buys'){failSafe('One or more BUY acknowledgements timed out. Check Deriv contract history before another flight.',true);}},18000);
    }
   }
   if(msg.msg_type==='buy'&&phaseRef.current==='buys'){
    const batch=batchRef.current;if(!batch)return;const index=batch.buyReqs.get(Number(msg.req_id));if(index===undefined)return;batch.buyReplies.add(index);
    const rawId=msg.buy?.contract_id;
    const numericId=Number(rawId);
    if(rawId===undefined||rawId===null||!Number.isSafeInteger(numericId)||numericId<=0){batch.hadAmbiguousBuy=true;setManualReview(true);setRiskStopped(true);setError('Deriv did not return a valid numeric contract ID. Review contract history; no retry will be sent.');}
    else{batch.contractRows.set(String(numericId),index);}
    if(batch.buyReplies.size===batch.rows.length){
     clearTimeoutRef();
     if(batch.contractRows.size===0){failSafe('No confirmed contract IDs were returned. Review Deriv history before restarting.',true);return;}
     phaseRef.current='settling';setStatus('Airborne · waiting for every confirmed contract to settle…');
     batch.contractRows.forEach((index,id)=>{try{send({proposal_open_contract:1,contract_id:Number(id),subscribe:1,req_id:++reqIdRef.current});}catch(error){batch.hadAmbiguousBuy=true;failSafe('Could not subscribe to an open contract. Check Deriv contract status before restarting.',true);}});
     timeoutRef.current=window.setTimeout(()=>{if(phaseRef.current==='settling')failSafe('Contract settlement timed out. Check open contracts and history before another flight.',true);},90000);
    }
   }
   if(msg.msg_type==='proposal_open_contract'&&phaseRef.current==='settling'){
    const batch=batchRef.current,contract=msg.proposal_open_contract;if(!batch||!contract||!contract.is_sold)return;
    const id=String(contract.contract_id||'');if(!id||batch.settled.has(id))return;
    const index=batch.contractRows.get(id);if(index===undefined)return;
    const pnl=Number(contract.profit||0);batch.settled.add(id);batch.results.push({row:Number((batch.rows[index] as any)._rowIndex??index),strategy:batch.rows[index].strategy,market:batch.rows[index].market,pnl,status:String(contract.status|| (pnl>0?'won':pnl<0?'lost':'settled')),contractId:id});
    if(msg.subscription?.id)try{send({forget:msg.subscription.id});}catch{/* socket may be closing */}
    setStatus('Settled '+batch.settled.size+' of '+batch.contractRows.size+' contracts in this flight batch…');
    if(batch.settled.size===batch.contractRows.size){if(batch.hadAmbiguousBuy){setManualReview(true);setRiskStopped(true);setError('A batch purchase acknowledgement was uncertain. Confirm all contracts in Deriv history before another flight.');}finishBatch();}
   }
  };
  ws.onerror=()=>{if(socketRef.current!==ws)return;setConnected(false);setReady(false);setConnecting(false);if(busyRef.current)failSafe('Connection interrupted during flight. Review Deriv open contracts and history; automatic retries are disabled.',true);else setError('Deriv connection error. Reconnect from Flight Settings.');};
  ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);setReady(false);setConnecting(false);if(busyRef.current)failSafe('Deriv connection closed during flight. Review open contracts and history before restarting.',true);else setStatus('Deriv connection closed');};
 },[finishBatch,radio,send]);
 const restoreConnection=useCallback(async()=>{
  if(restoringRef.current||accountRef.current)return;restoringRef.current=true;setConnecting(true);
  try{let auth=getAuthInfo();if(!auth?.access_token){setConnecting(false);setStatus('Authorize Deriv in Flight Settings to connect');return;}if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){if(!auth.refresh_token)throw new Error('Deriv authorization expired. Reconnect.');auth=await refreshAccessToken(auth.refresh_token,APP_ID);}const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);const selected=accounts.find(item=>item.account_type===accountMode);if(!selected)throw new Error('No '+accountMode+' Deriv account is available.');await connectAccount(selected,auth.access_token);}catch(cause){setConnecting(false);setError(cause instanceof Error?cause.message:'Could not restore Deriv connection.');}finally{restoringRef.current=false;}
 },[accountMode,connectAccount]);
 useEffect(()=>{void restoreConnection();const listener=()=>{accountRef.current=null;void restoreConnection();};window.addEventListener('seven7-deriv-authorized',listener);return()=>{window.removeEventListener('seven7-deriv-authorized',listener);clearTimeoutRef();stopSound();socketRef.current?.close();socketRef.current=null;try{void soundRef.current?.close();}catch{/* ignore */}};},[restoreConnection,stopSound]);
 const authorize=async()=>{setConnecting(true);setError('');try{sessionStorage.setItem('seven7_strategy_return_to','/airplane-bot');await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});}catch(cause){setConnecting(false);setError(cause instanceof Error?cause.message:'Could not start Deriv authorization.');}};
 const updateRow=(index:number,patch:Partial<Row>)=>setRows(old=>old.map((row,i)=>i===index?{...row,...patch}:row));
 const changeMode=(mode:'demo'|'real')=>{if(busyRef.current||manualRef.current)return;const n=readJson('seven7_airplane_net_'+mode,0),l=readJson('seven7_airplane_losses_'+mode,0),f=readJson('seven7_airplane_flights_'+mode,0),m=readJson('seven7_airplane_martingale_'+mode,Array(8).fill(0)),r=readJson('seven7_airplane_risk_stopped_'+mode,false),c=readJson('seven7_airplane_crashed_'+mode,false);setAccountMode(mode);localStorage.setItem('seven7_airplane_mode',JSON.stringify(mode));netRef.current=n;lossRef.current=l;martingaleRef.current=m;riskRef.current=r;setSessionNet(n);setLossStreak(l);setFlightCount(f);setMartingaleLosses(m);setRiskStopped(r);setStage(c?'crashed':'parked');setReady(false);setAccount(null);setBalance(null);socketRef.current?.close();socketRef.current=null;setConnected(false);setStatus('Reconnect Deriv to the selected account type.');};
 const startFlight=()=>{
  if(busyRef.current||stage==='crashed'||riskStopped||manualReview)return;
  if(lossStreak>=Number(crashAfter)){setStage('crashed');setError('Consecutive losing flight limit reached. Restart the flight deck manually.');return;}
  if(!connected||!ready||!account||!socketRef.current||socketRef.current.readyState!==WebSocket.OPEN){setError('Connect and synchronize Deriv before starting a flight.');setSettingsOpen(true);return;}
  const selected=rowsRef.current.filter(row=>row.enabled);
  if(!selected.length){setError('Select at least one contract in Flight Settings.');setSettingsOpen(true);return;}
  if(selected.some(row=>!Number.isFinite(Number(row.stake))||Number(row.stake)<=0)){setError('Every selected contract needs a valid positive stake.');setSettingsOpen(true);return;}
  if(selected.some(row=>(row.strategy==='OVER'&&(Number(row.barrier)<0||Number(row.barrier)>8))||(row.strategy==='UNDER'&&(Number(row.barrier)<1||Number(row.barrier)>9)))){setError('Over barrier must be 0–8 and Under barrier must be 1–9.');setSettingsOpen(true);return;}
  // Keep original row indexes for independent Martingale progression.
  const chosen=rowsRef.current.map((row,index)=>row.enabled?{...row,_rowIndex:index}:null).filter(Boolean) as (Row&{_rowIndex:number})[];
  const currentLosses=martingaleRef.current;
  const stakes=chosen.map(row=>Number((Number(row.stake)*(row.martingale?Math.pow(1.5,currentLosses[row._rowIndex]||0):1)).toFixed(2)));
  const total=stakes.reduce((a,b)=>a+b,0);
  if(balance===null||total>balance){setError('Combined batch stake ('+total.toFixed(2)+' '+(account.currency||'USD')+') exceeds available balance. Reduce stakes or disable Martingale.');setSettingsOpen(true);return;}
  if(!(Number(stopLoss)>0)||!(Number(takeProfit)>0)){setError('Set positive session stop-loss and take-profit amounts.');setSettingsOpen(true);return;}
  const batch:Batch={rows:chosen.map((row,i)=>({...row,stake:String(stakes[i]),_rowIndex:row._rowIndex} as any)),proposals:new Map(),proposalErrors:[],proposalReqs:new Map(),buyReqs:new Map(),buyReplies:new Set(),contractRows:new Map(),settled:new Set(),results:[],hadAmbiguousBuy:false,startedAt:Date.now()};
  batchRef.current=batch;busyRef.current=true;phaseRef.current='proposals';setError('');setResults([]);setStatus('Engines started · taxiing to runway · requesting all contract quotes…');setFlightStage('taxi');radio('taxi');beep(430,.14);
  let sent=0;
  try{chosen.forEach((row,i)=>{const req=++reqIdRef.current;batch.proposalReqs.set(req,i);const c=contractFor(row);const payload:Record<string,unknown>={proposal:1,amount:stakes[i],basis:'stake',contract_type:c.contract_type,currency:account.currency||'USD',duration:c.duration,duration_unit:'t',underlying_symbol:row.market,req_id:req};if('barrier'in c)payload.barrier=c.barrier;send(payload);sent++;});}
  catch(cause){if(sent===0)failSafe(cause instanceof Error?cause.message:'Could not request proposals.',false);else failSafe('Connection interrupted while requesting batch quotes. No purchases were sent.',false);return;}
  timeoutRef.current=window.setTimeout(()=>{if(phaseRef.current==='proposals')failSafe('Not all contract quotes arrived in time. No purchases were sent.',false);},15000);
 };
 const resetAfterCrash=()=>{if(busyRef.current||manualReview)return;setLossStreak(0);lossRef.current=0;localStorage.setItem('seven7_airplane_crashed_'+accountMode,'false');setStage('parked');setError('');setStatus('Flight deck restarted manually · press Start Flight when ready.');};
 const resetRisk=()=>{if(busyRef.current||manualReview)return;setSessionNet(0);netRef.current=0;setLossStreak(0);lossRef.current=0;setRiskStopped(false);riskRef.current=false;setFlightCount(0);setMartingaleLosses(Array(8).fill(0));martingaleRef.current=Array(8).fill(0);setResults([]);setStage('parked');setError('');setStatus('Session risk limits reset manually.');};
 const enabledCount=rows.filter(r=>r.enabled).length;
 const currency=account?.currency||'USD';
 return <main className={'s7-airplane s7-airplane--'+stage+' s7-airplane--turbo-'+turbo}>
  <header className="s7-airplane__header"><a href="/" className="s7-airplane__brand"><b>7</b><span>SEVEN 7<small>AIRPLANE BOT</small></span></a><div className="s7-airplane__header-actions"><span className={connected&&ready?'connected':''}>{connected?(ready?'DERIV CONNECTED':'SYNCING'):'NOT CONNECTED'}</span><button onClick={()=>setSettingsOpen(true)}>⚙ FLIGHT SETTINGS</button></div></header>
  <section className="s7-airplane__scene">
       <div className="s7-airplane__sun"/>
    <div className="s7-airplane__cloud cloud-a"/><div className="s7-airplane__cloud cloud-b"/><div className="s7-airplane__cloud cloud-c"/>
    <div className="s7-airplane__garden-hills"/>
    <div className="s7-airplane__tree tree-a"><i/><b/><em/></div><div className="s7-airplane__tree tree-b"><i/><b/><em/></div><div className="s7-airplane__tree tree-c"><i/><b/><em/></div>
    <div className="s7-airplane__flowerbed flowerbed-a"/><div className="s7-airplane__flowerbed flowerbed-b"/>
    <div className="s7-airplane__terminal">SEVEN 7 INTERNATIONAL <i/><i/><i/><small>DEPARTURES · FLIGHT DECK</small></div>
    <div className="s7-airplane__tower"><b>7</b><i/></div>
    <div className="s7-airplane__taxiway"><span/><i/><i/><i/><i/></div>
    <div className="s7-airplane__radio-label">SIMULATED AIRPORT TOWER RADIO</div>
    <svg className="s7-airplane__plane" viewBox="0 0 920 330" role="img" aria-label="SEVEN 7 blue and white twin-engine passenger jet with cockpit, passenger windows, swept wings, tail fin, engines and landing gear">
      <defs>
        <linearGradient id="s7-fuselage" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ffffff"/><stop offset=".58" stopColor="#f4fbff"/><stop offset="1" stopColor="#b8d9e9"/></linearGradient>
        <linearGradient id="s7-wing" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#eaf6ff"/><stop offset="1" stopColor="#78a9c7"/></linearGradient>
        <linearGradient id="s7-engine" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#eaf7ff"/><stop offset="1" stopColor="#477f9e"/></linearGradient>
      </defs>
      <path d="M128 171 L40 72 Q31 59 46 54 L67 58 L202 157 L270 146 L720 147 Q826 150 875 178 Q829 206 720 208 L270 210 L202 197 L67 286 L45 291 Q29 284 40 267 L128 181Z" fill="url(#s7-wing)" stroke="#477b99" strokeWidth="4"/>
      <path d="M130 169 L82 55 Q76 36 93 33 L117 42 L232 153 L280 145 L278 212 L232 205 L117 286 Q99 297 84 287 L130 181Z" fill="#d7ebf7" stroke="#477b99" strokeWidth="4"/>
      <path d="M105 166 L70 76 L95 81 L171 155 L220 155 L220 202 L171 202 L95 255 L70 260 L105 185Z" fill="#167eaf" stroke="#0e5f8c" strokeWidth="3"/>
      <path d="M145 168 L113 44 Q110 26 130 25 L154 34 L249 151 L294 145 L294 214 L249 207 L154 296 Q135 307 118 294 L145 184Z" fill="#e8f6ff" stroke="#477b99" strokeWidth="3"/>
      <path d="M90 176 Q142 131 276 129 L748 132 Q837 137 882 177 Q836 216 748 220 L276 223 Q142 219 90 183Z" fill="url(#s7-fuselage)" stroke="#426f8a" strokeWidth="4"/>
      <path d="M103 183 Q250 211 430 204 L754 202 Q832 198 878 178 Q836 218 748 220 L276 223 Q142 219 103 183Z" fill="#147cab"/>
      <path d="M170 151 Q202 134 260 132 L748 135 Q829 139 869 174 L260 174 L170 168Z" fill="#ffffff" opacity=".8"/>
      <path d="M745 140 Q810 140 852 169 L806 171 L744 168Z" fill="#b7d9e9"/>
      <g fill="#164968" stroke="#9ed7ec" strokeWidth="2"><path d="M735 147 L755 148 L765 164 L738 164Z"/><path d="M769 149 L788 151 L801 166 L774 165Z"/></g>
      <g fill="#1d6389" stroke="#dff5ff" strokeWidth="2">
        <rect x="300" y="150" width="18" height="9" rx="3"/><rect x="333" y="150" width="18" height="9" rx="3"/><rect x="366" y="150" width="18" height="9" rx="3"/><rect x="399" y="150" width="18" height="9" rx="3"/><rect x="432" y="150" width="18" height="9" rx="3"/><rect x="465" y="150" width="18" height="9" rx="3"/><rect x="498" y="150" width="18" height="9" rx="3"/><rect x="531" y="150" width="18" height="9" rx="3"/><rect x="564" y="150" width="18" height="9" rx="3"/><rect x="597" y="150" width="18" height="9" rx="3"/><rect x="630" y="150" width="18" height="9" rx="3"/><rect x="663" y="150" width="18" height="9" rx="3"/><rect x="696" y="150" width="18" height="9" rx="3"/>
      </g>
      <path d="M186 151 L150 47 Q146 28 165 30 L188 40 L277 149Z" fill="#167eaf" stroke="#0e5f8c" strokeWidth="3"/>
      <path d="M182 205 L149 292 Q143 311 163 307 L187 297 L279 207Z" fill="#167eaf" stroke="#0e5f8c" strokeWidth="3"/>
      <path d="M400 205 L505 278 Q522 289 539 280 L554 270 L480 194Z" fill="url(#s7-wing)" stroke="#477b99" strokeWidth="3"/>
      <path d="M421 154 L533 76 Q548 68 566 76 L588 89 L507 171Z" fill="url(#s7-wing)" stroke="#477b99" strokeWidth="3"/>
      <g><path d="M410 201 Q421 180 453 182 L503 185 Q526 190 529 210 L516 234 L425 232Z" fill="url(#s7-engine)" stroke="#386d89" strokeWidth="4"/><ellipse cx="423" cy="207" rx="16" ry="25" fill="#153d55"/><ellipse cx="423" cy="207" rx="8" ry="17" fill="#79b4d0"/><path d="M584 198 Q595 179 626 181 L675 184 Q698 189 700 209 L687 233 L599 231Z" fill="url(#s7-engine)" stroke="#386d89" strokeWidth="4"/><ellipse cx="597" cy="206" rx="16" ry="25" fill="#153d55"/><ellipse cx="597" cy="206" rx="8" ry="17" fill="#79b4d0"/></g>
      <path d="M718 176 Q774 174 814 177" fill="none" stroke="#0b5e8d" strokeWidth="5"/>
      <text x="535" y="194" fontSize="23" fontWeight="900" letterSpacing="3" fill="#155d83">SEVEN 7</text><text x="539" y="211" fontSize="8" fontWeight="800" letterSpacing="2" fill="#3b87aa">AIRWAYS</text>
      <g fill="#24465a" stroke="#d9f0fb" strokeWidth="3"><path d="M267 211 L267 254 L281 254 L286 211Z"/><path d="M302 212 L302 258 L316 258 L322 212Z"/><path d="M727 208 L727 248 L741 248 L746 208Z"/><circle cx="274" cy="263" r="15"/><circle cx="310" cy="266" r="15"/><circle cx="735" cy="256" r="13"/></g>
      <path d="M249 241 L325 241" stroke="#557d92" strokeWidth="6" strokeLinecap="round"/><path d="M709 232 L759 232" stroke="#557d92" strokeWidth="6" strokeLinecap="round"/>
      <path d="M872 178 L895 177" stroke="#fff" strokeWidth="5" strokeLinecap="round"/><circle cx="873" cy="179" r="5" fill="#f15b55"/><circle cx="151" cy="178" r="5" fill="#f4d45d"/>
    </svg>
   {stage==='crashed'&&<div className="s7-airplane__crash">🔥 <b>FLIGHT CRASHED</b><small>Consecutive losing batch limit reached · restart manually</small><button onClick={resetAfterCrash}>RESTART FLIGHT DECK</button></div>}
   <div className="s7-airplane__caption"><b>{stage==='taxi'?'RUNWAY PREPARATION':stage==='airborne'?'IN FLIGHT':stage==='crashed'?'FLIGHT TERMINATED':'READY FOR DEPARTURE'}</b><span>{status}</span></div>
  </section>
  <section className="s7-airplane__stats"><div><small>SESSION P/L</small><b className={sessionNet>0?'positive':sessionNet<0?'negative':''}>{money(sessionNet,currency)}</b></div><div><small>LOSING FLIGHTS</small><b>{lossStreak} / {crashAfter}</b></div><div><small>COMPLETED FLIGHTS</small><b>{flightCount}</b></div><div><small>SELECTED CONTRACTS</small><b>{enabledCount}</b></div></section>
  <section className="s7-airplane__actions"><button className="launch" onClick={startFlight} disabled={busyRef.current||!connected||!ready||stage==='crashed'||riskStopped||manualReview}>✈ START FLIGHT</button><button onClick={()=>{if(!busyRef.current){setStatus('Flight deck parked by user.');setFlightStage('parked');}}} disabled={busyRef.current}>STOP</button><button onClick={()=>setSettingsOpen(true)}>SETTINGS</button>{riskStopped&&!manualReview&&<button onClick={resetRisk}>RESET SESSION LIMITS</button>}</section>
  {error&&<p className="s7-airplane__error" role="alert">{error}</p>}
  {manualReview&&<p className="s7-airplane__warning">Manual review required. Check Deriv open contracts and contract history before any new flight. Automatic retries are disabled. <button onClick={()=>{setManualReview(false);manualRef.current=false;setReady(connected);setStatus('Manual review acknowledged by user. Reset session limits if required.');}}>I CHECKED DERIV HISTORY — UNLOCK</button></p>}
  <section className="s7-airplane__telemetry"><small>FLIGHT TELEMETRY</small><h2>Confirmed contract results</h2>{results.length?<div className="s7-airplane__result-list">{results.map(item=><article className={item.pnl>0?'win':item.pnl<0?'loss':''} key={item.contractId}><span>{item.strategy.replace('_',' ')} · {item.market} · #{item.contractId.slice(-6)}</span><strong>{money(item.pnl,currency)}</strong></article>)}</div>:<p>Confirmed Deriv contract settlements will appear here after a flight.</p>}<p className="section-note">Each Start Flight creates one batch only. The next batch is never automatic.</p></section>
  {settingsOpen&&<div className="s7-airplane__overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setSettingsOpen(false);}}><section className="s7-airplane__panel" role="dialog" aria-modal="true"><header><div><small>SEVEN 7 FLIGHT DECK</small><h2>Flight settings</h2></div><button onClick={()=>setSettingsOpen(false)}>×</button></header><div className="s7-airplane__panel-body">
   <div className="connection"><b>DERIV ACCOUNT</b><label>Account mode<select value={accountMode} disabled={busyRef.current||manualReview} onChange={e=>changeMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account (recommended for testing)</option><option value="real">Real account</option></select></label><span>{account?account.account_id+' · '+(balance===null?'Balance syncing':balance.toFixed(2)+' '+currency):status}</span><button onClick={authorize} disabled={connecting}>{connecting?'CONNECTING…':connected?'REAUTHORIZE DERIV':'CONNECT DERIV'}</button><small>{connected&&ready?'Connected · ready for a manually started batch':'Connect and synchronize account before starting.'}</small></div>
   <p className="section-note">Choose up to eight contracts. All selected quotes are checked before any purchase is sent. One flight equals one batch; no automatic repeat.</p>
   {rows.map((r,i)=><article className={'contract '+(r.enabled?'enabled':'')} key={i}><label className="toggle"><input type="checkbox" checked={r.enabled} disabled={busyRef.current} onChange={e=>updateRow(i,{enabled:e.target.checked})}/><b>CONTRACT {i+1}</b><span>{r.enabled?'SELECTED':'OFF'}</span></label><div className="fields">
    <label>Prediction<select value={r.strategy} disabled={busyRef.current} onChange={e=>updateRow(i,{strategy:e.target.value as Strategy})}>{choices.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
    <label>Market<select value={r.market} disabled={busyRef.current} onChange={e=>updateRow(i,{market:e.target.value})}>{DEFAULT_MARKET_REGISTRY.map(m=><option key={m.symbol} value={m.symbol}>{m.label} ({m.symbol})</option>)}</select></label>
    {(r.strategy==='OVER'||r.strategy==='UNDER')&&<label>Barrier<select value={r.barrier} disabled={busyRef.current} onChange={e=>updateRow(i,{barrier:e.target.value})}>{Array.from({length:10},(_,d)=><option key={d}>{d}</option>)}</select></label>}
    {timed(r.strategy)&&<label>Duration ticks<select value={r.ticks} disabled={busyRef.current} onChange={e=>updateRow(i,{ticks:Number(e.target.value)})}>{[2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label>}
    <label>Stake amount<input type="number" min="0.01" step="0.01" value={r.stake} disabled={busyRef.current} onChange={e=>updateRow(i,{stake:e.target.value})}/></label>
   </div><label className="martingale"><input type="checkbox" checked={r.martingale} disabled={busyRef.current} onChange={e=>updateRow(i,{martingale:e.target.checked})}/> Martingale · 1.5× <span>{r.martingale?'ON':'OFF'} · losses {martingaleLosses[i]||0}</span></label></article>)}
   <div className="risk"><label>Session stop loss<input type="number" min="0.01" value={stopLoss} disabled={busyRef.current} onChange={e=>setStopLoss(e.target.value)}/></label><label>Session take profit<input type="number" min="0.01" value={takeProfit} disabled={busyRef.current} onChange={e=>setTakeProfit(e.target.value)}/></label><label>Crash after<select value={crashAfter} disabled={busyRef.current} onChange={e=>setCrashAfter(e.target.value)}><option value="3">3 consecutive losing flights</option><option value="4">4 consecutive losing flights</option></select></label><label className="mute"><input type="checkbox" checked={muted} onChange={e=>setMuted(e.target.checked)}/> Mute airport communications</label></div>
   <p className="disclaimer">Rise/Fall and Only Up/Only Down use Deriv CALL/PUT contracts for the selected tick duration. Wheel/plane movement is visual only; WIN/LOSS comes only from Deriv settlement. Real trading risks loss. No exact simultaneous fills or profit is guaranteed.</p>
   {error&&<p className="s7-airplane__error">{error}</p>}
  </div><footer><button onClick={()=>setSettingsOpen(false)}>SAVE SETTINGS</button></footer></section></div>}
 </main>;
}
