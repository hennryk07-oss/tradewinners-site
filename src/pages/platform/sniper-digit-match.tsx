import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { analyzeSniperTargets, normalizeSniperTicks, recognizeLastDigit, SNIPER_MARKETS, LiveForwardTestTracker, buildDigitMatchProposalRequest, supportsOneTickDigitMatch, SniperScanBudget, SniperLossGuard } from '@/sniper-digit-match/engine';
import type { DigitProposal, SniperAnalysis, SniperDigit, SniperTick, TargetMode, LiveForwardDigitStats } from '@/sniper-digit-match/engine';
import './sniper-digit-match.scss';
import './smart-trader.scss';

const APP_ID=process.env.NEXT_PUBLIC_DERIV_APP_ID||'34ZkCrLF2vSsE35nuxJoy';
type OpenTrade={contractId:string;orderId:string;digit:number;stake:number;payout:number;openedAt:number};
type SettledTrade={contractId:string;digit:number;stake:number;payout:number;profit:number;status:string;settledAt:number};
type ProposalCycle={digits:SniperDigit[];pending:Set<number>;proposals:Partial<Record<SniperDigit,DigitProposal>>;epoch:number};

function formatSniperError(value:unknown,fallback:string):string{
 if(typeof value==='string'&&value.trim())return value;
 if(value instanceof Error&&value.message)return value.message;
 if(Array.isArray(value)){
  const messages=value.map(item=>{
   if(item&&typeof item==='object'){
    const issue=item as {loc?:unknown;msg?:unknown;message?:unknown};
    const location=Array.isArray(issue.loc)?issue.loc.map(String).join(' → '):'';
    const message=typeof issue.msg==='string'?issue.msg:typeof issue.message==='string'?issue.message:'';
    return [location,message].filter(Boolean).join(': ');
   }
   return typeof item==='string'?item:'';
  }).filter(Boolean);
  if(messages.length)return messages.join('; ');
 }
 if(value&&typeof value==='object'){
  const record=value as {message?:unknown;detail?:unknown;msg?:unknown};
  for(const candidate of [record.message,record.detail,record.msg]){
   if(candidate!==undefined&&candidate!==value){const formatted=formatSniperError(candidate,'');if(formatted)return formatted;}
  }
  try{return JSON.stringify(value);}catch{return fallback;}
 }
 return fallback;
}

const emptyAnalysis=():SniperAnalysis=>({sampleCount:0,latestDigit:null,latestDigits:[],rankings:[],selectedTargets:[],mode:'single',repetitions:{latestRun:0,longestRun:0,repeatedPairs:0,repeatedTriples:0,topPairs:[],topTriples:[]}});
const field:React.CSSProperties={width:'100%',padding:'11px 12px',marginTop:6,borderRadius:10,border:'1px solid #ffffff30',background:'#101c2e',color:'#f7fbff',fontSize:14};
const button:React.CSSProperties={padding:'12px 20px',border:0,borderRadius:10,fontWeight:800,cursor:'pointer',color:'#fff',background:'#0284c7'};

