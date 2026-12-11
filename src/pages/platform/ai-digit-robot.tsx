import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { recordSettledDerivTrade } from '@/trading/client-trade-journal';
import './ai-digit-robot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type Tick = { quote:number; epoch:number; digit:number; pip:number };
type MarketState = { quote:number|null; pip:number; history:Tick[]; connected:boolean };
type Candle = { open:number; high:number; low:number; close:number; firstEpoch:number };
type DerivCandle = { epoch:number; open:number; high:number; low:number; close:number };
type ContractChoice = 'AUTO'|'OVER2'|'OVER3'|'OVER4'|'OVER5'|'OVER6'|'OVER7'|'OVER8'|'OVER9'|'UNDER0'|'UNDER1'|'UNDER2'|'UNDER3'|'UNDER4'|'UNDER5'|'UNDER6'|'UNDER7'|'UNDER8'|'UNDER9';
type Stage = 'idle'|'proposal'|'buy'|'contract';
type Trade = { contractId:string; contractType:string; barrier?:number; stake:number; payout:number; openedAt:number };
type HistoryTrade = Trade & { profit:number; status:'won'|'lost'|'sold'; settledAt:number };
type RequestMeta = { type:'proposal'|'buy'; choice:ContractChoice; epoch:number };
const emptyMarket = ():MarketState => ({quote:null,pip:2,history:[],connected:false});
const contractOptions:{value:ContractChoice;label:string}[] = [
 {value:'AUTO',label:'AI fixed strategy'},
 ...[2,3,4,5,6,7].map(n=>({value:('OVER'+n) as ContractChoice,label:'Over '+n})),
 ...[1,2,3,4,5,6,7,8,9].map(n=>({value:('UNDER'+n) as ContractChoice,label:'Under '+n}))
];
function digitOf(quote:number,pip:number){const digits=quote.toFixed(pip).replace(/[^0-9]/g,'');return Number(digits.slice(-1));}
function matches(digit:number,choice:ContractChoice){
 if(choice.startsWith('OVER'))return digit>Number(choice.slice(4));
 if(choice.startsWith('UNDER'))return digit<Number(choice.slice(5));
 return false;
}
function outcomeRate(history:Tick[],choice:ContractChoice){return history.length?history.filter(t=>matches(t.digit,choice)).length/history.length*100:0;}
function digitRecognitionEngine(tick:Tick){return digitOf(tick.quote,tick.pip);}
function digitProcessingEngine(history:Tick[]){return history.slice(-100).map(tick=>({...tick,digit:digitRecognitionEngine(tick)}));}
function fetchingTicksEngine(socket:WebSocket,symbol:string){if(socket.readyState!==WebSocket.OPEN)return false;socket.send(JSON.stringify({ticks_history:symbol,count:100,end:'latest',style:'ticks',subscribe:1}));return true;}
function repetitionPatternsEngine(history:Tick[]){
 const digits=history.slice(-12).map(t=>t.digit);let repeated=1;
 for(let i=digits.length-1;i>0&&digits[i]===digits[i-1];i--)repeated++;
 return {lastDigit:digits[digits.length-1]??null,repeatStreak:repeated,sequence:digits.join('')};
}
function dataProcessorEngine(history:Tick[]){
 const counts=Array.from({length:10},(_,digit)=>history.filter(t=>t.digit===digit).length);
 const total=history.length;const percentages=counts.map(count=>total?count/total*100:0);
 return {counts,percentages,total,highest:Math.max(0,...counts),lowest:total?Math.min(...counts):0};
}
function metricsEngine(history:Tick[]){
 const rows=history.slice(-30);const up=rows.slice(1).filter((t,i)=>t.quote>=rows[i].quote).length;
 const down=Math.max(0,rows.length-1-up);
 return {upTicks:up,downTicks:down,direction:up===down?'FLAT':up>down?'UP':'DOWN',momentum:rows.length>1?Math.abs(up-down)/(rows.length-1)*100:0};
}
function digitPickerAlgorithmsEngine(history:Tick[]){
 const choices:ContractChoice[]=['OVER2','OVER3','OVER4','OVER5','OVER6','OVER7','OVER8','OVER9','UNDER0','UNDER1','UNDER2','UNDER3','UNDER4','UNDER5','UNDER6','UNDER7','UNDER8','UNDER9'];
 const recent=history.slice(-30),base=history.slice(-100),repetition=repetitionPatternsEngine(history);
 const scored=choices.map(choice=>{
  const theoretical=choice.startsWith('OVER')?(9-Number(choice.slice(4)))*10:Number(choice.slice(5))*10;
  const longEdge=outcomeRate(base,choice)-theoretical,shortEdge=outcomeRate(recent,choice)-theoretical;
  const repeatPenalty=repetition.repeatStreak>=3&&choice==='UNDER'+repetition.lastDigit?2:0;
  return {choice,score:longEdge*.55+shortEdge*.45-repeatPenalty,rate:outcomeRate(base,choice)};
 });
 return scored.sort((a,b)=>b.score-a.score)[0]||{choice:'OVER2' as ContractChoice,score:0,rate:70};
}
function digitProcessorEngine(history:Tick[]){
 const rows=digitProcessingEngine(history),last=rows[rows.length-1];
 if(last&&digitRecognitionEngine(last)!==last.digit)return null;
 const distribution=dataProcessorEngine(rows);
 return {prediction:distribution.counts.map((count,digit)=>({digit,count})).sort((a,b)=>b.count-a.count)[0]?.digit??null,
  metrics:metricsEngine(rows),repetition:repetitionPatternsEngine(rows),picker:digitPickerAlgorithmsEngine(rows),distribution};
}
// Background-only diagnostics. These functions describe the bounded live sample;
// they never select or alter the contract used by the existing execution path.
function processingSystemEngine(history:Tick[]){
 const valid=history.filter(t=>Number.isFinite(t.quote)&&Number.isFinite(t.epoch)&&Number.isInteger(t.digit)&&t.digit>=0&&t.digit<=9)
  .sort((a,b)=>a.epoch-b.epoch);
 const unique=valid.filter((tick,index)=>index===0||tick.epoch!==valid[index-1].epoch);
 return unique.slice(-1000);
}
function sniperTimingEngine(history:Tick[],now=Math.floor(Date.now()/1000)){
 const last=history[history.length-1],age=last?now-last.epoch:Infinity;
 return {fresh:Boolean(last&&age>=-2&&age<=5),ageSeconds:Number.isFinite(age)?age:null};
}
function sniperTargetAnalysisEngine(history:Tick[],existingChoice:ContractChoice){
 const last=history[history.length-1];
 return {choice:existingChoice,lastDigit:last?.digit??null,observedRate:outcomeRate(history,existingChoice)};
}
function aiPredictionEngine(history:Tick[]){
 const distribution=dataProcessorEngine(history);
 return {mode:'DESCRIPTIVE_ONLY' as const,observations:distribution.total,frequencies:distribution.percentages,
  nextDigitPrediction:null as number|null,reason:'No next-digit guess is produced; only observed Deriv data is summarized.'};
}
function edgeAnalysisEngine(history:Tick[],existingChoice:ContractChoice){
 const observed=outcomeRate(history,existingChoice);
 const theoretical=existingChoice.startsWith('OVER')?(9-Number(existingChoice.slice(4)))*10:Number(existingChoice.slice(5))*10;
 return {observedRate:observed,theoreticalFrequency:theoretical,sampleDifference:observed-theoretical,
  verifiedPayoutEdge:false,reason:'Frequency deviation is descriptive only; no payout-adjusted profitability is inferred.'};
}
function backgroundEnginePipeline(history:Tick[],existingChoice:ContractChoice){
 const processed=processingSystemEngine(history);
 const recognition=processed.every(tick=>digitRecognitionEngine(tick)===tick.digit);
 const digits=digitProcessingEngine(processed);
 return {processedCount:processed.length,recognition,valid:processed.length>0&&recognition,
  timing:sniperTimingEngine(processed),target:sniperTargetAnalysisEngine(processed,existingChoice),
  prediction:aiPredictionEngine(processed),edge:edgeAnalysisEngine(processed,existingChoice),
  repetition:repetitionPatternsEngine(processed),metrics:metricsEngine(processed),picker:digitPickerAlgorithmsEngine(processed),
  processing:digits.length===processed.length?'READY':'CHECK'};
}
function chooseBest(history:Tick[]):ContractChoice{return digitPickerAlgorithmsEngine(history).choice;}
function mapAiSignalToContract(signal:ContractChoice):ContractChoice{
 if(signal.startsWith('OVER'))return signal==='OVER6'?'OVER3':'OVER2';
 const barrier=Number(signal.slice(5));
 if(barrier>=8)return 'UNDER9';
 if(barrier>=6)return 'UNDER8';
 if(barrier>=4)return 'UNDER7';
 return 'UNDER8';
}
function contractDetails(choice:ContractChoice){
 if(choice.startsWith('OVER'))return {contract_type:'DIGITOVER',barrier:Number(choice.slice(4))};
 if(choice.startsWith('UNDER'))return {contract_type:'DIGITUNDER',barrier:Number(choice.slice(5))};
 return null;
}
function labelFor(choice:ContractChoice){return contractOptions.find(x=>x.value===choice)?.label||choice;}
const money=(value:number,currency:string)=>(value>0?'+':'')+value.toFixed(2)+' '+currency;

