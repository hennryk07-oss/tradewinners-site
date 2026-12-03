import React, { useState } from 'react';
import { DEFAULT_MARKET_REGISTRY } from '@/flash-bot/intelligence/market-registry';
import './airplane-bot.scss';

type Strategy = 'OVER'|'UNDER'|'RISE'|'FALL'|'ONLY_UP'|'ONLY_DOWN'|'EVEN'|'ODD';
type Row = { enabled:boolean; strategy:Strategy; market:string; barrier:string; ticks:number; stake:string; martingale:boolean };
const choices: {value:Strategy;label:string}[]=[{value:'OVER',label:'Over'},{value:'UNDER',label:'Under'},{value:'RISE',label:'Rise'},{value:'FALL',label:'Fall'},{value:'ONLY_UP',label:'Only Up'},{value:'ONLY_DOWN',label:'Only Down'},{value:'EVEN',label:'Even'},{value:'ODD',label:'Odd'}];
const initial=():Row[]=>Array.from({length:8},(_,i)=>({enabled:i===0,strategy:'OVER',market:'R_100',barrier:'5',ticks:2,stake:'1.00',martingale:false}));
const timed=(s:Strategy)=>['RISE','FALL','ONLY_UP','ONLY_DOWN'].includes(s);
export default function AirplaneBot(){
 const [rows,setRows]=useState<Row[]>(initial),[settings,setSettings]=useState(false),[stage,setStage]=useState('parked'),[status,setStatus]=useState('Configure your contracts and connect Deriv'),[account,setAccount]=useState('demo'),[stopLoss,setStopLoss]=useState('20'),[takeProfit,setTakeProfit]=useState('20'),[crashAfter,setCrashAfter]=useState('4');
 const update=(i:number,p:Partial<Row>)=>setRows(old=>old.map((r,n)=>n===i?{...r,...p}:r));
 return <main className={'s7-airplane s7-airplane--'+stage}>
  <header className="s7-airplane__header"><a href="/" className="s7-airplane__brand"><b>7</b><span>SEVEN 7<small>AIRPLANE BOT</small></span></a><button onClick={()=>setSettings(true)}>⚙ FLIGHT SETTINGS</button></header>
  <section className="s7-airplane__scene">
   <div className="s7-airplane__sun"/><div className="s7-airplane__cloud cloud-a"/><div className="s7-airplane__cloud cloud-b"/><div className="s7-airplane__mountain mountain-a"/><div className="s7-airplane__mountain mountain-b"/>
   <div className="s7-airplane__terminal">SEVEN 7 INTERNATIONAL <i/><i/><i/></div><div className="s7-airplane__tower"><b>7</b></div><div className="s7-airplane__runway"><span/></div>
   <svg className="s7-airplane__plane" viewBox="0 0 440 150" role="img" aria-label="Original SEVEN 7 passenger airplane"><path d="M18 70 Q65 52 160 58 L396 65 Q430 68 432 76 Q421 84 394 86 L160 95 Q64 101 18 82 Q5 77 18 70Z" fill="#f7fcff" stroke="#477895" strokeWidth="2"/><path d="M175 68 L250 8 Q266 2 280 10 L250 72 L290 88 L280 98 L250 105 L175 84Z" fill="#9ec9e3" stroke="#477895" strokeWidth="2"/><path d="M65 67 L25 34 L12 39 L35 77 L13 113 L26 119 L67 87Z" fill="#d9efff" stroke="#477895" strokeWidth="2"/><path d="M110 94 Q220 109 370 84" fill="none" stroke="#24a9c6" strokeWidth="5"/><text x="274" y="83" fontSize="15" fontWeight="900" fill="#17628d">SEVEN 7</text></svg>
   {stage==='crashed'&&<div className="s7-airplane__crash">🔥 <b>FLIGHT CRASHED</b><small>Restart required</small></div>}
   <div className="s7-airplane__caption"><b>{stage==='taxi'?'RUNWAY PREPARATION':stage==='airborne'?'IN FLIGHT':stage==='crashed'?'FLIGHT TERMINATED':'READY FOR DEPARTURE'}</b><span>{status}</span></div>
  </section>
  <section className="s7-airplane__stats"><div><small>SESSION P/L</small><b>0.00 USD</b></div><div><small>LOSING STREAK</small><b>0 / {crashAfter}</b></div><div><small>FLIGHT BATCHES</small><b>0</b></div><div><small>SELECTED CONTRACTS</small><b>{rows.filter(r=>r.enabled).length}</b></div></section>
  <section className="s7-airplane__actions"><button className="launch" onClick={()=>{setStage('taxi');setStatus('Engines started · taxiing to runway')}}>✈ START FLIGHT</button><button onClick={()=>{setStage('parked');setStatus('Flight stopped')}}>STOP</button><button onClick={()=>setSettings(true)}>SETTINGS</button></section>
  <section className="s7-airplane__telemetry"><small>FLIGHT TELEMETRY</small><h2>Contract results</h2><p>Confirmed Deriv results will appear here when the live flight engine is connected.</p></section>
  {settings&&<div className="s7-airplane__overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setSettings(false)}}><section className="s7-airplane__panel" role="dialog" aria-modal="true"><header><div><small>SEVEN 7 FLIGHT DECK</small><h2>Flight settings</h2></div><button onClick={()=>setSettings(false)}>×</button></header><div className="s7-airplane__panel-body">
   <label className="global-field">Account mode<select value={account} onChange={e=>setAccount(e.target.value)}><option value="demo">Demo</option><option value="real">Real</option></select></label>
   {rows.map((r,i)=><article className={'contract '+(r.enabled?'enabled':'')} key={i}><label className="toggle"><input type="checkbox" checked={r.enabled} onChange={e=>update(i,{enabled:e.target.checked})}/><b>CONTRACT {i+1}</b><span>{r.enabled?'SELECTED':'OFF'}</span></label><div className="fields">
    <label>Prediction<select value={r.strategy} onChange={e=>update(i,{strategy:e.target.value as Strategy})}>{choices.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
    <label>Market<select value={r.market} onChange={e=>update(i,{market:e.target.value})}>{DEFAULT_MARKET_REGISTRY.map(m=><option key={m.symbol} value={m.symbol}>{m.label} ({m.symbol})</option>)}</select></label>
    {(r.strategy==='OVER'||r.strategy==='UNDER')&&<label>Barrier<select value={r.barrier} onChange={e=>update(i,{barrier:e.target.value})}>{Array.from({length:10},(_,d)=><option key={d}>{d}</option>)}</select></label>}
    {timed(r.strategy)&&<label>Duration ticks<select value={r.ticks} onChange={e=>update(i,{ticks:Number(e.target.value)})}>{[2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label>}
    <label>Stake amount<input type="number" min="0.01" step="0.01" value={r.stake} onChange={e=>update(i,{stake:e.target.value})}/></label>
   </div><label className="martingale"><input type="checkbox" checked={r.martingale} onChange={e=>update(i,{martingale:e.target.checked})}/> Martingale · 1.5× <span>{r.martingale?'ON':'OFF'}</span></label></article>)}
   <div className="risk"><label>Stop loss<input value={stopLoss} onChange={e=>setStopLoss(e.target.value)}/></label><label>Take profit<input value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label><label>Crash after<select value={crashAfter} onChange={e=>setCrashAfter(e.target.value)}><option value="3">3 losses</option><option value="4">4 losses</option></select></label></div>
   <p className="disclaimer">Flight deck visual and settings preview. Live multi-contract execution must be connected and validated before this control can place trades.</p>
  </div><footer><button onClick={()=>setSettings(false)}>SAVE SETTINGS</button></footer></section></div>}
 </main>
}
