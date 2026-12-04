import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { analyzeSniperTargets, normalizeSniperTicks, recognizeLastDigit, SNIPER_MARKETS, LiveForwardTestTracker, buildDigitMatchProposalRequest, supportsOneTickDigitMatch, SniperScanBudget, SniperLossGuard } from '@/sniper-digit-match/engine';
import type { DigitProposal, SniperAnalysis, SniperDigit, SniperTick, TargetMode, LiveForwardDigitStats } from '@/sniper-digit-match/engine';
import './sniper-digit-match.scss';

const APP_ID=process.env.NEXT_PUBLIC_DERIV_APP_ID||'34ZkCrLF2vSsE35nuxJoy';
type OpenTrade={contractId:string;orderId:string;digit:number;stake:number;payout:number;openedAt:number};
type SettledTrade={contractId:string;digit:number;stake:number;payout:number;profit:number;status:string;settledAt:number};
type ProposalCycle={digits:SniperDigit[];pending:Set<number>;proposals:Partial<Record<SniperDigit,DigitProposal>>;epoch:number};

const emptyAnalysis=():SniperAnalysis=>({sampleCount:0,latestDigit:null,latestDigits:[],rankings:[],selectedTargets:[],mode:'single',repetitions:{latestRun:0,longestRun:0,repeatedPairs:0,repeatedTriples:0,topPairs:[],topTriples:[]}});
const field:React.CSSProperties={width:'100%',padding:'11px 12px',marginTop:6,borderRadius:10,border:'1px solid #ffffff30',background:'#101c2e',color:'#f7fbff',fontSize:14};
const button:React.CSSProperties={padding:'12px 20px',border:0,borderRadius:10,fontWeight:800,cursor:'pointer',color:'#fff',background:'#0284c7'};

