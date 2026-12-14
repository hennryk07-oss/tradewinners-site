import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import './sarah-ai-dashboard.scss';

type Candle = { time:number; open:number; high:number; low:number; close:number };
type Side = 'CALL'|'PUT';
type Signal = { name:string; dir:Side; score:number; why:string; candleTime:number; createdAt:number; market?:string };
type OpenTrade = { id:string; sym:string; dir:Side; stake:number; entry:number; source:'AI'|'MANUAL'; started:number };
type Trade = OpenTrade & { exit:number; profit:number; result:'WIN'|'LOSS'|'DRAW'; closed:number };
const MARKETS:Record<string,string> = {
 R_10:'Volatility 10', R_25:'Volatility 25', R_50:'Volatility 50', R_75:'Volatility 75', R_100:'Volatility 100'
};
const APP_ID=process.env.NEXT_PUBLIC_DERIV_APP_ID||'351cxvdGd2hNjSeFppaO4';
const GRANULARITY=60;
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
export default function SarahAIDashboard(){
 const [symbol,setSymbol]=useState('R_100');
 const [candles,setCandles]=useState<Record<string,Candle[]>>({});
 const [ticks,setTicks]=useState<Record<string,{quote:number;epoch:number}>>({});
 const [accountMode,setAccountMode]=useState<'demo'|'real'>('demo');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [connected,setConnected]=useState(false),[connecting,setConnecting]=useState(false);
 const [balance,setBalance]=useState<number|null>(null),[currency,setCurrency]=useState('USD');
 const [portfolioClear,setPortfolioClear]=useState(false),[stake,setStake]=useState('1.00'),[duration,setDuration]=useState('30');
 const [openTrade,setOpenTrade]=useState<OpenTrade|null>(null),[history,setHistory]=useState<Trade[]>([]);
 const [signals,setSignals]=useState<Record<string,Signal>>({});
 const [aiBusy,setAiBusy]=useState(false),[aiStatus,setAiStatus]=useState('WAITING FOR DERIV DATA');
 const [aiVisible,setAiVisible]=useState(false),[selectedSignal,setSelectedSignal]=useState<Signal|null>(null);
 const [message,setMessage]=useState('Connect your Deriv account to load live prices and trade.');
 const [toast,setToast]=useState('');
 const [feedAt,setFeedAt]=useState(0);
 const canvas=useRef<HTMLCanvasElement|null>(null),toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const wsRef=useRef<WebSocket|null>(null),reqRef=useRef(10),feedTimes=useRef<Record<string,number>>({});
 const reqMarkets=useRef<Record<number,string>>({}),subs=useRef<Record<string,string>>({}),subMarkets=useRef<Record<string,string>>({});
 const openTradeRef=useRef<OpenTrade|null>(null);
 const pending=useRef<{kind:'proposal'|'buy';id:number;side:Side;source:'AI'|'MANUAL';market:string;stake:number;entry:number}|null>(null);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null),tradeLock=useRef(false),openRef=useRef(false),portfolioRef=useRef(false);
 const accountModeRef=useRef(accountMode);
 useEffect(()=>{accountModeRef.current=accountMode;},[accountMode]);
 const notify=useCallback((s:string)=>{setToast(s);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),3500);},[]);
 const send=useCallback((payload:Record<string,unknown>)=>{const ws=wsRef.current;if(!ws||ws.readyState!==WebSocket.OPEN)throw new Error('Deriv connection is not ready.');const id=++reqRef.current;ws.send(JSON.stringify({...payload,req_id:id}));return id;},[]);
 const clearPending=()=>{if(timer.current)clearTimeout(timer.current);timer.current=null;pending.current=null;tradeLock.current=false;setAiBusy(false);};
 const disconnect=useCallback(()=>{clearPending();wsRef.current?.close();wsRef.current=null;setConnected(false);setConnecting(false);setAccount(null);setBalance(null);setPortfolioClear(false);portfolioRef.current=false;openRef.current=false;setOpenTrade(null);openTradeRef.current=null;setCandles({});setTicks({});setFeedAt(0);setMessage('Deriv disconnected.');},[]);
 const connect=useCallback(async()=>{
  if(connecting||connected)return;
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
    setAccount(chosen);setConnected(true);setConnecting(false);setMessage('Deriv account connected. Loading broker candles, ticks, balance and portfolio…');
    ws.send(JSON.stringify({balance:1,subscribe:1,req_id:++reqRef.current}));
    ws.send(JSON.stringify({portfolio:1,subscribe:1,req_id:++reqRef.current}));
    Object.keys(MARKETS).forEach(m=>{const id=++reqRef.current;reqMarkets.current[id]=m;ws.send(JSON.stringify({ticks_history:m,count:180,end:'latest',style:'candles',granularity:GRANULARITY,subscribe:1,req_id:id}));ws.send(JSON.stringify({ticks:m,subscribe:1,req_id:++reqRef.current}));});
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
     if(Array.isArray(list)&&list.length){openRef.current=true;tradeLock.current=true;setAiBusy(false);setMessage('Deriv reports an existing open contract. New trades are blocked until it settles.');}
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
     const t=msg.tick,m=String(t.symbol||'');if(MARKETS[m]&&Number.isFinite(Number(t.quote))){setTicks(old=>({...old,[m]:{quote:Number(t.quote),epoch:Number(t.epoch)}}));feedTimes.current[m]=Date.now();setFeedAt(Date.now());}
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
      const profit=Number(p.profit)||0,entry=Number(p.entry_spot)||openTradeRef.current?.entry||0,exit=Number(p.exit_spot)||0,prior=openTradeRef.current;
      const trade:Trade={id:String(p.contract_id),sym:String(p.underlying||prior?.sym||symbol),dir:p.contract_type==='CALL'?'CALL':'PUT',stake:Number(p.buy_price)||prior?.stake||0,entry,exit,profit,result:profit>0?'WIN':profit<0?'LOSS':'DRAW',source:prior?.source||'MANUAL',started:Number(p.date_start||0)*1000,closed:Date.now()};
      openTradeRef.current=null;setHistory(old=>[trade,...old.filter(x=>x.id!==trade.id)].slice(0,50));
      setBalance(Number(p.balance_after??balance??0));setPortfolioClear(false);portfolioRef.current=false;
      setMessage('Deriv settled contract #'+p.contract_id+' · '+trade.result+' · '+(profit>=0?'+':'')+money(profit)+' '+currency);
      notify('Deriv settlement: '+trade.result+' '+(profit>=0?'+':'')+money(profit)+' '+currency);
      try{send({portfolio:1});}catch{}
     }
    }
   };
   ws.onerror=()=>setMessage('Deriv WebSocket error. Reconnect to continue.');
   ws.onclose=()=>{if(wsRef.current===ws){wsRef.current=null;setConnected(false);setConnecting(false);setPortfolioClear(false);portfolioRef.current=false;if(pending.current?.kind==='proposal'){clearPending();}else if(pending.current?.kind==='buy'){pending.current=null;tradeLock.current=true;setAiBusy(false);}setMessage('Deriv connection closed. Reconnect to refresh account authorization and verify open contracts before trading again.');}};
  }catch(e){setMessage(e instanceof Error?e.message:'Could not connect to Deriv.');setConnecting(false);}
 },[connecting,connected,send,notify,symbol,balance,currency]);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);if(toastTimer.current)clearTimeout(toastTimer.current);wsRef.current?.close();},[]);
 const marketCandles=candles[symbol]||[];
 const completed=useMemo(()=>marketCandles.filter(c=>c.time+GRANULARITY<=Math.floor(Date.now()/1000)),[marketCandles]);
 const current=marketCandles[marketCandles.length-1];
 const price=ticks[symbol]?.quote??current?.close;
 const fresh=!!feedTimes.current[symbol]&&Date.now()-feedTimes.current[symbol]<30000;
 useEffect(()=>{
  const next:Record<string,Signal>={};
  Object.entries(candles).forEach(([m,rows])=>{const closed=rows.filter(c=>c.time+GRANULARITY<=Math.floor(Date.now()/1000));const found=patterns(closed.slice(-15))[0];if(found)next[m]=found;});
  setSignals(next);
 },[candles]);
 useEffect(()=>{
  const cv=canvas.current;if(!cv)return;const w=cv.clientWidth,h=cv.clientHeight,dpr=window.devicePixelRatio||1;cv.width=w*dpr;cv.height=h*dpr;
  const ctx=cv.getContext('2d');if(!ctx)return;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const cs=marketCandles.slice(-80);if(!cs.length){ctx.fillStyle='#33566f';ctx.font='14px Segoe UI';ctx.fillText(connected?'Waiting for Deriv candles…':'Connect Deriv to load live candles',18,32);return;}
  const hi=Math.max(...cs.map(c=>c.high)),lo=Math.min(...cs.map(c=>c.low)),span=hi-lo||1,Y=(v:number)=>12+(1-(v-lo)/span)*(h-28),right=76,cw=(w-right)/cs.length,bw=Math.max(2,cw*.62);
  ctx.font='10px Segoe UI';for(let i=0;i<=5;i++){const y=12+i*(h-28)/5;ctx.strokeStyle='rgba(12,45,72,.13)';ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w-right,y);ctx.stroke();ctx.fillStyle='#33566f';ctx.fillText(money(hi-span*i/5,2),w-right+5,y+3);}
  cs.forEach((c,i)=>{const x=i*cw+cw/2,color=c.close>=c.open?'#059669':'#e11d48';ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(x,Y(c.high));ctx.lineTo(x,Y(c.low));ctx.stroke();ctx.fillRect(x-bw/2,Math.min(Y(c.open),Y(c.close)),bw,Math.max(1.2,Math.abs(Y(c.close)-Y(c.open))));});
  if(price!==undefined&&Number.isFinite(price)){const y=Y(price);ctx.setLineDash([4,4]);ctx.strokeStyle='#0369a1';ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w-right,y);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#0369a1';ctx.fillRect(w-right+2,y-9,72,18);ctx.fillStyle='#fff';ctx.fillText(money(price,2),w-right+5,y+3);}
 },[marketCandles,price,connected]);
 useEffect(()=>{const onResize=()=>setCandles(v=>({...v}));window.addEventListener('resize',onResize);return()=>window.removeEventListener('resize',onResize);},[]);
 const placeTrade=(dir:Side,source:'AI'|'MANUAL')=>{
  const targetMarket=source==='AI'&&selectedSignal?.market?selectedSignal.market:symbol;
  const targetPrice=ticks[targetMarket]?.quote??candles[targetMarket]?.[candles[targetMarket].length-1]?.close;
  if(source==='AI'&&(!selectedSignal||Date.now()-selectedSignal.createdAt>15000||((candles[targetMarket]||[]).filter(c=>c.time+GRANULARITY<=Math.floor(Date.now()/1000)).slice(-1)[0]?.time!==selectedSignal.candleTime))){setMessage('Sarah signal expired. Analyze the latest completed Deriv candle again.');return;}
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
  if(!connected||!fresh){setMessage('Connect Deriv and wait for fresh live candles before Sarah analyzes.');return;}
  setAiBusy(true);setAiVisible(true);setAiStatus('ANALYZING COMPLETED DERIV CANDLES…');
  const candidates=Object.entries(candles).flatMap(([sym,rows])=>{
   const closed=rows.filter(c=>c.time+GRANULARITY<=Math.floor(Date.now()/1000));
   if(closed.length<35||!feedTimes.current[sym]||Date.now()-feedTimes.current[sym]>30000)return[];
   const found=patterns(closed.slice(-15))[0];if(!found)return[];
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
  setTimeout(()=>{setAiBusy(false);if(!candidates.length){setSelectedSignal(null);setAiStatus('SCAN COMPLETE · NO QUALIFIED SETUP');setMessage('No qualifying setup in the fresh Deriv candles. No order was sent.');return;}
   const best=candidates[0];setSelectedSignal(best);setSymbol(best.market||symbol);setAiStatus('SIGNAL READY · '+best.dir+' · '+best.score+'/100');setMessage('Sarah found '+best.name+'. Review the signal, then press EXECUTE AI SIGNAL. No order has been placed.');},0);
 };
 const total=history.length,wins=history.filter(x=>x.result==='WIN').length,losses=history.filter(x=>x.result==='LOSS').length,pnl=history.reduce((a,x)=>a+x.profit,0);
 const ranked=Object.entries(signals).sort((a,b)=>b[1].score-a[1].score).slice(0,5);
 return <main className="s7s">
 <header className="s7s-head"><div className="s7s-logo">7</div><div className="s7s-brand"><b>SEVEN 7</b><span>SARAH AI DASHBOARD</span></div><span className="s7s-sim" style={{color:connected?'#047857':'#b45309',borderColor:connected?'#059669':'#d9770666'}}>{connected?'● DERIV LIVE':'● DERIV NOT CONNECTED'}</span><div className="s7s-balance"><small>{account?.account_type.toUpperCase()||accountMode.toUpperCase()} ACCOUNT BALANCE</small><b>{balance===null?'—':money(balance)+' '+currency}</b></div></header>
 <div className="s7s-wrap">
 <section className="s7s-main"><div className="s7s-left">
 <article className="s7s-card"><div className="s7s-cardhead"><b>{MARKETS[symbol]} · {symbol}</b><span>{fresh?'● LIVE DERIV OHLC':'WAITING FOR LIVE FEED'}</span></div><canvas ref={canvas} className="s7s-chart"/><div className="s7s-ohlc"><span>O <b>{current?money(current.open,3):'—'}</b></span><span>H <b>{current?money(current.high,3):'—'}</b></span><span>L <b>{current?money(current.low,3):'—'}</b></span><span>C <b>{current?money(current.close,3):'—'}</b></span><span>Feed <b>{feedAt?new Date(feedAt).toLocaleTimeString():'—'}</b></span></div></article>
 </div>
 <aside className="s7s-right"><article className="s7s-card"><div className="s7s-cardhead"><b>Deriv Account & Manual Trade</b><span>{account?.account_id||'Not connected'}</span></div><div className="s7s-ticket"><small>ACCOUNT TYPE</small><select value={accountMode} disabled={connected||connecting} onChange={e=>setAccountMode(e.target.value as 'demo'|'real')}><option value="demo">Demo account</option><option value="real">Real account</option></select><small>MARKET</small><select value={symbol} disabled={!!openTrade} onChange={e=>{setSymbol(e.target.value);setSelectedSignal(null);}}>{Object.entries(MARKETS).map(([code,name])=><option key={code} value={code}>{name} · {code}</option>)}</select><div className="s7s-fields"><label>Stake ({currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label><label>Duration (seconds)<input type="number" min="15" max="3600" step="1" value={duration} onChange={e=>setDuration(e.target.value)}/></label></div><div className="s7s-payout"><span>Selected market</span><b>{symbol}</b></div><div className="s7s-buttons"><button disabled={!connected||connecting||!!openTrade||!portfolioClear||!fresh||aiBusy} onClick={()=>placeTrade('CALL','MANUAL')}>▲ CALL<small>Buy Higher</small></button><button disabled={!connected||connecting||!!openTrade||!portfolioClear||!fresh||aiBusy} onClick={()=>placeTrade('PUT','MANUAL')}>▼ PUT<small>Buy Lower</small></button></div><p className="s7s-message">{message}</p><div className="s7s-buttons"><button style={{background:connected?'linear-gradient(160deg,#e11d48,#9f1239)':'linear-gradient(160deg,#0ea5e9,#0369a1)'}} onClick={()=>connected?disconnect():void connect()} disabled={connecting}>{connecting?'CONNECTING…':connected?'DISCONNECT DERIV':'CONNECT DERIV'}</button></div></div></article></aside></section>
 <section className="s7s-ai"><div className="s7s-aihero"><div className="s7s-face">🤖</div><div className="s7s-aicopy"><b>SARAH AI</b><p>Analyzes completed candles received directly from Deriv. Review every signal before placing an order.</p><span>{aiStatus}</span></div><button className="s7s-analyze" onClick={analyze} disabled={!connected||aiBusy||!fresh}>{aiBusy?'ANALYZING…':<>✦ AI ANALYZE<small>SCAN LIVE DERIV CANDLES</small></>}</button></div>{aiVisible&&<div className="s7s-results"><b>LIVE DERIV PATTERN CANDIDATES</b>{ranked.map(([s,x],i)=><div className={'s7s-candidate '+(s===symbol?'winner':'')} key={s}><i>{i+1}</i><span><b>{x.name} · {MARKETS[s]}</b><small>{x.why}</small></span><strong className={x.dir==='CALL'?'up':'dn'}>{x.dir}</strong><b>{x.score}</b></div>)}{selectedSignal&&<div className="s7s-payout"><span>Sarah signal: {selectedSignal.name} · {selectedSignal.dir} · {selectedSignal.score}/100</span><button disabled={!connected||!portfolioClear||!!openTrade||!fresh||aiBusy} onClick={()=>placeTrade(selectedSignal.dir,'AI')}>EXECUTE AI SIGNAL</button></div>}<p>Analysis only: no order is placed until you press EXECUTE AI SIGNAL. Signals are estimates, not guarantees.</p></div>}</section>
 </div>{toast&&<div className="s7s-toast">{toast}</div>}<footer className="s7s-footer">SEVEN 7 · Live market prices, account balance, orders and settlement are supplied by Deriv. Orders require your action; real-account orders require a separate confirmation. Trading can result in loss.</footer></main>;
}
