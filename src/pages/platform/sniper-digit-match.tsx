import React,{useCallback,useEffect,useRef,useState} from 'react';
import {getAuthInfo,initiateLogin,refreshAccessToken} from '@/external/deriv-core';
import {DerivWSAccountsService,type DerivAccount} from '@/services/derivws-accounts.service';
import {DEFAULT_MARKET_REGISTRY} from '@/flash-bot/intelligence/market-registry';
import {analyzeSniperDigits,buildSniperDigitMatchProposal,recognizeSniperDigit,validateSniperProposal,type DigitTargetMode,type SniperAnalysis,type SniperTick,type SniperDigit} from '@/seven7-sniper/digit-match-engine';
import {recordSettledDerivTrade} from '@/trading/client-trade-journal';
import './sniper-digit-match.scss';
const APP_ID=process.env.NEXT_PUBLIC_DERIV_APP_ID||'34ZkCrLF2vSsE35nuxJoy';
type Trade={id:string;digit:number;symbol:string;stake:number;pnl?:number;status:'buying'|'open'|'won'|'lost'|'sold';};
const read=(key:string,fallback:any)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
const emptyAnalysis:SniperAnalysis={samples:0,latestDigit:null,ranks:[],selected:[],window:500,holdoutSize:0};
export default function SniperDigitMatchBot(){
 const [accountMode,setAccountMode]=useState<'demo'|'real'>('demo');
 const [account,setAccount]=useState<DerivAccount|null>(null);
 const [connected,setConnected]=useState(false);
 const [ready,setReady]=useState(false);
 const [connecting,setConnecting]=useState(false);
 const [balance,setBalance]=useState<number|null>(null);
 const [market,setMarket]=useState('R_100');
 const [stake,setStake]=useState('0.35');
 const [maxStake,setMaxStake]=useState('5.00');
 const [manualTargets,setManualTargets]=useState<number[]>([1,4]);
 const [activeCount,setActiveCount]=useState(0);
 const settledCountRef=useRef(0);
 const [windowSize,setWindowSize]=useState(500);
 const [mode,setMode]=useState<DigitTargetMode>('two');
 const [autoTargets,setAutoTargets]=useState(true);
 const [autoExecution,setAutoExecution]=useState(false);
 const [maxConcurrent,setMaxConcurrent]=useState(2);
 const [stopLoss,setStopLoss]=useState('20');
 const [takeProfit,setTakeProfit]=useState('20');
 const [maxTrades,setMaxTrades]=useState(20);
 const [status,setStatus]=useState('Connect Deriv Demo to begin live digit analysis.');
 const [error,setError]=useState('');
 const [analysis,setAnalysis]=useState<SniperAnalysis>(emptyAnalysis);
 const [ticks,setTicks]=useState<SniperTick[]>([]);
 const [trades,setTrades]=useState<Trade[]>([]);
 const [net,setNet]=useState(0);
 const [wins,setWins]=useState(0);
 const [losses,setLosses]=useState(0);
 const [running,setRunning]=useState(false);
 const socketRef=useRef<WebSocket|null>(null);
 const accountRef=useRef<DerivAccount|null>(null);
 const settingsRef=useRef({market,stake,maxStake,windowSize,mode,autoTargets,manualTargets,autoExecution,maxConcurrent,stopLoss,takeProfit,maxTrades});
 const ticksRef=useRef<SniperTick[]>([]);
 const analysisRef=useRef<SniperAnalysis>(emptyAnalysis);
 const pipStepRef=useRef<number|null>(null);
 const reqRef=useRef(61000);
 const proposalDigitsRef=useRef<Map<number,number>>(new Map());
 const buyDigitsRef=useRef<Map<number,number>>(new Map());
 const activeRef=useRef<Map<string,Trade>>(new Map());
 const pendingDigitsRef=useRef<Set<number>>(new Set());
 const lastProposalAtRef=useRef<Map<number,number>>(new Map());
 const settledRef=useRef<Set<string>>(new Set());
 const netRef=useRef(0);
 const runningRef=useRef(false);
 const readyRef=useRef(false);
 const [portfolioClear,setPortfolioClear]=useState(false);
 const restoringRef=useRef(false);
 useEffect(()=>{settingsRef.current={market,stake,maxStake,windowSize,mode,autoTargets,manualTargets,autoExecution,maxConcurrent,stopLoss,takeProfit,maxTrades};},[market,stake,maxStake,windowSize,mode,autoTargets,manualTargets,autoExecution,maxConcurrent,stopLoss,takeProfit,maxTrades]);
 useEffect(()=>{accountRef.current=account;},[account]);
 const send=useCallback((payload:Record<string,unknown>)=>{const ws=socketRef.current;if(!ws||ws.readyState!==WebSocket.OPEN)return false;ws.send(JSON.stringify({...payload,req_id:++reqRef.current}));return true;},[]);
 const stop=useCallback((reason='Sniper Digit Match stopped. Open contracts will continue to settle.')=>{runningRef.current=false;setRunning(false);setStatus(reason);},[]);
 const connectAccount=useCallback(async(selected:DerivAccount,token:string)=>{
  socketRef.current?.close();setAccount(null);setReady(false);readyRef.current=false;setConnecting(true);setError('');
  const url=await DerivWSAccountsService.fetchOTPWebSocketURL(token,selected.account_id);
  const ws=new WebSocket(url);socketRef.current=ws;
  ws.onopen=()=>{if(socketRef.current!==ws)return;setConnected(true);setAccount(selected);setConnecting(false);setStatus('Checking account and market metadata…');ws.send(JSON.stringify({balance:1,subscribe:1,req_id:++reqRef.current}));ws.send(JSON.stringify({portfolio:1,req_id:++reqRef.current}));ws.send(JSON.stringify({active_symbols:'brief',req_id:++reqRef.current}));};
  ws.onmessage=event=>{
   if(socketRef.current!==ws)return;let m:any;try{m=JSON.parse(String(event.data));}catch{return;}
   if(m.error){const requestId=Number(m.req_id);const proposalDigit=proposalDigitsRef.current.get(requestId);if(proposalDigit!==undefined){proposalDigitsRef.current.delete(requestId);pendingDigitsRef.current.delete(proposalDigit);}const buyDigit=buyDigitsRef.current.get(requestId);if(buyDigit!==undefined){buyDigitsRef.current.delete(requestId);stop('Purchase acknowledgement uncertain. Check Deriv contract history before restarting.');}setError(m.error.message||'Deriv rejected the request.');return;}
   if(m.msg_type==='balance'){const b=Number(m.balance?.balance);if(Number.isFinite(b))setBalance(b);}
   if(m.msg_type==='portfolio'){const open=(m.portfolio?.contracts||[]).filter((c:any)=>c.is_expired===0||c.is_sold===0);setPortfolioClear(open.length===0);setReady(true);readyRef.current=open.length===0;if(open.length)setStatus('Existing open contracts detected. Wait for the account portfolio to clear before starting.');else setStatus('Account ready · waiting for market metadata');}
   if(m.msg_type==='active_symbols'){
    const found=(m.active_symbols||[]).find((x:any)=>x.underlying_symbol===settingsRef.current.market||x.symbol===settingsRef.current.market);
    const pip=Number(found?.pip_size??found?.pip);if(Number.isInteger(pip)&&pip>=0&&pip<=10)pipStepRef.current=Math.pow(10,-pip);
    if(found&&pipStepRef.current){ws.send(JSON.stringify({ticks:settingsRef.current.market,subscribe:1,req_id:++reqRef.current}));setStatus('Live tick stream connected · building digit evidence');}
    else setError('Deriv did not return valid pip precision for this market. Select another verified market.');
   }
   if(m.msg_type==='tick'){
    const t=m.tick;const quote=Number(t?.quote),epoch=Number(t?.epoch),step=pipStepRef.current;
    if(!Number.isFinite(quote)||!Number.isFinite(epoch)||!step)return;
    let digit:SniperDigit;try{digit=recognizeSniperDigit(quote,step);}catch{return;}
    const sample:SniperTick={digit,epoch,quote};
    const previous=ticksRef.current;if(previous.some(x=>x.epoch===epoch))return;
    const next=[...previous,sample].slice(-2000);ticksRef.current=next;setTicks(next.slice(-30));
    const s=settingsRef.current;const nextAnalysis=analyzeSniperDigits({samples:next,window:s.windowSize,mode:s.mode});
    const selectedTargets=s.autoTargets?nextAnalysis.selected:s.manualTargets;
    const displayAnalysis={...nextAnalysis,selected:selectedTargets as SniperDigit[]};
    analysisRef.current=displayAnalysis;setAnalysis(displayAnalysis);
    if(runningRef.current&&s.autoExecution)for(const target of selectedTargets){const active=activeRef.current.size;if(active+pendingDigitsRef.current.size>=s.maxConcurrent)break;if(pendingDigitsRef.current.has(target))continue;const last=lastProposalAtRef.current.get(target)||0;if(Date.now()-last<5000)continue;if(next.length<100)continue;
      pendingDigitsRef.current.add(target);lastProposalAtRef.current.set(target,Date.now());
      const stakeValue=Number(s.stake);const currency=accountRef.current?.currency||'USD';
      try{const req=buildSniperDigitMatchProposal(s.market,stakeValue,currency,target);const reqId=++reqRef.current;proposalDigitsRef.current.set(reqId,target);ws.send(JSON.stringify({...req,req_id:reqId}));}catch(e){pendingDigitsRef.current.delete(target);setError(e instanceof Error?e.message:'Invalid proposal configuration.');}
    }
   }
   if(m.msg_type==='proposal'){
    const id=Number(m.req_id),digit=proposalDigitsRef.current.get(id);if(digit===undefined)return;proposalDigitsRef.current.delete(id);
    const proposal=m.proposal;const s=settingsRef.current;const now=Math.floor(Date.now()/1000);
    const echoed=m.echo_req||{};const normalizedProposal={...proposal,contract_type:echoed.contract_type,underlying_symbol:echoed.underlying_symbol,barrier:echoed.barrier};
    const valid=validateSniperProposal(normalizedProposal,{symbol:s.market,stake:Number(s.stake),currency:accountRef.current?.currency||'USD',digit:digit as SniperDigit,nowEpoch:now});
    if(m.subscription?.id)ws.send(JSON.stringify({forget:m.subscription.id,req_id:++reqRef.current}));
    if(!valid){pendingDigitsRef.current.delete(digit);return;}
    const cost=Number(proposal.ask_price),payout=Number(proposal.payout);
    const evidence=analyzeSniperDigits({samples:ticksRef.current,window:s.windowSize,mode:s.mode,breakEvenProbability:cost/payout});
    const rank=evidence.ranks.find(x=>x.digit===digit);
    if(!rank?.eligibleForExecution||!runningRef.current||!s.autoExecution){pendingDigitsRef.current.delete(digit);return;}
    if(accountRef.current?.account_type!=='demo'){pendingDigitsRef.current.delete(digit);setError('Real trading remains locked until a successful end-to-end Demo execution and settlement test is verified.');stop('Real execution locked · Demo verification required.');return;}
    const reqId=++reqRef.current;buyDigitsRef.current.set(reqId,digit);
    const accepted=ws.send(JSON.stringify({buy:String(proposal.id),price:cost,req_id:reqId}));
    if(!accepted){buyDigitsRef.current.delete(reqId);pendingDigitsRef.current.delete(digit);}
   }
   if(m.msg_type==='buy'){
    const id=Number(m.req_id),digit=buyDigitsRef.current.get(id);if(digit===undefined)return;buyDigitsRef.current.delete(id);
    const contractId=String(m.buy?.contract_id||'');if(!contractId){pendingDigitsRef.current.delete(digit);stop('Deriv did not confirm the contract. Check contract history before restarting.');return;}
    const trade:Trade={id:contractId,digit,symbol:settingsRef.current.market,stake:Number(m.buy?.buy_price||settingsRef.current.stake),status:'open'};
    activeRef.current.set(contractId,trade);setActiveCount(activeRef.current.size);setTrades(previous=>[trade,...previous].slice(0,100));setStatus('Digit Match contract open · waiting for Deriv settlement');
    ws.send(JSON.stringify({proposal_open_contract:1,contract_id:Number(contractId),subscribe:1,req_id:++reqRef.current}));
   }
   if(m.msg_type==='proposal_open_contract'){
    const c=m.proposal_open_contract;if(!c||!c.is_sold)return;const id=String(c.contract_id);if(settledRef.current.has(id))return;settledRef.current.add(id);
    const trade=activeRef.current.get(id);if(!trade)return;const pnl=Number(c.profit||0);if(!Number.isFinite(pnl)){stop('Settlement returned an invalid P/L. Manual reconciliation required.');return;}
    activeRef.current.delete(id);pendingDigitsRef.current.delete(trade.digit);const updated={...trade,pnl,status:(pnl>0?'won':pnl<0?'lost':'sold') as Trade['status']};setActiveCount(activeRef.current.size);settledCountRef.current+=1;
    setTrades(previous=>[updated,...previous.filter(x=>x.id!==id)].slice(0,100));netRef.current+=pnl;setNet(netRef.current);if(pnl>0)setWins(x=>x+1);else if(pnl<0)setLosses(x=>x+1);
    const auth=getAuthInfo(),linked=accountRef.current;if(auth?.access_token&&linked){const now=new Date().toISOString();void recordSettledDerivTrade({accessToken:auth.access_token,accountId:linked.account_id,accountType:linked.account_type,strategyId:'sniper-digit-match',contractId:id,contractType:'DIGITMATCH',symbol:trade.symbol,stake:Number(c.buy_price||trade.stake),payout:Number(c.payout||0),profit:pnl,status:pnl>0?'won':pnl<0?'lost':'sold',openedAt:Number(c.purchase_time)>0?new Date(Number(c.purchase_time)*1000).toISOString():now,settledAt:now});}
    if(m.subscription?.id)ws.send(JSON.stringify({forget:m.subscription.id,req_id:++reqRef.current}));
    const sl=Number(settingsRef.current.stopLoss),tp=Number(settingsRef.current.takeProfit);
    if((sl>0&&netRef.current<=-sl)||(tp>0&&netRef.current>=tp)||settledCountRef.current>=settingsRef.current.maxTrades)stop('Session risk limit reached · new purchases paused.');
    else setStatus(pnl>0?'Digit Match WIN · settled by Deriv':'Digit Match LOSS · settled by Deriv');
   }
  };
  ws.onerror=()=>{if(socketRef.current!==ws)return;setConnected(false);setReady(false);readyRef.current=false;stop('Connection lost · no new purchases. Check Deriv contract history for unsettled orders.');setError('Deriv WebSocket connection error.');};
  ws.onclose=()=>{if(socketRef.current!==ws)return;setConnected(false);setReady(false);readyRef.current=false;stop('Deriv connection closed. Any accepted contract must be reconciled before restarting.');};
 },[stop]);
 const restore=useCallback(async()=>{if(restoringRef.current||accountRef.current)return;restoringRef.current=true;setConnecting(true);try{let auth=getAuthInfo();if(!auth?.access_token)throw new Error('Authorize a Deriv account to connect.');if(auth.expires_at&&Date.now()>=auth.expires_at*1000-30000){if(!auth.refresh_token)throw new Error('Deriv authorization expired.');auth=await refreshAccessToken(auth.refresh_token,APP_ID);}const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);const selected=accounts.find(x=>x.account_type===accountMode);if(!selected)throw new Error('No '+accountMode+' account is available.');await connectAccount(selected,auth.access_token);}catch(e){setError(e instanceof Error?e.message:'Could not connect to Deriv.');setConnecting(false);}finally{restoringRef.current=false;}},[accountMode,connectAccount]);
 useEffect(()=>{void restore();const onAuth=()=>void restore();window.addEventListener('seven7-deriv-authorized',onAuth);return()=>{window.removeEventListener('seven7-deriv-authorized',onAuth);stop('Page closed · execution stopped.');socketRef.current?.close();socketRef.current=null;};},[restore,stop]);
 const authorize=async()=>{setError('');setConnecting(true);try{sessionStorage.setItem('seven7_strategy_return_to','/sniper-digit-match');await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});}catch(e){setConnecting(false);setError(e instanceof Error?e.message:'Could not start Deriv authorization.');}};
 const start=()=>{if(accountMode==='real'){setError('Real trading is locked until the complete Demo execution test is verified.');return;}if(!connected||!readyRef.current||!portfolioClear){setError('Connect Deriv Demo and reconcile the account portfolio first.');return;}const amount=Number(stake),ceiling=Number(maxStake),sl=Number(stopLoss),tp=Number(takeProfit);if(!Number.isFinite(amount)||amount<=0||!Number.isFinite(ceiling)||ceiling<=0||amount>ceiling||balance===null||amount*Math.max(1,maxConcurrent)>balance){setError('Stake exceeds the configured maximum, available balance or maximum concurrent exposure.');return;}if(!Number.isFinite(sl)||sl<=0||!Number.isFinite(tp)||tp<=0){setError('Enter positive stop-loss and take-profit limits before starting.');return;}if(!ticksRef.current.length){setError('Waiting for valid live tick data.');return;}runningRef.current=true;setRunning(true);setError('');setStatus('Sniper active · target analysis and proposal checks running.');};
 const stopNow=()=>stop();
 const current=analysis.ranks;
 const fmt=(n:number)=>((n*100).toFixed(1)+'%');
 return <main className="sniper-page">
  <header className="sniper-header"><div><span className="sniper-kicker">SEVEN 7 · INDEPENDENT TRADING BOT</span><h1>SNIPER <em>DIGIT MATCH</em></h1><p>Live ten-digit analysis · verified Deriv Digit Match contracts</p></div><div className={'sniper-status '+(connected?'is-live':'')}>{connected?'● DERIV CONNECTED':'○ DISCONNECTED'}</div></header>
  <section className="sniper-toolbar"><label>Account<select value={accountMode} onChange={e=>{stop();socketRef.current?.close();socketRef.current=null;accountRef.current=null;setAccount(null);setConnected(false);setReady(false);setPortfolioClear(false);setAccountMode(e.target.value as 'demo'|'real');}}><option value="demo">Demo · enabled</option><option value="real">Real · locked pending Demo verification</option></select></label><label>Market<select disabled={connected} value={market} onChange={e=>{stop();setMarket(e.target.value);setError('Market changed. Reconnect to refresh verified pip precision.');}}>{DEFAULT_MARKET_REGISTRY.map(x=><option key={x.symbol} value={x.symbol}>{x.label} · {x.symbol}</option>)}</select></label><label>Stake<input value={stake} onChange={e=>setStake(e.target.value)} inputMode="decimal"/></label><label>Maximum stake<input value={maxStake} onChange={e=>setMaxStake(e.target.value)} inputMode="decimal"/></label><label>Observation window<select value={windowSize} onChange={e=>setWindowSize(Number(e.target.value))}><option value={100}>100 ticks</option><option value={250}>250 ticks</option><option value={500}>500 ticks</option><option value={1000}>1,000 ticks</option><option value={2000}>2,000 ticks</option></select></label><label>Target mode<select value={mode} onChange={e=>setMode(e.target.value as DigitTargetMode)}><option value="single">Best single</option><option value="two">Best two</option><option value="three">Best three</option><option value="adaptive">Adaptive</option></select></label></section>
  <section className="sniper-controls"><label><input type="checkbox" checked={autoTargets} onChange={e=>setAutoTargets(e.target.checked)}/> Automatic target selection</label><label><input type="checkbox" checked={autoExecution} onChange={e=>setAutoExecution(e.target.checked)}/> Automatic execution</label>{!autoTargets&&<div className="sniper-manual-targets"><span>Manual targets</span>{[0,1,2,3,4,5,6,7,8,9].map(d=><button type="button" key={d} className={manualTargets.includes(d)?'active':''} onClick={()=>setManualTargets(old=>old.includes(d)?old.filter(x=>x!==d):[...old,d].slice(0,3))}>{d}</button>)}</div>}<label>Max concurrent<input type="number" min="1" max="5" value={maxConcurrent} onChange={e=>setMaxConcurrent(Math.max(1,Math.min(5,Number(e.target.value)||1)))}/></label><label>Stop-loss<input value={stopLoss} onChange={e=>setStopLoss(e.target.value)}/></label><label>Take-profit<input value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label><label>Max trades<input type="number" min="1" max="500" value={maxTrades} onChange={e=>setMaxTrades(Math.max(1,Math.min(500,Number(e.target.value)||1)))}/></label></section>
  <section className="sniper-actions">{!connected?<button onClick={()=>getAuthInfo()?.access_token?void restore():void authorize()} disabled={connecting}>{connecting?'Connecting…':getAuthInfo()?.access_token?'Reconnect Deriv':'Connect Deriv'}</button>:<><span className="sniper-balance">{account?.account_id} · {balance===null?'—':balance.toFixed(2)+' '+(account?.currency||'')}</span><button className="secondary" onClick={()=>{stop('Disconnected by user.');socketRef.current?.close();socketRef.current=null;accountRef.current=null;setAccount(null);setConnected(false);setReady(false);setPortfolioClear(false);}}>Disconnect</button><button onClick={start} disabled={running||!ready||!portfolioClear}>Start Demo</button><button className="secondary" onClick={stopNow} disabled={!running}>Stop</button></>}<span className="sniper-status-text">{status}</span></section>
  {error&&<p className="sniper-error" role="alert">{error}</p>}
  <section className="sniper-stats"><article><small>LIVE TICKS</small><strong>{analysis.samples}</strong></article><article><small>SELECTED TARGETS</small><strong>{analysis.selected.join(' · ')||'—'}</strong></article><article><small>ACTIVE CONTRACTS</small><strong>{activeCount}</strong></article><article><small>WINS / LOSSES</small><strong>{wins} / {losses}</strong></article><article><small>NET PROFIT / LOSS</small><strong className={net>=0?'positive':'negative'}>{net.toFixed(2)} {account?.currency||'USD'}</strong></article></section>
  <section className="sniper-grid"><div className="sniper-panel"><div className="sniper-panel-head"><h2>Sniper Target Analysis</h2><span>{analysis.samples} samples · rolling {analysis.window}</span></div><div className="sniper-digit-grid">{current.map((r,i)=><article key={r.digit} className={analysis.selected.includes(r.digit)?'selected':''}><span className="digit-rank">#{i+1}</span><strong>{r.digit}</strong><small>Historical {fmt(r.historicalFrequency)}</small><small>Recent {fmt(r.recentFrequency)}</small><small>Holdout {r.forwardAccuracy===null?'—':fmt(r.forwardAccuracy)}</small><small>95% lower bound {fmt(r.wilsonLowerBound)}</small>{r.eligibleForExecution&&<b className="eligible">EDGE GATE PASSED</b>}</article>)}</div><p className="sniper-note">Historical frequency, recent frequency and forward-tested holdout accuracy are separate measurements. Frequency is descriptive, not a prediction. Automatic purchases require the holdout lower bound to exceed the proposal's break-even probability.</p></div>
   <div className="sniper-panel"><h2>Recent tick digits</h2><div className="sniper-tick-strip">{ticks.slice(-30).map((x,i)=><span key={x.epoch+'-'+i}>{x.digit}</span>)}</div><h2>Actual Digit Match contracts</h2><div className="sniper-trade-list">{trades.length?trades.map(t=><div key={t.id}><b>Target {t.digit}</b><span>{t.id}</span><strong className={t.pnl===undefined?'':t.pnl>=0?'positive':'negative'}>{t.pnl===undefined?'OPEN':(t.pnl>0?'+':'')+t.pnl.toFixed(2)}</strong></div>):<p>No contracts placed yet. Results appear only after Deriv confirms a purchase.</p>}</div></div></section>
  <footer className="sniper-footer">Demo-first safety · fixed stake · no martingale · no simulated trades · no guaranteed outcomes.</footer>
 </main>;
}
