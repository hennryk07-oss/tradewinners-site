import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import { summarizeAiBotDigits, type DigitSample } from '@/ai-bot/green-digit-engine';
import { runAiBotBackgroundEngines } from '@/ai-bot/background-engines';
import { analyzeAiBotSniperTarget, createAiBotOver2ExecutionPlan, lockAiBotSniperSignal } from '@/ai-bot/execution-engines';
import { evaluateAiBotContractRisk } from '@/ai-bot/contract-risk';
import { AI_BOT_RECOVERY_WINDOW, selectAiBotRecoverySide, coordinateAiBotLossRecovery, calculateAiBotRecoveryStake, evaluateAiBotRecoveryStop, recordAiBotRecoveryPerformance, createAiBotRecoveryPerformance } from '@/ai-bot/recovery-engine';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { BackgroundTaskSupervisor } from '@/trading/background-task-supervisor';
import { recordSettledDerivTrade } from '@/trading/client-trade-journal';
import TargetProfitCelebration from './target-profit-celebration';
import './airplane-bot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '351cxvdGd2hNjSeFppaO4';
type Strategy = 'OVER'|'EVEN'|'ODD';
type Row = { enabled:boolean; strategy:Strategy; market:string; barrier:string; ticks:number; stake:string; martingale:boolean; stopLoss:string; targetProfit:string; excludedDigits:number[] };
type RunStage = 'parked'|'taxi'|'airborne'|'crashed';
type ContractResult = { row:number; strategy:Strategy; market:string; pnl:number; status:string; contractId:string; digit?:number };
type LiveDigitRecord = { id:string; market:string; digit:number; epoch:number; signal:'green'|'red'|'excluded'; status:'watching'|'auto-purchasing'|'won'|'lost'|'settled'; pnl?:number };
type ContinuousSession = { rows:(Row & {_rowIndex:number})[]; cursor:number; rowNet:Map<number,number>; stopped:Set<number>; stopRequested:boolean; startedAt:number; completedRuns:number; runLimit:number };
type Batch = {
 rows:Row[]; signalEpoch:number|null; proposals:Map<number,any>; proposalErrors:string[]; proposalReqs:Map<number,number>;
 buyReqs:Map<number,number>; buyReplies:Set<number>; contractRows:Map<string,number>;
 settled:Set<string>; results:ContractResult[]; hadAmbiguousBuy:boolean; startedAt:number; signalId:string|null; signalDigit:number|null;
};
const initialRows=():Row[]=>Array.from({length:8},(_,i)=>({enabled:i===0,strategy:'OVER',market:'R_100',barrier:'5',ticks:2,stake:'1.00',martingale:false,stopLoss:'5',targetProfit:'5',excludedDigits:[]}));
const contractFor=(row:Row):{contract_type:string;barrier?:string;duration:number}=>{const duration=Math.max(1,Math.min(10,Math.floor(Number(row.ticks)||1)));return row.strategy==='EVEN'?({contract_type:'DIGITEVEN',duration}):row.strategy==='ODD'?({contract_type:'DIGITODD',duration}):({contract_type:'DIGITOVER',barrier:'2',duration});};
const readJson=(key:string,fallback:any)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
const money=(n:number,currency:string)=>((n>0?'+':'')+n.toFixed(2)+' '+currency);
const loadRows=():Row[]=>{const saved=readJson('seven7_airplane_rows',initialRows()) as Partial<Row>[];return initialRows().map((row,index)=>{const old=saved[index]||{};return {...row,...old,stopLoss:String(old.stopLoss??'5'),targetProfit:String(old.targetProfit??'5'),excludedDigits:Array.isArray(old.excludedDigits)?old.excludedDigits.filter((digit):digit is number=>Number.isInteger(digit)&&digit>=0&&digit<=9):[]};});};

