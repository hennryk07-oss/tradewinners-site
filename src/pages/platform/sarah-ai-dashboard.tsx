import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { SmartChart, type TGranularity } from '@deriv-com/smartcharts-champion';
import ToolbarWidgets from '@/pages/chart/toolbar-widgets';
import { useDevice } from '@deriv-com/ui';
import { useSmartChartAdaptor } from '@/hooks/useSmartChartAdaptor';
import '@deriv-com/smartcharts-champion/dist/smartcharts.css';
import './sarah-ai-dashboard.scss';

type Candle = { time:number; open:number; high:number; low:number; close:number };
type Side = 'CALL'|'PUT';
type Signal = { name:string; dir:Side; score:number; why:string; candleTime:number; createdAt:number; market?:string };
type OpenTrade = { id:string; sym:string; dir:Side; stake:number; entry:number; source:'AI'|'MANUAL'|'RANDOM'; started:number };
const MARKETS:Record<string,string> = {
 R_10:'Volatility 10 Index', R_25:'Volatility 25 Index', R_50:'Volatility 50 Index', R_75:'Volatility 75 Index', R_100:'Volatility 100 Index',
 '1HZ10V':'Volatility 10 (1s)', '1HZ15V':'Volatility 15 (1s)', '1HZ25V':'Volatility 25 (1s)', '1HZ30V':'Volatility 30 (1s)',
 '1HZ50V':'Volatility 50 (1s)', '1HZ75V':'Volatility 75 (1s)', '1HZ90V':'Volatility 90 (1s)', '1HZ100V':'Volatility 100 (1s)'
};
const TV_SYMBOLS:Record<string,string> = {
 R_10:'DERIV:VOLATILITY_10_INDEX', R_25:'DERIV:VOLATILITY_25_INDEX', R_50:'DERIV:VOLATILITY_50_INDEX', R_75:'DERIV:VOLATILITY_75_INDEX', R_100:'DERIV:VOLATILITY_100_INDEX',
 '1HZ10V':'DERIV:VOLATILITY_10_1S_INDEX', '1HZ15V':'DERIV:VOLATILITY_15_1S_INDEX', '1HZ25V':'DERIV:VOLATILITY_25_1S_INDEX', '1HZ30V':'DERIV:VOLATILITY_30_1S_INDEX',
 '1HZ50V':'DERIV:VOLATILITY_50_1S_INDEX', '1HZ75V':'DERIV:VOLATILITY_75_1S_INDEX', '1HZ90V':'DERIV:VOLATILITY_90_1S_INDEX', '1HZ100V':'DERIV:VOLATILITY_100_1S_INDEX'
};
const tvInterval=(seconds:number)=>seconds<=60?'1':seconds<=300?'5':seconds<=900?'15':seconds<=3600?'60':seconds<=14400?'240':'D';
function SarahTradingViewChart({symbol,granularity}:{symbol:string;granularity:number}){
 const container=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{
  const host=container.current;if(!host)return;
  host.replaceChildren();
  const widget=document.createElement('div');widget.className='tradingview-widget-container__widget';widget.style.width='100%';widget.style.height='100%';host.appendChild(widget);
  const script=document.createElement('script');script.type='text/javascript';script.async=true;script.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.innerHTML=JSON.stringify({autosize:true,symbol:TV_SYMBOLS[symbol]||'DERIV:VOLATILITY_100_INDEX',interval:tvInterval(granularity),timezone:'Etc/UTC',theme:'dark',style:'1',locale:'en',allow_symbol_change:true,calendar:false,hide_volume:true,support_host:'https://www.tradingview.com'});
  host.appendChild(script);
  return ()=>{host.replaceChildren();};
 },[symbol,granularity]);
 return <div className="s7s-tradingview-chart"><div ref={container} className="tradingview-widget-container"/></div>;
}
const APP_ID=process.env.NEXT_PUBLIC_DERIV_APP_ID||'351cxvdGd2hNjSeFppaO4';
const money=(n:number,d=2)=>Number(n).toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d});
const body=(c:Candle)=>Math.abs(c.close-c.open), up=(c:Candle)=>c.close>c.open;
function patterns(cs:Candle[]):Signal[]{
 const found:Signal[]=[];
 for(let i=Math.max(2,cs.length-8);i<cs.length;i++){
  const c=cs[i],p=cs[i-1],p2=cs[i-2],b=body(c),r=c.high-c.low;
  if(r<=0)continue;
  const add=(name:string,dir:Side,score:number,why:string)=>found.push({name,dir,score,why,candleTime:c.time,createdAt:Date.now()});
  if(up(c)&&!up(p)&&c.close>p.open&&c.open<=p.close&&b>body(p)*1.1)add('Bullish Engulfing','CALL',80,'Completed bullish candle engulfs the previous bearish candle');
  if(!up(c)&&up(p)&&c.close<p.open&&c.open>=p.close&&b>body(p)*1.1)add('Bearish Engulfing','PUT',80,'Completed bearish candle engulfs the previous bullish candle');
  const lower=Math.min(c.open,c.close)-c.low,upper=c.high-Math.max(c.open,c.close);
  if(lower>b*2&&upper<b*.8)add('Hammer / Bull Pin','CALL',70,'Long lower wick shows downside rejection');
  if(upper>b*2&&lower<b*.8)add('Shooting Star / Bear Pin','PUT',70,'Long upper wick shows upside rejection');
  if(!up(p2)&&!up(p)&&up(c)&&c.close>(p2.open+p2.close)/2)add('Morning Star','CALL',88,'Three-candle bullish reversal structure');
  if(up(p2)&&!up(p)&&!up(c)&&c.close<(p2.open+p2.close)/2)add('Evening Star','PUT',88,'Three-candle bearish reversal structure');
 }
 return found.sort((a,b)=>b.score-a.score);
}
function SarahDerivChart({symbol,granularity,chartType,connected,onChartType,onGranularity}:{symbol:string;granularity:number;chartType:string;connected:boolean;onChartType:(value:string)=>void;onGranularity:(value:number)=>void}){
 const {adapterInitialized,chartData,getQuotes,subscribeQuotes,unsubscribeQuotes}=useSmartChartAdaptor();
 const {isDesktop,isMobile}=useDevice();
 if(!adapterInitialized||!chartData.activeSymbols.length)return <div className="s7s-native-chart-loading">{connected?'Loading Deriv SmartChart…':'Connect Deriv to load the native live chart.'}</div>;
 return <div className="s7s-native-chart"><SmartChart toolbarWidget={()=><ToolbarWidgets updateChartType={onChartType} updateGranularity={onGranularity} position="bottom" isDesktop={isDesktop}/>} id={'seven7-sarah-'+symbol} key={symbol+'-'+granularity+'-'+chartType} symbol={symbol} granularity={granularity as TGranularity} chartType={chartType} isLive isMobile={isMobile} enabledNavigationWidget={isDesktop} enabledChartFooter={false} showLastDigitStats={false} getQuotes={getQuotes} subscribeQuotes={subscribeQuotes} unsubscribeQuotes={unsubscribeQuotes} chartData={{activeSymbols:chartData.activeSymbols,tradingTimes:chartData.tradingTimes}} settings={{countdown:true,language:'en',position:'bottom',theme:'dark'}} isConnectionOpened={adapterInitialized} leftMargin={76} drawingToolFloatingMenuPosition={isMobile?{x:90,y:90}:{x:180,y:180}}/></div>;
}
export default function SarahAIDashboard(){
 const [symbol,setSymbol]=useState('R_100');
 const [chartGranularity,setChartGranularity]=useState(60);
 const [chartType,setChartType]=useState('candles');
 const [chartEngine,setChartEngine]=useState<'tradingview'|'deriv'>('tradingview');
 const [candles,setCandles]=useState<Record<string,Candle[]>>({});
 const [ticks,setTicks]=useState<Record<string,{quote:number;epoch:number;direction:'up'|'down'|'flat'}>>({});
 const [accountMode,setAccountMode]=useState<'demo'|'real'>('demo');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [connected,setConnected]=useState(false),[connecting,setConnecting]=useState(false);
 const [balance,setBalance]=useState<number|null>(null),[currency,setCurrency]=useState('USD');
 const [portfolioClear,setPortfolioClear]=useState(false),[stake,setStake]=useState('1.00'),[duration,setDuration]=useState('30');
 const [takeProfit,setTakeProfit]=useState('5.00'),[maxRuns,setMaxRuns]=useState('10');
 const [sessionComplete,setSessionComplete]=useState(false);
 const [runs,setRuns]=useState(0),[wins,setWins]=useState(0),[losses,setLosses]=useState(0),[sessionProfit,setSessionProfit]=useState(0),[lastOutcome,setLastOutcome]=useState<'WIN'|'LOSS'|'DRAW'|''>('');
 const [openTrade,setOpenTrade]=useState<OpenTrade|null>(null);
 const [aiBusy,setAiBusy]=useState(false),[aiStatus,setAiStatus]=useState('WAITING FOR DERIV DATA');
 const [selectedSignal,setSelectedSignal]=useState<Signal|null>(null);
 const [scanPulse,setScanPulse]=useState(0);
 const [message,setMessage]=useState('Connect your Deriv account to load live prices and trade.');
 const [toast,setToast]=useState('');
 const [feedAt,setFeedAt]=useState(0);
 const toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null),winAudioRef=useRef<HTMLAudioElement|null>(null);
 const wsRef=useRef<WebSocket|null>(null),reqRef=useRef(10),feedTimes=useRef<Record<string,number>>({});
 const reqMarkets=useRef<Record<number,string>>({}),subs=useRef<Record<string,string>>({}),subMarkets=useRef<Record<string,string>>({});
 const openTradeRef=useRef<OpenTrade|null>(null);
 const pending=useRef<{kind:'proposal'|'buy';id:number;side:Side;source:'AI'|'MANUAL'|'RANDOM';market:string;stake:number;entry:number}|null>(null);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null),tradeLock=useRef(false),openRef=useRef(false),portfolioRef=useRef(false);
 const reconnectTimer=useRef<ReturnType<typeof setTimeout>|null>(null),heartbeat=useRef<ReturnType<typeof setInterval>|null>(null),manualDisconnect=useRef(false),reconnectFn=useRef<()=>void>(()=>{});
 const autoConnectAttempted=useRef(false);
 const accountModeRef=useRef(accountMode),lastGranularityRef=useRef(chartGranularity);
 const runsRef=useRef(0),sessionProfitRef=useRef(0),takeProfitRef=useRef(takeProfit),maxRunsRef=useRef(maxRuns);
 useEffect(()=>{accountModeRef.current=accountMode;},[accountMode]);
 useEffect(()=>{takeProfitRef.current=takeProfit;},[takeProfit]);
 useEffect(()=>{maxRunsRef.current=maxRuns;},[maxRuns]);
 const notify=useCallback((s:string)=>{setToast(s);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),3500);},[]);
 const send=useCallback((payload:Record<string,unknown>)=>{const ws=wsRef.current;if(!ws||ws.readyState!==WebSocket.OPEN)throw new Error('Deriv connection is not ready.');const id=++reqRef.current;ws.send(JSON.stringify({...payload,req_id:id}));return id;},[]);
 const primeWinAudio=()=>{try{if(!winAudioRef.current){winAudioRef.current=new Audio('/sounds/win.mp3');winAudioRef.current.preload='auto';winAudioRef.current.volume=1;}const audio=winAudioRef.current;audio.muted=true;void audio.play().then(()=>{audio.pause();audio.currentTime=0;audio.muted=false;}).catch(()=>{audio.muted=false;});}catch{/* Browser sound is optional. */}};
 const clearPending=()=>{if(timer.current)clearTimeout(timer.current);timer.current=null;pending.current=null;tradeLock.current=false;setAiBusy(false);};
 const disconnect=useCallback(()=>{manualDisconnect.current=true;if(reconnectTimer.current)clearTimeout(reconnectTimer.current);if(heartbeat.current)clearInterval(heartbeat.current);clearPending();wsRef.current?.close();wsRef.current=null;setConnected(false);setConnecting(false);setAccount(null);setBalance(null);setPortfolioClear(false);portfolioRef.current=false;openRef.current=false;setOpenTrade(null);openTradeRef.current=null;setCandles({});setTicks({});setFeedAt(0);setMessage('Deriv disconnected.');},[]);
 const connect=useCallback(async()=>{
  if(connecting||connected)return;
  manualDisconnect.current=false;
  setConnecting(true);setMessage('Connecting securely to your selected Deriv account…');
  try{
   let auth=getAuthInfo();
   if(!auth?.access_token){sessionStorage.setItem('seven7_strategy_return_to','/sarah-ai');await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});return;}
   if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){if(!auth.refresh_token)throw new Error('Deriv authorization expired. Reconnect your account.');auth=await refreshAccessToken(auth.refresh_token,APP_ID);}
   const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
   const active=localStorage.getItem('active_loginid');
   const chosen=accounts.find(a=>a.account_type===accountModeRef.current&&a.account_id===active)||accounts.find(a=>a.account_type===accountModeRef.current);
   if(!chosen)throw new Error('No authorized '+accountModeRef.current.toUpperCase()+' account was found. Authorize that account in Deriv first.');
   const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,chosen.account_id);
   const ws=new WebSocket(url);wsRef.current=ws;
   ws.onopen=()=>{
    if(wsRef.current!==ws)return;
    if(heartbeat.current)clearInterval(heartbeat.current);
    heartbeat.current=setInterval(()=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({ping:1}));},25000);
    setAccount(chosen);setConnected(true);setConnecting(false);setMessage('Deriv account connected. Loading broker candles, ticks, balance and portfolio…');
    ws.send(JSON.stringify({balance:1,subscribe:1,req_id:++reqRef.current}));
    ws.send(JSON.stringify({portfolio:1,req_id:++reqRef.current}));
    Object.keys(MARKETS).forEach(m=>{const id=++reqRef.current;reqMarkets.current[id]=m;ws.send(JSON.stringify({ticks_history:m,count:180,end:'latest',style:'candles',granularity:chartGranularity,subscribe:1,req_id:id}));ws.send(JSON.stringify({ticks:m,subscribe:1,req_id:++reqRef.current}));});
   };
   ws.onmessage=(event)=>{
    if(wsRef.current!==ws)return;
    let msg:any;try{msg=JSON.parse(String(event.data));}catch{return;}
    const reqId=Number(msg.req_id);
    if(msg.error){
     if(pending.current&&reqId===pending.current.id){const wasBuy=pending.current.kind==='buy';clearPending();setMessage('Deriv rejected the '+(wasBuy?'purchase':'proposal')+': '+(msg.error.message||'unknown error'));if(wasBuy){setMessage('Deriv returned an order error. Check contract history before retrying.');try{send({portfolio:1});}catch{}}}
     else setMessage('Deriv response: '+(msg.error.message||'request failed'));
     return;
    }
    if(msg.msg_type==='balance'&&msg.balance){setBalance(Number(msg.balance.balance));setCurrency(msg.balance.currency||chosen.currency||'USD');}
    if(msg.msg_type==='portfolio'&&msg.portfolio){
     const list=msg.portfolio.contracts;
     const clear=Array.isArray(list)&&list.length===0;
     portfolioRef.current=clear;setPortfolioClear(clear);
     if(Array.isArray(list)&&list.length){openRef.current=true;tradeLock.current=true;setAiBusy(false);setMessage('Deriv reports an existing open contract. New trades are blocked until it settles.');list.forEach((contract:any)=>{if(contract.contract_id){try{send({proposal_open_contract:1,contract_id:Number(contract.contract_id),subscribe:1});}catch{}}});}
     else if(clear&&openTradeRef.current){openRef.current=true;portfolioRef.current=false;setPortfolioClear(false);setMessage('Waiting for Deriv to confirm settlement of the active contract.');}
     else if(clear){openRef.current=false;openTradeRef.current=null;setOpenTrade(null);tradeLock.current=false;setMessage('Deriv portfolio clear. Ready for the next confirmed order.');}
    }
    if(msg.msg_type==='candles'&&Array.isArray(msg.candles)){
     const market=reqMarkets.current[reqId]||String(msg.echo_req?.ticks_history||'');
     if(!market)return;
     if(msg.subscription?.id){subs.current[market]=String(msg.subscription.id);subMarkets.current[String(msg.subscription.id)]=market;}
     const rows=msg.candles.map((c:any)=>({time:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)})).filter((c:Candle)=>[c.time,c.open,c.high,c.low,c.close].every(Number.isFinite)).sort((a:Candle,b:Candle)=>a.time-b.time);
     setCandles(old=>({...old,[market]:rows.slice(-240)}));feedTimes.current[market]=Date.now();setFeedAt(Date.now());
    }
    if(msg.msg_type==='ohlc'&&msg.ohlc){
     const c=msg.ohlc,market=String(c.symbol||subMarkets.current[String(msg.subscription?.id)]||msg.echo_req?.ticks_history||'');
     if(!MARKETS[market])return;
     const row={time:Number(c.open_time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)};
     if(![row.time,row.open,row.high,row.low,row.close].every(Number.isFinite))return;
     setCandles(old=>({...old,[market]:[...(old[market]||[]).filter(x=>x.time!==row.time),row].sort((a,b)=>a.time-b.time).slice(-240)}));
     feedTimes.current[market]=Date.now();setFeedAt(Date.now());
    }
    if(msg.msg_type==='tick'&&msg.tick){
     const t=msg.tick,m=String(t.symbol||'');if(MARKETS[m]&&Number.isFinite(Number(t.quote))){setTicks(old=>{const previous=old[m],quote=Number(t.quote),direction: 'up'|'down'|'flat'=!previous?'flat':quote>previous.quote?'up':quote<previous.quote?'down':previous.direction;return {...old,[m]:{quote,epoch:Number(t.epoch),direction}};});feedTimes.current[m]=Date.now();setFeedAt(Date.now());}
    }
    if(msg.msg_type==='proposal'&&msg.proposal&&pending.current?.kind==='proposal'&&reqId===pending.current.id){
     if(timer.current)clearTimeout(timer.current);
     const p=pending.current;try{const id=send({buy:msg.proposal.id,price:Number(msg.proposal.ask_price)});pending.current={...p,kind:'buy',id};setMessage('Deriv returned a valid quote. Waiting for broker purchase confirmation…');timer.current=setTimeout(()=>{if(pending.current?.id===id){pending.current=null;timer.current=null;tradeLock.current=true;setAiBusy(false);setMessage('Buy confirmation timed out. Order status is uncertain; trading remains locked. Check Deriv contract history and reconnect before retrying.');try{send({portfolio:1});}catch{}}},15000);}catch(e){clearPending();setMessage(e instanceof Error?e.message:'Could not send the Deriv buy request.');}
    }
    if(msg.msg_type==='buy'&&msg.buy&&pending.current?.kind==='buy'&&reqId===pending.current.id){
     const p=pending.current;clearPending();openRef.current=true;portfolioRef.current=false;setPortfolioClear(false);
     const trade:OpenTrade={id:String(msg.buy.contract_id),sym:p.market,dir:p.side,stake:p.stake,entry:Number(msg.buy.entry_spot??p.entry),source:p.source,started:Date.now()};
     openTradeRef.current=trade;setOpenTrade(trade);
     setMessage('Broker confirmed contract #'+trade.id+'. Monitoring Deriv settlement.');notify('Deriv confirmed '+p.side+' · contract #'+trade.id);
     send({proposal_open_contract:1,contract_id:Number(msg.buy.contract_id),subscribe:1});
    }
    if(msg.msg_type==='proposal_open_contract'&&msg.proposal_open_contract){
     const p=msg.proposal_open_contract;
     if(p.is_sold){
      openRef.current=false;setOpenTrade(null);
      const profit=Number(p.profit)||0;
      const settledRuns=runsRef.current+1;runsRef.current=settledRuns;setRuns(settledRuns);
      const settledProfit=sessionProfitRef.current+profit;sessionProfitRef.current=settledProfit;setSessionProfit(settledProfit);
      setLastOutcome(profit>0?'WIN':profit<0?'LOSS':'DRAW');if(profit>0)setWins(v=>v+1);else if(profit<0)setLosses(v=>v+1);
      openTradeRef.current=null;setBalance(Number(p.balance_after??balance??0));setPortfolioClear(false);portfolioRef.current=false;
      setMessage('Deriv settled contract #'+p.contract_id+' · '+(profit>0?'WIN 🏆':profit<0?'LOSS':'DRAW')+' · '+(profit>=0?'+':'')+money(profit)+' '+currency);
      if(profit>0){try{const audio=winAudioRef.current||new Audio('/sounds/win.mp3');winAudioRef.current=audio;audio.currentTime=0;audio.volume=1;void audio.play().catch(()=>undefined);}catch{/* Sound is optional and never affects settlement. */}}
      notify('Deriv settlement: '+(profit>0?'WIN 🏆':profit<0?'LOSS':'DRAW')+' '+(profit>=0?'+':'')+money(profit)+' '+currency);
      if(profit>0&&settledProfit>=Math.max(0.01,Number(takeProfitRef.current)||0.01)){setMessage('TAKE PROFIT REACHED · session paused. No further trades will be placed.');setSessionComplete(true);}
      else if(settledRuns>=Math.max(1,Number(maxRunsRef.current)||1))setMessage('RUN LIMIT REACHED · session paused.');
      try{send({portfolio:1});}catch{}
     }
    }
   };
   ws.onerror=()=>setMessage('Deriv WebSocket error. Reconnect to continue.');
   ws.onclose=()=>{if(wsRef.current===ws){wsRef.current=null;if(heartbeat.current)clearInterval(heartbeat.current);heartbeat.current=null;setConnected(false);setConnecting(false);setPortfolioClear(false);portfolioRef.current=false;if(pending.current?.kind==='proposal'){clearPending();}else if(pending.current?.kind==='buy'){pending.current=null;tradeLock.current=true;setAiBusy(false);}setMessage('Deriv connection interrupted. Reconnecting automatically when authorization is still valid…');if(!manualDisconnect.current){if(reconnectTimer.current)clearTimeout(reconnectTimer.current);reconnectTimer.current=setTimeout(()=>reconnectFn.current(),2500);}}};
  }catch(e){setMessage(e instanceof Error?e.message:'Could not connect to Deriv.');setConnecting(false);}
 },[connecting,connected,send,notify,symbol,balance,currency,chartGranularity]);
 useEffect(()=>{reconnectFn.current=()=>{void connect();};},[connect]);
 useEffect(()=>{if(!autoConnectAttempted.current&&getAuthInfo()?.access_token){autoConnectAttempted.current=true;void connect();}},[connect]);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);if(toastTimer.current)clearTimeout(toastTimer.current);if(reconnectTimer.current)clearTimeout(reconnectTimer.current);if(heartbeat.current)clearInterval(heartbeat.current);manualDisconnect.current=true;wsRef.current?.close();},[]);
 useEffect(()=>{if(!connected||lastGranularityRef.current===chartGranularity){lastGranularityRef.current=chartGranularity;return;}try{Object.entries(subs.current).forEach(([market,id])=>{send({forget:id});delete subs.current[market];});Object.keys(MARKETS).forEach(m=>{const id=send({ticks_history:m,count:180,end:'latest',style:'candles',granularity:chartGranularity,subscribe:1});reqMarkets.current[id]=m;});lastGranularityRef.current=chartGranularity;setMessage('Reloading real Deriv OHLC history for the selected timeframe…');}catch(e){setMessage(e instanceof Error?e.message:'Could not update Deriv candle timeframe.');}},[chartGranularity,connected,send]);
 const marketCandles=candles[symbol]||[];
 const current=marketCandles[marketCandles.length-1];
 const price=ticks[symbol]?.quote??current?.close;
 const fresh=!!feedTimes.current[symbol]&&Date.now()-feedTimes.current[symbol]<30000;
 const hasFreshMarket=Object.keys(MARKETS).some(m=>!!feedTimes.current[m]&&Date.now()-feedTimes.current[m]<30000);
 const livePatterns=Object.entries(candles).flatMap(([market,rows])=>{
  if(!MARKETS[market]||!feedTimes.current[market]||Date.now()-feedTimes.current[market]>=30000)return[];
  const closed=rows.filter(c=>c.time+chartGranularity<=Math.floor(Date.now()/1000));
  if(closed.length<3)return[];
  return patterns(closed.slice(-3)).map(p=>({...p,market}));
 }).sort((a,b)=>b.candleTime-a.candleTime||b.score-a.score).slice(0,8);
 useEffect(()=>{
  setScanPulse(v=>v+1);
  if(connected){const liveMarkets=Object.keys(candles).filter(m=>feedTimes.current[m]&&Date.now()-feedTimes.current[m]<30000).length;setAiStatus(liveMarkets?`FETCHING LIVE DERIV DATA · ${liveMarkets}/${Object.keys(MARKETS).length} MARKETS`:'WAITING FOR LIVE DERIV CANDLES');}
 },[candles,connected]);
 const placeTrade=(dir:Side,source:'AI'|'MANUAL'|'RANDOM')=>{
  const targetMarket=source==='AI'&&selectedSignal?.market?selectedSignal.market:symbol;
  const targetPrice=ticks[targetMarket]?.quote??candles[targetMarket]?.[candles[targetMarket].length-1]?.close;
  if(source==='AI'&&(!selectedSignal||Date.now()-selectedSignal.createdAt>60000||((candles[targetMarket]||[]).filter(c=>c.time+chartGranularity<=Math.floor(Date.now()/1000)).slice(-1)[0]?.time!==selectedSignal.candleTime))){setMessage('Sarah signal expired after 60 seconds or a new completed candle. Analyze again before executing.');return;}
  if(runs>=Math.max(1,Number(maxRuns)||1)){setMessage('Run limit reached. Reset the session counters before starting another session.');return;}
  if(sessionProfit>=Math.max(0.01,Number(takeProfit)||0.01)){setMessage('Take-profit target reached. Trading is paused for this session.');return;}
  if(!connected||!account||account.account_type!==accountMode){setMessage('Connect the selected '+accountMode.toUpperCase()+' Deriv account first.');return;}
  if(!feedTimes.current[targetMarket]||Date.now()-feedTimes.current[targetMarket]>30000||targetPrice===undefined){setMessage('Trade blocked: selected market feed is stale or unavailable.');return;}
  if(!portfolioRef.current||openRef.current||openTrade){setMessage('Trade blocked: waiting for Deriv to confirm that no contract is open.');return;}
  const amount=Number(stake),seconds=Number(duration);
  if(!Number.isFinite(amount)||amount<0.35){setMessage('Minimum stake is 0.35 '+currency+'.');return;}
  if(!Number.isInteger(seconds)||seconds<15||seconds>3600){setMessage('Duration must be 15–3600 seconds.');return;}
  if(accountMode==='real'&&!window.confirm('REAL ACCOUNT ORDER: this trade risks real money. Confirm this one '+dir+' order on '+MARKETS[targetMarket]+' for '+money(amount)+' '+currency+'?'))return;
  if(tradeLock.current)return;
  tradeLock.current=true;setAiBusy(true);
  try{const id=send({proposal:1,amount,basis:'stake',contract_type:dir,currency,underlying_symbol:targetMarket,duration:seconds,duration_unit:'s'});pending.current={kind:'proposal',id,side:dir,source,market:targetMarket,stake:amount,entry:targetPrice};setMessage('Requesting a live Deriv '+dir+' proposal…');timer.current=setTimeout(()=>{if(pending.current?.id===id){clearPending();setMessage('Deriv proposal timed out. No order was confirmed; check the account before retrying.');}},12000);}
  catch(e){clearPending();setMessage(e instanceof Error?e.message:'Could not request a Deriv proposal.');}
 };
 const analyze=()=>{
  if(!connected||!hasFreshMarket){setMessage('Connect Deriv and wait for fresh live ticks or candles before Sarah analyzes.');return;}
  setAiBusy(true);setAiStatus('ANALYZING COMPLETED DERIV CANDLES…');
  const candidates=Object.entries(candles).flatMap(([sym,rows])=>{
   const closed=rows.filter(c=>c.time+chartGranularity<=Math.floor(Date.now()/1000));
   if(closed.length<35||!feedTimes.current[sym]||Date.now()-feedTimes.current[sym]>30000)return[];
   const found=patterns(closed.slice(-3))[0];if(!found)return[];
   const closes=closed.map(c=>c.close);
   const ema=(values:number[],period:number)=>{const k=2/(period+1);let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period;for(const n of values.slice(period))value=n*k+value*(1-k);return value;};
   const fast=ema(closes,12),slow=ema(closes,26);
   let gains=0,losses=0;for(let i=closes.length-14;i<closes.length;i++){const delta=closes[i]-closes[i-1];if(delta>0)gains+=delta;else losses-=delta;}
   const rsi=losses===0?100:100-100/(1+gains/losses);
   const trendAgree=found.dir==='CALL'?fast>slow:fast<slow;
   const momentumAgree=found.dir==='CALL'?rsi>=52:rsi<=48;
   if(!trendAgree||!momentumAgree)return[];
   const score=Math.min(99,found.score+8+8);
   return[{...found,score,market:sym,why:found.why+' · EMA 12/26 trend confirms · RSI 14 '+rsi.toFixed(1)+' confirms momentum'}];
  }).sort((a,b)=>b.score-a.score);
  setTimeout(()=>{setAiBusy(false);if(!candidates.length){setSelectedSignal(null);setAiStatus('LIVE SCAN ACTIVE · WAITING FOR A CONFIRMED SETUP');setMessage('Sarah checked the latest completed Deriv candles. No trade was placed. Live scanning continues.');return;}
   const best=candidates[0];setSelectedSignal(best);setSymbol(best.market||symbol);setAiStatus('SIGNAL READY · '+best.dir+' · '+best.score+'/100');setMessage('Sarah found '+best.name+'. Review the signal, then press EXECUTE AI SIGNAL. No order has been placed.');},0);
 };
 return <main className="s7s">
 <header className="s7s-head"><div className="s7s-logo">7</div><div className="s7s-brand"><b>SEVEN 7</b><span>SARAH AI DASHBOARD</span></div><span className="s7s-sim" style={{color:connected?'#047857':'#b45309',borderColor:connected?'#059669':'#d9770666'}}>{connected?'● DERIV LIVE':'● DERIV NOT CONNECTED'}</span><div className="s7s-balance"><small>{account?.account_type.toUpperCase()||accountMode.toUpperCase()} ACCOUNT BALANCE</small><b>{balance===null?'—':money(balance)+' '+currency}</b></div></header>
 <div className="s7s-wrap">

 <section className="s7s-main"><div className="s7s-left">
 <article className="s7s-card"><div className="s7s-cardhead"><b>{MARKETS[symbol]} · {symbol}</b><span>{fresh?'● LIVE DERIV DATA':'WAITING FOR LIVE FEED'}</span></div><div className="s7s-chart-settings"><label>TIMEFRAME<select value={chartGranularity} onChange={e=>setChartGranularity(Number(e.target.value))}><option value={60}>1 minute</option><option value={120}>2 minutes</option><option value={300}>5 minutes</option><option value={600}>10 minutes</option><option value={900}>15 minutes</option><option value={1800}>30 minutes</option><option value={3600}>1 hour</option><option value={14400}>4 hours</option><option value={86400}>1 day</option></select></label><label>CHART ENGINE<select value={chartEngine} onChange={e=>setChartEngine(e.target.value as 'tradingview'|'deriv')}><option value="tradingview">TradingView Advanced</option><option value="deriv">Deriv SmartChart</option></select></label>{chartEngine==='deriv'&&<label>CHART STYLE<select value={chartType} onChange={e=>setChartType(e.target.value)}><option value="candles">Candles</option><option value="ohlc">OHLC bars</option><option value="line">Line</option><option value="area">Area</option></select></label>}<span className="s7s-chart-local-label">SEVEN 7 ADVANCED CHART</span></div>{chartEngine==='tradingview'?<SarahTradingViewChart symbol={symbol} granularity={chartGranularity}/>:<SarahDerivChart symbol={symbol} granularity={chartGranularity} chartType={chartType} connected={connected} onChartType={setChartType} onGranularity={setChartGranularity}/>}<div className="s7s-chart-disclaimer">{chartEngine==='tradingview'?'TradingView Advanced Chart embedded inside SEVEN 7 · analysis tools only. Broker prices and orders remain with Deriv.':'Deriv SmartChart · connected Deriv feed. Trade execution remains in the SEVEN 7 Deriv controls.'}</div><section className="s7s-live-patterns" aria-live="polite"><div className="s7s-live-patterns-head"><b>LIVE CANDLESTICK PATTERNS</b><span className={connected&&livePatterns.length?'is-live':''}>{connected?'● DERIV FEED':'CONNECT DERIV'}</span></div>{livePatterns.length? <div className="s7s-live-pattern-list">{livePatterns.map(p=><article className="s7s-live-pattern" key={p.market+'-'+p.candleTime+'-'+p.name}><div className="s7s-pattern-icon">{p.dir==='CALL'?'↗':'↘'}</div><div className="s7s-pattern-copy"><b>{p.name}</b><small>{MARKETS[p.market||'']||p.market} · {p.market} · {new Date(p.candleTime*1000).toLocaleTimeString()}</small><small>{p.why}</small></div><strong className={p.dir==='CALL'?'up':'dn'}>{p.dir} · {p.score}</strong></article>)}</div>:<p className="s7s-pattern-empty">{connected?'Waiting for a recognised pattern on the latest completed live Deriv candles. Patterns appear automatically as new candles close.':'Connect Deriv to detect patterns from its live OHLC candles.'}</p>}<small className="s7s-pattern-note">Pattern candidates are detected from completed Deriv candles. They are analysis observations, not guaranteed trade signals.</small></section><div className="s7s-ohlc"><span>O <b>{current?money(current.open,3):'—'}</b></span><span>H <b>{current?money(current.high,3):'—'}</b></span><span>L <b>{current?money(current.low,3):'—'}</b></span><span>C <b>{current?money(current.close,3):'—'}</b></span><span>Feed <b>{feedTimes.current[symbol]?new Date(feedTimes.current[symbol]).toLocaleTimeString():'—'}</b></span><span>Direction <b className={ticks[symbol]?.direction==='up'?'up':ticks[symbol]?.direction==='down'?'dn':''}>{ticks[symbol]?.direction==='up'?'↑ UP':ticks[symbol]?.direction==='down'?'↓ DOWN':'—'}</b></span><span>Live price <b>{price===undefined?'—':money(price,3)}</b></span></div></article>
 </div>
 <aside className="s7s-right"><article className="s7s-card"><div className="s7s-cardhead"><b>Deriv Account & Manual Trade</b><span>{account?.account_id||'Not connected'}</span></div><div className="s7s-ticket"><small>ACCOUNT TYPE</small><select value={accountMode} disabled={connected||connecting} onChange={e=>setAccountMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account</option><option value="real">Real account</option></select><small>MARKET</small><select value={symbol} disabled={!!openTrade} onChange={e=>{setSymbol(e.target.value);setSelectedSignal(null);}}>{Object.entries(MARKETS).map(([code,name])=><option key={code} value={code}>{name} · {code}</option>)}</select><div className="s7s-fields"><label>Stake ({currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label><label>Duration (seconds)<input type="number" min="15" max="3600" step="1" value={duration} onChange={e=>setDuration(e.target.value)}/></label></div><div className="s7s-payout"><span>Selected market</span><b>{symbol}</b></div><div className="s7s-buttons"><button disabled={!connected||connecting||!!openTrade||!portfolioClear||!fresh||aiBusy} onClick={()=>placeTrade('CALL','MANUAL')}>▲ CALL<small>Buy Higher</small></button><button disabled={!connected||connecting||!!openTrade||!portfolioClear||!fresh||aiBusy} onClick={()=>placeTrade('PUT','MANUAL')}>▼ PUT<small>Buy Lower</small></button></div><p className="s7s-message">{message}</p><div className="s7s-session-controls"><label>TAKE PROFIT ({currency})<input type="number" min="0.01" step="0.01" value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label><label>NUMBER OF RUNS<input type="number" min="1" max="100" step="1" value={maxRuns} onChange={e=>setMaxRuns(e.target.value)}/></label></div><div className="s7s-session-summary"><div><small>RUNS</small><b>{runs}/{Math.max(1,Number(maxRuns)||1)}</b></div><div><small>WINS 🏆</small><b className="s7s-win">{wins}</b></div><div><small>LOSSES</small><b className="s7s-loss">{losses}</b></div><div><small>WIN RATE · SETTLED</small><b>{wins+losses>0?((wins/(wins+losses))*100).toFixed(1)+'%':'—'}</b></div><div><small>SESSION P/L</small><b className={sessionProfit>=0?'s7s-win':'s7s-loss'}>{sessionProfit>=0?'+':''}{money(sessionProfit)} {currency}</b></div></div>{lastOutcome&&<div className={'s7s-last-outcome '+(lastOutcome==='WIN'?'s7s-win':lastOutcome==='LOSS'?'s7s-loss':'')}>{lastOutcome==='WIN'?'WIN 🏆':lastOutcome}</div>}<div className="s7s-buttons s7s-random-actions"><button disabled={!connected||connecting||!!openTrade||!portfolioClear||!fresh||aiBusy||runs>=Math.max(1,Number(maxRuns)||1)||sessionProfit>=Math.max(0.01,Number(takeProfit)||0.01)} onClick={()=>placeTrade(Math.random()<0.5?'CALL':'PUT','RANDOM')}>🎲 RANDOM EXECUTE<small>Random CALL / PUT · one trade</small></button><button disabled={runs===0&&!sessionProfit&&!wins&&!losses} onClick={()=>{runsRef.current=0;sessionProfitRef.current=0;setRuns(0);setWins(0);setLosses(0);setSessionProfit(0);setLastOutcome('');setSessionComplete(false);}}>RESET SESSION<small>Reset counters only</small></button></div><div className="s7s-buttons"><button style={{background:connected?'linear-gradient(160deg,#e11d48,#9f1239)':'linear-gradient(160deg,#0ea5e9,#0369a1)'}} onClick={()=>{if(!connected)primeWinAudio();connected?disconnect():void connect();}} disabled={connecting}>{connecting?'CONNECTING…':connected?'DISCONNECT DERIV':'CONNECT DERIV'}</button></div></div></article></aside></section>
 <section className={'s7s-ai '+(connected&&fresh?'scanning':'')}><div className="s7s-aihero"><div className="s7s-sarah-orbit" aria-label="Sarah AI live market scanner"><div className="s7s-orbit-ring ring-one"/><div className="s7s-orbit-ring ring-two"/><div className="s7s-sarah-robot"><i className="robot-antenna"/><div className="robot-eyes"><i/><i/></div><div className="robot-mouth"/></div><div className="s7s-scan-line"/></div><div className="s7s-aicopy"><b>SARAH AI</b><p>Live market intelligence · reading real Deriv ticks and completed candles.</p><span className={connected&&fresh?'live':''}>{connected?(fresh?aiStatus:'WAITING FOR FRESH DERIV DATA'):'CONNECT DERIV TO START LIVE SCANNING'}</span><small className="s7s-scan-meta">{connected&&fresh?'LIVE FEED CONNECTED · SCAN '+scanPulse:'NO MARKET DATA IS SIMULATED'}</small>{selectedSignal&&<div className="s7s-signal-ready"><b>{selectedSignal.name} · {selectedSignal.market}</b><strong className={selectedSignal.dir==='CALL'?'up':'dn'}>{selectedSignal.dir} · {selectedSignal.score}/100</strong><button disabled={!connected||!portfolioClear||!!openTrade||!fresh||aiBusy} onClick={()=>placeTrade(selectedSignal.dir,'AI')}>EXECUTE AI SIGNAL</button></div>}</div><button className="s7s-analyze" onClick={analyze} disabled={!connected||aiBusy||!hasFreshMarket}>{aiBusy?'ANALYZING…':<>✦ ANALYZE LIVE<small>DERIV MARKET DATA</small></>}</button></div></section>
 </div>{sessionComplete&&<div className="s7s-complete-backdrop" role="presentation"><section className="s7s-complete-dialog" role="dialog" aria-modal="true" aria-labelledby="s7s-complete-title"><div className="s7s-complete-confetti" aria-hidden="true">🎉 🎊 🏆 🎉</div><h2 id="s7s-complete-title">CONGRATS!</h2><p>SESSION COMPLETE</p><small>Your take-profit target has been reached. Trading is paused for this session.</small><button type="button" onClick={()=>setSessionComplete(false)}>OK</button></section></div>}{toast&&<div className="s7s-toast">{toast}</div>}<footer className="s7s-footer">SEVEN 7 · Live market prices, account balance, orders and settlement are supplied by Deriv. Orders require your action; real-account orders require a separate confirmation. Trading can result in loss.</footer></main>;
}
