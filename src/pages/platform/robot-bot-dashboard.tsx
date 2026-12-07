import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { getAuthInfo, initiateLogin, refreshAccessToken } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import { evaluateRobotBotEntry } from '@/robot-bot/engine';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];

export default function RobotBotDashboard() {
  const [account,setAccount] = useState<DerivAccount|null>(null);
  const [market,setMarket] = useState('R_100');
  const [stake,setStake] = useState('1');
  const [connected,setConnected] = useState(false);
  const [running,setRunning] = useState(false);
  const [digit,setDigit] = useState<number|null>(null);
  const [history,setHistory] = useState<number[]>([]);
  const [status,setStatus] = useState('Connect your Deriv demo account to begin.');
  const [error,setError] = useState('');
  const [balance,setBalance] = useState<number|null>(null);
  const [lastResult,setLastResult] = useState('');
  const socketRef = useRef<WebSocket|null>(null);
  const accountRef = useRef<DerivAccount|null>(null);
  const tokenRef = useRef('');
  const runningRef = useRef(false);
  const busyRef = useRef(false);
  const lastTriggerRef = useRef<number|null>(null);
  const signalEpochRef = useRef<number|null>(null);
  const marketRef = useRef(market);
  const stakeRef = useRef(stake);
  marketRef.current=market; stakeRef.current=stake;

  const disconnect = useCallback(() => {
    runningRef.current=false; setRunning(false); busyRef.current=false;
    const ws=socketRef.current; socketRef.current=null;
    if(ws) { ws.onclose=null; ws.close(); }
    setConnected(false); setAccount(null); accountRef.current=null;
  },[]);

  const connect = useCallback(async () => {
    setError('');
    try {
      let auth=getAuthInfo();
      if(!auth?.access_token) {
        sessionStorage.setItem('seven7_strategy_return_to','/robot-bot');
        setStatus('Opening secure Deriv authorization…');
        await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});
        return;
      }
      if(auth.expires_at && Date.now()>=auth.expires_at*1000-30000) {
        if(!auth.refresh_token) throw new Error('Deriv session expired. Reauthorize your account.');
        auth=await refreshAccessToken(auth.refresh_token,APP_ID);
      }
      const accounts=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
      const demo=accounts.find(a=>a.account_type==='demo');
      if(!demo) throw new Error('No authorized Deriv demo account was found. Robot Bot is Demo-only in this release.');
      tokenRef.current=auth.access_token; accountRef.current=demo; setAccount(demo);
      const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,demo.account_id);
      const ws=new WebSocket(url); socketRef.current=ws;
      ws.onopen=()=> {
        if(socketRef.current!==ws)return;
        setConnected(true); setStatus('Connected to Deriv Demo · subscribing to live ticks.');
        ws.send(JSON.stringify({ticks:marketRef.current,subscribe:1}));
        ws.send(JSON.stringify({balance:1,subscribe:1}));
      };
      ws.onmessage=event=>{
        if(socketRef.current!==ws)return;
        try {
          const msg=JSON.parse(String(event.data));
          if(msg.error) { setError(String(msg.error.message||'Deriv rejected a request.')); busyRef.current=false; return; }
          if(msg.msg_type==='balance') setBalance(Number(msg.balance?.balance));
          if(msg.msg_type!=='tick'||msg.tick?.symbol!==marketRef.current)return;
          const quote=Number(msg.tick.quote), pip=Number(msg.tick.pip_size), epoch=Number(msg.tick.epoch);
          if(!Number.isFinite(quote)||!Number.isInteger(pip)||!Number.isInteger(epoch))return;
          const finalDigit=Number(quote.toFixed(pip).replace('.','').slice(-1));
          setDigit(finalDigit); setHistory(old=>[finalDigit,...old].slice(0,24));
          if(!runningRef.current||busyRef.current||finalDigit!==9||epoch===lastTriggerRef.current)return;
          lastTriggerRef.current=epoch; signalEpochRef.current=epoch;
          const amount=Number(stakeRef.current);
          const gate=evaluateRobotBotEntry({tick:{digit:finalDigit,epoch},now:Date.now(),stake:amount});
          if(gate.action!=='REQUEST_PROPOSAL')return;
          busyRef.current=true; setStatus('Digit 9 confirmed · requesting Under 8 quote…');
          ws.send(JSON.stringify({proposal:1,amount,basis:'stake',contract_type:'DIGITUNDER',currency:demo.currency||'USD',duration:1,duration_unit:'t',symbol:marketRef.current,barrier:'8'}));
        } catch { /* Ignore malformed frames; never trade from an unparsed tick. */ }
      };
      ws.onerror=()=>{setError('Deriv connection error. Stop and reconnect before trading.');runningRef.current=false;setRunning(false);setConnected(false);};
      ws.onclose=()=>{if(socketRef.current===ws){socketRef.current=null;setConnected(false);runningRef.current=false;setRunning(false);setStatus('Deriv connection closed · new purchases stopped.');}};
    } catch(cause) { setError(cause instanceof Error?cause.message:'Could not connect to Deriv Demo.'); setStatus('Connection failed.'); }
  },[]);

  useEffect(()=>{
    const ws=socketRef.current;
    if(!ws||ws.readyState!==WebSocket.OPEN)return;
    ws.send(JSON.stringify({forget_all:'ticks'}));
    ws.send(JSON.stringify({ticks:market,subscribe:1}));
    setHistory([]);setDigit(null);lastTriggerRef.current=null;
  },[market]);

  useEffect(()=>{
    const ws=socketRef.current;
    if(!ws)return;
    const previous=ws.onmessage;
    ws.onmessage=event=>{
      try {
        const msg=JSON.parse(String(event.data));
        if(msg.msg_type==='proposal'&&msg.proposal) {
          const p=msg.proposal, amount=Number(stakeRef.current);
          const ask=Number(p.ask_price), payout=Number(p.payout);
          const gate=evaluateRobotBotEntry({tick:{digit:9,epoch:Number(signalEpochRef.current||0)},now:Date.now(),stake:amount,proposal:{id:String(p.id||''),askPrice:ask,payout,receivedAt:Date.now()}});
          if(gate.action!=='BUY'||!p.id||!Number.isFinite(ask)||ask<=0||ask>amount||payout<=ask) {
            busyRef.current=false;setStatus('Quote rejected · waiting for the next fresh digit 9.');return;
          }
          setStatus('Valid quote received · purchasing one-tick Under 8…');
          ws.send(JSON.stringify({buy:p.id,price:ask}));
          return;
        }
        if(msg.msg_type==='buy'&&msg.buy?.contract_id) {
          setStatus('Purchase confirmed · monitoring contract '+msg.buy.contract_id+'.');
          setLastResult('Contract '+msg.buy.contract_id+' purchased.');
          ws.send(JSON.stringify({proposal_open_contract:1,contract_id:msg.buy.contract_id,subscribe:1}));
          return;
        }
        if(msg.msg_type==='proposal_open_contract'&&msg.proposal_open_contract) {
          const c=msg.proposal_open_contract;
          if(c.is_sold||c.status==='won'||c.status==='lost') {
            const pnl=Number(c.profit||0);
            setLastResult((pnl>=0?'WIN ':'LOSS ')+(pnl>=0?'+':'')+pnl.toFixed(2)+' '+(accountRef.current?.currency||'USD'));
            setStatus('Contract settled · '+(pnl>=0?'win':'loss')+'. Waiting for the next digit 9.');
            busyRef.current=false;
          }
        }
      } catch { /* Existing tick handler ignores malformed frames. */ }
      if(previous && !['proposal','buy','proposal_open_contract'].includes((()=>{try{return JSON.parse(String(event.data)).msg_type}catch{return ''}})())) previous(event);
    };
    return ()=>{ if(socketRef.current===ws) ws.onmessage=previous; };
  },[account]);

  useEffect(()=>()=>disconnect(),[disconnect]);

  const start=()=>{
    if(!connected||!account){setError('Connect the Deriv Demo account first.');return;}
    if(!Number.isFinite(Number(stake))||Number(stake)<=0){setError('Enter a valid positive stake.');return;}
    runningRef.current=true;setRunning(true);setError('');lastTriggerRef.current=null;
    setStatus('ARMED · waiting for exact last digit 9. Only Under 8 will be purchased.');
  };
  const stop=()=>{runningRef.current=false;setRunning(false);setStatus(busyRef.current?'Stopped · current contract will be monitored until settlement.':'Stopped · no new trades will be opened.');};

  return <main style={{minHeight:'100vh',padding:'24px 16px',background:'linear-gradient(145deg,#071b3a,#102c5b 55%,#07152c)',color:'#fff'}}>
    <div style={{maxWidth:980,margin:'0 auto'}}>
      <Link to="/" style={{color:'#9fdcff',textDecoration:'none'}}>← SEVEN 7 Home</Link>
      <header style={{display:'flex',alignItems:'center',gap:18,margin:'24px 0'}}>
        <div style={{width:92,height:92,borderRadius:24,display:'grid',placeItems:'center',fontSize:48,background:'linear-gradient(145deg,#d9f5ff,#4ba8e8)',boxShadow:'0 12px 40px #0006'}}>🤖</div>
        <div><div style={{fontSize:12,letterSpacing:3,color:'#80d5ff'}}>SEVEN 7 · AUTONOMOUS STRATEGY</div><h1 style={{margin:'5px 0',fontSize:34}}>ROBOT BOT</h1><div style={{color:'#b8d5ef'}}>Under 8 · one tick · exact entry digit 9</div></div>
      </header>
      <section style={{background:'#102d50',border:'1px solid #32618b',borderRadius:20,padding:20,marginBottom:16}}>
        <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><b>DERIV DEMO ACCOUNT</b><b style={{color:connected?'#65e6b1':'#ffcc80'}}>{connected?'CONNECTED':'NOT CONNECTED'}</b></div>
        <div style={{fontSize:28,fontWeight:700,margin:'12px 0'}}>{balance===null?'—':balance.toFixed(2)+' '+(account?.currency||'USD')}</div>
        <div style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'end'}}>
          <label style={{display:'grid',gap:6}}>Market<select value={market} disabled={running||busyRef.current} onChange={e=>setMarket(e.target.value)} style={{padding:12,borderRadius:10}}>{MARKETS.map(m=><option key={m}>{m}</option>)}</select></label>
          <label style={{display:'grid',gap:6}}>Stake (USD)<input type="number" min="0.35" step="0.01" value={stake} disabled={running||busyRef.current} onChange={e=>setStake(e.target.value)} style={{padding:12,borderRadius:10,width:130}}/></label>
          {!connected?<button onClick={()=>void connect()} style={buttonStyle}>Connect Demo</button>:<button onClick={disconnect} style={buttonStyle}>Disconnect</button>}
          {!running?<button onClick={start} disabled={!connected} style={{...buttonStyle,background:'#18a878'}}>Start Robot</button>:<button onClick={stop} style={{...buttonStyle,background:'#c34b57'}}>Stop</button>}
        </div>
        <p style={{color:'#c4d9ec',marginBottom:0}}>{status}</p>
        {error&&<p role="alert" style={{color:'#ffb4b4'}}>{error}</p>}
      </section>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12}}>
        <Metric label="LIVE LAST DIGIT" value={digit===null?'—':String(digit)}/>
        <Metric label="ENTRY TRIGGER" value="9 ONLY"/>
        <Metric label="CONTRACT" value="UNDER 8"/>
        <Metric label="DURATION" value="1 TICK"/>
      </div>
      <section style={{background:'#102d50',border:'1px solid #32618b',borderRadius:20,padding:20,marginTop:16}}>
        <b>LIVE DIGIT FEED</b><div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>{history.length?history.map((d,i)=><span key={i} style={{width:36,height:36,borderRadius:10,display:'grid',placeItems:'center',background:d===9?'#167c68':'#23496e',fontWeight:700}}>{d}</span>:'Waiting for live ticks…'}</div>
        <p style={{color:'#c4d9ec'}}>Latest result: {lastResult||'No contract settled yet.'}</p>
      </section>
      <p style={{fontSize:12,color:'#a9c2db',lineHeight:1.6}}>Demo-only release. A digit 9 is a trigger, not a prediction of profit. Every purchase requires a fresh Deriv quote within your stake; only one open purchase is allowed at a time. Stop prevents new entries but does not abandon an open contract.</p>
    </div>
  </main>;
}

const buttonStyle:React.CSSProperties={padding:'12px 18px',border:0,borderRadius:10,background:'#2476ba',color:'#fff',fontWeight:700,cursor:'pointer'};
function Metric({label,value}:{label:string;value:string}) { return <div style={{background:'#102d50',border:'1px solid #32618b',borderRadius:16,padding:18}}><div style={{fontSize:11,color:'#9fc4e5',letterSpacing:1}}>{label}</div><div style={{fontSize:24,fontWeight:800,marginTop:8}}>{value}</div></div>; }
