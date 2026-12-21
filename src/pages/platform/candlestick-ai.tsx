import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './candlestick-ai.scss';

type Candle = { epoch: number; open: number; high: number; low: number; close: number };
type Market = { symbol: string; label: string; color: string };
const MARKETS: Market[] = [
 { symbol: 'R_10', label: 'Volatility 10', color: '#0ea5e9' },
 { symbol: 'R_25', label: 'Volatility 25', color: '#8b5cf6' },
 { symbol: 'R_50', label: 'Volatility 50', color: '#10b981' },
 { symbol: 'R_75', label: 'Volatility 75', color: '#f59e0b' },
 { symbol: 'R_100', label: 'Volatility 100', color: '#ec4899' },
 { symbol: '1HZ10V', label: 'Volatility 10 (1s)', color: '#0ea5e9' },
 { symbol: '1HZ15V', label: 'Volatility 15 (1s)', color: '#6366f1' },
 { symbol: '1HZ25V', label: 'Volatility 25 (1s)', color: '#8b5cf6' },
 { symbol: '1HZ30V', label: 'Volatility 30 (1s)', color: '#14b8a6' },
 { symbol: '1HZ50V', label: 'Volatility 50 (1s)', color: '#10b981' },
 { symbol: '1HZ75V', label: 'Volatility 75 (1s)', color: '#f59e0b' },
 { symbol: '1HZ90V', label: 'Volatility 90 (1s)', color: '#f97316' },
 { symbol: '1HZ100V', label: 'Volatility 100 (1s)', color: '#ec4899' },
];
const TIMEFRAMES = [{label:'1m',seconds:60},{label:'2m',seconds:120},{label:'5m',seconds:300},{label:'15m',seconds:900},{label:'30m',seconds:1800},{label:'1h',seconds:3600}];
const SOCKET_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const formatPrice = (value:number) => Number(value).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:5});
const formatTime = (epoch:number) => new Date(epoch*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});

function CandleChart({ candles, loading, windowSize }: { candles:Candle[]; loading:boolean; windowSize:number }) {
 const visible = candles.slice(-windowSize);
 const [pointer,setPointer]=useState<{x:number;y:number}|null>(null);
 const [hoverIndex,setHoverIndex]=useState<number|null>(null);
 const width=920, height=360, left=18, right=18, top=20, bottom=28;
 const values=visible.flatMap(c=>[c.high,c.low]);
 const minValue=values.length?Math.min(...values):0, max=values.length?Math.max(...values):1, spread=Math.max(max-minValue,Math.abs(max)*0.00001,0.000001);
 const y=(price:number)=>top+(max-price)/spread*(height-top-bottom);
 const step=(width-left-right)/Math.max(visible.length,1);
 const bodyWidth=Math.max(3,Math.min(9,step*.62));
 const selected=hoverIndex===null?null:visible[hoverIndex]||null;
 const onMove=(event:React.PointerEvent<SVGSVGElement>)=>{
  const rect=event.currentTarget.getBoundingClientRect();
  const px=(event.clientX-rect.left)/rect.width*width;
  const py=(event.clientY-rect.top)/rect.height*height;
  const index=Math.max(0,Math.min(visible.length-1,Math.floor((px-left)/Math.max(step,1))));
  setPointer({x:px,y:py});setHoverIndex(visible.length?index:null);
 };
 const clearPointer=()=>{setPointer(null);setHoverIndex(null);};
 return <div className="s7c-chart-canvas">
  {loading&&<div className="s7c-chart-loading"><span className="s7c-spinner"/> Loading historical candles…</div>}
  {!loading&&visible.length===0&&<div className="s7c-chart-loading">Waiting for live Deriv candle data…</div>}
  <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Live Deriv candlestick price chart" onPointerMove={onMove} onPointerLeave={clearPointer}>
   {[0,1,2,3,4].map(i=>{const gy=top+(height-top-bottom)*i/4;return <g key={i}><line x1={left} x2={width-right} y1={gy} y2={gy} className="s7c-grid-line"/><text x={width-right} y={gy-5} textAnchor="end" className="s7c-axis-label">{formatPrice(max-spread*i/4)}</text></g>})}
   {visible.map((c,i)=>{const x=left+i*step+step/2;const rising=c.close>=c.open;const color=rising?'#0da979':'#ed5574';const bodyTop=y(Math.max(c.open,c.close));const bodyBottom=y(Math.min(c.open,c.close));const bodyHeight=Math.max(1.5,bodyBottom-bodyTop);return <g key={c.epoch}><line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth="1.5"/><rect x={x-bodyWidth/2} y={bodyTop} width={bodyWidth} height={bodyHeight} rx="1" fill={color}/></g>})}
   {visible.filter((_,i)=>i===0||i===visible.length-1||i%Math.max(1,Math.floor(visible.length/6))===0).map(c=><text key={c.epoch} x={left+visible.indexOf(c)*step+step/2} y={height-7} textAnchor="middle" className="s7c-axis-label">{formatTime(c.epoch)}</text>)}
   {selected&&pointer&&<g className="s7c-crosshair" pointerEvents="none"><line x1={pointer.x} x2={pointer.x} y1={top} y2={height-bottom}/><line x1={left} x2={width-right} y1={pointer.y} y2={pointer.y}/><circle cx={left+hoverIndex!*step+step/2} cy={y(selected.close)} r="4"/><rect x={Math.min(width-205,Math.max(left,pointer.x+12))} y={top+4} width="190" height="65" rx="8" className="s7c-crosshair-card"/><text x={Math.min(width-195,Math.max(left+10,pointer.x+22))} y={top+20}>O {formatPrice(selected.open)} · H {formatPrice(selected.high)}</text><text x={Math.min(width-195,Math.max(left+10,pointer.x+22))} y={top+36}>L {formatPrice(selected.low)} · C {formatPrice(selected.close)}</text><text x={Math.min(width-195,Math.max(left+10,pointer.x+22))} y={top+52}>{new Date(selected.epoch*1000).toLocaleString()}</text></g>}\n  </svg>
 </div>;
}