function SniperDigitMatchDashboardContent(){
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
 const [feedState,setFeedState]=useState<'WAITING'|'LIVE'|'STALLED'|'ERROR'>('WAITING');
 const [contractAvailable,setContractAvailable]=useState(false);
 const [running,setRunning]=useState(false);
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
 const [,setScanAttempts]=useState(0);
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
 const lastTickAtRef=useRef(0);
 const marketRequestTimersRef=useRef(new Map<number,number>());
 const lastTickRecoveryAtRef=useRef(0);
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
 const clearMarketRequestTimer=(id:number)=>{const timer=marketRequestTimersRef.current.get(id);if(timer!==undefined){window.clearTimeout(timer);marketRequestTimersRef.current.delete(id);}};
 const trackMarketRequest=(id:number|null,type:'history'|'contracts',market:string)=>{if(id===null)return;const timer=window.setTimeout(()=>{if(reqTypeRef.current.get(id)?.type!==type)return;reqTypeRef.current.delete(id);marketRequestTimersRef.current.delete(id);if(type==='history'){setError('Market history request timed out. Live ticks will continue, but START stays unavailable until 500 verified ticks are collected.');setStatus('Market history timed out · collecting verified live ticks '+ticksRef.current.length+'/500.');}else{contractAvailableRef.current=false;setContractAvailable(false);setError('Deriv did not confirm DIGITMATCH availability within 10 seconds. Reconnect before starting.');setStatus('Contract availability check timed out · no trades can be placed.');}},10000);marketRequestTimersRef.current.set(id,timer);};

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
  runningRef.current=false;setRunning(false);setStatus(reason);
  cycleRef.current=null;
  if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}
  for(const id of [...reqTypeRef.current.keys()]){const type=reqTypeRef.current.get(id)?.type;if(type==='proposal')reqTypeRef.current.delete(id);}
  for(const [id,meta] of reqTypeRef.current){if(meta.type==='history'||meta.type==='contracts'||meta.type==='ticks'){clearMarketRequestTimer(id);reqTypeRef.current.delete(id);}}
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
  lastTickAtRef.current=Date.now();lastTickRecoveryAtRef.current=0;setFeedState('WAITING');
  ticksRef.current=[];tickSequenceRef.current=0;forwardTrackerRef.current.reset();setForwardStats(forwardTrackerRef.current.snapshot());setTickDigits([]);setLatestQuote('');setAnalysis(emptyAnalysis());setContractAvailable(false);contractAvailableRef.current=false;
  const historyRequest=send({ticks_history:market,count:Number(settingsRef.current.observationWindow),end:'latest',style:'ticks'},{type:'history',market});
  trackMarketRequest(historyRequest,'history',market);
  send({ticks:market,subscribe:1},{type:'ticks',market});
  const contractsRequest=send({contracts_for:market},{type:'contracts',market});
  trackMarketRequest(contractsRequest,'contracts',market);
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
    if(message.error){const req=Number(message.req_id),meta=reqTypeRef.current.get(req);clearMarketRequestTimer(req);reqTypeRef.current.delete(req);
     if(meta?.type==='proposal'&&cycleRef.current){const cycle=cycleRef.current;cycle.pending.delete(req);if(cycle.pending.size===0){cycleRef.current=null;if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}setProposalEngineStatus('BLOCKED');const exhausted=recordUnqualifiedCycle('proposal_rejected');if(exhausted)stop('Three bounded target checks were rejected by Deriv · session stopped. No purchase was sent.');else setStatus('Deriv rejected the target quotes · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');}else setStatus('A target quote was rejected · checking remaining quotes.');return;}
     if(meta?.type==='buy'){pendingBuysRef.current.delete(req);if(pendingBuysRef.current.size===0&&buyTimerRef.current!==null){window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;}logEvent('buy_failed',{digit:meta.digit,error:message.error.message||'Deriv rejected purchase'});stop('Deriv rejected a purchase. No retry will be attempted automatically.');setError(message.error.message||'Purchase rejected.');return;}
     if(meta?.type==='ticks'){setFeedState('ERROR');setStatus('Deriv rejected the live tick subscription · check the selected market and reconnect.');setError(message.error.message||'Live tick subscription rejected.');return;}
     if(meta?.type==='contracts'){contractAvailableRef.current=false;setContractAvailable(false);setStatus('Deriv contract availability could not be verified · no trades can be placed.');setError(message.error.message||'Contract availability check failed.');return;}
     if(meta?.type==='history'){setStatus('Market history request failed · waiting for live ticks.');setError(message.error.message||'Market history request failed.');return;}
     setError(message.error.message||'Deriv request failed.');return;
    }
    const req=Number(message.req_id),meta=reqTypeRef.current.get(req);
    if(message.msg_type==='balance'&&message.balance){
     const value=Number(message.balance.balance);if(Number.isFinite(value)){availableBalanceRef.current=value;setBalance(value);}
     if(message.balance.currency){currencyRef.current=String(message.balance.currency);setCurrency(currencyRef.current);}
    }
    if(message.msg_type==='contracts_for'&&meta?.type==='contracts'){
     clearMarketRequestTimer(req);reqTypeRef.current.delete(req);
     if(meta.market!==settingsRef.current.symbol)return;
     const contracts=message.contracts_for?.available||[];
     const available=supportsOneTickDigitMatch(contracts);
     contractAvailableRef.current=available;setContractAvailable(available);
     if(!available)setStatus('DIGITMATCH is unavailable for this market. No trade will be sent.');
    }
    if(message.msg_type==='history'&&message.history&&meta?.type==='history'){
     clearMarketRequestTimer(req);reqTypeRef.current.delete(req);
     if(meta.market!==settingsRef.current.symbol)return;
     const prices=message.history.prices||[],times=message.history.times||[],precision=Number(message.pip_size);
     if(!Number.isInteger(precision)||precision<0||precision>10){setError('Deriv returned invalid tick precision for this market. Reconnect to retry the history request.');setStatus('Market history response was invalid · no analysis will run on malformed data.');return;}
     const samples:SniperTick[]=[];
     for(let i=0;i<Math.min(prices.length,times.length);i++){
      const quote=Number(prices[i]),epoch=Number(times[i]);if(!Number.isFinite(quote)||!Number.isFinite(epoch))continue;
      try{samples.push({quote,epoch,digit:recognizeLastDigit(quote,precision)});}catch{/* Ignore malformed historical ticks. */}
     }
     ticksRef.current=normalizeSniperTicks([...samples,...ticksRef.current],1200);
     setTickDigits(ticksRef.current.slice(-24).map(t=>t.digit));
     if(ticksRef.current.length)setLatestQuote(String(prices[prices.length-1]));
     setError('');
     setStatus(ticksRef.current.length+' verified historical ticks loaded · collecting live ticks '+ticksRef.current.length+'/500.');
    }
    if(message.msg_type==='tick'&&message.tick){
     const tick=message.tick;
     // Deriv's tick schema makes symbol optional. Use the requested market from this socket when omitted,
     // but reject an explicit symbol mismatch so ticks can never cross market boundaries.
     const tickSymbol=typeof tick.symbol==='string'&&tick.symbol?tick.symbol:String(message.echo_req?.ticks||activeMarketRef.current);
     if(tickSymbol!==settingsRef.current.symbol||activeMarketRef.current!==settingsRef.current.symbol)return;
     const quote=Number(tick.quote),epoch=Number(tick.epoch),precision=Number(tick.pip_size);
     if(!Number.isFinite(quote)||!Number.isFinite(epoch)||!Number.isInteger(precision)||precision<0||precision>10)return;
     let digit:SniperDigit;try{digit=recognizeLastDigit(quote,precision);}catch{return;}
     const sample:SniperTick={quote,epoch,digit};
     if(subscriptionRef.current===''&&message.subscription?.id)subscriptionRef.current=String(message.subscription.id);
     const last=ticksRef.current[ticksRef.current.length-1];
     if(last&&last.epoch===epoch&&last.quote===quote)return;
     lastTickAtRef.current=Date.now();setFeedState('LIVE');
     tickSequenceRef.current++;setForwardStats(forwardTrackerRef.current.observe(digit,tickSequenceRef.current));
     ticksRef.current=normalizeSniperTicks([...ticksRef.current,sample],1200);
     if(!runningRef.current)setStatus('Live feed active · '+ticksRef.current.length+'/500 verified ticks collected · '+(contractAvailableRef.current?'DIGITMATCH confirmed':'checking DIGITMATCH availability')+'.');
     setTickDigits(ticksRef.current.slice(-24).map(t=>t.digit));setLatestQuote(String(quote));
     if(runningRef.current){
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
     }
     const cfg=settingsRef.current;
     if(runningRef.current&&contractAvailableRef.current&&ticksRef.current.length>=500&&
       ticksRef.current.length>=500&&epoch-lastAnalysisEpochRef.current>=30&&!cycleRef.current){
      lastAnalysisEpochRef.current=epoch;
      setStatus('Analyzing market · evaluating '+ticksRef.current.length+' verified ticks and checking fresh Digit Match quotes.');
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
         }).catch(error=>{pythonAnalysisRef.current=null;setPythonEngineStatus('BLOCKED');setError(error instanceof Error?error.message:'Python analysis failed.');logEvent('engine_status',{engine:'unified-python-analysis',status:'unavailable',reason:String(error).slice(0,120)});throw error;});
       }
      }
      const ranked=analyzeSniperTargets({ticks:ticksRef.current,mode:cfg.targetMode,minimumSamples:500,maximumSamples:Number(cfg.observationWindow)});
      // Demo exploration requests quotes for every digit so the independent Python ranking can choose among real, current broker prices. This is not a live-money signal.
      const digits=accountRef.current?.account_type==='demo'?([0,1,2,3,4,5,6,7,8,9] as SniperDigit[]):ranked.rankings.map(r=>r.digit);
      if(!digits.length){setProposalEngineStatus('BLOCKED');const exhausted=recordUnqualifiedCycle('no_ranked_digits');if(exhausted)stop('Three bounded checks returned no ranked digits · session stopped. No purchase was sent.');else setStatus('No ranked digits in this evidence window · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');}
      if(digits.length){const cycle:ProposalCycle={digits,pending:new Set(),proposals:{},epoch};cycleRef.current=cycle;setProposalEngineStatus('CHECKING');
       if(proposalTimerRef.current!==null)window.clearTimeout(proposalTimerRef.current);
       proposalTimerRef.current=window.setTimeout(()=>{const pending=cycleRef.current;if(!pending)return;pending.pending.forEach(id=>reqTypeRef.current.delete(id));cycleRef.current=null;proposalTimerRef.current=null;setProposalEngineStatus('BLOCKED');const exhausted=recordUnqualifiedCycle('proposal_timeout');if(exhausted)stop('Three bounded target checks expired without a valid quote · session stopped. No purchase was sent.');else setStatus('Proposal validation timed out · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');},8000);
       for(const target of digits){logEvent('proposal_requested',{digit:target,market:cfg.symbol,stake:Number(cfg.stake),duration:1,duration_unit:'t'});const id=send(buildDigitMatchProposalRequest({symbol:cfg.symbol,stake:Number(cfg.stake),currency:currencyRef.current,digit:target}),{type:'proposal',digit:target,market:cfg.symbol});if(id!==null)cycle.pending.add(id);}
       if(!cycle.pending.size){cycleRef.current=null;setProposalEngineStatus('BLOCKED');if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}const exhausted=recordUnqualifiedCycle('proposal_request_not_accepted');if(exhausted)stop('Three bounded target checks could not obtain valid quotes · session stopped. No purchase was sent.');else setStatus('No valid proposal request was accepted · bounded check '+scanBudgetRef.current.consecutiveNoSignalCycles+'/3.');}else setStatus('Sniper analysis complete · validating fresh Digit Match quotes for targets '+digits.join(', ') +'.');
      }
     }
    }
    if(message.msg_type==='proposal'&&meta?.type==='proposal'){
     reqTypeRef.current.delete(req);
     const cycle=cycleRef.current;if(!cycle)return;
     const p=message.proposal,digit=meta.digit!;
     if(p&&p.id){const requestedMarket=meta.market||settingsRef.current.symbol;const quoteMarket=String(p.underlying_symbol||p.underlying||requestedMarket);const returnedType=p.contract_type==null?'DIGITMATCH':String(p.contract_type);const returnedBarrier=p.barrier==null?digit:p.barrier;cycle.proposals[digit]={id:String(p.id),contract_type:returnedType,underlying_symbol:quoteMarket,barrier:returnedBarrier,ask_price:p.ask_price,payout:p.payout,spot_time:p.spot_time,valid_to:p.valid_to};logEvent('proposal_received',{digit,market:quoteMarket,contract_type:returnedType,barrier:returnedBarrier,ask_price:p.ask_price,payout:p.payout,metadata_inferred:{contract_type:p.contract_type==null,barrier:p.barrier==null,market:p.underlying_symbol==null&&p.underlying==null}});}
     cycle.pending.delete(req);
     if(cycle.pending.size===0){
      cycleRef.current=null;setProposalEngineStatus('READY');if(proposalTimerRef.current!==null){window.clearTimeout(proposalTimerRef.current);proposalTimerRef.current=null;}
      const result=analyzeSniperTargets({ticks:ticksRef.current,proposals:cycle.proposals,mode:settingsRef.current.targetMode,minimumSamples:500,maximumSamples:Number(settingsRef.current.observationWindow),symbol:settingsRef.current.symbol,stake:Number(settingsRef.current.stake)});
      const demoAccount=accountRef.current?.account_type==='demo';
      const demoTargetLimit=settingsRef.current.targetMode==='single'?1:settingsRef.current.targetMode==='two'?2:settingsRef.current.targetMode==='three'?3:3;
      // Demo mode is a controlled execution test: require a fresh, exact broker quote and fresh Python ranking,
      // but do not pretend a historical holdout threshold proves a predictive edge.
      const candidateTargets=demoAccount
       ?(settingsRef.current.autoTargetSelection
          ?result.rankings.filter(item=>item.breakEvenProbability!==null).sort((a,b)=>b.trainingRate-a.trainingRate||b.historicalFrequency-a.historicalFrequency)
          :result.rankings.filter(item=>settingsRef.current.manualTargets.includes(item.digit)&&item.breakEvenProbability!==null))
       :settingsRef.current.autoTargetSelection?result.selectedTargets
          :result.rankings.filter(item=>settingsRef.current.manualTargets.includes(item.digit)&&item.eligible);
      setAnalysis({...result,selectedTargets:candidateTargets.slice(0,demoTargetLimit)});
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
      if(!runningRef.current)return;
       if(!settingsRef.current.autoExecution){stop('Target analysis complete · Automatic execution is OFF. Session stopped; no purchase was sent. Enable automatic execution only when you are ready to trade.');return;}
      const open=contractsRef.current.size+pendingBuysRef.current.size;
      const limit=Math.max(1,Math.min(5,Number(settingsRef.current.maxConcurrent)||1));
      const remainingTrades=Math.max(0,Number(settingsRef.current.maxTradesPerSession)-tradesPlacedRef.current-pendingBuysRef.current.size);
      const selectedTargets=accountRef.current?.account_type==='demo'?candidateTargets:candidateTargets.slice(0,Math.max(0,Math.min(limit-open,remainingTrades)));
      const unitStake=Number(settingsRef.current.stake);
      const plannedEntries=Math.min(selectedTargets.length,Math.max(0,Math.min(limit-open,remainingTrades)));
      const totalExposure=(open+plannedEntries)*unitStake;
      if(!Number.isFinite(unitStake)||unitStake<=0||availableBalanceRef.current===null||totalExposure>availableBalanceRef.current){
       logEvent('risk_limit_reached',{reason:'balance_or_exposure',requested_exposure:totalExposure,balance:availableBalanceRef.current});stop('Risk gate blocked purchases: invalid stake, unavailable balance or exposure exceeds account balance. Session stopped; no purchase was sent.');return;
      }
      void (async()=>{
       let pythonReport:{ranked_candidates:number[];digit_statistics:Array<{digit:number;ranking_score:number}>;selection_epoch:number;sample_count:number;data_fresh:boolean}|null=null;
       try{
        const pendingAnalysis=pythonAnalysisPromiseRef.current;
        pythonReport=pendingAnalysis?await pendingAnalysis:pythonAnalysisRef.current;
       }catch(error){
        stop('Unified Python analysis is unavailable · no purchase was sent. Check the Python engine connection.');
        setError(error instanceof Error?error.message:'Python analysis must be online before Sniper can execute.');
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
       const executionSlots=Math.max(0,Math.min(limit-open,remainingTrades));
       const pythonQualified=selectedTargets.filter(target=>settingsRef.current.autoTargetSelection?pythonTop.has(target.digit):pythonObserved.has(target.digit))
        .slice(0,executionSlots);
       if(accountRef.current?.account_type==='demo')setAnalysis(previous=>({...previous,selectedTargets:pythonQualified}));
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
         const outcome=await response.json() as {order_submitted?:boolean;contract_id?:string|number;order?:{order_id?:string;status?:string};buy_price?:number;payout?:number;proposal?:{ask_price?:number};message?:unknown;detail?:unknown};
         if(!response.ok){
          pendingBuysRef.current.delete(buyReq);
          if(pendingBuysRef.current.size===0&&buyTimerRef.current!==null){window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;}
          logEvent('buy_failed',{digit:target.digit,http_status:response.status,reason:formatSniperError(outcome.message??outcome.detail,'Python risk/execution rejected')});
          if(response.status>=500){markExecutionUncertain('Python execution service was interrupted · reconcile Deriv history before restarting.');return;}
          stop('Python risk/execution engine rejected this entry · no retry will be attempted.');
          setError(formatSniperError(outcome.message??outcome.detail,'Python execution rejected the order.'));
          return;
         }
         const id=Number(outcome.contract_id),orderId=String(outcome.order?.order_id||'');
         if(outcome.order_submitted!==true||!Number.isSafeInteger(id)||id<=0||!orderId){
          pendingBuysRef.current.delete(buyReq);
          if(outcome.order?.status==='UNKNOWN'||outcome.order?.status==='SUBMITTING'){
           markExecutionUncertain('Python recorded an uncertain BUY outcome · reconcile Deriv history before restarting.');
          }else{
           stop('Python did not confirm a broker contract ID · no automatic retry will be made.');
           setError(formatSniperError(outcome.message,'No confirmed Deriv contract was returned.'));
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
       else if(runningRef.current)stop('No target passed the final risk and quote checks · session stopped. No purchase was sent.');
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
   ws.onerror=()=>{setConnected(false);setFeedState('ERROR');if(pendingBuysRef.current.size>0)markExecutionUncertain('Connection failed while a purchase was unconfirmed. Check Deriv history before restarting.');else stop('Deriv WebSocket error · new purchases disabled.');setError('Connection error. Reconnect before trading again.');};
   ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);setFeedState('WAITING');logEvent('connection_lost',{market:settingsRef.current.symbol});if(pendingBuysRef.current.size>0)markExecutionUncertain('Connection closed with an unconfirmed purchase. Check Deriv history before restarting.');else stop('Connection closed · new purchases disabled. Reconnect before restarting.');};
  }catch(e){setConnected(false);setError(e instanceof Error?e.message:'Could not connect Deriv account.');}
 },[accountMode,currency,send]);

 useEffect(()=>{return()=>{runningRef.current=false;socketRef.current?.close();socketRef.current=null;};},[]);
 useEffect(()=>{if(connected&&activeMarketRef.current!==symbol)requestMarket(symbol);},[symbol,connected]);
 useEffect(()=>{
  if(!connected)return;
  const timer=window.setInterval(()=>{
   const now=Date.now();
   if(!activeMarketRef.current||now-lastTickAtRef.current<15000||now-lastTickRecoveryAtRef.current<20000)return;
   lastTickRecoveryAtRef.current=now;
   if(runningRef.current)stop('Live Deriv tick feed stalled · session paused and no new purchases will be sent. Reconnect or wait for fresh ticks before restarting.');
   setFeedState('STALLED');
   setStatus('Live tick feed stalled · safely resubscribing to '+activeMarketRef.current+'. Trading remains paused until fresh ticks arrive.');
   const market=activeMarketRef.current;
   if(subscriptionRef.current)send({forget:subscriptionRef.current});else send({forget_all:'ticks'});
   subscriptionRef.current='';
   lastTickAtRef.current=now;
   send({ticks:market,subscribe:1},{type:'ticks',market});
  },5000);
  return()=>window.clearInterval(timer);
 },[connected,send]);
 const start=async()=>{
  if(!connected||!account){setError('Connect an authorized Deriv account first.');return;}
  if(executionUncertainRef.current){setError('Execution is locked until you verify Deriv contract history and acknowledge reconciliation.');return;}
  if(pendingBuysRef.current.size>0){setError('An earlier purchase is unconfirmed. Reconcile Deriv contract history before restarting.');return;}
  if(contractsRef.current.size>0){setError('Wait for every open contract to settle before starting a new session.');return;}
  if(accountMode!=='demo'||account.account_type!=='demo'){setError('This ranked-target workflow is Demo-only. Select and connect a Deriv Demo account.');return;}
  if(!contractAvailableRef.current){setError('Deriv has not confirmed DIGITMATCH availability for this market.');return;}
  if(ticksRef.current.length<500){setError('Waiting for at least 500 verified market ticks. Current evidence: '+ticksRef.current.length+'/500. The bot will not start an endless analysis session.');setStatus('Market history is incomplete · wait for 500 verified ticks, then press START BOT.');return;}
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
 const ranked=analysis.rankings;
 const wins=history.filter(t=>t.profit>0).length,losses=history.filter(t=>t.profit<0).length;

 return (
  <main className='smart-trader sniper-smart-trader'>
   <header className='smart-trader__hero'>
    <div className='smart-trader__brand'><div className='smart-trader__brand-mark'>S7</div><div><small>SEVEN 7 · AI TRADING WORKSPACE</small><h1>SNIPER MATCHES</h1><p>Smart Trader dashboard · Digit Match Demo trading</p></div></div>
    <nav className='diamond-dashboard__nav'><Link to='/'>Platform Home</Link><span className='smart-trader__live-pill'><i />{connected?'DERIV CONNECTED':'NOT CONNECTED'}</span></nav>
   </header>
   <section className='smart-trader__account'>
    <div><small>DERIV DEMO ACCOUNT BALANCE</small><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong><span>{account?account.account_id:'Connect a Demo account'}</span></div>
    <div className='smart-trader__account-actions'><button className='smart-trader__connect-btn' onClick={()=>void connect()} disabled={connected}>{connected?'CONNECTED':'CONNECT DERIV'}</button><b>{feedState}</b></div>
   </section>
   <section className='diamond-dashboard__purple'>
    <div className='diamond-dashboard__configuration'><div className='smart-trader__ticket'>
     <div className='smart-trader__ticket-head'><span>SM</span><div><small>TRADE SETTINGS</small><h2>Sniper Matches ticket</h2></div></div>
     <label>VOLATILITY MARKET<select value={symbol} disabled={running} onChange={e=>setSymbol(e.target.value)}>{SNIPER_MARKETS.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
     <label>STAKE ({currency})<input type='number' min='0.35' step='0.01' value={stake} disabled={running} onChange={e=>setStake(e.target.value)}/></label>
     <div className='smart-trader__barriers'>
      <label>TAKE PROFIT ({currency})<input type='number' min='0.01' step='0.01' value={takeProfit} disabled={running} onChange={e=>setTakeProfit(e.target.value)}/></label>
      <label>STOP LOSS ({currency})<input type='number' min='0.01' step='0.01' value={stopLoss} disabled={running} onChange={e=>setStopLoss(e.target.value)}/></label>
     </div>
     <label>RANKING TARGETS<select value={targetMode} disabled={running} onChange={e=>setTargetMode(e.target.value as TargetMode)}><option value='single'>Best 1 target</option><option value='two'>Best 2 targets</option><option value='three'>Best 3 targets</option><option value='adaptive'>Adaptive</option></select></label>
     <label>MAXIMUM TRADES PER SESSION<input type='number' min='1' max='100' value={maxTradesPerSession} disabled={running} onChange={e=>setMaxTradesPerSession(e.target.value)}/></label>
     <p className='smart-trader__quote-status'>Demo-only · fixed stake · one-tick Digit Match · fresh Deriv quote and risk approval required for each order.</p>
    </div></div>
    <div className='diamond-dashboard__run-controls'><div className='smart-trader__actions'><button className='smart-trader__start-btn' onClick={()=>void start()} disabled={!connected||running}>▶ START BOT</button><button className='smart-trader__stop-btn' onClick={stopButton} disabled={!running}>■ STOP</button></div></div>
    {error&&<p role='alert' className='diamond-dashboard__error'>{error}</p>}
    <div className='smart-trader__trade-status' role='status' aria-live='polite'>{status}</div>
   </section>
   <section className='diamond-dashboard__white-panel'>
    <div className='diamond-dashboard__stats'>
     <article><small>VERIFIED TICKS</small><strong>{ticksRef.current.length}/500</strong></article>
     <article><small>OPEN CONTRACTS</small><strong>{trades.length}</strong></article>
     <article><small>SESSION NET P/L</small><strong className={net>=0?'positive':'negative'}>{net>=0?'+':''}{net.toFixed(2)} {currency}</strong></article>
    </div>
    <section className='smart-trader__chart-wrap'><div className='smart-trader__section-head'><div><small>LIVE DERIV MARKET</small><h2>{symbol}</h2></div><strong>{latestQuote||'—'}</strong></div><div className='smart-trader__market-ticker'><small>LIVE LAST DIGIT</small><strong>{analysis.latestDigit??tickDigits[tickDigits.length-1]??'—'}</strong><span>{feedState==='LIVE'?'LIVE TICK STREAM':feedState}</span><p>Live price and verified last-digit observations.</p></div></section>
    <section className='smart-trader__chart-wrap'><div className='smart-trader__section-head'><div><small>AI RANKED DIGIT TARGETS</small><h2>BEST MATCH TARGETS</h2></div><strong>{analysis.selectedTargets.length} qualified</strong></div>
     <div className='sniper-smart-trader__digits'>{ranked.slice(0,10).map((r,index)=><article key={r.digit} className={r.eligible?'is-qualified':''}><small>#{index+1}</small><strong>{r.digit}</strong><span>{(r.historicalFrequency*100).toFixed(1)}% history</span><em>{r.eligible?'QUALIFIED':'OBSERVING'}</em></article>)}</div>
     <p className='smart-trader__empty'>Historical frequency is a ranking measure, not a guaranteed prediction. Purchases require independent forward-test, fresh quote, payout and risk checks.</p>
    </section>
    <section className='sniper-smart-trader__engine' aria-live='polite'>
     <div className='smart-trader__monitor-head'><div><small>LIVE INTELLIGENCE</small><h2>SNIPER TARGET ANALYSIS ENGINE</h2></div><span>{running?'ENGINE ACTIVE':'READY WHEN STARTED'}</span></div>
     <div className='sniper-smart-trader__engine-grid'>
      <article><small>PYTHON ANALYSIS ENGINE</small><strong>{pythonEngineStatus}</strong><span>{pythonAnalysisRef.current?pythonAnalysisRef.current.sample_count+' verified observations':'Waiting for a fresh analysis report'}</span></article>
      <article><small>DERIV PROPOSAL ENGINE</small><strong>{proposalEngineStatus}</strong><span>{analysis.selectedTargets.length+' qualified targets selected'}</span></article>
      <article><small>LIVE FORWARD TEST</small><strong>{forwardStats.reduce((n,item)=>n+item.observations,0)} checks</strong><span>Outcomes measured after target selection</span></article>
     </div>
     <div className='sniper-smart-trader__forward'>
      <b>FORWARD-TEST DIGIT PERFORMANCE</b>
      <div>{forwardStats.map(item=><span key={item.digit} className={(item.rate!==null&&item.rate>=0.1)?'is-positive':''}><strong>{item.digit}</strong><small>{item.observations?Math.round((item.rate||0)*100)+'%':'—'}</small></span>)}</div>
     </div>
     <p className='smart-trader__empty'>The engine ranks targets using Python analysis, chronological holdout testing and live Deriv quotes. It requests a purchase only after all checks pass. A waiting or blocked status displays the actual gate; it does not mean the engine is frozen.</p>
    </section>
    <section className='smart-trader__monitor'><div className='smart-trader__monitor-head'><div><small>DERIV CONFIRMED</small><h2>ACTIVE CONTRACTS</h2></div><span className={trades.length?'open':''}>{trades.length} OPEN</span></div>
     {trades.length?trades.map(t=><div className='smart-trader__contract-grid' key={t.contractId}><div><small>CONTRACT</small><b>{t.contractId}</b></div><div><small>MATCH DIGIT</small><b>{t.digit}</b></div><div><small>STAKE</small><b>{t.stake.toFixed(2)} {currency}</b></div></div>):<p className='smart-trader__empty'>No broker-confirmed contracts are open.</p>}
    </section>
    <section className='smart-trader__history'><div className='smart-trader__monitor-head'><div><small>SETTLED CONTRACTS</small><h2>TRADING HISTORY</h2></div><span>{history.length} RECORDS</span></div>
     {history.length?<div className='smart-trader__history-list'>{history.slice(0,12).map(t=><div key={t.contractId}><span>Digit {t.digit} · {t.status}</span><strong className={t.profit>=0?'positive':'negative'}>{t.profit>=0?'+':''}{t.profit.toFixed(2)} {currency}</strong><b>#{t.contractId}</b></div>)}</div>:<p className='smart-trader__empty'>Settled Demo contracts will appear here.</p>}
    </section>
   </section>
   <footer className='smart-trader__footer'><span>SEVEN 7 · SNIPER MATCHES</span><span>DEMO EXECUTION ONLY</span><p>Stop blocks new orders. Open contracts remain monitored until Deriv confirms settlement.</p></footer>
  </main>
 );
}


type SniperDashboardBoundaryState={error:Error|null};
class SniperDashboardErrorBoundary extends React.Component<React.PropsWithChildren,SniperDashboardBoundaryState>{
 state:SniperDashboardBoundaryState={error:null};
 static getDerivedStateFromError(error:Error):SniperDashboardBoundaryState{return {error};}
 componentDidCatch(error:Error,info:React.ErrorInfo){console.error('[Sniper Matches] Dashboard render failed after an interaction.',error,info.componentStack);}
 render(){
  if(this.state.error){
   return <main className='smart-trader sniper-smart-trader' role='alert' style={{minHeight:'60vh',padding:24,color:'#172033',background:'#f7f9fc'}}>
    <h1>Sniper Matches paused safely</h1>
    <p>The dashboard encountered a display error. No new purchase can be initiated from this screen.</p>
    <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:12,borderRadius:10,background:'#fff',border:'1px solid #dce5ef'}}>{this.state.error.message}</pre>
    <button type='button' onClick={()=>window.location.reload()} style={{padding:'12px 18px',border:0,borderRadius:10,background:'#4338ca',color:'#fff',fontWeight:800}}>Reload Sniper Matches</button>
   </main>;
  }
  return this.props.children;
 }
}
export default function SniperDigitMatchDashboard(){
 return <SniperDashboardErrorBoundary><SniperDigitMatchDashboardContent/></SniperDashboardErrorBoundary>;
}
