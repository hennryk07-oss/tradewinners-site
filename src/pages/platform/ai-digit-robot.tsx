import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import './ai-digit-robot.scss';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
type Tick = { quote:number; epoch:number; digit:number; pip:number };
type MarketState = { quote:number|null; pip:number; history:Tick[]; connected:boolean };
type Candle = { open:number; high:number; low:number; close:number; firstEpoch:number };
type ContractChoice = 'AUTO'|'DIGITEVEN'|'DIGITODD'|'OVER2'|'OVER3'|'OVER4'|'OVER5'|'OVER6'|'OVER7'|'UNDER1'|'UNDER2'|'UNDER3'|'UNDER4'|'UNDER5'|'UNDER6'|'UNDER7'|'UNDER8'|'UNDER9';
const emptyMarket = ():MarketState => ({quote:null,pip:2,history:[],connected:false});
const contractOptions:{value:ContractChoice;label:string}[] = [
 {value:'AUTO',label:'AI chooses from live analysis'},{value:'DIGITEVEN',label:'Even'},{value:'DIGITODD',label:'Odd'},
 ...[2,3,4,5,6,7].map(n=>({value:('OVER'+n) as ContractChoice,label:'Over '+n})),
 ...[1,2,3,4,5,6,7,8,9].map(n=>({value:('UNDER'+n) as ContractChoice,label:'Under '+n}))
];
function digitOf(quote:number,pip:number){const shown=quote.toFixed(pip);const digits=shown.replace(/[^0-9]/g,'');return Number(digits.slice(-1));}
function outcomeRate(history:Tick[], choice:ContractChoice){
 if(!history.length)return 0;
 const hits=history.filter(t=>choice==='DIGITEVEN'?t.digit%2===0:choice==='DIGITODD'?t.digit%2===1:choice.startsWith('OVER')?t.digit>Number(choice.slice(4)):choice.startsWith('UNDER')?t.digit<Number(choice.slice(5)):false).length;
 return hits/history.length*100;
}
function chooseBest(history:Tick[]):ContractChoice{
 const choices:ContractChoice[]=['DIGITEVEN','DIGITODD','OVER2','OVER3','OVER4','OVER5','OVER6','OVER7','UNDER1','UNDER2','UNDER3','UNDER4','UNDER5','UNDER6','UNDER7','UNDER8','UNDER9'];
 return choices.sort((a,b)=>outcomeRate(history,b)-outcomeRate(history,a))[0]||'DIGITEVEN';
}
function labelFor(choice:ContractChoice){return contractOptions.find(x=>x.value===choice)?.label||choice;}
export default function AiDigitRobot(){
 const [market,setMarket]=useState('R_25');
 const [markets,setMarkets]=useState<Record<string,MarketState>>(()=>Object.fromEntries(MARKETS.map(m=>[m,emptyMarket()])));
 const [mode,setMode]=useState<'ai'|'manual'>('ai');
 const [contract,setContract]=useState<ContractChoice>('AUTO');
 const [stake,setStake]=useState('5.00');
 const [stopLoss,setStopLoss]=useState('20');
 const [martingale,setMartingale]=useState(true);
 const [takeProfit,setTakeProfit]=useState('30');
 const [tradeLimit,setTradeLimit]=useState('10');
 const [running,setRunning]=useState(false);
 const [status,setStatus]=useState('Connecting to Deriv live market data…');
 const [settingsOpen,setSettingsOpen]=useState(true);
 const [sampleSize,setSampleSize]=useState('200');
 const socket=useRef<WebSocket|null>(null);
 const selected=markets[market]||emptyMarket();
 const history=selected.history;
 const latest=history[history.length-1];
 const analysisHistory=useMemo(()=>history.slice(-Number(sampleSize)),[history,sampleSize]);
 const distribution=useMemo(()=>Array.from({length:10},(_,digit)=>analysisHistory.filter(t=>t.digit===digit).length),[analysisHistory]);
 const sample=analysisHistory.length;
 const candles=useMemo<Candle[]>(()=>{const ticks=history.slice(-240);const grouped:Candle[]=[];for(let i=0;i<ticks.length;i+=5){const chunk=ticks.slice(i,i+5);if(!chunk.length)continue;const values=chunk.map(t=>t.quote);grouped.push({open:values[0],high:Math.max(...values),low:Math.min(...values),close:values[values.length-1],firstEpoch:chunk[0].epoch});}return grouped.slice(-48);},[history]);
 const chosen=contract==='AUTO'?chooseBest(analysisHistory):contract;
 const chosenRate=outcomeRate(analysisHistory,chosen);
 const greenRate=sample?distribution.slice(0,5).reduce((a,b)=>a+b,0)/sample*100:0;
 const redRate=100-greenRate;
 useEffect(()=>{
  const ws=new WebSocket('wss://ws.derivws.com/websockets/v3?app_id='+encodeURIComponent(APP_ID));
  socket.current=ws;
  ws.onopen=()=>{MARKETS.forEach(symbol=>ws.send(JSON.stringify({ticks:symbol,subscribe:1})));setStatus('Live Deriv market feed connected · all 13 indices streaming.');};
  ws.onmessage=(event)=>{
   try{
    const msg=JSON.parse(String(event.data));
    if(msg.msg_type!=='tick'||!msg.tick)return;
    const symbol=String(msg.tick.symbol||'');if(!MARKETS.includes(symbol))return;
    const quote=Number(msg.tick.quote),epoch=Number(msg.tick.epoch),pip=Number(msg.tick.pip_size);
    if(!Number.isFinite(quote)||!Number.isFinite(epoch)||!Number.isInteger(pip)||pip<0||pip>10)return;
    const tick={quote,epoch,pip,digit:digitOf(quote,pip)};
    setMarkets(old=>({...old,[symbol]:{quote,pip,connected:true,history:[...(old[symbol]?.history||[]),tick].slice(-1000)}}));
   }catch{/* Ignore malformed market messages. */}
  };
  ws.onerror=()=>setStatus('Market feed interrupted · waiting for Deriv connection.');
  ws.onclose=()=>{setStatus('Market feed disconnected. Refresh to reconnect.');setRunning(false);};
  return()=>{setRunning(false);ws.close();socket.current=null;};
 },[]);
 const price=(symbol:string)=>{const state=markets[symbol];return state?.quote===null||state?.quote===undefined?'—':state.quote.toFixed(state.pip);};
 const candleValues=candles.flatMap(c=>[c.high,c.low]);
 const min=candleValues.length?Math.min(...candleValues):0;
 const max=candleValues.length?Math.max(...candleValues):1;
 const candleY=(value:number)=>205-((value-min)/(max-min||1))*170;
 const candleWidth=Math.max(5,Math.min(14,820/Math.max(1,candles.length)*.58));
 const start=()=>{if(sample<20){setStatus('Collecting more live ticks before analysis. At least 20 observations are required.');return;}setRunning(true);setStatus(mode==='ai'?'AI analysis armed · evaluating live Deriv observations. Trade execution is not enabled in this first build.':'Manual mode selected · live analysis is ready. Trade execution is not enabled in this first build.');};
 const stop=()=>{setRunning(false);setStatus('Stopped · no trades are being submitted.');};
 return <main className="s7-air">
  <header className="s7-air__hero">
   <div className="s7-air__brand"><span className="s7-air__crown">♛</span><div><b>SEVEN <em>7</em></b><small>PLATFORM</small></div></div>
   <div className="s7-air__mascot" aria-hidden="true"><span>🤖</span><i>✦</i></div>
   <div className="s7-air__hero-copy"><h1>Your Smart Trading Robot</h1><p>Live Deriv data · AI market analysis</p></div>
   <div className="s7-air__hero-actions"><span className="s7-air__live-dot"/> LIVE MARKET <Link to="/">← Homepage</Link></div>
  </header>
  <div className="s7-air__layout">
   <aside className="s7-air__sidebar">
    <Link to="/" className="s7-air__nav s7-air__nav--active"><span>💎</span><b>SEVEN 7<br/><small>Platform Home</small></b></Link>
    <Link to="/smart-trader" className="s7-air__nav"><span>💠</span><b>Smart Trader</b></Link>
    <Link to="/diamond-even" className="s7-air__nav"><span>💎</span><b>Diamond</b></Link>
    <Link to="/even-odd" className="s7-air__nav"><span>🚀</span><b>Hybrid AI</b></Link>
    <Link to="/classic-bot" className="s7-air__nav"><span>⚡</span><b>Classic Bot</b></Link>
    <Link to="/robot-bot" className="s7-air__nav"><span>🤖</span><b>Robot Bot</b></Link>
    <div className="s7-air__support">🎧 <b>Support<br/>Customer Care</b></div>
   </aside>
   <section className="s7-air__main">
    <div className="s7-air__topline"><div><strong>AI DIGIT TRADING ROBOT</strong><span>Live market intelligence workspace</span></div><div className="s7-air__status"><i/> {selected.connected?'DERIV LIVE':'CONNECTING'}</div></div>
    <div className="s7-air__workspace">
     <section className="s7-air__chart-card">
      <div className="s7-air__chart-head"><label>📈 <select value={market} onChange={e=>setMarket(e.target.value)}>{MARKETS.map(m=><option key={m} value={m}>{m.replace('_',' ')} {m.startsWith('1HZ')?'Volatility Index':'Index'}</option>)}</select></label><strong>Current Price: <em>{price(market)}</em></strong></div>
      <div className="s7-air__chart-legend"><span><i className="green"/> Green digit frequency <b>{greenRate.toFixed(1)}%</b></span><span><i className="red"/> Red digit frequency <b>{redRate.toFixed(1)}%</b></span><small>Observed sample · {sample} ticks</small></div>
      <div className="s7-air__chart"><div className="s7-air__gridlines"/>{candles.length>1?<svg viewBox="0 0 900 240" preserveAspectRatio="none">{candles.map((c,i)=>{const x=22+i*(856/Math.max(1,candles.length));const rising=c.close>=c.open;const top=candleY(Math.max(c.open,c.close));const bottom=candleY(Math.min(c.open,c.close));return <g key={c.firstEpoch}><line x1={x} x2={x} y1={candleY(c.high)} y2={candleY(c.low)} stroke={rising?'#18ed83':'#ff405c'} strokeWidth="2"/><rect x={x-candleWidth/2} y={top} width={candleWidth} height={Math.max(2,bottom-top)} rx="1" fill={rising?'#18ed83':'#ff405c'} stroke={rising?'#18ed83':'#ff405c'}/></g>})}</svg>:<div className="s7-air__chart-empty">Waiting for live Deriv ticks to form candles…</div>}</div>
      <div className="s7-air__chart-foot"><span>Latest tick digit <b>{latest?.digit??'—'}</b></span><span>Market <b>{market}</b></span><span>Live observations <b>{sample}</b></span></div>
     </section>
     <aside className={'s7-air__settings '+(settingsOpen?'is-open':'')}><button className="s7-air__settings-title" onClick={()=>setSettingsOpen(!settingsOpen)}>⚙ SETTINGS <span>{settingsOpen?'−':'+'}</span></button>{settingsOpen&&<div className="s7-air__settings-fields">
      <label>Volatility Index<select value={market} onChange={e=>setMarket(e.target.value)}>{MARKETS.map(m=><option key={m}>{m}</option>)}</select></label>
      <label>Contract type<select value={contract} onChange={e=>setContract(e.target.value as ContractChoice)}>{contractOptions.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      <label>Stake amount<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label>
      <label>Stop-loss<input type="number" min="0" step="0.01" value={stopLoss} onChange={e=>setStopLoss(e.target.value)}/></label>
      <label className="s7-air__toggle-label">Martingale 1.5× <input type="checkbox" checked={martingale} onChange={e=>setMartingale(e.target.checked)}/></label>
      <label>Take profit<input type="number" min="0" step="0.01" value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label>
      <label>Number of trades<input type="number" min="1" max="500" value={tradeLimit} onChange={e=>setTradeLimit(e.target.value)}/></label>
      <label>Analysis sample<select value={sampleSize} onChange={e=>setSampleSize(e.target.value)}><option value="100">Last 100 ticks</option><option value="200">Last 200 ticks</option><option value="500">Last 500 ticks</option><option value="1000">Last 1,000 ticks</option></select></label>
     </div>}</aside>
    </div>
    <section className="s7-air__controls">
     <div className="s7-air__ai-card"><span>🤖</span><div><b>START AI</b><small>Analyse the selected contract using live observations</small></div></div>
     <div className="s7-air__mode"><b>TRADING MODE</b><div><button className={mode==='ai'?'is-active':''} onClick={()=>setMode('ai')}>✦ AI Trading</button><button className={mode==='manual'?'is-active':''} onClick={()=>setMode('manual')}>♙ Manual</button></div></div>
     <button className="s7-air__start" onClick={start} disabled={running}>▶ START</button><button className="s7-air__stop" onClick={stop} disabled={!running}>■ STOP</button>
    </section>
    <section className="s7-air__digits">
     <div className="s7-air__section-title">✦ SELECT DIGIT <small>Live Deriv tick frequency</small></div>
     <div className="s7-air__digit-grid">{distribution.map((count,digit)=>{const pct=sample?count/sample*100:0;return <div className={'s7-air__digit '+(digit<5?'is-green':'is-red')} key={digit}><div className="s7-air__digit-ring"><b>{digit}</b><strong>{pct.toFixed(1)}%</strong></div><div className="s7-air__bar"><i style={{width:pct+'%'}}/></div></div>})}</div>
     <p className="s7-air__disclaimer">Percentages show the observed frequency of each digit in the displayed live sample. They are not guaranteed next-tick probabilities or a promise of profit.</p>
    </section>
    <section className="s7-air__analysis"><div><small>AI ANALYSIS · OBSERVED SAMPLE</small><b>{labelFor(chosen)}</b><span>{chosenRate.toFixed(1)}% historical hit frequency across {sample} collected ticks</span></div><div className="s7-air__market-strip">{MARKETS.map(m=><div key={m}><small>{m}</small><b>{price(m)}</b></div>)}</div></section>
    <div className="s7-air__notice">{status}</div>
    <footer className="s7-air__footer">SEVEN 7 PLATFORM · LIVE DERIV MARKET DATA · TRADING CONTROLS</footer>
   </section>
  </div>
 </main>;
}