export default function CandlestickAI() {
 const [symbol,setSymbol]=useState('1HZ100V');
 const [timeframe,setTimeframe]=useState(60);
 const [candles,setCandles]=useState<Candle[]>([]);
 const [chartWindow,setChartWindow]=useState(90);
 const [connected,setConnected]=useState(false);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [lastPrice,setLastPrice]=useState<number|null>(null);
 const [lastTickAt,setLastTickAt]=useState<number|null>(null);
 const [activeMarkets,setActiveMarkets]=useState<string[]>([]);
 const [feedMode,setFeedMode]=useState<'connecting'|'live'|'offline'>('connecting');
 const socketRef=useRef<WebSocket|null>(null);
 const requestId=useRef(1);
 const subscriptionId=useRef<string|null>(null);
 const candleRef=useRef<Candle[]>([]);
 const selectedRef=useRef({symbol,timeframe});
 const reconnectRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const attemptsRef=useRef(0);

 useEffect(()=>{selectedRef.current={symbol,timeframe};},[symbol,timeframe]);
 const send = useCallback((payload:Record<string,unknown>)=>{
  const socket=socketRef.current;
  if(socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify({...payload,req_id:requestId.current++}));
 },[]);
 const loadMarket = useCallback((market:string,seconds:number)=>{
  const socket=socketRef.current;
  if(!socket||socket.readyState!==WebSocket.OPEN)return;
  if(subscriptionId.current){send({forget:subscriptionId.current});subscriptionId.current=null;}
  setLoading(true);setError('');setLastPrice(null);setLastTickAt(null);
  candleRef.current=[];setCandles([]);
  send({ticks_history:market,count:180,end:'latest',style:'candles',granularity:seconds});
  send({ticks:market,subscribe:1});
 },[send]);

 useEffect(()=>{
  let disposed=false;
  const connect=()=>{
   if(disposed)return;
   setFeedMode('connecting');
   const socket=new WebSocket(SOCKET_URL);
   socketRef.current=socket;
   socket.onopen=()=>{
    if(disposed){socket.close();return;}
    attemptsRef.current=0;setConnected(true);setFeedMode('live');setError('');
    send({active_symbols:'brief'});
   };
   socket.onmessage=(event)=>{
    let data:any;try{data=JSON.parse(event.data);}catch{return;}
    if(data.error){setError(String(data.error.message||'Deriv market data request failed.'));setLoading(false);return;}
    if(data.msg_type==='active_symbols'){
     setActiveMarkets((data.active_symbols||[]).map((item:any)=>item.symbol));
    }
    if(data.msg_type==='history'&&Array.isArray(data.candles)&&data.echo_req?.ticks_history===selectedRef.current.symbol&&Number(data.echo_req?.granularity)===selectedRef.current.timeframe){
     const normalized=data.candles.map((c:any)=>({epoch:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)})).filter((c:Candle)=>[c.epoch,c.open,c.high,c.low,c.close].every(Number.isFinite));
     candleRef.current=normalized;setCandles(normalized);setLoading(false);
     const latest=normalized[normalized.length-1];if(latest)setLastPrice(latest.close);
    }
    if(data.msg_type==='tick'&&data.tick&&(!data.echo_req?.ticks||data.echo_req.ticks===selectedRef.current.symbol)){
     const tick=data.tick;const quote=Number(tick.quote),epoch=Number(tick.epoch);
     if(!Number.isFinite(quote)||!Number.isFinite(epoch))return;
     setLastPrice(quote);setLastTickAt(epoch);
     const current=selectedRef.current, bucket=Math.floor(epoch/current.timeframe)*current.timeframe;
     const rows=candleRef.current.slice();const last=rows[rows.length-1];
     if(!last||last.epoch!==bucket){rows.push({epoch:bucket,open:quote,high:quote,low:quote,close:quote});}
     else{rows[rows.length-1]={...last,high:Math.max(last.high,quote),low:Math.min(last.low,quote),close:quote};}
     if(rows.length>240)rows.splice(0,rows.length-240);
     candleRef.current=rows;setCandles(rows);setLoading(false);
    }
    if(data.subscription?.id)subscriptionId.current=String(data.subscription.id);
   };
   socket.onerror=()=>{setError('Unable to reach Deriv public market data.');};
   socket.onclose=()=>{
    if(disposed)return;
    setConnected(false);setFeedMode('offline');setLoading(false);
    attemptsRef.current+=1;
    const delay=Math.min(15000,1000*Math.pow(2,Math.min(attemptsRef.current,4)));
    reconnectRef.current=setTimeout(connect,delay);
   };
  };
  connect();
  return ()=>{disposed=true;if(reconnectRef.current)clearTimeout(reconnectRef.current);socketRef.current?.close();socketRef.current=null;};
 },[loadMarket,send]);

 useEffect(()=>{if(connected)loadMarket(symbol,timeframe);},[symbol,timeframe,connected,loadMarket]);
 const market=MARKETS.find(item=>item.symbol===symbol)||MARKETS[0];
 const timeframeLabel=TIMEFRAMES.find(item=>item.seconds===timeframe)?.label||'1m';
 const candleChange=useMemo(()=>{if(candles.length<2)return 0;return candles[candles.length-1].close-candles[candles.length-2].close;},[candles]);
 const statusText=feedMode==='live'?'LIVE DERIV FEED':feedMode==='connecting'?'CONNECTING TO DERIV':'RECONNECTING';
 return <main className="s7c-page">
  <header className="s7c-header"><a className="s7c-brand" href="/"><span className="s7c-brand-mark">7</span><span><b>SEVEN 7</b><small>TRADEWINNERS PLATFORM</small></span></a><div className="s7c-header-center"><span className="s7c-live-dot"/><span>{statusText}</span><small>PUBLIC MARKET DATA</small></div><a className="s7c-home-link" href="/">← Platform Home</a></header>
  <section className="s7c-hero"><div><span className="s7c-eyebrow">NEW · PRICE ACTION WORKSPACE</span><h1>CANDLESTICK <em>AI</em></h1><p>Live Deriv candles. Multi-timeframe market structure. Pattern intelligence built around price action only.</p></div><div className="s7c-hero-orb"><span>✦</span><small>SEVEN 7</small></div></section>
  <section className="s7c-market-strip"><div className="s7c-market-title"><span>01</span><b>SELECT MARKET</b><small>{activeMarkets.length?activeMarkets.length+' active symbols received':'Loading available markets'}</small></div><div className="s7c-market-list">{MARKETS.map(item=><button type="button" key={item.symbol} className={symbol===item.symbol?'active':''} onClick={()=>setSymbol(item.symbol)}><i style={{background:item.color}}/><span>{item.label}</span><small>{item.symbol}</small></button>)}</div></section>
  <section className="s7c-workspace">
   <div className="s7c-chart-panel">
    <div className="s7c-panel-head"><div><span className="s7c-panel-kicker">LIVE PRICE ACTION</span><h2>{market.label}</h2><small>{symbol} · {timeframeLabel} candles</small></div><div className="s7c-price-box"><small>LAST PRICE</small><strong>{lastPrice===null?'—':formatPrice(lastPrice)}</strong><span className={candleChange>=0?'positive':'negative'}>{candleChange>=0?'▲':'▼'} {formatPrice(Math.abs(candleChange))}</span></div></div>
    <div className="s7c-chart-tools"><span>VIEW</span>{[30,60,90,180].map(size=><button type="button" key={size} className={chartWindow===size?'active':''} onClick={()=>setChartWindow(size)}>{size}</button>)}<small>candles · hover chart for OHLC</small></div>
    <div className="s7c-timeframes" aria-label="Candlestick timeframe">{TIMEFRAMES.map(item=><button type="button" key={item.seconds} className={timeframe===item.seconds?'active':''} onClick={()=>setTimeframe(item.seconds)}>{item.label}</button>)}</div>
    <CandleChart candles={candles} loading={loading} windowSize={chartWindow}/>
    <div className="s7c-chart-foot"><span><i className="up"/> Bullish candle</span><span><i className="down"/> Bearish candle</span><span>Visible: {Math.min(chartWindow,candles.length)}</span><span>{candles.length} candles loaded</span><span>{lastTickAt?new Date(lastTickAt*1000).toLocaleTimeString():'Waiting for tick'}</span></div>
   </div>
   <aside className="s7c-side">
    <article className="s7c-status-card"><div className="s7c-side-title"><span className="s7c-side-icon purple">◈</span><div><b>MARKET CONNECTION</b><small>Deriv public WebSocket</small></div></div><div className="s7c-connection-state"><i className={connected?'online':'offline'}/><strong>{connected?'Connected':'Disconnected'}</strong></div><p>{connected?'Receiving genuine Deriv market data.':'The chart will resume automatically when the connection returns.'}</p>{error&&<div className="s7c-error" role="alert">{error}</div>}</article>
    <article className="s7c-status-card"><div className="s7c-side-title"><span className="s7c-side-icon orange">⌁</span><div><b>CANDLE ENGINE</b><small>OHLC aggregation</small></div></div><div className="s7c-engine-stat"><strong>{candles.length}</strong><span>candles in memory</span></div><p>Historical OHLC candles are loaded first. Live ticks update the active candle without creating simulated prices.</p></article>
    <article className="s7c-status-card s7c-next-card"><div className="s7c-side-title"><span className="s7c-side-icon green">✧</span><div><b>PATTERN INTELLIGENCE</b><small>Chart tools enabled · next: pattern engine</small></div></div><div className="s7c-stage-list"><span><i className="done">✓</i> Live Deriv market feed</span><span><i className="done">✓</i> Multi-timeframe OHLC candles</span><span><i className="done">✓</i> Interactive chart inspection</span><span><i>03</i> Pattern recognition engine</span><span><i>04</i> Confirmation and scoring</span><span><i>05</i> Manual and auto trading</span></div><p>Pattern signals and order controls will activate only after their engines and safety checks are implemented.</p></article>
   </aside>
  </section>
  <footer className="s7c-footer"><span>SEVEN 7 · CANDLESTICK AI</span><span>Market data is live. Pattern analysis and execution are being added in controlled stages.</span><span>Trading involves risk. No profit is guaranteed.</span></footer>
 </main>;
}