export default function AiDigitRobot(){
 const [market,setMarket]=useState('R_25');
 const [markets,setMarkets]=useState<Record<string,MarketState>>(()=>Object.fromEntries(MARKETS.map(m=>[m,emptyMarket()])));
 const [mode,setMode]=useState<'ai'|'manual'>('ai');
 const [accountMode,setAccountMode]=useState<'demo'|'real'>('demo');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [connected,setConnected]=useState(false);
 const [feedStatus,setFeedStatus]=useState('Connecting to Deriv market feed…');
 const [feedTickAt,setFeedTickAt]=useState<number|null>(null);
 const [connecting,setConnecting]=useState(false);
 const [balance,setBalance]=useState<number|null>(null);
 const [currency,setCurrency]=useState('USD');
 const [contract,setContract]=useState<ContractChoice>('AUTO');
 const [stake,setStake]=useState('5.00');
 const [stopLoss,setStopLoss]=useState('20');
 const [martingale,setMartingale]=useState(false);
 const [takeProfit,setTakeProfit]=useState('30');
 const [tradeLimit,setTradeLimit]=useState('10');
 const [running,setRunning]=useState(false);
 const [stage,setStage]=useState<Stage>('idle');
 const [status,setStatus]=useState('Connect a Deriv account to enable trading.');
 const [error,setError]=useState('');
 const [settingsOpen,setSettingsOpen]=useState(true);
 const [sampleSize,setSampleSize]=useState('200');
 const [chartGranularity,setChartGranularity]=useState(60);
 const [derivCandles,setDerivCandles]=useState<DerivCandle[]>([]);
 const chartRequestIdRef=useRef(700000);
 const chartSubscriptionIdRef=useRef<string|null>(null);
 const chartMarketRef=useRef(market);
 const chartGranularityRef=useRef(chartGranularity);
 chartMarketRef.current=market;chartGranularityRef.current=chartGranularity;
 const [history,setHistory]=useState<HistoryTrade[]>([]);
 const [net,setNet]=useState(0);
 const [tradeCount,setTradeCount]=useState(0);
 const [wins,setWins]=useState(0);
 const [losses,setLosses]=useState(0);
 const [lastResult,setLastResult]=useState<'WIN'|'LOSS'|null>(null);
 const [targetCompleteOpen,setTargetCompleteOpen]=useState(false);
 const lossStreakRef=useRef(0);
 const publicSocket=useRef<WebSocket|null>(null);
 const publicReconnectTimer=useRef<number|null>(null);
 const publicPingTimer=useRef<number|null>(null);
 const publicSubscribeTimer=useRef<number|null>(null);
 const publicRetryCount=useRef(0);
 const tradePingTimer=useRef<number|null>(null);
 const tradeSocket=useRef<WebSocket|null>(null);
 const accountRef=useRef<DerivAccount|null>(null);
 const requestIdRef=useRef(0);
 const requestMetaRef=useRef(new Map<number,RequestMeta>());
 const settingsRef=useRef({market,stake,stopLoss,takeProfit,tradeLimit,martingale,contract,mode,accountMode});
 settingsRef.current={market,stake,stopLoss,takeProfit,tradeLimit,martingale,contract,mode,accountMode};
 const runningRef=useRef(false);
 const stageRef=useRef<Stage>('idle');
 const balanceRef=useRef<number|null>(null);
 const currencyRef=useRef('USD');
 const activeTradeRef=useRef<Trade|null>(null);
 const pendingProposalRef=useRef<any>(null);
 const pendingBuyRef=useRef<number|null>(null);
 const lastEntryEpochRef=useRef(0);
 const lastAnalyzedEpochRef=useRef(0);
 const tradeCountRef=useRef(0);
 const netRef=useRef(0);
 const martingaleStakeRef=useRef(0);
 const uncertainRef=useRef(false);
 const buyTimerRef=useRef<number|null>(null);
 const settlementTimerRef=useRef<number|null>(null);
 const winAudioRef=useRef<HTMLAudioElement|null>(null);
 const lossAudioRef=useRef<HTMLAudioElement|null>(null);
 const selected=markets[market]||emptyMarket();
 const latest=selected.history[selected.history.length-1];
 const analysisHistory=useMemo(()=>selected.history.slice(-Number(sampleSize)),[selected.history,sampleSize]);
 const distribution=useMemo(()=>Array.from({length:10},(_,digit)=>analysisHistory.filter(t=>t.digit===digit).length),[analysisHistory]);
 const sample=analysisHistory.length;

 const chosen=contract==='AUTO'?chooseBest(analysisHistory):contract;
 const chosenExecution=mapAiSignalToContract(chosen);
 const chosenRate=outcomeRate(analysisHistory,chosen);
 const highestFrequency=Math.max(0,...distribution);
 const lowestFrequency=sample?Math.min(...distribution):0;
 const liveAnalysis=useMemo(()=>digitProcessorEngine(analysisHistory),[analysisHistory]);
 const backgroundDiagnostics=useMemo(()=>backgroundEnginePipeline(analysisHistory,chosen),[analysisHistory,chosen]);

 const send=useCallback((payload:Record<string,unknown>,meta?:RequestMeta)=>{
  const ws=tradeSocket.current;if(!ws||ws.readyState!==WebSocket.OPEN)return null;
  const req_id=++requestIdRef.current;if(meta)requestMetaRef.current.set(req_id,meta);
  try{ws.send(JSON.stringify({...payload,req_id}));return req_id;}catch{requestMetaRef.current.delete(req_id);return null;}
 },[]);
 const setStageSafe=(next:Stage)=>{stageRef.current=next;setStage(next);};
 const stop=(message:string)=>{runningRef.current=false;setRunning(false);setStatus(message);if(stageRef.current==='proposal')setStageSafe('idle');};
 const playResultSound=(won:boolean)=>{const audio=won?winAudioRef.current:lossAudioRef.current;if(!audio)return;audio.currentTime=0;void audio.play().catch(()=>undefined);};
 useEffect(()=>{winAudioRef.current=new Audio('/sounds/win.mp3');lossAudioRef.current=new Audio('/sounds/loss.mp3');winAudioRef.current.preload='auto';lossAudioRef.current.preload='auto';return()=>{winAudioRef.current?.pause();lossAudioRef.current?.pause();};},[]);

 useEffect(()=>{
  let disposed=false;
  const connectPublicFeed=()=>{
   if(disposed)return;
   setFeedStatus(publicRetryCount.current?'Reconnecting to Deriv market feed…':'Connecting to Deriv market feed…');
   const ws=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
   publicSocket.current=ws;
   ws.onopen=()=>{
    if(disposed||publicSocket.current!==ws)return;
    publicRetryCount.current=0;
    setFeedStatus('Connected · loading recent tick history for all 13 indices');
    let index=0;
    const subscribeNext=()=>{
     if(disposed||publicSocket.current!==ws||ws.readyState!==WebSocket.OPEN)return;
     if(index>=MARKETS.length){publicSubscribeTimer.current=null;return;}
     const symbol=MARKETS[index++];
     try{if(!fetchingTicksEngine(ws,symbol))throw new Error('socket unavailable');}
     catch{setFeedStatus('Could not request '+symbol+' history · reconnecting');}
     publicSubscribeTimer.current=window.setTimeout(subscribeNext,300);
    };
    subscribeNext();
    if(publicPingTimer.current!==null)window.clearInterval(publicPingTimer.current);
    publicPingTimer.current=window.setInterval(()=>{if(ws.readyState===WebSocket.OPEN){try{ws.send(JSON.stringify({ping:1}));}catch{/* close handler reconnects */}}},25000);
   };
   ws.onmessage=event=>{
    if(publicSocket.current!==ws)return;
    try{
     const msg=JSON.parse(String(event.data));
     if(Number(msg.req_id)===chartRequestIdRef.current&&Array.isArray(msg.candles)){
      const parsed:DerivCandle[]=msg.candles.map((item:any)=>({epoch:Number(item.epoch),open:Number(item.open),high:Number(item.high),low:Number(item.low),close:Number(item.close)}))
       .filter((item:DerivCandle)=>[item.epoch,item.open,item.high,item.low,item.close].every(Number.isFinite));
      setDerivCandles(parsed.slice(-80));
      if(msg.subscription?.id)chartSubscriptionIdRef.current=String(msg.subscription.id);
     }
     if(msg.msg_type==='ohlc'&&msg.ohlc){
      const item=msg.ohlc,symbol=String(item.symbol||'');
      const subscription=String(msg.subscription?.id||'');
      if((symbol&&symbol===chartMarketRef.current)||(!symbol&&subscription&&subscription===chartSubscriptionIdRef.current)){
       const next:DerivCandle={epoch:Number(item.epoch),open:Number(item.open),high:Number(item.high),low:Number(item.low),close:Number(item.close)};
       if([next.epoch,next.open,next.high,next.low,next.close].every(Number.isFinite)){
        setDerivCandles(previous=>{const index=previous.findIndex(row=>row.epoch===next.epoch);const updated=index>=0?previous.map((row,i)=>i===index?next:row):[...previous,next];return updated.sort((a,b)=>a.epoch-b.epoch).slice(-80);});
       }
       if(msg.subscription?.id)chartSubscriptionIdRef.current=String(msg.subscription.id);
      }
     }
     if(msg.error){
      const symbol=String(msg.echo_req?.ticks_history||msg.echo_req?.ticks||'market');
      setFeedStatus('Deriv feed rejected '+symbol+': '+String(msg.error.message||'subscription error'));
      return;
     }
     if(msg.msg_type==='history'&&msg.history){
      const symbol=String(msg.echo_req?.ticks_history||'');
      if(!MARKETS.includes(symbol))return;
      const prices=Array.isArray(msg.history.prices)?msg.history.prices:[];
      const times=Array.isArray(msg.history.times)?msg.history.times:[];
      const history:Tick[]=prices.map((raw:any,i:number)=>{
       const quote=Number(raw),epoch=Number(times[i]),pip=Math.max(0,Math.min(10,(String(raw).split('.')[1]||'').length));
       return {quote,epoch,pip,digit:digitOf(quote,pip)};
      }).filter((tick:Tick)=>Number.isFinite(tick.quote)&&Number.isFinite(tick.epoch)).sort((a:Tick,b:Tick)=>a.epoch-b.epoch);
      if(history.length){
       const last=history[history.length-1];
       setMarkets(old=>({...old,[symbol]:{quote:last.quote,pip:last.pip,connected:true,history:history.slice(-1000)}}));
       setFeedStatus('Tick history loaded · waiting for live updates across 13 indices');
      }
      return;
     }
     if(msg.msg_type!=='tick'||!msg.tick)return;
     const symbol=String(msg.tick.symbol||msg.echo_req?.ticks_history||msg.echo_req?.ticks||'');
     if(!MARKETS.includes(symbol))return;
     const quote=Number(msg.tick.quote),epoch=Number(msg.tick.epoch),reportedPip=Number(msg.tick.pip_size);
     const pip=Number.isInteger(reportedPip)&&reportedPip>=0&&reportedPip<=10?reportedPip:Math.max(0,Math.min(10,(String(msg.tick.quote).split('.')[1]||'').length));
     if(!Number.isFinite(quote)||!Number.isFinite(epoch))return;
     const tick={quote,epoch,pip,digit:digitOf(quote,pip)};
     setMarkets(old=>{
      const previous=old[symbol]||emptyMarket();
      if(previous.history.length&&previous.history[previous.history.length-1].epoch===epoch)return old;
      return {...old,[symbol]:{quote,pip,connected:true,history:[...previous.history,tick].slice(-1000)}};
     });
     setFeedTickAt(Date.now());setFeedStatus('Live · receiving Deriv ticks across subscribed indices');
    }catch{/* Ignore malformed feed messages without terminating the stream. */}
   };
   ws.onerror=()=>{if(publicSocket.current===ws)setFeedStatus('Deriv market feed error · reconnecting');};
   ws.onclose=(event)=>{
    if(publicSocket.current!==ws||disposed)return;
    publicSocket.current=null;
    if(publicPingTimer.current!==null){window.clearInterval(publicPingTimer.current);publicPingTimer.current=null;}
    if(publicSubscribeTimer.current!==null){window.clearTimeout(publicSubscribeTimer.current);publicSubscribeTimer.current=null;}
    setMarkets(old=>Object.fromEntries(Object.entries(old).map(([key,value])=>[key,{...value,connected:false}])));
    publicRetryCount.current+=1;const delay=Math.min(30000,1000*Math.pow(2,Math.min(publicRetryCount.current-1,5)));
    const closeDetail=event.reason?' · '+event.reason:'';
    setFeedStatus('Disconnected (code '+event.code+closeDetail+') · retrying in '+Math.ceil(delay/1000)+'s');
    if(runningRef.current)stop('Deriv market feed disconnected · trading paused until live ticks return.');
    publicReconnectTimer.current=window.setTimeout(connectPublicFeed,delay);
   };
  };
  connectPublicFeed();
  return()=>{
   disposed=true;
   if(publicReconnectTimer.current!==null)window.clearTimeout(publicReconnectTimer.current);
   if(publicPingTimer.current!==null)window.clearInterval(publicPingTimer.current);
   if(tradePingTimer.current!==null)window.clearInterval(tradePingTimer.current);
   if(buyTimerRef.current!==null)window.clearTimeout(buyTimerRef.current);
   if(settlementTimerRef.current!==null)window.clearTimeout(settlementTimerRef.current);
   publicSocket.current?.close();publicSocket.current=null;tradeSocket.current?.close();tradeSocket.current=null;
  };
 },[]);

 useEffect(()=>{
  const ws=publicSocket.current;
  if(!markets[market]?.connected||!ws||ws.readyState!==WebSocket.OPEN)return;
  if(chartSubscriptionIdRef.current)ws.send(JSON.stringify({forget:chartSubscriptionIdRef.current}));
  chartSubscriptionIdRef.current=null;setDerivCandles([]);
  const req_id=++chartRequestIdRef.current;
  ws.send(JSON.stringify({ticks_history:market,count:80,end:'latest',style:'candles',granularity:chartGranularity,subscribe:1,req_id}));
  return()=>{
   const active=publicSocket.current;
   if(chartSubscriptionIdRef.current&&active?.readyState===WebSocket.OPEN)active.send(JSON.stringify({forget:chartSubscriptionIdRef.current}));
   chartSubscriptionIdRef.current=null;
  };
 },[market,chartGranularity,markets[market]?.connected]);

 const connect=useCallback(async()=>{
  if(connecting||connected)return;
  setConnecting(true);setError('');
  try{
   let auth=getAuthInfo();
   if(!auth?.access_token){sessionStorage.setItem('seven7_strategy_return_to','/ai-digit-robot');await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});return;}
   if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){if(!auth.refresh_token)throw new Error('Deriv session expired. Authorize again.');auth=await refreshAccessToken(auth.refresh_token,APP_ID);}
   const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
   const selectedAccount=accounts.find(item=>item.account_type===settingsRef.current.accountMode);
   if(!selectedAccount)throw new Error('No authorized '+settingsRef.current.accountMode.toUpperCase()+' Deriv account was found.');
   const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,selectedAccount.account_id);
   const ws=new WebSocket(url);tradeSocket.current=ws;accountRef.current=selectedAccount;setAccount(selectedAccount);
   const lockKey='seven7-ai-digit-robot:'+selectedAccount.account_id;
   try{uncertainRef.current=localStorage.getItem(lockKey+':uncertain')==='1'||localStorage.getItem(lockKey+':pending-buy')==='1'||!!localStorage.getItem(lockKey+':open-contract');}catch{uncertainRef.current=false;}
   ws.onopen=()=>{if(tradeSocket.current!==ws)return;setConnected(true);setConnecting(false);setStatus('Authenticated Deriv '+selectedAccount.account_type.toUpperCase()+' account connected · loading balance and market contracts.');send({balance:1,subscribe:1});send({contracts_for:settingsRef.current.market});if(tradePingTimer.current!==null)window.clearInterval(tradePingTimer.current);tradePingTimer.current=window.setInterval(()=>{if(tradeSocket.current===ws&&ws.readyState===WebSocket.OPEN){try{ws.send(JSON.stringify({ping:1}));}catch{/* close handler reconnects */}}},25000);};
   ws.onmessage=event=>{
    if(tradeSocket.current!==ws)return;
    let msg:any;try{msg=JSON.parse(String(event.data));}catch{return;}
    const req=Number(msg.req_id),meta=requestMetaRef.current.get(req);
    if(msg.error){
     requestMetaRef.current.delete(req);
     if(meta?.type==='proposal'){setStageSafe('idle');pendingProposalRef.current=null;setStatus('Deriv rejected the proposal: '+(msg.error.message||'quote unavailable')+'. Waiting for a new tick.');}
     else if(meta?.type==='buy'||stageRef.current==='buy'){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('BUY response was ambiguous · trading locked until you reconcile Deriv history.');setError('Check Deriv transaction history before restarting.');}
     else setError(msg.error.message||'Deriv request failed.');
     return;
    }
    if(msg.msg_type==='portfolio'&&msg.portfolio){
     const openContracts=Array.isArray(msg.portfolio.contracts)?msg.portfolio.contracts:[];
     if(openContracts.length){setError('Deriv reports '+openContracts.length+' open contract(s). Safety lock remains active until they settle.');}
     else {
      const confirmed=window.confirm('Deriv reports no open contracts. Have you also checked transaction history for any recent unconfirmed purchase?');
      if(confirmed){try{localStorage.removeItem(lockKey+':uncertain');localStorage.removeItem(lockKey+':pending-buy');localStorage.removeItem(lockKey+':open-contract');uncertainRef.current=false;pendingBuyRef.current=null;activeTradeRef.current=null;setError('');setStatus('Portfolio is clear and transaction history was confirmed · ready to start.');}catch{setError('Could not clear the saved safety marker. Reconnect and check browser storage.');}}
     }
    }
    if(msg.msg_type==='balance'&&msg.balance){const value=Number(msg.balance.balance);if(Number.isFinite(value)){balanceRef.current=value;setBalance(value);}if(msg.balance.currency){currencyRef.current=String(msg.balance.currency);setCurrency(currencyRef.current);}}
    if(msg.msg_type==='contracts_for'){const available=msg.contracts_for?.available||[];const requested=contractDetails(chosen);const ok=requested&&available.some((item:any)=>item.contract_type===requested.contract_type);if(!ok)setStatus('Selected contract is not available for this market. No trade will be placed.');else setStatus('Deriv contracts checked · '+selectedAccount.account_type.toUpperCase()+' account ready.');}
    if(msg.msg_type==='proposal'&&meta?.type==='proposal'){
     requestMetaRef.current.delete(req);const q=msg.proposal;const current=settingsRef.current;
     if(!runningRef.current){setStageSafe('idle');setStatus('Stopped before quote returned · no purchase sent.');return;}
     const details=contractDetails(meta.choice),echo=msg.echo_req||{},ask=Number(q?.ask_price),payout=Number(q?.payout),now=Math.floor(Date.now()/1000);
     const returnedSymbol=String(q?.underlying_symbol||q?.symbol||echo.underlying_symbol||'');
     const returnedType=String(q?.contract_type||echo.contract_type||'');
     if(!q?.id||!details||returnedSymbol!==current.market||returnedType!==details.contract_type||!Number.isFinite(ask)||ask<=0||ask>(martingaleStakeRef.current>0?martingaleStakeRef.current:Number(current.stake))+0.000001||ask>(balanceRef.current||0)||!Number.isFinite(payout)||payout<=ask||(q.valid_to&&Number(q.valid_to)<=now)){
      setStageSafe('idle');setStatus('Quote validation failed · no purchase sent.');return;
     }
     const live=marketsRef.current[current.market]?.history||[];
     const latestTick=live[live.length-1];
     if(!latestTick||Date.now()/1000-latestTick.epoch>10||latestTick.epoch<meta.epoch){setStageSafe('idle');setStatus('Signal became stale while requesting the quote · waiting for a fresh tick.');return;}
     pendingProposalRef.current=q;setStageSafe('buy');
     try{localStorage.setItem(lockKey+':pending-buy','1');}catch{}
     const buyReq=send({buy:q.id,price:ask},{...meta,type:'buy'});
     if(buyReq===null){setStageSafe('idle');stop('BUY request could not be sent · no retry attempted.');return;}
     pendingBuyRef.current=buyReq;setStatus('Purchasing… Deriv quote validated; awaiting purchase confirmation.');
     if(buyTimerRef.current!==null)window.clearTimeout(buyTimerRef.current);
     buyTimerRef.current=window.setTimeout(()=>{if(pendingBuyRef.current===buyReq){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('BUY acknowledgement timed out · trading locked until Deriv history is checked.');setError('Do not retry until you confirm whether Deriv accepted the order.');}},15000);
    }
    if(msg.msg_type==='buy'&&meta?.type==='buy'){
     requestMetaRef.current.delete(req);pendingBuyRef.current=null;if(buyTimerRef.current!==null)window.clearTimeout(buyTimerRef.current);buyTimerRef.current=null;
     const id=Number(msg.buy?.contract_id),q=pendingProposalRef.current,details=contractDetails(meta.choice);
     if(!Number.isSafeInteger(id)||id<=0||!q||!details){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('Deriv purchase confirmation was incomplete · safety lock enabled.');return;}
     const row:Trade={contractId:String(id),contractType:details.contract_type,...('barrier'in details?{barrier:details.barrier}:{}),stake:Number(msg.buy?.buy_price||q.ask_price),payout:Number(q.payout),openedAt:Math.floor(Date.now()/1000)};
     activeTradeRef.current=row;try{localStorage.removeItem(lockKey+':pending-buy');localStorage.setItem(lockKey+':open-contract',row.contractId);}catch{}
     tradeCountRef.current+=1;setTradeCount(tradeCountRef.current);setStageSafe('contract');setStatus('Purchase confirmed · monitoring contract settlement.');send({proposal_open_contract:1,contract_id:id,subscribe:1});
     if(settlementTimerRef.current!==null)window.clearTimeout(settlementTimerRef.current);
     settlementTimerRef.current=window.setTimeout(()=>{if(activeTradeRef.current?.contractId===row.contractId){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('Settlement was not confirmed in time · trading locked until Deriv history is checked.');setError('Check Deriv open contracts and transaction history before restarting.');}},90000);
    }
    if(msg.msg_type==='proposal_open_contract'&&msg.proposal_open_contract){
     const c=msg.proposal_open_contract,open=activeTradeRef.current;if(!open||String(c.contract_id)!==open.contractId||!c.is_sold)return;
     const profit=Number(c.profit);if(!Number.isFinite(profit)){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('Invalid settlement response · safety lock enabled.');return;}
     const settledAt=Math.floor(Date.now()/1000),brokerStatus=String(c.status||''),status:HistoryTrade['status']=brokerStatus==='won'||brokerStatus==='lost'||brokerStatus==='sold'?brokerStatus:(profit>=0?'won':'lost'),row:HistoryTrade={...open,stake:Number(c.buy_price||open.stake),payout:Number(c.payout||open.payout),profit,status,settledAt};
     activeTradeRef.current=null;pendingProposalRef.current=null;if(settlementTimerRef.current!==null)window.clearTimeout(settlementTimerRef.current);settlementTimerRef.current=null;try{localStorage.removeItem(lockKey+':open-contract');}catch{}
     setHistory(old=>[row,...old].slice(0,50));netRef.current+=profit;setNet(netRef.current);setLastResult(profit>0?'WIN':profit<0?'LOSS':null);
     if(profit>0){setWins(old=>old+1);lossStreakRef.current=0;playResultSound(true);}else if(profit<0){setLosses(old=>old+1);lossStreakRef.current+=1;playResultSound(false);}
     const authNow=getAuthInfo(),linked=accountRef.current;
     if(authNow?.access_token&&linked){void recordSettledDerivTrade({accessToken:authNow.access_token,accountId:linked.account_id,accountType:linked.account_type,strategyId:'ai-digit-robot',contractId:open.contractId,contractType:open.contractType,symbol:currentSymbolRef.current,stake:row.stake,payout:row.payout,profit,status:row.status,openedAt:new Date(open.openedAt*1000).toISOString(),settledAt:new Date(settledAt*1000).toISOString()}).catch(()=>undefined);}
     if(profit<0&&settingsRef.current.martingale)martingaleStakeRef.current=Math.min(Number(settingsRef.current.stake)*Math.pow(1.5,Math.min(lossStreakRef.current,5)),Number(settingsRef.current.stake)*7.59375);else martingaleStakeRef.current=0;
     setStageSafe(runningRef.current?'idle':'idle');
     const sl=Number(settingsRef.current.stopLoss),tp=Number(settingsRef.current.takeProfit),limit=Number(settingsRef.current.tradeLimit);
     if(netRef.current<=-sl)stop('Stop-loss reached · no new trades will be opened.');
     else if(netRef.current>=tp){stop('Take-profit reached · session completed.');setTargetCompleteOpen(true);}
     else if(tradeCountRef.current>=limit)stop('Trade limit reached · session stopped.');
     else if(runningRef.current)setStatus(profit<0?'Loss settled · waiting for a fresh independent signal.':'Trade settled · scanning for the next fresh signal.');
     else setStatus('Trade settled · session stopped.');
    }
   };
   ws.onerror=()=>{setConnected(false);if(stageRef.current==='buy'||activeTradeRef.current){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('Deriv connection failed during an order or open contract · trading locked.');}else stop('Deriv connection error · trading paused.');setError('Reconnect only after checking Deriv contract history.');};
   ws.onclose=()=>{if(tradeSocket.current!==ws)return;if(tradePingTimer.current!==null){window.clearInterval(tradePingTimer.current);tradePingTimer.current=null;}setConnected(false);setConnecting(false);if(stageRef.current==='buy'||activeTradeRef.current){uncertainRef.current=true;try{localStorage.setItem(lockKey+':uncertain','1');}catch{}stop('Connection closed during an order or open contract · trading locked.');}else stop('Deriv connection closed · trading paused.');};
  }catch(cause){setConnecting(false);setError(cause instanceof Error?cause.message:'Could not connect to Deriv.');}
 },[connected,connecting,send]);

 const marketsRef=useRef(markets);marketsRef.current=markets;
 const currentSymbolRef=useRef(market);currentSymbolRef.current=market;
 const requestProposal=(choice:ContractChoice,epoch:number)=>{
  if(!runningRef.current||stageRef.current!=='idle'||activeTradeRef.current||uncertainRef.current||pendingBuyRef.current!==null)return;
  const ws=tradeSocket.current;if(!ws||ws.readyState!==WebSocket.OPEN){stop('Authenticated Deriv connection unavailable · trading paused.');return;}
  const details=contractDetails(choice),current=settingsRef.current,live=marketsRef.current[current.market]?.history||[],last=live[live.length-1];
  if(!details||!last||last.epoch!==epoch||Date.now()/1000-last.epoch>10||epoch<=lastEntryEpochRef.current)return;
  const base=Number(current.stake),amount=martingaleStakeRef.current>0?martingaleStakeRef.current:base;
  if(!Number.isFinite(amount)||amount<=0||balanceRef.current===null||amount>balanceRef.current){stop('Stake or available balance failed the safety check · no order sent.');return;}
  lastEntryEpochRef.current=epoch;setStageSafe('proposal');
  const req=send({proposal:1,amount,basis:'stake',contract_type:details.contract_type,...('barrier'in details?{barrier:details.barrier}:{}),currency:currencyRef.current,duration:1,duration_unit:'t',underlying_symbol:current.market},{type:'proposal',choice,epoch});
  if(req===null){setStageSafe('idle');stop('Could not request a Deriv quote · no order sent.');return;}
  setStatus('Signal confirmed · requesting a fresh one-tick '+labelFor(choice)+' quote.');
  window.setTimeout(()=>{if(stageRef.current==='proposal'&&requestMetaRef.current.has(req)){requestMetaRef.current.delete(req);setStageSafe('idle');setStatus('Quote timed out · no purchase sent. Waiting for another fresh tick.');}},10000);
 };
 const start=(requestedMode?:'ai'|'manual')=>{
  const activeMode=requestedMode||mode;
  if(!connected||!account){setError('Connect your Deriv account first.');return;}
  if(uncertainRef.current){setError('Trading is locked because a previous order may be unconfirmed. Check Deriv transaction and open-contract history before reconnecting.');return;}
  if(activeTradeRef.current||pendingBuyRef.current!==null||stageRef.current!=='idle'){setError('An order or contract is still active. Wait for settlement before restarting.');return;}
  if(activeMode==='ai'&&sample<30){setError('AI scanner needs 30 verified live Deriv ticks. The live feed is still loading.');return;}  if(activeMode==='manual'&&sample<1){setError('Wait for the first live Deriv tick, then start the manual robot.');return;}
  settingsRef.current={...settingsRef.current,mode:activeMode};
  const amount=Number(stake),sl=Number(stopLoss),tp=Number(takeProfit),limit=Number(tradeLimit);
  if(!Number.isFinite(amount)||amount<=0||balanceRef.current===null||amount>balanceRef.current||!Number.isFinite(sl)||sl<=0||!Number.isFinite(tp)||tp<=0||!Number.isInteger(limit)||limit<1||limit>500){setError('Enter a valid stake within balance, positive stop-loss/take-profit and a trade limit from 1 to 500.');return;}
  if(!selected.connected||!latest){setError('Selected market has no live tick feed.');return;}
  netRef.current=0;tradeCountRef.current=0;martingaleStakeRef.current=0;lossStreakRef.current=0;lastEntryEpochRef.current=0;setNet(0);setTradeCount(0);setWins(0);setLosses(0);setHistory([]);setLastResult(null);setError('');setTargetCompleteOpen(false);
  try{for(const audio of [winAudioRef.current,lossAudioRef.current])if(audio){audio.muted=true;void audio.play().then(()=>{audio.pause();audio.currentTime=0;audio.muted=false;}).catch(()=>{audio.muted=false;});}}catch{/* Browser audio may require another user gesture. */}
  runningRef.current=true;setRunning(true);setStatus(activeMode==='ai'?'AI scanner active · checking live digit signals and fixed execution rules.':'Manual mode active · using the selected contract on the next fresh live tick.');
 };
 const stopButton=()=>stop('Stopped by user · no new contracts will be opened. Any confirmed open contract remains monitored.');
 useEffect(()=>{
  if(!running||!latest)return;
  if(!runningRef.current||stageRef.current!=='idle'||activeTradeRef.current||uncertainRef.current)return;
  const current=settingsRef.current,rows=marketsRef.current[current.market]?.history||[];
  if(rows.length<(current.mode==='ai'?30:1))return;
  const last=rows[rows.length-1];
  if(!last||last.epoch<=lastEntryEpochRef.current||last.epoch<=lastAnalyzedEpochRef.current)return;
  // Process each new Deriv tick once. This removes the idle 250ms polling loop;
  // the strategy's existing signal, contract mapping and order flow are unchanged.
  lastAnalyzedEpochRef.current=last.epoch;
  const windowRows=rows.slice(-Math.min(100,Number(sampleSize)));
  const engine=digitProcessorEngine(windowRows);if(!engine)return;
  const rawSignal=engine.picker.choice;
  const choice=current.mode==='manual'&&current.contract!=='AUTO'?current.contract:mapAiSignalToContract(rawSignal);
  if(current.mode==='manual'&&!matches(last.digit,choice)){setStatus('Manual mode ready · waiting for the selected digit condition on the current live price.');return;}
  if(current.mode==='ai'){
   if(rawSignal==='OVER2'&&last.digit!==3&&last.digit!==0){setStatus('AI signal Over 2 ready · waiting for entry digit 3 or 0.');return;}
   setStatus('AI signal '+labelFor(rawSignal)+' detected · fixed execution '+labelFor(choice)+' · purchasing automatically.');
   requestProposal(choice,last.epoch);
  }else{setStatus('Manual signal ready · requesting a fresh Deriv quote.');requestProposal(choice,last.epoch);}
 },[running,sampleSize,latest?.epoch]);
 const reconcile=()=>{
  if(!connected||!uncertainRef.current)return;
  const req=send({portfolio:1});if(req===null){setError('Could not check Deriv portfolio. Reconnect and inspect history manually.');return;}
  setStatus('Checking Deriv open contracts. Also verify recent transactions in your Deriv account before restarting.');
 };
 const price=(symbol:string)=>{const state=markets[symbol];return state?.quote===null||state?.quote===undefined?'—':state.quote.toFixed(state.pip);};
 const candleValues=derivCandles.flatMap(c=>[c.high,c.low]),min=candleValues.length?Math.min(...candleValues):0,max=candleValues.length?Math.max(...candleValues):1;
 const candleY=(value:number)=>205-((value-min)/(max-min||1))*170;
 const candleWidth=Math.max(5,Math.min(14,820/Math.max(1,derivCandles.length)*.58));

 return <main className="s7-air">
  <header className="s7-air__hero">
   <div className="s7-air__brand"><span className="s7-air__crown">♛</span><div><b>SEVEN <em>7</em></b><small>PLATFORM</small></div></div>
   <div className="s7-air__mascot" aria-hidden="true"><span>🤖</span><i>✦</i></div>
   <div className="s7-air__hero-copy"><h1>Your Smart Trading Robot</h1><p>Live Deriv data · AI market analysis · authenticated execution</p></div>
   <div className="s7-air__hero-actions"><span className="s7-air__live-dot"/> LIVE MARKET</div>
  </header>
  <div className="s7-air__layout">
   <section className="s7-air__main">
    <div className="s7-air__topline"><div><strong>AI DIGIT TRADING ROBOT</strong><span>Independent live trading workspace</span></div><div className="s7-air__status"><i/> {connected?'DERIV ACCOUNT CONNECTED':feedStatus.startsWith('Live')?'MARKET FEED LIVE':feedStatus.startsWith('Disconnected')?'FEED RECONNECTING':'FEED CONNECTING'}</div></div>
    <section className="s7-air__system-feed" aria-live="polite"><div><i className={feedStatus.startsWith('Live')?'is-live':''}/><span><b>DERIV SYSTEM FEED</b><small>{feedStatus}</small></span></div><strong>{MARKETS.filter(symbol=>markets[symbol]?.connected).length}/13 INDICES LIVE</strong><small>{feedTickAt?'Last tick '+new Date(feedTickAt).toLocaleTimeString():'Waiting for first tick'}</small></section>
   <section className="s7-air__account">
     <div><small>DERIV {account?.account_type?.toUpperCase()||accountMode.toUpperCase()} BALANCE</small><strong>{balance===null?'—':balance.toFixed(2)+' '+currency}</strong><span>{account?.account_id||'Connect an authorized Deriv account'}</span></div>
     <label>ACCOUNT<select value={accountMode} disabled={connected||connecting} onChange={e=>setAccountMode(e.target.value as 'demo'|'real')}><option value="demo">Demo</option><option value="real">Real</option></select></label>
     <button type="button" onClick={()=>void connect()} disabled={connected||connecting}>{connected?'CONNECTED':connecting?'CONNECTING…':'CONNECT DERIV'}</button>
    </section>
    {uncertainRef.current&&<section className="s7-air__notice" role="alert">Safety lock: a previous order may be unresolved. Check Deriv portfolio and transaction history before trading again. <button type="button" onClick={reconcile}>CHECK OPEN CONTRACTS</button></section>}
    <div className="s7-air__workspace">
     <section className="s7-air__chart-card">
      <div className="s7-air__chart-head"><label>📈 <select value={market} disabled={running||stage!=='idle'} onChange={e=>setMarket(e.target.value)}>{MARKETS.map(m=><option key={m} value={m}>{m.replace('_',' ')} {m.startsWith('1HZ')?'Volatility Index':'Index'}</option>)}</select></label><label className="s7-air__timeframe">TIMEFRAME <select value={String(chartGranularity)} onChange={e=>setChartGranularity(Number(e.target.value))} disabled={!selected.connected}><option value="60">1 minute</option><option value="300">5 minutes</option><option value="900">15 minutes</option><option value="3600">1 hour</option><option value="86400">1 day</option></select></label><strong>Current Price: <em>{price(market)}</em></strong></div>
      <div className="s7-air__chart-legend"><span><i className="green"/> Highest-frequency digit</span><span><i className="red"/> Lowest-frequency digit</span><small>Live sample · {sample} ticks</small></div>
      <div className="s7-air__chart"><div className="s7-air__gridlines"/>{derivCandles.length>1?<svg viewBox="0 0 900 240" preserveAspectRatio="none">{derivCandles.map((c,i)=>{const x=22+i*(856/Math.max(1,derivCandles.length)),rising=c.close>=c.open,top=candleY(Math.max(c.open,c.close)),bottom=candleY(Math.min(c.open,c.close));return <g key={c.epoch}><line x1={x} x2={x} y1={candleY(c.high)} y2={candleY(c.low)} stroke={rising?'#18ed83':'#ff405c'} strokeWidth="2"/><rect x={x-candleWidth/2} y={top} width={candleWidth} height={Math.max(2,bottom-top)} rx="1" fill={rising?'#18ed83':'#ff405c'}/></g>})}{latest&&<g className="s7-air__live-cursor"><line x1="880" x2="880" y1="8" y2="232"/><circle cx="880" cy={candleY(latest.quote)} r="5"/><path d={latest.quote>=(selected.history[selected.history.length-2]?.quote??latest.quote)?'M 866 18 L 874 10 L 882 18':'M 866 10 L 874 18 L 882 10'}/><text x="850" y="28" textAnchor="end">{latest.digit} · {metricsEngine(selected.history).direction}</text></g>}</svg>:<div className="s7-air__chart-empty">Waiting for real Deriv OHLC candle history…</div>}</div>
      <div className="s7-air__chart-foot"><span>Latest tick digit <b>{latest?.digit??'—'}</b></span><span>Market <b>{market}</b></span><span>Deriv OHLC candles <b>{derivCandles.length}</b></span></div>
     </section>
     <aside className={'s7-air__settings '+(settingsOpen?'is-open':'')}><button className="s7-air__settings-title" onClick={()=>setSettingsOpen(!settingsOpen)}>⚙ SETTINGS <span>{settingsOpen?'−':'+'}</span></button>{settingsOpen&&<div className="s7-air__settings-fields">
      <label>Volatility Index<select value={market} disabled={running||stage!=='idle'} onChange={e=>setMarket(e.target.value)}>{MARKETS.map(m=><option key={m}>{m}</option>)}</select></label>
      <label>Contract type<select value={contract} disabled={running} onChange={e=>setContract(e.target.value as ContractChoice)}>{contractOptions.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      <label>Stake amount<input type="number" min="0.01" step="0.01" value={stake} disabled={running} onChange={e=>setStake(e.target.value)}/></label>
      <label>Stop-loss<input type="number" min="0.01" step="0.01" value={stopLoss} disabled={running} onChange={e=>setStopLoss(e.target.value)}/></label>
      <label className="s7-air__toggle-label">Martingale 1.5× <span>{martingale?'ON':'OFF'}</span><input type="checkbox" checked={martingale} onChange={e=>{const enabled=e.target.checked;setMartingale(enabled);if(!enabled)martingaleStakeRef.current=0;}}/></label>
      <label>Take profit<input type="number" min="0.01" step="0.01" value={takeProfit} disabled={running} onChange={e=>setTakeProfit(e.target.value)}/></label>
      <label>Number of trades<input type="number" min="1" max="500" value={tradeLimit} disabled={running} onChange={e=>setTradeLimit(e.target.value)}/></label>
      <label>Analysis sample<select value={sampleSize} disabled={running} onChange={e=>setSampleSize(e.target.value)}><option value="100">Last 100 ticks</option><option value="200">Last 200 ticks</option><option value="500">Last 500 ticks</option><option value="1000">Last 1,000 ticks</option></select></label>
     </div>}</aside>
    </div>
    <section className="s7-air__controls">
     <div className={'s7-air__ai-card '+(mode==='ai'&&running?'is-scanning':'')}><span>🤖</span><div><b>{stage==='proposal'?'REQUESTING LIVE QUOTE':stage==='buy'?'PURCHASING…':stage==='contract'?'TRADE OPEN':mode==='ai'?'AI MARKET SCANNER':'MANUAL EXECUTION'}</b><small>{status}</small></div></div>
     <div className="s7-air__mode"><b>TRADING MODE</b><div><button className={mode==='ai'?'is-active':''} disabled={running} onClick={()=>{setMode('ai');start('ai');}}>✦ AI Trading</button><button className={mode==='manual'?'is-active':''} disabled={running} onClick={()=>setMode('manual')}>♙ Manual</button></div></div>
     <button className="s7-air__start" onClick={()=>start()} disabled={running||!connected}>▶ START</button><button className="s7-air__stop" onClick={stopButton} disabled={!running}>■ STOP</button>
    </section>
    {error&&<p role="alert" className="s7-air__error">{error}</p>}
    <section className="s7-air__digits">
     <div className="s7-air__section-title">✦ LIVE DIGITS <small>Actual Deriv tick distribution · {sample} ticks</small></div>
     <div className="s7-air__digit-grid">{distribution.map((count,digit)=>{const pct=sample?count/sample*100:0;const leading=sample>0&&count===highestFrequency;const lowest=sample>0&&count===lowestFrequency&&highestFrequency!==lowestFrequency;return <div className={'s7-air__digit '+(leading?'is-leading':lowest?'is-lowest':'')+(latest?.digit===digit?' is-current':'')} key={digit}><div className="s7-air__digit-ring"><b>{digit}</b><strong>{pct.toFixed(1)}%</strong></div><div className="s7-air__bar"><i style={{width:pct+'%'}}/></div></div>})}</div>
     <p className="s7-air__disclaimer">Each percentage is count ÷ observed live Deriv ticks. Green = most frequent; red = least frequent; outlined digit = latest Deriv tick. These are observed frequencies, not guaranteed next-tick probabilities.</p>
    </section>
    <section className="s7-air__analysis"><div><small>BACKGROUND ENGINE PIPELINE · BOUNDED LIVE SAMPLE</small><b>{liveAnalysis?.prediction??'—'} · {labelFor(chosen)} → {labelFor(chosenExecution)}</b><span>{chosenRate.toFixed(1)}% observed contract hit frequency · repeated pattern {liveAnalysis?.repetition.repeatStreak??0} · market {liveAnalysis?.metrics.direction??'—'}</span><span className="s7-air__engine-summary">{backgroundDiagnostics.processedCount} verified ticks processed · timing {backgroundDiagnostics.timing.fresh?'fresh':'waiting'} · target {labelFor(backgroundDiagnostics.target.choice)} · next-digit guessing disabled · frequency edge is descriptive only</span></div><div className="s7-air__market-strip">{MARKETS.map(m=><div key={m}><small>{m}</small><b>{price(m)}</b></div>)}</div></section>
    <section className="s7-air__stats"><div><small>TRADES</small><b>{tradeCount}</b></div><div><small>WINS</small><b>{wins}</b></div><div><small>LOSSES</small><b>{losses}</b></div><div><small>SESSION P/L</small><b className={net>=0?'is-win':'is-loss'}>{money(net,currency)}</b></div><div><small>LAST RESULT</small><b>{lastResult||'—'}</b></div></section>
    <section className="s7-air__history"><b>SETTLED TRADES · {history.length}</b>{history.length?history.slice(0,10).map(row=><div key={row.contractId}><span>{row.contractType}{row.barrier!==undefined?' '+row.barrier:''} · {row.status}</span><strong className={row.profit>=0?'is-win':'is-loss'}>{money(row.profit,currency)}</strong></div>):<p>No settled trades yet.</p>}</section>
    {targetCompleteOpen&&<div className="s7-air__modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="s7-air-target-title"><section className="s7-air__modal s7-air__target-modal"><div className="s7-air__modal-icon">🏆</div><h2 id="s7-air-target-title">CONGRATS! SESSION COMPLETED 🎊🎉</h2><p>Take-profit target reached. Collect your profit: <strong>{money(net,currency)}</strong></p><div><button type="button" onClick={()=>setTargetCompleteOpen(false)}>OK · STOP ROBOT</button><button type="button" className="secondary" onClick={()=>{setTargetCompleteOpen(false);start();}}>TRADE AGAIN</button></div></section></div>}
    <footer className="s7-air__footer">SEVEN 7 PLATFORM · AI DIGIT ROBOT · DERIV EXECUTION</footer>
   </section>
  </div>
 </main>;
}