export default function AirplaneBot() {
 const [rows,setRows]=useState<Row[]>(loadRows);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [accountMode,setAccountMode]=useState<'demo'|'real'>(()=>readJson('seven7_airplane_mode','demo'));
 const [stage,setStage]=useState<RunStage>(()=>readJson('seven7_airplane_crashed_'+accountMode,false)?'crashed':'parked');
 const [status,setStatus]=useState('Connect Deriv, configure contracts, then start a run manually.');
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
 const [sessionNet,setSessionNet]=useState(0);
 const [targetProfitReached,setTargetProfitReached]=useState(false);
 const [targetProfitDialogOpen,setTargetProfitDialogOpen]=useState(false);
 const [lossStreak,setLossStreak]=useState(0);
 const [runCount,setRunCount]=useState(0);
 const [runLimit,setRunLimit]=useState<number>(()=>readJson('seven7_airplane_run_limit',10));
 const [chartTicks,setChartTicks]=useState<{quote:number;epoch:number}[]>([]);
 const [results,setResults]=useState<ContractResult[]>([]);
 const [historyOpen,setHistoryOpen]=useState(false);
 const [liveDigits,setLiveDigits]=useState<LiveDigitRecord[]>([]);
 const [digitStats,setDigitStats]=useState<Record<string,ReturnType<typeof summarizeAiBotDigits>>>({});
 const pythonTickSamplesRef=useRef<Map<string,{quote:number;digit:number;epoch:number}[]>>(new Map());
 const pythonObserverRef=useRef(new BackgroundTaskSupervisor(1));
 const [martingaleLosses,setMartingaleLosses]=useState<number[]>(Array(8).fill(0));
 const [turbo,setTurbo]=useState(0);
 const [manualReview,setManualReview]=useState(false);
 const [riskStopped,setRiskStopped]=useState(()=>readJson('seven7_airplane_risk_stopped_'+accountMode,false));
 const socketRef=useRef<WebSocket|null>(null);
 const integrityRef=useRef(new TradeIntegrityGuard());
 const balanceRef=useRef<number|null>(balance);
 const riskSettingsRef=useRef({stopLoss,takeProfit,crashAfter});
 const accountRef=useRef<DerivAccount|null>(null);
 const rowsRef=useRef(rows);
 const busyRef=useRef(false);
 const phaseRef=useRef<'idle'|'waiting-tick'|'proposals'|'buys'|'settling'>('idle');
 const batchRef=useRef<Batch|null>(null);
 const activeSignalRef=useRef<{id:string;digit:number;epoch:number}|null>(null);
 const sessionRef=useRef<ContinuousSession|null>(null);
 const digitSamplesRef=useRef<Map<string,DigitSample[]>>(new Map());
 const sniperLocksRef=useRef<Set<string>>(new Set());
 const recoveryRef=useRef<{market:string;samples:DigitSample[];lossContractId:string;baseStake:number;priorLoss:number;attempt:number}|null>(null);
 const recoveryPerformanceRef=useRef(createAiBotRecoveryPerformance());
 const activeRecoveryPriorLossRef=useRef(0);
 const lastTickEpochRef=useRef<Map<string,number>>(new Map());
 const tickSubscriptionsRef=useRef<Map<string,string>>(new Map());
 const tickRequestMarketsRef=useRef<Map<number,string>>(new Map());
 const reqIdRef=useRef(74000);
 const timeoutRef=useRef<number|null>(null);
 const restoringRef=useRef(false);
 const soundRef=useRef<AudioContext|null>(null);
 const winAudioRef=useRef<HTMLAudioElement|null>(null);
 const soundTimerRef=useRef<number|null>(null);
 const mutedRef=useRef(muted);
 const netRef=useRef(sessionNet);
 const lossRef=useRef(lossStreak);
 const martingaleRef=useRef(martingaleLosses);
 const recoveryUsedInStreakRef=useRef(false);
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
 useEffect(()=>{localStorage.setItem('seven7_airplane_flights_'+accountMode,JSON.stringify(runCount));},[runCount,accountMode]);
 useEffect(()=>{localStorage.setItem('seven7_airplane_run_limit',JSON.stringify(runLimit));},[runLimit]);
 useEffect(()=>{localStorage.setItem('seven7_airplane_crashed_'+accountMode,JSON.stringify(stage==='crashed'));},[stage,accountMode]);
 useEffect(()=>{balanceRef.current=balance;},[balance]);
 useEffect(()=>{riskSettingsRef.current={stopLoss,takeProfit,crashAfter};},[stopLoss,takeProfit,crashAfter]);
 const clearTimeoutRef=()=>{if(timeoutRef.current!==null)window.clearTimeout(timeoutRef.current);timeoutRef.current=null;};
 const clearTickSubscriptions=useCallback(()=>{const ws=socketRef.current;if(ws?.readyState===WebSocket.OPEN&&(tickSubscriptionsRef.current.size||tickRequestMarketsRef.current.size)){try{ws.send(JSON.stringify({forget_all:'ticks',req_id:++reqIdRef.current}));}catch{/* connection is closing */}}tickSubscriptionsRef.current.clear();tickRequestMarketsRef.current.clear();},[]);
 const stopSound=useCallback(()=>{if(soundTimerRef.current!==null)window.clearInterval(soundTimerRef.current);soundTimerRef.current=null;},[]);
 const beep=useCallback((frequency:number,duration:number)=>{if(mutedRef.current)return;try{const Ctx=window.AudioContext||(window as any).webkitAudioContext;if(!Ctx)return;const ctx=soundRef.current||new Ctx();soundRef.current=ctx;if(ctx.state==='suspended')void ctx.resume();const osc=ctx.createOscillator();const gain=ctx.createGain();osc.type='sine';osc.frequency.setValueAtTime(frequency,ctx.currentTime);gain.gain.setValueAtTime(.0001,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.035,ctx.currentTime+.04);gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+duration);osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+duration+.01);}catch{/* audio is decorative */}},[]);
 const setRunStage=(next:RunStage)=>{setStage(next);};
 const primeWinAudio=()=>{try{if(!winAudioRef.current){winAudioRef.current=new Audio('/sounds/win.mp3');winAudioRef.current.preload='auto';winAudioRef.current.volume=1;}const audio=winAudioRef.current;audio.muted=true;void audio.play().then(()=>{audio.pause();audio.currentTime=0;audio.muted=false;}).catch(()=>{audio.muted=false;});}catch{/* optional browser audio */}};
 const failSafe=useCallback((message:string,uncertain:boolean)=>{clearTimeoutRef();clearTickSubscriptions();stopSound();recoveryRef.current=null;recoveryUsedInStreakRef.current=false;busyRef.current=false;phaseRef.current='idle';sessionRef.current=null;batchRef.current=null;setError(message);setStatus(uncertain?'Trade status needs manual review':'Run stopped before any purchase was confirmed');if(uncertain){setManualReview(true);setRiskStopped(true);setReady(false);}setRunStage('parked');},[clearTickSubscriptions,stopSound]);
 const send=useCallback((payload:Record<string,unknown>)=>{const ws=socketRef.current;if(!ws||ws.readyState!==WebSocket.OPEN)throw new Error('Deriv connection is not open. Reconnect before starting a run.');ws.send(JSON.stringify(payload));},[]);
 const launchNextTrade=useCallback((rowIndex:number,recovery?:{strategy:'EVEN'|'ODD';epoch:number;digit:number;stake:number})=>{
  const session=sessionRef.current;if(!session||session.stopRequested||!busyRef.current||phaseRef.current!=='waiting-tick')return;
  const row=session.rows[rowIndex];if(!row||session.stopped.has(row._rowIndex))return;
  // AI BOT recovery is strategy-based, never stake-escalation based.
  const stakeDecision=recovery?calculateAiBotRecoveryStake({baseStake:recovery.stake,availableBalance:balanceRef.current??0}):null;
  if(recovery&&(!stakeDecision?.allowed||!stakeDecision.amount)){failSafe('Recovery stake controller blocked the trade: '+(stakeDecision?.reason||'invalid capped stake')+'. No purchase was sent.',false);return;}
  const stake=Number((recovery?stakeDecision!.amount:Number(row.stake)).toFixed(2));
  if(!Number.isFinite(stake)||stake<=0||balanceRef.current===null||stake>balanceRef.current){failSafe('The AI BOT stake exceeds the available balance. No purchase was sent.',false);return;}
  const signal=activeSignalRef.current;
  const legs=recovery?[{...row,stake:String(stake),strategy:recovery.strategy}]:createAiBotOver2ExecutionPlan({...row,stake:String(stake)});
  const batch:Batch={rows:legs,signalEpoch:signal?.epoch??null,proposals:new Map(),proposalErrors:[],proposalReqs:new Map(),buyReqs:new Map(),buyReplies:new Set(),contractRows:new Map(),settled:new Set(),results:[],hadAmbiguousBuy:false,startedAt:Date.now(),signalId:signal?.id||null,signalDigit:signal?.digit??null};
  batchRef.current=batch;phaseRef.current='proposals';setStatus(recovery?'Recovery selected '+recovery.strategy+' · requesting a fresh '+row.ticks+'-tick quote…':'Sniper locked entry digit '+signal?.digit+' · requesting one Over 2 · '+row.ticks+'-tick quote…');setRunStage('taxi');
  try{batch.rows.forEach((leg,index)=>{const req=++reqIdRef.current;batch.proposalReqs.set(req,index);const c=contractFor(leg);const payload:Record<string,unknown>={proposal:1,amount:stake,basis:'stake',contract_type:c.contract_type,currency:accountRef.current?.currency||'USD',duration:c.duration,duration_unit:'t',underlying_symbol:leg.market,req_id:req};if('barrier'in c)payload.barrier=c.barrier;send(payload);});}
  catch(cause){failSafe(cause instanceof Error?cause.message:'Could not request the AI BOT contract quote.',false);return;}
  timeoutRef.current=window.setTimeout(()=>{if(phaseRef.current==='proposals')failSafe('Deriv quote timed out. Session stopped; no purchase was sent.',false);},15000);
 },[send,failSafe]);

 const finishBatch=useCallback(()=>{
  const batch=batchRef.current,session=sessionRef.current;if(!batch||!session||batch.settled.size!==batch.contractRows.size)return;
  clearTimeoutRef();stopSound();if(batch.results.length!==1){failSafe('The AI BOT execution did not return its confirmed settlement. Review Deriv history.',true);return;}
  const batchPnl=batch.results.reduce((sum,result)=>sum+result.pnl,0);
  const wasRecovery=batch.rows[0]?.strategy==='EVEN'||batch.rows[0]?.strategy==='ODD';
  const originalRow=Number((batch.rows[0] as any)._rowIndex??session.rows[session.cursor]._rowIndex);
  const rowNet=(session.rowNet.get(originalRow)||0)+batchPnl;session.rowNet.set(originalRow,rowNet);
  const sourceRow=session.rows.find(r=>r._rowIndex===originalRow)!;
  const rowRisk=evaluateAiBotContractRisk({net:rowNet,stopLoss:Number(sourceRow.stopLoss),targetProfit:Number(sourceRow.targetProfit),stopped:session.stopped.has(originalRow)});
  if(rowRisk.stopped)session.stopped.add(originalRow);
  const nextNet=netRef.current+batchPnl;netRef.current=nextNet;setSessionNet(nextNet);
  const nextLoss=batchPnl<0?lossRef.current+1:batchPnl>0?0:lossRef.current;lossRef.current=nextLoss;setLossStreak(nextLoss);
  if(batchPnl>0)recoveryUsedInStreakRef.current=false;
  if(wasRecovery){const recoveryStop=evaluateAiBotRecoveryStop({attemptsUsed:1,lossAmount:Math.max(0,-batchPnl),baseStake:Number(batch.rows[0].stake)});if(!recoveryStop.allowed)recoveryUsedInStreakRef.current=true;const recoveryOutcome=recordAiBotRecoveryPerformance(recoveryPerformanceRef.current,{priorLoss:activeRecoveryPriorLossRef.current,recoveryPnl:batchPnl});recoveryPerformanceRef.current=recoveryOutcome.performance;activeRecoveryPriorLossRef.current=0;try{localStorage.setItem('seven7_ai_bot_recovery_performance_'+accountMode,JSON.stringify(recoveryOutcome.performance));}catch{/* performance tracking is best-effort */}}
  setResults(old=>[...batch.results,...old].slice(0,100));if(!wasRecovery){session.completedRuns+=1;setRunCount(session.completedRuns);}const runLimitHit=session.completedRuns>=session.runLimit;
  if(batch.signalId){setLiveDigits(old=>old.map(item=>item.id===batch.signalId?{...item,status:batchPnl>0?'won':batchPnl<0?'lost':'settled',pnl:batchPnl}:item));activeSignalRef.current=null;}
  // Keep legacy persisted counters at zero; Martingale is not used by AI BOT.
  const updated=Array(8).fill(0);martingaleRef.current=updated;setMartingaleLosses(updated);
  if(batch.results.some(result=>result.pnl>0)&&!mutedRef.current){try{const audio=winAudioRef.current||new Audio('/sounds/win.mp3');winAudioRef.current=audio;audio.currentTime=0;audio.muted=false;void audio.play().catch(()=>{});}catch{/* optional sound */}}
  const sl=Number(riskSettingsRef.current.stopLoss),tp=Number(riskSettingsRef.current.takeProfit),crash=nextLoss>=Number(riskSettingsRef.current.crashAfter);
  // Only the overall session take-profit may open the "TARGET PROFIT REACHED" celebration.
  // A per-row batch target is a separate risk boundary and must not masquerade as the session target.
  const targetProfitHit=Number.isFinite(tp)&&tp>0&&nextNet>=tp;
  const rowTargetProfitHit=rowRisk.reason==='target-profit';
  const stopLossHit=Number.isFinite(sl)&&sl>0&&nextNet<=-sl;
  if(stopLossHit||targetProfitHit||rowTargetProfitHit){riskRef.current=true;setRiskStopped(true);session.stopRequested=true;}
  if(targetProfitHit){setTargetProfitReached(true);setTargetProfitDialogOpen(true);}
  if(crash&&!targetProfitHit){setRunStage('crashed');session.stopRequested=true;}
  batchRef.current=null;
  if(batchPnl<0&&!wasRecovery&&!recoveryUsedInStreakRef.current&&!session.stopRequested&&!rowRisk.stopped&&!stopLossHit&&!targetProfitHit&&!crash){
   const recoveryCoordinator=coordinateAiBotLossRecovery({confirmedLoss:true,alreadyAttempted:recoveryUsedInStreakRef.current,baseStake:Number(sourceRow.stake),lossAmount:Math.abs(batchPnl)});
   if(!recoveryCoordinator.activate){setStatus('Recovery stop controller: '+recoveryCoordinator.reason+'. Waiting for the next normal Over 2 entry.');return;}
   recoveryRef.current={market:sourceRow.market,samples:[],lossContractId:batch.results[0].contractId,baseStake:recoveryCoordinator.baseStake,priorLoss:Math.abs(batchPnl),attempt:recoveryCoordinator.attempt};
   phaseRef.current='waiting-tick';setRunStage('airborne');
   setStatus('Loss confirmed by Deriv · recovery engine collecting '+AI_BOT_RECOVERY_WINDOW+' fresh ticks for an Even/Odd decision. Recovery is not guaranteed.');
   return;
  }
  if(runLimitHit)session.stopRequested=true;
  if(session.stopRequested){clearTickSubscriptions();busyRef.current=false;phaseRef.current='idle';sessionRef.current=null;setReady(true);setRunStage(crash&&!targetProfitHit?'crashed':'parked');setStatus(targetProfitHit?'🎉 Congratulations! Session target profit reached · final confirmed P/L: '+money(nextNet,accountRef.current?.currency||'USD')+'. No further trades will be opened.':stopLossHit?'Session stop loss reached · no further trades will be opened.':runLimitHit?'Configured run limit reached · no further contracts will be opened.':'Session stopped safely · no further contracts will be opened.');return;}
  let next=-1;for(let step=1;step<=session.rows.length;step++){const candidate=(session.cursor+step)%session.rows.length;if(!session.stopped.has(session.rows[candidate]._rowIndex)){next=candidate;break;}}
  if(next<0){clearTickSubscriptions();busyRef.current=false;phaseRef.current='idle';sessionRef.current=null;setReady(true);setRunStage('parked');setStatus('Market Batch 1 reached its individual limit · session complete.');return;}
  session.cursor=next;phaseRef.current='waiting-tick';setRunStage('airborne');setStatus((rowRisk.stopped?'Market batch '+(originalRow+1)+' reached its '+rowRisk.reason+' limit · ':'Over 2 settled · ')+'waiting for the next fresh 0 or 1 entry digit on '+session.rows[next].market+'.');
 },[clearTickSubscriptions,failSafe,stopSound]);

 const connectAccount=useCallback(async(selected:DerivAccount,token:string)=>{
  socketRef.current?.close();setAccount(null);setReady(false);setConnecting(true);setError('');setStatus('Connecting securely to Deriv…');
  const url=await DerivWSAccountsService.fetchOTPWebSocketURL(token,selected.account_id);
  const ws=new WebSocket(url);socketRef.current=ws;
  ws.onopen=()=>{if(socketRef.current!==ws)return;setConnected(true);setAccount(selected);setConnecting(false);setStatus('Synchronizing balance and open contracts…');ws.send(JSON.stringify({balance:1,subscribe:1,req_id:++reqIdRef.current}));ws.send(JSON.stringify({portfolio:1,req_id:++reqIdRef.current}));};
  ws.onmessage=event=>{
   if(socketRef.current!==ws)return;let msg:any;try{msg=JSON.parse(String(event.data));}catch{return;}
   if(msg.error){
    const req=Number(msg.req_id);const tickMarket=tickRequestMarketsRef.current.get(req);if(tickMarket){tickRequestMarketsRef.current.delete(req);failSafe('Deriv rejected the live tick subscription for '+tickMarket+'. Session stopped without retry.',false);return;}
    const batch=batchRef.current;
    if(phaseRef.current==='proposals'&&batch&&batch.proposalReqs.has(req)){batch.proposalErrors.push(msg.error.message||'A selected contract proposal was rejected.');batch.proposals.set(batch.proposalReqs.get(req)!,null);if(batch.proposals.size===batch.rows.length)failSafe(batch.proposalErrors.join(' · '),false);return;}
    if(phaseRef.current==='buys'&&batch&&batch.buyReqs.has(req)){batch.hadAmbiguousBuy=true;batch.buyReplies.add(batch.buyReqs.get(req)!);setManualReview(true);setRiskStopped(true);setError((msg.error.message||'Deriv returned an uncertain BUY response.')+' Check Deriv contract history. No retry will be sent.');if(batch.buyReplies.size===batch.rows.length&&batch.contractRows.size===0)failSafe('A BUY response was uncertain. Review Deriv contract history before another run.',true);return;}
    if(phaseRef.current==='settling'){failSafe((msg.error.message||'Contract update failed.')+' Check open contracts and contract history before restarting.',true);return;}
    setError(msg.error.message||'Deriv request failed.');return;
   }
   if(msg.msg_type==='tick'){
    const tick=msg.tick;if(!tick)return;const market=String(tick.symbol||'');const epoch=Number(tick.epoch);if(!market||!Number.isFinite(epoch))return;
    const tickQuote=Number(tick.quote),tickPip=Number(tick.pip_size);const tickDigit=Number.isInteger(tickPip)&&tickPip>=0&&tickPip<=10&&Number.isFinite(tickQuote)?Number(tickQuote.toFixed(tickPip).replace('.','').slice(-1)):undefined;
    if(Number.isFinite(tickQuote))setChartTicks(old=>[...old,{quote:tickQuote,epoch}].slice(-60));
    const integrityTick=integrityRef.current.observeTick({symbol:market,quote:tickQuote,epoch,...(tickDigit!==undefined?{digit:tickDigit}:{})});if(!integrityTick.accepted)return;
    if(lastTickEpochRef.current.get(market)===epoch)return;lastTickEpochRef.current.set(market,epoch);
    if(msg.subscription?.id)tickSubscriptionsRef.current.set(market,String(msg.subscription.id));
    for(const [requestId,requestedMarket] of tickRequestMarketsRef.current){if(requestedMarket===market)tickRequestMarketsRef.current.delete(requestId);}
    const pip=Number(tick.pip_size);if(!Number.isInteger(pip)||pip<0||pip>10)return;
    const processed=runAiBotBackgroundEngines({quote:Number(tick.quote),pipSize:pip,epoch,previousSamples:digitSamplesRef.current.get(market)||[]});if(!processed)return;
    const {digit,samples,summary}=processed;digitSamplesRef.current.set(market,samples);setDigitStats(old=>({...old,[market]:summary}));
    const pythonSamples=[...(pythonTickSamplesRef.current.get(market)||[]),{quote:tickQuote,digit,epoch}].slice(-30);pythonTickSamplesRef.current.set(market,pythonSamples);
    void pythonObserverRef.current.run('ai-bot-python-observe',1500,async signal=>{const response=await fetch('/api/ai-bot/python-observe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({symbol:market,ticks:pythonSamples}),signal});if(!response.ok)throw new Error('Optional Python observer unavailable.');return response.status;});
    const pendingRecovery=recoveryRef.current;
    if(pendingRecovery&&pendingRecovery.market===market&&phaseRef.current==='waiting-tick'){
     pendingRecovery.samples=[...pendingRecovery.samples,{digit,epoch}].slice(-AI_BOT_RECOVERY_WINDOW);
     if(pendingRecovery.samples.length<AI_BOT_RECOVERY_WINDOW){setStatus('Recovery analysis · '+pendingRecovery.samples.length+'/'+AI_BOT_RECOVERY_WINDOW+' fresh ticks received.');return;}
     const decision=selectAiBotRecoverySide(pendingRecovery.samples);const stopDecision=evaluateAiBotRecoveryStop({attemptsUsed:pendingRecovery.attempt-1,lossAmount:0,baseStake:pendingRecovery.baseStake});
     if(decision.side&&stopDecision.allowed){
      const cappedStake=calculateAiBotRecoveryStake({baseStake:pendingRecovery.baseStake,availableBalance:balanceRef.current??0});
      if(!cappedStake.allowed||!cappedStake.amount){recoveryRef.current=null;const message='Recovery skipped · '+(cappedStake.reason||'stake cap reached')+'.';const activeSession=sessionRef.current;if(activeSession&&activeSession.completedRuns>=activeSession.runLimit){activeSession.stopRequested=true;clearTickSubscriptions();busyRef.current=false;phaseRef.current='idle';sessionRef.current=null;setReady(true);setRunStage('parked');setStatus(message+' Configured run limit reached · no further contracts will be opened.');}else setStatus(message+' Waiting for the next normal Over 2 entry.');return;}
      recoveryUsedInStreakRef.current=true;activeRecoveryPriorLossRef.current=pendingRecovery.priorLoss;
      recoveryRef.current=null;
      const recoveryId='recovery:'+market+':'+epoch;activeSignalRef.current={id:recoveryId,digit,epoch};
      const recoveryRecord: LiveDigitRecord = {id:recoveryId,market,digit,epoch,signal:digit<=2?'red':'green',status:'auto-purchasing'};
       setLiveDigits(old=>[recoveryRecord,...old].slice(0,30));
      const activeSession=sessionRef.current;if(activeSession&&!activeSession.stopRequested){launchNextTrade(activeSession.cursor,{strategy:decision.side,epoch,digit,stake:cappedStake.amount});}
     }else{recoveryRef.current=null;const message='Recovery skipped · '+(decision.side?stopDecision.reason:'no clear Even/Odd majority in the last '+AI_BOT_RECOVERY_WINDOW+' fresh ticks')+'.';const activeSession=sessionRef.current;if(activeSession&&activeSession.completedRuns>=activeSession.runLimit){activeSession.stopRequested=true;clearTickSubscriptions();busyRef.current=false;phaseRef.current='idle';sessionRef.current=null;setReady(true);setRunStage('parked');setStatus(message+' Configured run limit reached · no further contracts will be opened.');}else setStatus(message+' Waiting for the next normal Over 2 entry digit 0 or 1.');}
     return;
    }
    const session=sessionRef.current;const row=session?.rows[session.cursor];const target=analyzeAiBotSniperTarget({market,digit,epoch});const eligible=!!(session&&phaseRef.current==='waiting-tick'&&!session.stopRequested&&!pendingRecovery&&row?.market===market&&target.eligible);
    const signalId=market+':'+epoch;const signal:LiveDigitRecord={id:signalId,market,digit,epoch,signal:digit<=2?'red':'green',status:eligible?'auto-purchasing':'watching'};
    setLiveDigits(old=>[signal,...old.filter(item=>item.id!==signalId)].slice(0,30));
    if(eligible&&session&&lockAiBotSniperSignal(signalId,sniperLocksRef.current)){activeSignalRef.current={id:signalId,digit,epoch};launchNextTrade(session.cursor);}
   }
   if(msg.msg_type==='balance'){const value=Number(msg.balance?.balance);if(Number.isFinite(value)){balanceRef.current=value;setBalance(value);}}
   if(msg.msg_type==='portfolio'){const open=(msg.portfolio?.contracts||[]).filter((c:any)=>c.is_expired===0||c.is_sold===0);setReady(open.length===0&&!busyRef.current&&!manualRef.current);if(open.length){setManualReview(true);setRiskStopped(true);setError('An existing open contract was found. Review it in Deriv before starting a run.');}}
   if(msg.msg_type==='proposal'&&phaseRef.current==='proposals'){
    const batch=batchRef.current;if(!batch)return;const req=Number(msg.req_id),rowIndex=batch.proposalReqs.get(req);if(rowIndex===undefined)return;
    const row=batch.rows[rowIndex];const expectedContract=contractFor(row);const echo=msg.echo_req||{};
    const receivedProposal={...msg.proposal,contract_type:echo.contract_type||expectedContract.contract_type,underlying_symbol:echo.underlying_symbol||row.market,barrier:echo.barrier??expectedContract.barrier,duration:echo.duration??expectedContract.duration,duration_unit:echo.duration_unit||'t'};
    const integrityCheck=msg.proposal?.id&&msg.proposal?.spot_time!==undefined?integrityRef.current.validateProposal(receivedProposal,{symbol:row.market,contractType:expectedContract.contract_type,...(expectedContract.barrier!==undefined?{barrier:expectedContract.barrier}:{}),duration:expectedContract.duration,durationUnit:'t'}):{valid:false,reason:msg.proposal?.id?'Deriv proposal is missing its market timestamp.':'Deriv returned no proposal ID.'};
    if(!integrityCheck.valid){batch.proposalErrors.push('Trade Integrity rejected contract '+(rowIndex+1)+': '+integrityCheck.reason);batch.proposals.set(rowIndex,null);}else batch.proposals.set(rowIndex,receivedProposal);
    if(batch.proposals.size===batch.rows.length){
     clearTimeoutRef();
     if(sessionRef.current?.stopRequested){clearTickSubscriptions();batchRef.current=null;sessionRef.current=null;busyRef.current=false;phaseRef.current='idle';setReady(true);setRunStage('parked');setStatus('STOP confirmed before purchase · no contract was bought.');return;}
     if(batch.proposalErrors.length||batch.rows.some((_,i)=>!batch.proposals.get(i)?.id)){failSafe(batch.proposalErrors.join(' · ')||'At least one quote was invalid. No purchases were sent.',false);return;}
     const total=batch.rows.reduce((sum,row,i)=>sum+Number(batch.proposals.get(i).ask_price||0),0);
     if(balanceRef.current===null||total>balanceRef.current){failSafe('The combined batch stake exceeds the available balance. No purchases were sent.',false);return;}
     const claims=batch.rows.map((row,index)=>{const c=contractFor(row);const proposal=batch.proposals.get(index);return {accountId:accountRef.current?.account_id||'',accountType:accountMode,botId:'ai-bot',symbol:row.market,contractType:c.contract_type,...('barrier'in c?{barrier:c.barrier}:{}),duration:c.duration,signalEpoch:batch.signalEpoch??undefined,proposalId:String(proposal.id)};});
     if(claims.some(claim=>!claim.accountId)||!integrityRef.current.claimPurchases(claims)){failSafe('Trade Integrity blocked a duplicate or invalid AI BOT purchase claim. No BUY was sent.',false);return;}
     phaseRef.current='buys';setStatus('AI executing the selected contract batch…');setRunStage('airborne');
     batch.rows.forEach((_,index)=>{const proposal=batch.proposals.get(index);const reqId=++reqIdRef.current;batch.buyReqs.set(reqId,index);try{send({buy:proposal.id,price:Number(proposal.ask_price),req_id:reqId});}catch(error){batch.hadAmbiguousBuy=true;batch.buyReplies.add(index);setManualReview(true);setRiskStopped(true);setError(error instanceof Error?error.message:'Connection failed during batch purchase.');}});
     timeoutRef.current=window.setTimeout(()=>{if(phaseRef.current==='buys'){failSafe('One or more BUY acknowledgements timed out. Check Deriv contract history before another run.',true);}},18000);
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
     timeoutRef.current=window.setTimeout(()=>{if(phaseRef.current==='settling')failSafe('Contract settlement timed out. Check open contracts and history before another run.',true);},90000);
    }
   }
   if(msg.msg_type==='proposal_open_contract'&&phaseRef.current==='settling'){
    const batch=batchRef.current,contract=msg.proposal_open_contract;if(!batch||!contract||!contract.is_sold)return;
    const id=String(contract.contract_id||'');if(!id||batch.settled.has(id))return;
    const index=batch.contractRows.get(id);if(index===undefined)return;
    const pnl=Number(contract.profit||0);
    const auth=getAuthInfo();const linked=accountRef.current;const purchaseTime=Number(contract.purchase_time);const settledAt=new Date().toISOString();
    if(auth?.access_token&&linked){void recordSettledDerivTrade({accessToken:auth.access_token,accountId:linked.account_id,accountType:linked.account_type,strategyId:'ai-bot',contractId:id,contractType:String(contract.contract_type||batch.rows[index].strategy),symbol:String(contract.underlying||batch.rows[index].market),stake:Number(contract.buy_price||batch.rows[index].stake),payout:Number(contract.payout||0),profit:pnl,status:contract.status==='won'?'won':contract.status==='lost'?'lost':'sold',openedAt:Number.isFinite(purchaseTime)&&purchaseTime>0?new Date(purchaseTime*1000).toISOString():settledAt,settledAt});}
    batch.settled.add(id);batch.results.push({row:Number((batch.rows[index] as any)._rowIndex??index),strategy:batch.rows[index].strategy,market:batch.rows[index].market,pnl,status:String(contract.status|| (pnl>0?'won':pnl<0?'lost':'settled')),contractId:id,digit:batch.signalDigit??undefined});
    if(msg.subscription?.id)try{send({forget:msg.subscription.id});}catch{/* socket may be closing */}
    setStatus('Settled '+batch.settled.size+' of '+batch.contractRows.size+' contracts in this execution batch…');
    if(batch.settled.size===batch.contractRows.size){if(batch.hadAmbiguousBuy){setManualReview(true);setRiskStopped(true);setError('A batch purchase acknowledgement was uncertain. Confirm all contracts in Deriv history before another run.');}finishBatch();}
   }
  };
  ws.onerror=()=>{if(socketRef.current!==ws)return;setConnected(false);setReady(false);setConnecting(false);if(busyRef.current)failSafe('Connection interrupted during run. Review Deriv open contracts and history; automatic retries are disabled.',true);else setError('Deriv connection error. Reconnect from Run Settings.');};
  ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);setReady(false);setConnecting(false);if(busyRef.current)failSafe('Deriv connection closed during run. Review open contracts and history before restarting.',true);else setStatus('Deriv connection closed');};
 },[finishBatch,send,launchNextTrade]);
 const restoreConnection=useCallback(async()=>{
  if(restoringRef.current||accountRef.current)return;restoringRef.current=true;setConnecting(true);
  try{let auth=getAuthInfo();if(!auth?.access_token){setConnecting(false);setStatus('Authorize Deriv in Run Settings to connect');return;}if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){if(!auth.refresh_token)throw new Error('Deriv authorization expired. Reconnect.');auth=await refreshAccessToken(auth.refresh_token,APP_ID);}const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);const selected=accounts.find(item=>item.account_type===accountMode);if(!selected)throw new Error('No '+accountMode+' Deriv account is available.');await connectAccount(selected,auth.access_token);}catch(cause){setConnecting(false);setError(cause instanceof Error?cause.message:'Could not restore Deriv connection.');}finally{restoringRef.current=false;}
 },[accountMode,connectAccount]);
 useEffect(()=>{void restoreConnection();const listener=()=>{accountRef.current=null;void restoreConnection();};window.addEventListener('seven7-deriv-authorized',listener);return()=>{window.removeEventListener('seven7-deriv-authorized',listener);clearTimeoutRef();stopSound();socketRef.current?.close();socketRef.current=null;try{void soundRef.current?.close();}catch{/* ignore */}};},[restoreConnection,stopSound]);
 const authorize=async()=>{setConnecting(true);setError('');try{sessionStorage.setItem('seven7_strategy_return_to','/airplane-bot');await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});}catch(cause){setConnecting(false);setError(cause instanceof Error?cause.message:'Could not start Deriv authorization.');}};
 const updateRow=(index:number,patch:Partial<Row>)=>setRows(old=>old.map((row,i)=>i===index?{...row,...patch}:row));
 const changeMode=(mode:'demo'|'real')=>{if(busyRef.current||manualRef.current)return;const r=readJson('seven7_airplane_risk_stopped_'+mode,false),c=readJson('seven7_airplane_crashed_'+mode,false);setAccountMode(mode);localStorage.setItem('seven7_airplane_mode',JSON.stringify(mode));netRef.current=0;lossRef.current=0;martingaleRef.current=Array(8).fill(0);riskRef.current=r;setTargetProfitReached(false);setTargetProfitDialogOpen(false);setSessionNet(0);setLossStreak(0);setRunCount(0);setMartingaleLosses(Array(8).fill(0));setResults([]);setLiveDigits([]);setChartTicks([]);activeSignalRef.current=null;recoveryRef.current=null;recoveryUsedInStreakRef.current=false;setRiskStopped(r);setStage(c?'crashed':'parked');setReady(false);setAccount(null);setBalance(null);socketRef.current?.close();socketRef.current=null;setConnected(false);setStatus('Reconnect Deriv to the selected account type. Previous run totals cleared.');};
 const startRun=()=>{
  if(busyRef.current||stage==='crashed'||riskStopped||manualReview)return;
  if(lossStreak>=Number(crashAfter)){setStage('crashed');setError('Consecutive losing contract limit reached. Restart the AI dashboard manually.');return;}
  if(!connected||!ready||!account||!socketRef.current||socketRef.current.readyState!==WebSocket.OPEN){setError('Connect and synchronize Deriv before starting.');setSettingsOpen(true);return;}
  const chosen=rowsRef.current.slice(0,1).map((row,index)=>row.enabled?{...row,_rowIndex:index}:null).filter(Boolean) as (Row&{_rowIndex:number})[];
  if(!chosen.length){setError('Select at least one contract in Run Settings.');setSettingsOpen(true);return;}
  if(chosen.some(row=>!Number.isFinite(Number(row.stake))||Number(row.stake)<=0||!(Number(row.stopLoss)>0)||!(Number(row.targetProfit)>0))){setError('Every selected market batch needs a positive stake, stop-loss and target profit.');setSettingsOpen(true);return;}
  if(!(Number(stopLoss)>0)||!(Number(takeProfit)>0)){setError('Set positive overall session stop-loss and take-profit amounts.');setSettingsOpen(true);return;}
  setTargetProfitReached(false);setTargetProfitDialogOpen(false);setSessionNet(0);netRef.current=0;setLossStreak(0);lossRef.current=0;setRunCount(0);setMartingaleLosses(Array(8).fill(0));martingaleRef.current=Array(8).fill(0);setResults([]);setLiveDigits([]);activeSignalRef.current=null;recoveryRef.current=null;recoveryUsedInStreakRef.current=false;activeRecoveryPriorLossRef.current=0;setError('');
  primeWinAudio();sessionRef.current={rows:chosen,cursor:0,rowNet:new Map(),stopped:new Set(),stopRequested:false,startedAt:Date.now(),completedRuns:0,runLimit:Math.max(1,Math.min(1000,Math.floor(Number(runLimit)||10)))};
  clearTickSubscriptions();digitSamplesRef.current.clear();lastTickEpochRef.current.clear();setDigitStats({});setChartTicks([]);batchRef.current=null;busyRef.current=true;phaseRef.current='waiting-tick';setError('');setResults([]);pythonTickSamplesRef.current.clear();setStatus('Over 2 session started · waiting for the next fresh live digit 0 or 1.');setRunStage('airborne');beep(430,.14);
  try{for(const market of [...new Set(chosen.map(row=>row.market))]){const req=++reqIdRef.current;tickRequestMarketsRef.current.set(req,market);send({ticks:market,subscribe:1,req_id:req});}}
  catch(cause){failSafe(cause instanceof Error?cause.message:'Could not subscribe to live ticks.',false);return;}
  /* No digit-history warm-up: a fresh eligible 0 or 1 tick can trigger immediately. */
 };
 const resetAfterCrash=()=>{if(busyRef.current||manualReview)return;setTargetProfitReached(false);setTargetProfitDialogOpen(false);setSessionNet(0);netRef.current=0;setLossStreak(0);lossRef.current=0;setRunCount(0);setMartingaleLosses(Array(8).fill(0));martingaleRef.current=Array(8).fill(0);setResults([]);setLiveDigits([]);setChartTicks([]);activeSignalRef.current=null;recoveryRef.current=null;recoveryUsedInStreakRef.current=false;setRiskStopped(false);riskRef.current=false;localStorage.setItem('seven7_airplane_crashed_'+accountMode,'false');setStage('parked');setError('');setStatus('AI dashboard restarted · previous run profit and records cleared.');};
 const resetRisk=()=>{if(busyRef.current||manualReview)return;setTargetProfitReached(false);setTargetProfitDialogOpen(false);setSessionNet(0);netRef.current=0;setLossStreak(0);lossRef.current=0;setRiskStopped(false);riskRef.current=false;setRunCount(0);setMartingaleLosses(Array(8).fill(0));martingaleRef.current=Array(8).fill(0);setResults([]);setLiveDigits([]);setChartTicks([]);activeSignalRef.current=null;recoveryRef.current=null;recoveryUsedInStreakRef.current=false;setStage('parked');setError('');setStatus('Session risk limits reset manually.');};
 const currency=account?.currency||'USD';
 const runProgress=Math.min(100,Math.max(0,(runCount/Math.max(1,runLimit))*100));
 const chartQuotes=chartTicks.map(point=>point.quote);
 const chartMin=chartQuotes.length?Math.min(...chartQuotes):0;
 const chartRange=chartQuotes.length?Math.max(...chartQuotes)-chartMin:0;
 const chartPolyline=chartTicks.map((point,index)=>`${(index/Math.max(1,chartTicks.length-1))*600},${140-(chartRange?((point.quote-chartMin)/chartRange)*120:60)}`).join(' ');
 const upTicks=chartTicks.slice(1).filter((point,index)=>point.quote>chartTicks[index].quote).length;
 const downTicks=chartTicks.slice(1).filter((point,index)=>point.quote<chartTicks[index].quote).length;
 const movementTotal=Math.max(1,upTicks+downTicks);
 return <main className={'s7-airplane s7-airplane--'+stage+' s7-airplane--turbo-'+turbo}>
  <header className="s7-airplane__header"><a href="/" className="s7-airplane__brand"><b>7</b><span>SEVEN 7<small>AI BOT</small></span></a><div className="s7-airplane__header-actions"><span className={connected&&ready?'connected':''}>{connected?(ready?'DERIV CONNECTED':'SYNCING'):'NOT CONNECTED'}</span><button onClick={()=>setSettingsOpen(true)}>⚙ AI SETTINGS</button></div></header>
  <section className="s7-ai-command-center">
   <div className="s7-ai-command-center__top"><div><small>SEVEN 7 · AUTONOMOUS EXECUTION CORE</small><h1>AI BOT <span>NEURAL COMMAND</span></h1><p>{DEFAULT_MARKET_REGISTRY.find(m=>m.symbol===rows[0]?.market)?.label||rows[0]?.market} · {rows[0]?.market} · {rows[0]?.stake} {currency} base stake</p></div><div className="s7-ai-command-center__core"><i></i><b>7</b><small>CORE ONLINE</small></div></div>
   <div className="s7-ai-progress"><div><b>EXECUTION PROGRESS</b><strong>{runCount} <small>/ {runLimit} RUNS</small></strong></div><div className="s7-ai-progress__track"><span style={{width:runProgress+'%'}}/></div><small>{Math.round(runProgress)}% complete · progress advances only after Deriv confirms settlement</small></div>
   <div className="s7-ai-market-visual"><div className="s7-ai-market-visual__chart"><header><b>LIVE DERIV MARKET CHART</b><small>{chartTicks.length} live ticks · {rows[0]?.market}</small></header><svg viewBox="0 0 600 160" role="img" aria-label="Live Deriv quote movement"><path d="M0 40 H600 M0 80 H600 M0 120 H600"/><polyline points={chartPolyline}/></svg><div className="s7-ai-market-visual__price">{chartQuotes.length?chartQuotes[chartQuotes.length-1].toFixed(2):'Waiting for live Deriv ticks'}</div></div><div className="s7-ai-market-visual__flow"><b>MARKET MOMENTUM</b><div><small>RISING</small><span className="blue"><i style={{width:(upTicks/movementTotal*100)+'%'}}/></span><strong>{upTicks}</strong></div><div><small>FALLING</small><span className="red"><i style={{width:(downTicks/movementTotal*100)+'%'}}/></span><strong>{downTicks}</strong></div><p>Bars reflect observed tick direction, not a forecast.</p></div></div>
  </section>
  <section className="s7-airplane__actions"><button className="launch" onClick={startRun} disabled={busyRef.current||!connected||!ready||stage==='crashed'||riskStopped||manualReview}>▶ START AI</button><button onClick={()=>{const session=sessionRef.current;if(session){session.stopRequested=true;if(phaseRef.current==='waiting-tick'){busyRef.current=false;phaseRef.current='idle';sessionRef.current=null;clearTimeoutRef();clearTickSubscriptions();recoveryRef.current=null;setReady(true);setRunStage('parked');setStatus('STOP confirmed · no further contracts will be opened.');}else setStatus('STOP requested · current proposal/purchase/contract will resolve safely, then execution will halt.');}else{recoveryRef.current=null;setStatus('AI dashboard parked by user.');setRunStage('parked');}}}>STOP</button><button onClick={()=>setHistoryOpen(true)}>TRADE HISTORY ({results.length})</button><button onClick={()=>setSettingsOpen(true)}>SETTINGS</button>{riskStopped&&!manualReview&&<button onClick={resetRisk}>RESET SESSION LIMITS</button>}</section>
  <section className="s7-ai-session-status" aria-live="polite"><span className={busyRef.current?"live":""}>{busyRef.current?"● LIVE SESSION":"● SESSION STATUS"}</span><p>{status}</p>{error&&<small role="alert">{error}</small>}</section>
  <section className="s7-ai-outcomes"><header><div><b>LIVE EXECUTION ACTIVITY</b><small>Incoming market events and broker-confirmed outcomes</small></div><span className={'s7-ai-activity-status '+(busyRef.current?'is-live':'')}>{busyRef.current?'● RUNNING':'● '+(connected&&ready?'READY':'OFFLINE')}</span></header><div className="s7-ai-outcomes__grid">{liveDigits.slice(0,8).map(item=><article key={item.id} className={'digit '+item.signal+' '+item.status}><span>{item.market}</span><strong>{item.digit}</strong><small>{item.status==='auto-purchasing'?'PURCHASING…':item.status==='won'?'WIN 🏆':item.status==='lost'?'LOSS':item.status==='settled'?'SETTLED':item.digit===0||item.digit===1?'ENTRY CONFIRMATION':item.signal==='excluded'?'EXCLUDED':'OBSERVED'}</small>{item.pnl!==undefined&&<b className={item.pnl>=0?'positive':'negative'}>{money(item.pnl,currency)}</b>}</article>)}</div>{liveDigits.length===0&&<p>Waiting for fresh market events. Entry confirmations and confirmed outcomes will appear here.</p>}</section>
  <section className="s7-ai-activity"><header><div><b>RECENT TRADE ACTIVITY</b><small>Only confirmed Deriv settlements are listed as wins or losses</small></div><button onClick={()=>setHistoryOpen(true)}>VIEW ALL ({results.length})</button></header>{results.length===0?<p>No settled trades in this session yet. Start AI after connecting Deriv to see activity here.</p>:<div className="s7-ai-activity__list">{results.slice(0,6).map((item,index)=><article key={item.contractId||index} className={item.pnl>0?'win':item.pnl<0?'loss':'flat'}><div><b>{item.pnl>0?'WIN 🏆':item.pnl<0?'LOSS':'SETTLED'}</b><small>{item.market} · {item.strategy} · {item.digit===undefined?'Entry digit —':'Entry digit '+item.digit}</small><small>Contract #{item.contractId}</small></div><strong>{money(item.pnl,currency)}</strong></article>)}</div>}</section>
  <TargetProfitCelebration open={targetProfitDialogOpen} botName="AI BOT" onClose={()=>setTargetProfitDialogOpen(false)} />
  {historyOpen&&<div className="s7-ai-history-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setHistoryOpen(false);}}><section className="s7-ai-history" role="dialog" aria-modal="true" aria-label="Trade history"><header><div><b>TRADE HISTORY</b><small>{results.length} confirmed settlements in this session</small></div><button onClick={()=>setHistoryOpen(false)}>×</button></header>{results.length===0?<p>No completed trades in this session yet.</p>:<div className="s7-airplane__result-list">{results.map((item,index)=><article key={item.contractId||index} className={item.pnl>0?'win':'loss'}><span><b>{item.market}</b> · {item.strategy} · {item.digit===undefined?'Digit —':'Digit '+item.digit}<small>Contract #{item.contractId}</small></span><strong>{item.pnl>0?'WIN 🏆':item.pnl<0?'LOSS':'SETTLED'} · {money(item.pnl,currency)}</strong></article>)}</div>}</section></div>}
  {error&&<p className="s7-airplane__error" role="alert">{error}</p>}
  {manualReview&&<p className="s7-airplane__warning">Manual review required. Check Deriv open contracts and contract history before any new run. Automatic retries are disabled. <button onClick={()=>{setManualReview(false);manualRef.current=false;setReady(connected);setStatus('Manual review acknowledged by user. Reset session limits if required.');}}>I CHECKED DERIV HISTORY — UNLOCK</button></p>}
  {settingsOpen&&<div className="s7-airplane__overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setSettingsOpen(false);}}><section className="s7-airplane__panel" role="dialog" aria-modal="true"><header><div><small>SEVEN 7 FLIGHT DECK</small><h2>AI settings</h2></div><button onClick={()=>setSettingsOpen(false)}>×</button></header><div className="s7-airplane__panel-body">
   <div className="connection"><b>DERIV ACCOUNT</b><label>Account mode<select value={accountMode} disabled={busyRef.current||manualReview} onChange={e=>changeMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account (recommended for testing)</option><option value="real">Real account</option></select></label><span>{account?account.account_id+' · '+(balance===null?'Balance syncing':balance.toFixed(2)+' '+currency):status}</span><button onClick={authorize} disabled={connecting}>{connecting?'CONNECTING…':connected?'REAUTHORIZE DERIV':'CONNECT DERIV'}</button><small>{connected&&ready?'Connected · ready for a manually started batch':'Connect and synchronize account before starting.'}</small></div>
   <p className="section-note">Configure Market Batch 1. A fresh live last digit of 0 or 1 triggers one Over 2 contract (DIGITOVER, barrier 2). Choose the contract duration below; digits 2–9 do not trigger.</p>
   {rows.slice(0,1).map((r,i)=><article className={'contract '+(r.enabled?'enabled':'')} key={i}><label className="toggle"><input type="checkbox" checked={r.enabled} disabled={busyRef.current} onChange={e=>updateRow(i,{enabled:e.target.checked})}/><b>MARKET BATCH {i+1}</b><span>{r.enabled?'SELECTED':'OFF'}</span></label><div className="fields">
    <label>Market<select value={r.market} disabled={busyRef.current} onChange={e=>updateRow(i,{market:e.target.value})}>{DEFAULT_MARKET_REGISTRY.map(m=><option key={m.symbol} value={m.symbol}>{m.label} ({m.symbol})</option>)}</select></label>
    <label>Stake amount<input type="number" min="0.01" step="0.01" value={r.stake} disabled={busyRef.current} onChange={e=>updateRow(i,{stake:e.target.value})}/></label><label>Duration (ticks)<select value={r.ticks} disabled={busyRef.current} onChange={e=>updateRow(i,{ticks:Number(e.target.value)})}><option value={1}>1 tick</option><option value={2}>2 ticks</option><option value={3}>3 ticks</option><option value={4}>4 ticks</option><option value={5}>5 ticks</option><option value={10}>10 ticks</option></select></label><label>Batch stop loss<input type="number" min="0.01" value={r.stopLoss} disabled={busyRef.current} onChange={e=>updateRow(i,{stopLoss:e.target.value})}/></label><label>Batch target profit<input type="number" min="0.01" value={r.targetProfit} disabled={busyRef.current} onChange={e=>updateRow(i,{targetProfit:e.target.value})}/></label>
   </div><div className="martingale"><b>RECOVERY MODE</b><span>Even/Odd · 10 fresh ticks · 7/10 minimum · base stake only · Martingale disabled</span></div></article>)}
   <section className="digit-frequency"><b>LIVE DIGIT RECOGNITION · 0–2 RED / 3–9 GREEN</b><small>Only fresh digit 0 or 1 triggers the primary Over 2 contract. After a confirmed loss, the recovery picker reviews exactly 10 new ticks and considers one Even or Odd contract only when at least 7 of 10 observations share that parity. Recovery uses the base stake, never a loss-chasing multiplier.</small>{[...new Set(rows.filter(r=>r.enabled).map(r=>r.market))].map(market=>{const summary=digitStats[market];return <div key={market}><small>{market} · {summary?.sampleCount||0}/10 ticks</small><div className="digit-frequency__bars">{Array.from({length:10},(_,digit)=><label key={digit} className={digit<=2?'red':'green'}><span>{digit}</span><small>{summary?.counts.find(x=>x.digit===digit)?.count||0}</small></label>)}</div></div>;})}</section>
   <div className="risk"><label>Number of runs<input type="number" min="1" max="1000" value={runLimit} disabled={busyRef.current} onChange={e=>setRunLimit(Math.max(1,Math.min(1000,Math.floor(Number(e.target.value)||1))))}/></label><label>Session stop loss<input type="number" min="0.01" value={stopLoss} disabled={busyRef.current} onChange={e=>setStopLoss(e.target.value)}/></label><label>Session take profit<input type="number" min="0.01" value={takeProfit} disabled={busyRef.current} onChange={e=>setTakeProfit(e.target.value)}/></label><label>Crash after<select value={crashAfter} disabled={busyRef.current} onChange={e=>setCrashAfter(e.target.value)}><option value="3">3 consecutive losing runs</option><option value="4">4 consecutive losing runs</option></select></label><label className="mute"><input type="checkbox" checked={muted} onChange={e=>setMuted(e.target.checked)}/> Mute sound effects</label></div>
   <p className="disclaimer">A fresh digit 0 or 1 requests one DIGITOVER proposal (barrier 2) using the selected tick duration. After the first confirmed loss in a losing streak, one recovery evaluation may select DIGITEVEN or DIGITODD using the selected contract duration, based on 10 subsequent fresh ticks when at least 7 show the same parity. Recovery uses the base stake, never Martingale. If no side reaches 7/10, recovery is skipped; a later primary loss may trigger another bounded 10-tick evaluation. Once a recovery contract is placed, a recovery loss blocks further recovery until a win resets the losing streak. Every proposal and purchase is validated through the existing trade-integrity and risk checks. Recent digit frequencies are descriptive, not predictive; execution and profit are not guaranteed.</p>
   {error&&<p className="s7-airplane__error">{error}</p>}
  </div><footer><button onClick={()=>setSettingsOpen(false)}>SAVE SETTINGS</button></footer></section></div>}
 </main>;
}