export default function SniperDigitMatchDashboard(){
 const [accountMode,setAccountMode]=useState<'demo'|'real'>('demo');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [symbol,setSymbol]=useState('1HZ10V');
 const [stake,setStake]=useState('0.35');
 const [takeProfit,setTakeProfit]=useState('5');
 const [stopLoss,setStopLoss]=useState('5');
 const [targetMode,setTargetMode]=useState<TargetMode>('two');
 const [manualTargets,setManualTargets]=useState<SniperDigit[]>([]);
 const [maxConcurrent,setMaxConcurrent]=useState('1');
 const [observationWindow,setObservationWindow]=useState('700');
 const [maxTradesPerSession,setMaxTradesPerSession]=useState('20');
 const [autoTargetSelection,setAutoTargetSelection]=useState(true);
 const [autoExecution,setAutoExecution]=useState(true);
 const [connected,setConnected]=useState(false);
 const [contractAvailable,setContractAvailable]=useState(false);
 const [running,setRunning]=useState(false);
 const [emergencyStopped,setEmergencyStopped]=useState(false);
 const [balance,setBalance]=useState<number|null>(null);
 const [currency,setCurrency]=useState('USD');
 const [analysis,setAnalysis]=useState<SniperAnalysis>(emptyAnalysis);
 const [forwardStats,setForwardStats]=useState<LiveForwardDigitStats[]>(()=>new LiveForwardTestTracker().snapshot());
 const [trades,setTrades]=useState<OpenTrade[]>([]);
 const [history,setHistory]=useState<SettledTrade[]>([]);
 const [net,setNet]=useState(0);
 const [status,setStatus]=useState('Connect a Deriv account to begin.');
 const [error,setError]=useState('');
 const [executionUncertain,setExecutionUncertain]=useState(false);
 const [pythonEngineStatus,setPythonEngineStatus]=useState<'WAITING'|'CHECKING'|'READY'|'BLOCKED'>('WAITING');
 const [proposalEngineStatus,setProposalEngineStatus]=useState<'WAITING'|'CHECKING'|'READY'|'BLOCKED'>('WAITING');
 const [scanAttempts,setScanAttempts]=useState(0);
 const [tickDigits,setTickDigits]=useState<number[]>([]);
 const [latestQuote,setLatestQuote]=useState('');
 const socketRef=useRef<WebSocket|null>(null);
 const accountRef=useRef<DerivAccount|null>(null);
 const tokenRef=useRef('');
 const reqIdRef=useRef(0);
 const reqTypeRef=useRef(new Map<number,{type:string;digit?:SniperDigit;market?:string}>());
 const ticksRef=useRef<SniperTick[]>([]);
 const tickSequenceRef=useRef(0);
 const forwardTrackerRef=useRef(new LiveForwardTestTracker());
 const lastPythonObservationEpochRef=useRef(0);
 const pythonAnalysisRef=useRef<{ranked_candidates:number[];digit_statistics:Array<{digit:number;ranking_score:number}>;selection_epoch:number;sample_count:number;data_fresh:boolean}|null>(null);
 const pythonAnalysisPromiseRef=useRef<Promise<{ranked_candidates:number[];digit_statistics:Array<{digit:number;ranking_score:number}>;selection_epoch:number;sample_count:number;data_fresh:boolean}>|null>(null);
 const scanBudgetRef=useRef(new SniperScanBudget(3));
 const lossGuardRef=useRef(new SniperLossGuard(1));
 const runningRef=useRef(false);
 const settingsRef=useRef({symbol,stake,takeProfit,stopLoss,targetMode,manualTargets,maxConcurrent,observationWindow,maxTradesPerSession,autoTargetSelection,autoExecution});
 const contractsRef=useRef(new Map<string,OpenTrade>());
 const pendingBuysRef=useRef(new Map<number,{digit:SniperDigit;proposal:DigitProposal;epoch:number}>());
 const executionUncertainRef=useRef(false);
 const cycleRef=useRef<ProposalCycle|null>(null);
 const proposalTimerRef=useRef<number|null>(null);
 const buyTimerRef=useRef<number|null>(null);
 const lastAnalysisEpochRef=useRef(0);
 const lastPurchaseEpochRef=useRef(new Map<number,number>());
 const subscriptionRef=useRef('');
 const activeMarketRef=useRef('');
 const availableBalanceRef=useRef<number|null>(null);
 const tradesPlacedRef=useRef(0);
 const contractAvailableRef=useRef(false);
 const currencyRef=useRef('USD');
 const netRef=useRef(0);
 settingsRef.current={symbol,stake,takeProfit,stopLoss,targetMode,manualTargets,maxConcurrent,observationWindow,maxTradesPerSession,autoTargetSelection,autoExecution};

 const logEvent=(eventType:string,details:Record<string,unknown>={})=>{
  const selected=accountRef.current,token=tokenRef.current;if(!selected||!token)return;
  void fetch('/api/trading/events',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({account_id:selected.account_id,event_id:'sniper_'+crypto.randomUUID(),event_type:eventType,details:{strategy_id:'sniper-digit-match',...details}})}).catch(()=>{});
 };
 const recordUnqualifiedCycle=(reason:string)=>{
  const exhausted=scanBudgetRef.current.recordNoSignal();
  const consecutive=scanBudgetRef.current.consecutiveNoSignalCycles;
  setScanAttempts(consecutive);
  logEvent('analysis_cycle_unqualified',{reason,consecutive,maximum:3});
  return exhausted;
 };
 const persistTrade=(trade:{contractId:string;stake:number;payout:number;profit:number|null;status:'open'|'won'|'lost'|'sold'|'unknown';openedAt:number;settledAt?:number})=>{
  const selected=accountRef.current,token=tokenRef.current;if(!selected||!token)return;
  void fetch('/api/trading/trades',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({account_id:selected.account_id,contract_id:trade.contractId,contract_type:'DIGITMATCH',symbol:settingsRef.current.symbol,stake:trade.stake,payout:trade.payout,profit:trade.profit,status:trade.status,opened_at:new Date(trade.openedAt*1000).toISOString(),settled_at:trade.settledAt?new Date(trade.settledAt*1000).toISOString():null,strategy_id:'sniper-digit-match'})}).catch(()=>{});
 };
 const send=useCallback((payload:Record<string,unknown>,meta?:{type:string;digit?:SniperDigit;market?:string})=>{
  const ws=socketRef.current;
  if(!ws||ws.readyState!==WebSocket.OPEN)return null;
  const req_id=++reqIdRef.current;
  if(meta)reqTypeRef.current.set(req_id,meta);
  try{ws.send(JSON.stringify({...payload,req_id}));return req_id;}catch{reqTypeRef.current.delete(req_id);return null;}
 },[]);

 const stop=(reason:string,sessionAction:'stop'|'emergency-stop'='stop')=>{
  const wasRunning=runningRef.current;
  if(wasRunning)logEvent('session_stopped',{reason,session_net:netRef.current});
  const selected=accountRef.current,token=tokenRef.current;
  if((wasRunning||sessionAction==='emergency-stop')&&selected&&token){
   void fetch('/api/sniper-digit-match/python-session/'+selected.account_type+'/'+sessionAction,{method:'POST',
    headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify({account_id:selected.account_id})})
    .catch(()=>logEvent('engine_status',{engine:'python-session-coordinator',status:'stop_unconfirmed'}));
  }
  if(sessionAction==='emergency-stop')setEmergencyStopped(true);
  runningRef.current=false;setRunning(false);setStatus(reason);
  cycleRef.current=null;
  if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}
  for(const id of [...reqTypeRef.current.keys()]){const type=reqTypeRef.current.get(id)?.type;if(type==='proposal')reqTypeRef.current.delete(id);}
 };

 const markExecutionUncertain=(reason:string)=>{
  executionUncertainRef.current=true;setExecutionUncertain(true);
  const id=accountRef.current?.account_id;if(id){try{localStorage.setItem('seven7-sniper-uncertain:'+id,'1');}catch{/* Keep the in-memory lock if storage is unavailable. */}}
  setError(reason);stop(reason);
 };

 const requestMarket=(market:string)=>{
  const ws=socketRef.current;if(!ws||ws.readyState!==WebSocket.OPEN)return;
  if(runningRef.current)stop('Market changed · session paused. Verify the new market before pressing Start again.');
  cycleRef.current=null;if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}
  for(const [id,meta] of reqTypeRef.current)if(meta.type==='proposal')reqTypeRef.current.delete(id);
  lastAnalysisEpochRef.current=0;lastPurchaseEpochRef.current.clear();scanBudgetRef.current.reset();
  if(subscriptionRef.current)send({forget:subscriptionRef.current});
  send({forget_all:'ticks'});
  subscriptionRef.current='';activeMarketRef.current=market;
  ticksRef.current=[];tickSequenceRef.current=0;forwardTrackerRef.current.reset();setForwardStats(forwardTrackerRef.current.snapshot());setTickDigits([]);setLatestQuote('');setAnalysis(emptyAnalysis());setContractAvailable(false);contractAvailableRef.current=false;
  send({ticks_history:market,count:Number(settingsRef.current.observationWindow),end:'latest',style:'ticks'},{type:'history',market});
  send({ticks:market,subscribe:1});
  send({contracts_for:market},{type:'contracts',market});
  setStatus('Loading a bounded 700-tick history and checking DIGITMATCH availability…');
 };

 const connect=useCallback(async()=>{
  try{
   if(runningRef.current)stop('Reconnecting · automatic purchases paused until you press Start again.');
   setConnected(false);setContractAvailable(false);contractAvailableRef.current=false;availableBalanceRef.current=null;setBalance(null);
   setError('');setStatus('Preparing secure Deriv connection…');
   let auth=getAuthInfo();
   if(!auth?.access_token){sessionStorage.setItem('seven7_strategy_return_to','/sniper-digit-match');await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});return;}
   if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){
    if(!auth.refresh_token)throw new Error('Deriv session expired. Please authorize again.');
    auth=await refreshAccessToken(auth.refresh_token,APP_ID);
   }
   tokenRef.current=auth.access_token;
   const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
   const selected=accounts.find(a=>a.account_type===accountMode);
   if(!selected)throw new Error('No authorized '+accountMode.toUpperCase()+' account was found.');
   const previousAccount=accountRef.current;
   let unresolved=false;try{unresolved=localStorage.getItem('seven7-sniper-uncertain:'+selected.account_id)==='1';}catch{/* Storage may be unavailable; in-memory checks remain active. */}executionUncertainRef.current=unresolved;setExecutionUncertain(unresolved);
   if(previousAccount&&previousAccount.account_id!==selected.account_id&&(contractsRef.current.size>0||pendingBuysRef.current.size>0))throw new Error('Settle or reconcile open contracts before switching Deriv accounts.');
   if(previousAccount&&previousAccount.account_id!==selected.account_id){contractsRef.current.clear();pendingBuysRef.current.clear();setTrades([]);setHistory([]);netRef.current=0;setNet(0);tradesPlacedRef.current=0;lastPurchaseEpochRef.current.clear();forwardTrackerRef.current.reset();setForwardStats(forwardTrackerRef.current.snapshot());}
   accountRef.current=selected;setAccount(selected);currencyRef.current=selected.currency||'USD';setCurrency(currencyRef.current);
   const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,selected.account_id);
   socketRef.current?.close();
   const ws=new WebSocket(url);socketRef.current=ws;
   ws.onopen=()=>{if(socketRef.current!==ws)return;send({balance:1,subscribe:1});requestMarket(settingsRef.current.symbol);for(const trade of contractsRef.current.values())send({proposal_open_contract:1,contract_id:Number(trade.contractId),subscribe:1});setConnected(true);setStatus('Authenticated Deriv account socket · loading market evidence.');logEvent('connection_restored',{market:settingsRef.current.symbol,account_type:accountMode});};
   ws.onmessage=event=>{
    if(socketRef.current!==ws)return;
    let message:any;try{message=JSON.parse(String(event.data));}catch{return;}
    if(message.error){const req=Number(message.req_id),meta=reqTypeRef.current.get(req);reqTypeRef.current.delete(req);
     if(meta?.type==='proposal'&&cycleRef.current){const cycle=cycleRef.current;cycle.pending.delete(req);if(cycle.pending.size===0){cycleRef.current=null;if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}setProposalEngineStatus('BLOCKED');const exhausted=recordUnqualifiedCycle('proposal_rejected');if(exhausted)stop('Three bounded target checks were rejected by Deriv · session stopped. No purchase was sent.');else setStatus('Deriv rejected the target quotes · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');}else setStatus('A target quote was rejected · checking remaining quotes.');return;}
     if(meta?.type==='buy'){pendingBuysRef.current.delete(req);if(pendingBuysRef.current.size===0&&buyTimerRef.current!==null){window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;}logEvent('buy_failed',{digit:meta.digit,error:message.error.message||'Deriv rejected purchase'});stop('Deriv rejected a purchase. No retry will be attempted automatically.');setError(message.error.message||'Purchase rejected.');return;}
     if(meta?.type==='contracts'){setContractAvailable(false);setStatus('Deriv contract availability could not be verified.');return;}
     setError(message.error.message||'Deriv request failed.');return;
    }
    const req=Number(message.req_id),meta=reqTypeRef.current.get(req);
    if(message.msg_type==='balance'&&message.balance){
     const value=Number(message.balance.balance);if(Number.isFinite(value)){availableBalanceRef.current=value;setBalance(value);}
     if(message.balance.currency){currencyRef.current=String(message.balance.currency);setCurrency(currencyRef.current);}
    }
    if(message.msg_type==='contracts_for'&&meta?.type==='contracts'){
     reqTypeRef.current.delete(req);
     if(meta.market!==settingsRef.current.symbol)return;
     const contracts=message.contracts_for?.available||[];
     const available=supportsOneTickDigitMatch(contracts);
     contractAvailableRef.current=available;setContractAvailable(available);
     if(!available)setStatus('DIGITMATCH is unavailable for this market. No trade will be sent.');
    }
    if(message.msg_type==='history'&&message.history&&meta?.type==='history'){
     reqTypeRef.current.delete(req);
     if(meta.market!==settingsRef.current.symbol)return;
     const prices=message.history.prices||[],times=message.history.times||[],precision=Number(message.pip_size);
     if(!Number.isInteger(precision)||precision<0||precision>10)return;
     const samples:SniperTick[]=[];
     for(let i=0;i<Math.min(prices.length,times.length);i++){
      const quote=Number(prices[i]),epoch=Number(times[i]);if(!Number.isFinite(quote)||!Number.isFinite(epoch))continue;
      try{samples.push({quote,epoch,digit:recognizeLastDigit(quote,precision)});}catch{/* Ignore malformed historical ticks. */}
     }
     ticksRef.current=normalizeSniperTicks([...samples,...ticksRef.current],1200);
     setTickDigits(ticksRef.current.slice(-24).map(t=>t.digit));
     if(ticksRef.current.length)setLatestQuote(String(prices[prices.length-1]));
     setStatus(ticksRef.current.length+' historical ticks loaded · live feed active.');
    }
    if(message.msg_type==='tick'&&message.tick){
     const tick=message.tick;if(String(tick.symbol)!==settingsRef.current.symbol)return;
     const quote=Number(tick.quote),epoch=Number(tick.epoch),precision=Number(tick.pip_size);
     if(!Number.isFinite(quote)||!Number.isFinite(epoch)||!Number.isInteger(precision)||precision<0||precision>10)return;
     let digit:SniperDigit;try{digit=recognizeLastDigit(quote,precision);}catch{return;}
     const sample:SniperTick={quote,epoch,digit};
     if(subscriptionRef.current===''&&message.subscription?.id)subscriptionRef.current=String(message.subscription.id);
     const last=ticksRef.current[ticksRef.current.length-1];
     if(last&&last.epoch===epoch&&last.quote===quote)return;
     tickSequenceRef.current++;setForwardStats(forwardTrackerRef.current.observe(digit,tickSequenceRef.current));
     ticksRef.current=normalizeSniperTicks([...ticksRef.current,sample],1200);
     setTickDigits(ticksRef.current.slice(-24).map(t=>t.digit));setLatestQuote(String(quote));
     const liveRanking=analyzeSniperTargets({ticks:ticksRef.current,mode:settingsRef.current.targetMode,minimumSamples:500,maximumSamples:Number(settingsRef.current.observationWindow)});
     setAnalysis(previous=>{
      const targetLimit=settingsRef.current.targetMode==='single'?1:settingsRef.current.targetMode==='two'?2:3;
      const currentTop=new Set(liveRanking.rankings.slice(0,targetLimit).map(item=>item.digit));
      const stillQualified=settingsRef.current.autoTargetSelection?previous.selectedTargets.filter(old=>{
       const current=liveRanking.rankings.find(item=>item.digit===old.digit),threshold=old.breakEvenProbability??1;
       return currentTop.has(old.digit)&&Boolean(current&&current.trainingRate>threshold&&current.wilsonLowerBound>threshold);
      }):[];
      return {...liveRanking,selectedTargets:stillQualified};
     });
     const cfg=settingsRef.current;
     if(runningRef.current&&contractAvailableRef.current&&ticksRef.current.length>=500&&
       ticksRef.current.length>=500&&epoch-lastAnalysisEpochRef.current>=30&&!cycleRef.current){
      lastAnalysisEpochRef.current=epoch;
      if(epoch-lastPythonObservationEpochRef.current>=30){
       lastPythonObservationEpochRef.current=epoch;
       const selected=accountRef.current,token=tokenRef.current;
       if(selected&&token){
        const observation={account_id:selected.account_id,account_type:selected.account_type,symbol:cfg.symbol,
         ticks:ticksRef.current.slice(-1200).map(t=>({quote:t.quote,digit:t.digit,epoch:t.epoch}))};
        setPythonEngineStatus('CHECKING');
        pythonAnalysisPromiseRef.current=fetch('/api/sniper-digit-match/python-analyze',{method:'POST',signal:AbortSignal.timeout(12000),
         headers:{'content-type':'application/json',authorization:'Bearer '+token},
         body:JSON.stringify(observation)})
         .then(async response=>{if(!response.ok)throw new Error('Python analysis unavailable ('+response.status+').');
          const report=await response.json() as {ranked_candidates?:number[];digit_statistics?:Array<{digit:number;ranking_score:number}>;selection_epoch?:number;sample_count?:number;data_fresh?:boolean;execution_authority?:string;strategy_id?:string};
          if(report.execution_authority!=='none'||report.strategy_id!=='sniper-digit-match'||!Array.isArray(report.ranked_candidates)||!Array.isArray(report.digit_statistics)||report.digit_statistics.length!==10||
             report.sample_count!==observation.ticks.length||report.selection_epoch!==epoch)
           throw new Error('Python analysis response did not match the current Sniper tick window.');
          const normalized={ranked_candidates:report.ranked_candidates,digit_statistics:report.digit_statistics,selection_epoch:Number(report.selection_epoch),
           sample_count:Number(report.sample_count),data_fresh:report.data_fresh===true};
          pythonAnalysisRef.current=normalized;setPythonEngineStatus('READY');
          logEvent('engine_status',{engine:'unified-python-analysis',status:'online',sample_count:normalized.sample_count});
          return normalized;
         }).catch(error=>{pythonAnalysisRef.current=null;setPythonEngineStatus('BLOCKED');logEvent('engine_status',{engine:'unified-python-analysis',status:'unavailable',reason:String(error).slice(0,120)});throw error;});
       }
      }
      const ranked=analyzeSniperTargets({ticks:ticksRef.current,mode:cfg.targetMode,minimumSamples:500,maximumSamples:Number(cfg.observationWindow)});
      const digits=ranked.rankings.map(r=>r.digit);
      if(digits.length){const cycle:ProposalCycle={digits,pending:new Set(),proposals:{},epoch};cycleRef.current=cycle;setProposalEngineStatus('CHECKING');
       if(proposalTimerRef.current!==null)window.clearTimeout(proposalTimerRef.current);
       proposalTimerRef.current=window.setTimeout(()=>{const pending=cycleRef.current;if(!pending)return;pending.pending.forEach(id=>reqTypeRef.current.delete(id));cycleRef.current=null;proposalTimerRef.current=null;setProposalEngineStatus('BLOCKED');const exhausted=recordUnqualifiedCycle('proposal_timeout');if(exhausted)stop('Three bounded target checks expired without a valid quote · session stopped. No purchase was sent.');else setStatus('Proposal validation timed out · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');},8000);
       for(const target of digits){logEvent('proposal_requested',{digit:target,market:cfg.symbol,stake:Number(cfg.stake),duration:1,duration_unit:'t'});const id=send(buildDigitMatchProposalRequest({symbol:cfg.symbol,stake:Number(cfg.stake),currency:currencyRef.current,digit:target}),{type:'proposal',digit:target});if(id!==null)cycle.pending.add(id);}
       if(!cycle.pending.size){cycleRef.current=null;setProposalEngineStatus('BLOCKED');if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}const exhausted=recordUnqualifiedCycle('proposal_request_not_accepted');if(exhausted)stop('Three bounded target checks could not obtain valid quotes · session stopped. No purchase was sent.');else setStatus('No valid proposal request was accepted · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');}else setStatus('Sniper analysis complete · validating fresh Digit Match quotes for targets '+digits.join(', ') +'.');
      }
     }
    }
    if(message.msg_type==='proposal'&&meta?.type==='proposal'){
     reqTypeRef.current.delete(req);
     const cycle=cycleRef.current;if(!cycle)return;
     const p=message.proposal,digit=meta.digit!;
     if(p&&p.id){cycle.proposals[digit]={id:String(p.id),contract_type:String(p.contract_type),underlying_symbol:String(p.underlying_symbol),barrier:p.barrier,ask_price:p.ask_price,payout:p.payout,spot_time:p.spot_time,valid_to:p.valid_to};logEvent('proposal_received',{digit,market:p.underlying_symbol,contract_type:p.contract_type,ask_price:p.ask_price,payout:p.payout});}
     cycle.pending.delete(req);
     if(cycle.pending.size===0){
      cycleRef.current=null;setProposalEngineStatus('READY');if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}
      const result=analyzeSniperTargets({ticks:ticksRef.current,proposals:cycle.proposals,mode:settingsRef.current.targetMode,minimumSamples:500,maximumSamples:Number(settingsRef.current.observationWindow),symbol:settingsRef.current.symbol,stake:Number(settingsRef.current.stake)});
      const candidateTargets=settingsRef.current.autoTargetSelection
       ?result.selectedTargets
       :result.rankings.filter(item=>settingsRef.current.manualTargets.includes(item.digit)&&item.eligible);
      setAnalysis({...result,selectedTargets:candidateTargets});
      if(!candidateTargets.length){
       setProposalEngineStatus('BLOCKED');
       const reason=settingsRef.current.autoTargetSelection?'no_target_cleared_evidence':'no_manual_target_cleared_evidence';
       const exhausted=recordUnqualifiedCycle(reason);
       if(exhausted)stop('Three bounded target checks found no eligible digit · session stopped. No blind trade was placed.');
       else setStatus(settingsRef.current.autoTargetSelection?'No digit cleared the independent holdout and live payout checks · bounded check remains.':'No manually selected digit cleared the forward-test and live payout checks · no purchase sent.');
       return;
      }
      scanBudgetRef.current.recordSignal();setScanAttempts(0);setProposalEngineStatus('READY');
      forwardTrackerRef.current.schedule(candidateTargets.map(t=>t.digit),tickSequenceRef.current);
      logEvent('signal_generated',{market:settingsRef.current.symbol,targets:candidateTargets.map(t=>t.digit),sample_count:result.sampleCount,selection_mode:settingsRef.current.autoTargetSelection?'automatic':'manual'});
      if(!runningRef.current||!settingsRef.current.autoExecution){setStatus('Targets qualified · automatic execution is OFF. Live forward-test tracking continues.');return;}
      const open=contractsRef.current.size+pendingBuysRef.current.size;
      const limit=Math.max(1,Math.min(5,Number(settingsRef.current.maxConcurrent)||1));
      const remainingTrades=Math.max(0,Number(settingsRef.current.maxTradesPerSession)-tradesPlacedRef.current-pendingBuysRef.current.size);
      const selectedTargets=candidateTargets.slice(0,Math.max(0,Math.min(limit-open,remainingTrades)));
      const unitStake=Number(settingsRef.current.stake);
      const totalExposure=(open+selectedTargets.length)*unitStake;
      if(!Number.isFinite(unitStake)||unitStake<=0||availableBalanceRef.current===null||totalExposure>availableBalanceRef.current){
       logEvent('risk_limit_reached',{reason:'balance_or_exposure',requested_exposure:totalExposure,balance:availableBalanceRef.current});setStatus('Risk gate blocked purchases: invalid stake, unavailable balance or exposure exceeds account balance.');return;
      }
      void (async()=>{
       let pythonReport:{ranked_candidates:number[];digit_statistics:Array<{digit:number;ranking_score:number}>;selection_epoch:number;sample_count:number;data_fresh:boolean}|null=null;
       try{
        const pendingAnalysis=pythonAnalysisPromiseRef.current;
        pythonReport=pendingAnalysis?await pendingAnalysis:pythonAnalysisRef.current;
       }catch{
        stop('Unified Python analysis is unavailable · no purchase was sent. Check the Python engine connection.');
        setError('Python analysis must be online before Sniper can execute.');
        return;
       }
       if(!pythonReport||!pythonReport.data_fresh||pythonReport.selection_epoch!==cycle.epoch||pythonReport.sample_count<500){
        setPythonEngineStatus('BLOCKED');
        const exhausted=recordUnqualifiedCycle('python_analysis_stale_or_mismatched');
        if(exhausted)stop('Three bounded checks lacked a fresh Python analysis result · session stopped.');
        else setStatus('Python analysis is stale or mismatched · no purchase sent. A fresh bounded check remains.');
        return;
       }
       const pythonTop=new Set(pythonReport.ranked_candidates.slice(0,3));
       const pythonObserved=new Set(pythonReport.digit_statistics.map(item=>item.digit));
       const pythonQualified=selectedTargets.filter(target=>settingsRef.current.autoTargetSelection?pythonTop.has(target.digit):pythonObserved.has(target.digit));
       if(!pythonQualified.length){
        setPythonEngineStatus('BLOCKED');
        const exhausted=recordUnqualifiedCycle('python_target_cross_check_failed');
        if(exhausted)stop('Three bounded checks failed Python target cross-validation · session stopped.');
        else setStatus('No target passed both independent analysis engines · no purchase sent.');
        return;
       }
       const nowEpoch=cycle.epoch;
       const sessionLimit=Math.max(1,Math.min(20,Number(settingsRef.current.maxTradesPerSession)||20));
       let submittedCount=0;
       for(const target of pythonQualified){
        if(!runningRef.current||executionUncertainRef.current)break;
        const proposal=cycle.proposals[target.digit];if(!proposal)continue;
        const lastEpoch=lastPurchaseEpochRef.current.get(target.digit)||0;
        if(nowEpoch-lastEpoch<20)continue;
        if(proposal.contract_type!=='DIGITMATCH'||proposal.underlying_symbol!==settingsRef.current.symbol||
          Number(proposal.barrier)!==target.digit||Math.abs(Number(proposal.ask_price)-unitStake)>0.000001||
          !Number.isFinite(Number(proposal.payout))||Number(proposal.payout)<=unitStake||
          Number(proposal.spot_time)>Math.floor(Date.now()/1000)+2||
          Math.floor(Date.now()/1000)-Number(proposal.spot_time)>5||
          Number(proposal.valid_to)<=Math.floor(Date.now()/1000)){
         setStatus('Quote integrity check rejected target '+target.digit+'. No purchase sent.');continue;
        }
        const selected=accountRef.current,token=tokenRef.current;
        if(!selected||!token){stop('Selected Deriv account is unavailable · Python execution blocked.');return;}
        const buyReq=++reqIdRef.current;
        pendingBuysRef.current.set(buyReq,{digit:target.digit,proposal,epoch:nowEpoch});
        lastPurchaseEpochRef.current.set(target.digit,nowEpoch);
        logEvent('buy_submitted',{digit:target.digit,market:settingsRef.current.symbol,stake:unitStake,execution_engine:'python'});
        if(buyTimerRef.current===null)buyTimerRef.current=window.setTimeout(()=>{
         if(pendingBuysRef.current.size>0){logEvent('buy_failed',{reason:'python_execution_confirmation_timeout'});markExecutionUncertain('Python execution response timed out · purchase outcome unknown. Reconcile Deriv history before restarting.');}
         buyTimerRef.current=null;
        },35000);
        try{
         const response=await fetch('/api/sniper-digit-match/python-execute/'+selected.account_type,{method:'POST',
          headers:{'content-type':'application/json',authorization:'Bearer '+token},
          body:JSON.stringify({account_id:selected.account_id,symbol:settingsRef.current.symbol,stake:unitStake,
           barrier:target.digit,idempotency_key:'sniper_'+crypto.randomUUID(),signal_id:'sniper_signal_'+crypto.randomUUID(),
           max_concurrent:Math.max(1,Math.min(5,Number(settingsRef.current.maxConcurrent)||1)),
           max_trades_per_session:sessionLimit})});
         const outcome=await response.json() as {order_submitted?:boolean;contract_id?:string|number;order?:{order_id?:string;status?:string};buy_price?:number;payout?:number;proposal?:{ask_price?:number};message?:string};
         if(!response.ok){
          pendingBuysRef.current.delete(buyReq);
          if(pendingBuysRef.current.size===0&&buyTimerRef.current!==null){window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;}
          logEvent('buy_failed',{digit:target.digit,http_status:response.status,reason:outcome.message||'Python risk/execution rejected'});
          if(response.status>=500){markExecutionUncertain('Python execution service was interrupted · reconcile Deriv history before restarting.');return;}
          stop('Python risk/execution engine rejected this entry · no retry will be attempted.');
          setError(outcome.message||'Python execution rejected the order.');
          return;
         }
         const id=Number(outcome.contract_id),orderId=String(outcome.order?.order_id||'');
         if(outcome.order_submitted!==true||!Number.isSafeInteger(id)||id<=0||!orderId){
          pendingBuysRef.current.delete(buyReq);
          if(outcome.order?.status==='UNKNOWN'||outcome.order?.status==='SUBMITTING'){
           markExecutionUncertain('Python recorded an uncertain BUY outcome · reconcile Deriv history before restarting.');
          }else{
           stop('Python did not confirm a broker contract ID · no automatic retry will be made.');
           setError(outcome.message||'No confirmed Deriv contract was returned.');
          }
          return;
         }
         pendingBuysRef.current.delete(buyReq);
         if(pendingBuysRef.current.size===0&&buyTimerRef.current!==null){window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;}
         const row:OpenTrade={contractId:String(id),orderId,digit:target.digit,
          stake:Number(outcome.buy_price||outcome.proposal?.ask_price||unitStake),
          payout:Number(outcome.payout||proposal.payout),openedAt:Math.floor(Date.now()/1000)};
         contractsRef.current.set(row.contractId,row);tradesPlacedRef.current++;
         setTrades([...contractsRef.current.values()]);
         logEvent('buy_confirmed',{contract_id:row.contractId,order_id:row.orderId,digit:row.digit,stake:row.stake,payout:row.payout,execution_engine:'python'});
         persistTrade({contractId:row.contractId,stake:row.stake,payout:row.payout,profit:null,status:'open',openedAt:row.openedAt});
         send({proposal_open_contract:1,contract_id:id,subscribe:1});
         submittedCount++;
         setStatus('Python engine confirmed DIGITMATCH '+row.digit+' · contract monitoring active.');
         if(tradesPlacedRef.current>=sessionLimit){stop('Maximum trades per session reached · no further entries.');break;}
        }catch{
         markExecutionUncertain('Python execution response was lost · reconcile Deriv history before restarting.');
         return;
        }
       }
       if(submittedCount&&runningRef.current)setStatus('Python execution confirmed '+submittedCount+' independent Digit Match contract(s).');
       else if(runningRef.current)setStatus('No target remained eligible after Python risk and quote checks.');
      })();
     }
    }
    if(message.msg_type==='proposal_open_contract'&&message.proposal_open_contract){
     const c=message.proposal_open_contract,id=String(c.contract_id),open=contractsRef.current.get(id);
     if(!open||!c.is_sold)return;
     const profit=Number(c.profit);if(!Number.isFinite(profit)){stop('Settlement value was invalid. Reconcile Deriv history before restarting.');return;}
     contractsRef.current.delete(id);setTrades([...contractsRef.current.values()]);
     const selected=accountRef.current,token=tokenRef.current;
     if(selected&&token&&open.orderId){
      void fetch('/api/sniper-digit-match/python-refresh/'+selected.account_type+'/'+open.orderId,{method:'POST',
       headers:{'content-type':'application/json',authorization:'Bearer '+token},
       body:JSON.stringify({account_id:selected.account_id})})
       .then(response=>{if(!response.ok)logEvent('engine_status',{engine:'python-order-settlement-ledger',status:'refresh_failed',http_status:response.status});
        else logEvent('engine_status',{engine:'python-order-settlement-ledger',status:'settled',order_id:open.orderId,contract_id:id});})
       .catch(()=>logEvent('engine_status',{engine:'python-order-settlement-ledger',status:'refresh_unavailable',order_id:open.orderId}));
     }
     const row:SettledTrade={contractId:id,digit:open.digit,stake:Number(c.buy_price||open.stake),payout:Number(c.payout||open.payout),profit,status:String(c.status||'settled'),settledAt:Math.floor(Date.now()/1000)};
     setHistory(old=>[row,...old].slice(0,100));netRef.current+=profit;setNet(netRef.current);const settlementStatus=profit>0?'won':profit<0?'lost':'sold';persistTrade({contractId:id,stake:row.stake,payout:row.payout,profit,status:settlementStatus,openedAt:open.openedAt,settledAt:row.settledAt});logEvent('contract_settled',{contract_id:id,digit:open.digit,profit,status:settlementStatus,session_net:netRef.current});
     const sl=Number(settingsRef.current.stopLoss),tp=Number(settingsRef.current.takeProfit);
     if(lossGuardRef.current.recordSettlement(profit))stop('First losing contract settled · session paused to prevent consecutive-loss entries. Open contracts remain monitored.');
     else if(sl>0&&netRef.current<=-sl)stop('Stop-loss reached · no new purchases. Open contracts remain monitored.');
     else if(tp>0&&netRef.current>=tp)stop('Take-profit reached · no new purchases. Open contracts remain monitored.');
     else setStatus('Contract settled · actual P/L '+profit.toFixed(2)+' '+currencyRef.current+'.');
    }
   };
   ws.onerror=()=>{setConnected(false);if(pendingBuysRef.current.size>0)markExecutionUncertain('Connection failed while a purchase was unconfirmed. Check Deriv history before restarting.');else stop('Deriv WebSocket error · new purchases disabled.');setError('Connection error. Reconnect before trading again.');};
   ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);logEvent('connection_lost',{market:settingsRef.current.symbol});if(pendingBuysRef.current.size>0)markExecutionUncertain('Connection closed with an unconfirmed purchase. Check Deriv history before restarting.');else stop('Connection closed · new purchases disabled. Reconnect before restarting.');};
  }catch(e){setConnected(false);setError(e instanceof Error?e.message:'Could not connect Deriv account.');}
 },[accountMode,currency,send]);

 useEffect(()=>{void connect();return()=>{runningRef.current=false;socketRef.current?.close();socketRef.current=null;};},[accountMode]);
 useEffect(()=>{if(connected&&activeMarketRef.current!==symbol)requestMarket(symbol);},[symbol,connected]);
 const start=async()=>{
  if(!connected||!account){setError('Connect an authorized Deriv account first.');return;}
  if(emergencyStopped){setError('Emergency stop is latched. Reset it explicitly before starting.');return;}
  if(executionUncertainRef.current){setError('Execution is locked until you verify Deriv contract history and acknowledge reconciliation.');return;}
  if(pendingBuysRef.current.size>0){setError('An earlier purchase is unconfirmed. Reconcile Deriv contract history before restarting.');return;}
  if(contractsRef.current.size>0){setError('Wait for every open contract to settle before starting a new session.');return;}
  if(accountMode==='real'){setError('Real-account trading is locked until the isolated Demo integration tests pass. Select Demo for now.');return;}
  if(!contractAvailableRef.current){setError('Deriv has not confirmed DIGITMATCH availability for this market.');return;}
  if(!Number.isFinite(Number(stake))||Number(stake)<=0||Number(stake)>1000){setError('Enter a valid stake between 0 and 1,000.');return;}
  if(!Number.isFinite(Number(stopLoss))||Number(stopLoss)<=0||!Number.isFinite(Number(takeProfit))||Number(takeProfit)<=0){setError('Set positive take-profit and stop-loss limits.');return;}
  if(balance===null||Number(stake)>balance){setError('Stake exceeds the verified account balance.');return;}
  try{
   const response=await fetch('/api/sniper-digit-match/python-session/'+account.account_type+'/start',{method:'POST',
    headers:{'content-type':'application/json',authorization:'Bearer '+tokenRef.current},
    body:JSON.stringify({account_id:account.account_id})});
   const result=await response.json() as {state?:string;detail?:string;error?:string};
   if(!response.ok||result.state!=='running')throw new Error(result.detail||result.error||'Python session coordinator did not start.');
  }catch(error){
   setError(error instanceof Error?error.message:'Python session coordinator is unavailable.');
   setStatus('Python engine unavailable · no trading session started.');
   return;
  }
  ticksRef.current=normalizeSniperTicks(ticksRef.current,1200);lastAnalysisEpochRef.current=0;lastPythonObservationEpochRef.current=0;pythonAnalysisRef.current=null;pythonAnalysisPromiseRef.current=null;
  scanBudgetRef.current.reset();setScanAttempts(0);setPythonEngineStatus('WAITING');setProposalEngineStatus('WAITING');lossGuardRef.current.reset();tradesPlacedRef.current=0;lastPurchaseEpochRef.current.clear();netRef.current=0;setNet(0);setHistory([]);setError('');
  runningRef.current=true;setRunning(true);logEvent('session_started',{market:symbol,stake:Number(stake),target_mode:targetMode,observation_window:Number(observationWindow),account_type:accountMode,execution_engine:'unified-python'});
  setStatus(ticksRef.current.length>=500?'SNIPER ARMED · Python analysis, risk and execution are connected.':'SNIPER ARMED · collecting the bounded 500-tick evidence window.');
 };
 const stopButton=()=>stop('Stopped · new Python orders blocked. Existing broker contracts continue to be monitored.','stop');
 const emergencyStopButton=()=>stop('EMERGENCY STOP · Python coordinator has blocked new orders. Existing contracts remain monitored.','emergency-stop');
 const resetEmergencyStop=async()=>{
  const selected=accountRef.current,token=tokenRef.current;if(!selected||!token)return;
  try{
   const response=await fetch('/api/sniper-digit-match/python-session/'+selected.account_type+'/reset',{method:'POST',
    headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify({account_id:selected.account_id})});
   const result=await response.json() as {state?:string;detail?:string;error?:string};
   if(!response.ok||result.state!=='stopped')throw new Error(result.detail||result.error||'Emergency stop reset was not confirmed.');
   setEmergencyStopped(false);setError('');setStatus('Emergency stop reset · reconnect and start a new session explicitly.');
  }catch(error){setError(error instanceof Error?error.message:'Could not reset the Python emergency stop.');}
 };
 const ranked=analysis.rankings;
 const backgroundActivities=[
  {name:'Deriv account connection',state:connected?'READY':'BLOCKED',detail:connected?'Authenticated WebSocket is connected':'Reconnect the selected Deriv account'},
  {name:'Market tick fetching',state:latestQuote?'READY':'WAITING',detail:latestQuote?'Receiving '+symbol+' live quotes':'Waiting for the first live quote'},
  {name:'Digit recognition',state:tickDigits.length?'READY':'WAITING',detail:tickDigits.length?tickDigits.length+' recent digits extracted':'Waiting for valid tick precision'},
  {name:'Bounded history processor',state:analysis.sampleCount>=500?'READY':'WAITING',detail:analysis.sampleCount+' / 500 minimum observations'},
  {name:'Sniper target analysis',state:running?'RUNNING':analysis.sampleCount>=500?'READY':'WAITING',detail:running?'One bounded analysis cycle is allowed every 30 seconds':'Waiting for an explicitly started session'},
  {name:'Independent holdout gate',state:analysis.selectedTargets.length?'READY':analysis.sampleCount>=500?'BLOCKED':'WAITING',detail:analysis.selectedTargets.length?'At least one target passed holdout checks':'No target currently meets the statistical threshold'},
  {name:'Live proposal and payout checks',state:proposalEngineStatus,detail:proposalEngineStatus==='CHECKING'?'Validating fresh DIGITMATCH quotes':proposalEngineStatus==='READY'?'Fresh proposals received; payout gate evaluated':proposalEngineStatus==='BLOCKED'?'Quote request rejected, timed out, or failed the gate':'Waiting for a target proposal'},
  {name:'Unified Python analysis',state:pythonEngineStatus,detail:pythonEngineStatus==='READY'?'Fresh response matched the current tick window':pythonEngineStatus==='BLOCKED'?'Analysis failed or timed out; purchases remain blocked':pythonEngineStatus==='CHECKING'?'Validating bounded market evidence':'Waiting for the next bounded analysis'},
  {name:'Risk and execution protection',state:executionUncertain?'BLOCKED':running?'READY':'WAITING',detail:executionUncertain?'Execution locked pending broker reconciliation':running?'Python-only execution and account risk checks enforced':'No execution session active'},
  {name:'Broker contract monitoring',state:trades.length?'RUNNING':'READY',detail:trades.length?trades.length+' confirmed open contract(s) monitored':'No open contracts; monitor is standing by'}
 ];
 const wins=history.filter(t=>t.profit>0).length,losses=history.filter(t=>t.profit<0).length;
 const digitFrequency=(digit:number)=>ranked.find(r=>r.digit===digit)?.historicalFrequency??0;

 return <main className="s7-sniper">
  <header className="s7-sniper__header"><div><Link to="/" className="s7-sniper__back">← SEVEN 7 PLATFORM</Link><div className="s7-sniper__eyebrow">INDEPENDENT INTELLIGENCE BOT</div><h1>🎯 SEVEN 7 SNIPER DIGIT MATCH</h1><p>Live digit recognition · forward-tested targets · genuine Deriv DIGITMATCH contracts</p></div><span className={'s7-sniper__connection '+(connected?'is-live':'')}>{connected?'DERIV CONNECTED':'DISCONNECTED'}</span></header>
  <section className="s7-sniper__settings">
   <label>Account<select style={field} value={accountMode} disabled={running||trades.length>0||pendingBuysRef.current.size>0} onChange={e=>setAccountMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account</option><option value="real">Real account (locked)</option></select></label>
   <label>Market<select style={field} value={symbol} onChange={e=>setSymbol(e.target.value)}>{SNIPER_MARKETS.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
   <label>Stake amount<input style={field} type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label>
   <label>Take profit<input style={field} type="number" min="0.01" step="0.01" value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label>
   <label>Stop loss<input style={field} type="number" min="0.01" step="0.01" value={stopLoss} onChange={e=>setStopLoss(e.target.value)}/></label>
   <label>Target selection<select style={field} value={targetMode} onChange={e=>setTargetMode(e.target.value as TargetMode)}><option value="single">Best single digit</option><option value="two">Best two digits</option><option value="three">Best three digits</option><option value="adaptive">Adaptive (up to three)</option></select></label>
   <label>Maximum concurrent contracts<select style={field} value={maxConcurrent} onChange={e=>setMaxConcurrent(e.target.value)}>{['1','2','3','4','5'].map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Observation window<select style={field} value={observationWindow} onChange={e=>setObservationWindow(e.target.value)}>{['500','700','1000'].map(v=><option key={v} value={v}>{v} ticks</option>)}</select></label>
   <label>Maximum trades per session<select style={field} value={maxTradesPerSession} onChange={e=>setMaxTradesPerSession(e.target.value)}>{['5','10','20','50'].map(v=><option key={v}>{v}</option>)}</select></label>
   <label className="s7-sniper__toggle"><input type="checkbox" checked={autoTargetSelection} onChange={e=>{setAutoTargetSelection(e.target.checked);setAnalysis(old=>({...old,selectedTargets:[]}));}}/> Automatic target selection</label>
   {!autoTargetSelection&&<div className="s7-sniper__manual-targets"><strong>Manual target digits</strong><div>{([0,1,2,3,4,5,6,7,8,9] as SniperDigit[]).map(digit=><label key={digit}><input type="checkbox" checked={manualTargets.includes(digit)} onChange={()=>setManualTargets(current=>current.includes(digit)?current.filter(value=>value!==digit):[...current,digit])}/>{digit}</label>)}</div></div>}
   <label className="s7-sniper__toggle"><input type="checkbox" checked={autoExecution} onChange={e=>setAutoExecution(e.target.checked)}/> Automatic execution</label>
  </section>
  <div className="s7-sniper__actions"><button style={button} disabled={!connected||running||emergencyStopped} onClick={()=>void start()}>START SNIPER</button><button style={{...button,background:'#a52b3d'}} onClick={stopButton}>STOP</button><button style={{...button,background:'#7f1529'}} onClick={emergencyStopButton}>EMERGENCY STOP</button>{emergencyStopped&&<button style={{...button,background:'#8a5a22'}} onClick={()=>void resetEmergencyStop()}>RESET EMERGENCY STOP</button>}<button style={{...button,background:'#176b9c'}} onClick={()=>void connect()}>RECONNECT</button>{executionUncertain&&<button style={{...button,background:'#8a5a22'}} onClick={()=>{if(window.confirm('Only continue if you have checked Deriv contract history for this account and resolved every uncertain purchase. Have you reconciled it?')){const id=accountRef.current?.account_id;if(id)try{localStorage.removeItem('seven7-sniper-uncertain:'+id);}catch{/* In-memory acknowledgement still applies. */}executionUncertainRef.current=false;setExecutionUncertain(false);pendingBuysRef.current.clear();if(buyTimerRef.current!==null){window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;}for(const [requestId,meta] of reqTypeRef.current)if(meta.type==='buy')reqTypeRef.current.delete(requestId);setError('');setStatus('Reconciliation acknowledged · reconnect and verify the account before starting.');}}}>I VERIFIED DERIV HISTORY</button>}<span>{status}</span></div>
  {error&&<p className="s7-sniper__error" role="alert">{error}</p>}
  {accountMode==='real'&&<p className="s7-sniper__notice">Real-account execution is locked. Demo verification must pass before live trading is enabled.</p>}
  <section className="s7-sniper__panel s7-sniper__background-activity" aria-live="polite"><div className="s7-sniper__panel-title"><div><small>VISIBLE BACKGROUND TELEMETRY</small><h2>BACKGROUND ENGINE ACTIVITY</h2></div><span>{running?'SESSION ACTIVE':'SESSION IDLE'} · {scanAttempts}/3 unqualified checks</span></div><p className="s7-sniper__footnote">These are live diagnostic states of the connected pipeline, not separate trading bots. Three consecutive unsuccessful target checks pause analysis automatically. A failed safety gate never triggers a purchase.</p><div className="s7-sniper__activity-grid">{backgroundActivities.map(item=><article key={item.name} className="s7-sniper__activity-item"><div><b>{item.name}</b><span className={'s7-sniper__activity-state is-'+item.state.toLowerCase()}>{item.state}</span></div><small>{item.detail}</small></article>)}</div></section>
  <section className="s7-sniper__metrics">
   <div><small>ACCOUNT</small><strong>{account?.account_id||'—'}</strong></div><div><small>BALANCE</small><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong></div><div><small>LIVE QUOTE</small><strong>{latestQuote||'—'}</strong></div><div><small>LIVE LAST DIGIT</small><strong className="s7-sniper__live-digit">{analysis.latestDigit??tickDigits[tickDigits.length-1]??'—'}</strong></div><div><small>ACTUAL NET P/L</small><strong className={net>=0?'is-profit':'is-loss'}>{net.toFixed(2)} {currency}</strong></div><div><small>OPEN CONTRACTS</small><strong>{trades.length}</strong></div><div><small>DIGITMATCH CONTRACT</small><strong>{contractAvailable?'AVAILABLE':'VERIFYING / UNAVAILABLE'}</strong></div>
  </section>
  <section className="s7-sniper__panel s7-sniper__analysis-panel" aria-live="polite"><div className="s7-sniper__panel-title"><div><small>LIVE INTELLIGENCE · CONTINUOUS TICK UPDATES</small><h2>SNIPER TARGET ANALYSIS</h2></div><span>{analysis.sampleCount} / 500+ ticks</span></div>
   <div className="s7-sniper__digits">{Array.from({length:10},(_,d)=>{const row=ranked.find(r=>r.digit===d);const selected=analysis.selectedTargets.some(t=>t.digit===d);return <div key={d} className={'s7-sniper__digit '+(selected?'is-selected':'')}><b>{d}</b><small>{row?(row.historicalFrequency*100).toFixed(1)+'%':'—'}</small></div>;})}</div>
   <div className="s7-sniper__target"><small>LAST QUALIFIED TARGETS</small><strong>{analysis.selectedTargets.length?analysis.selectedTargets.map(t=>t.digit).join(' · '):'—'}</strong><span>{analysis.selectedTargets.length?'Passed holdout + fresh quote checks · revalidated on live ticks':'No qualified target yet · no purchase'}</span></div>
   <div className="s7-sniper__recent"><small>RECENT LAST DIGITS</small><div>{tickDigits.slice(-20).map((d,i)=><span key={i}>{d}</span>)}</div></div>
   <div className="s7-sniper__table-wrap"><table className="s7-sniper__table"><thead><tr><th>Rank</th><th>Digit</th><th>Historical frequency</th><th>Recent frequency (100)</th><th>Historical holdout rate</th><th>Live forward test</th><th>Holdout lower bound</th><th>Selection status</th></tr></thead><tbody>{ranked.map((r,i)=><tr key={r.digit}><td>{i+1}</td><td><b>{r.digit}</b></td><td>{(r.historicalFrequency*100).toFixed(2)}%</td><td>{(r.recentFrequency*100).toFixed(2)}%</td><td>{(r.holdoutRate*100).toFixed(2)}% ({r.holdoutWins}/{r.holdoutObservations})</td><td>{forwardStats.find(s=>s.digit===r.digit)?.rate===null||!forwardStats.find(s=>s.digit===r.digit)?.observations?'Awaiting live outcomes':(Number(forwardStats.find(s=>s.digit===r.digit)?.rate)*100).toFixed(2)+'% ('+forwardStats.find(s=>s.digit===r.digit)?.wins+'/'+forwardStats.find(s=>s.digit===r.digit)?.observations+')'}</td><td>{(r.wilsonLowerBound*100).toFixed(2)}%</td><td>{analysis.selectedTargets.some(t=>t.digit===r.digit)?'SELECTED':r.reason}</td></tr>)}</tbody></table></div>
   <p className="s7-sniper__footnote">Historical frequency, historical holdout performance and actual live next-tick forward-test results are separate measurements. A past frequency is not a promise that a digit will repeat.</p>
  </section>
  <section className="s7-sniper__grid"><div className="s7-sniper__panel s7-sniper__active-contracts"><div className="s7-sniper__panel-title"><div><small>LIVE EXECUTION · BROKER CONFIRMED</small><h2>ACTIVE DIGIT MATCH CONTRACTS</h2></div><span className={trades.length?'s7-sniper__active-count is-live':'s7-sniper__active-count'}>{trades.length} OPEN</span></div>{trades.length?<div className="s7-sniper__active-list">{trades.map(t=><article className="s7-sniper__active-row" key={t.contractId}><div><strong>Contract #{t.contractId}</strong><small>Target digit <b>{t.digit}</b> · {symbol} · 1 tick</small></div><div><strong>{t.stake.toFixed(2)} {currency}</strong><small>Stake</small></div><div><strong>{t.payout.toFixed(2)} {currency}</strong><small>Quoted payout</small></div><span className="s7-sniper__contract-live">OPEN · MONITORING</span></article>)}</div>:<p className="s7-sniper__empty-contracts">No active Digit Match contracts. Confirmed purchases will appear here immediately and remain visible until Deriv reports settlement.</p>}</div><div className="s7-sniper__panel"><h2>SETTLED RESULTS</h2><div className="s7-sniper__stats"><span>Wins <b className="is-profit">{wins}</b></span><span>Losses <b className="is-loss">{losses}</b></span><span>Actual profit <b className="is-profit">{history.filter(t=>t.profit>0).reduce((s,t)=>s+t.profit,0).toFixed(2)}</b></span><span>Actual loss <b className="is-loss">{Math.abs(history.filter(t=>t.profit<0).reduce((s,t)=>s+t.profit,0)).toFixed(2)}</b></span></div>{history.slice(0,10).map(t=><p key={t.contractId}>#{t.contractId} · digit {t.digit} · {t.status} · <b className={t.profit>=0?'is-profit':'is-loss'}>{t.profit.toFixed(2)} {currency}</b></p>)}</div></section>
 </main>;
}
