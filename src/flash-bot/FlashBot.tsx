import React, { useCallback, useEffect, useRef, useState } from 'react';
import { handleOAuthCallback, cleanupUrl, initiateLogin, getAuthInfo } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import './flash-bot.scss';
import { estimateDuration, chooseBestDuration, recoveryStake } from './engine';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const INDICES = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'];
const NAMES: Record<string,string> = {R_10:'Volatility 10',R_25:'Volatility 25',R_50:'Volatility 50',R_75:'Volatility 75',R_100:'Volatility 100','1HZ10V':'Volatility 10 (1s)','1HZ15V':'Volatility 15 (1s)','1HZ25V':'Volatility 25 (1s)','1HZ30V':'Volatility 30 (1s)','1HZ50V':'Volatility 50 (1s)','1HZ75V':'Volatility 75 (1s)','1HZ90V':'Volatility 90 (1s)','1HZ100V':'Volatility 100 (1s)'};
type Sample = {digit:number; epoch:number};
type Pending = {reqId:number; symbol:string; digit:number; stake:number; quoteReqIds:Record<number,number>; quotes:Record<number,any>};
type Contract = {is_sold?:boolean; status?:string; profit?:number};

export default function FlashBot() {
    const socket = useRef<WebSocket|null>(null);
    const active = useRef(false);
    const busy = useRef(false);
    const req = useRef(10);
    const pending = useRef<Pending|null>(null);
    const tickMap = useRef<Map<string,Sample[]>>(new Map());
    const lastTrade = useRef(0);
    const cooldownUntil = useRef(0);
    const dailyPL = useRef(0);
    const scanStartedAt = useRef(0);
    const losses = useRef(0);
    const count = useRef(0);
    const total = useRef(0);
    const marketRef = useRef('');
    const realConfirmed = useRef(false);
    const checkSignalRef = useRef<(symbol:string,digit:number,rate:number)=>void>(()=>{});
    const settleRef = useRef<(contract:Contract)=>void>(()=>{});
    const logRef = useRef<(message:string)=>void>(()=>{});
    const haltRef = useRef<(message:string)=>void>(()=>{});
    const [status,setStatus] = useState('Offline');
    const [engine,setEngine] = useState('IDLE');
    const [connected,setConnected] = useState(false);
    const [balance,setBalance] = useState('0.00');
    const [currency,setCurrency] = useState('USD');
    const [accounts,setAccounts] = useState<DerivAccount[]>([]);
    const [accountType,setAccountType] = useState<'demo'|'real'>('demo');
    const [loginId,setLoginId] = useState('');
    const [stake,setStake] = useState('1');
    const [maxRuns,setMaxRuns] = useState('10');
    const [target,setTarget] = useState('5');
    const [maxLoss,setMaxLoss] = useState('3');
    const [dailyLoss,setDailyLoss] = useState('5');
    const [recoveryLevel,setRecoveryLevel] = useState(1);
    const [progress,setProgress] = useState(0);
    const [profit,setProfit] = useState(0);
    const [dailyProfit,setDailyProfit] = useState(0);
    const [lastPL,setLastPL] = useState('---');
    const [market,setMarket] = useState('Waiting for signal');
    const [entryDigit,setEntryDigit] = useState('—');
    const [outcome,setOutcome] = useState('Waiting...');
    const [analysis,setAnalysis] = useState(false);
    const [scores,setScores] = useState<Record<string,number>>({});
    const [logs,setLogs] = useState<string[]>([]);
    const [history,setHistory] = useState<Array<{market:string;won:boolean;pnl:number;digit:number}>>([]);
    const [tab,setTab] = useState<'bot'|'history'>('bot');
    const [connecting,setConnecting] = useState(false);
    const [welcomeVisible,setWelcomeVisible] = useState(false);
    const [connectionStage,setConnectionStage] = useState('');
    const [celebration,setCelebration] = useState<'win'|'loss'|null>(null);

    const log = useCallback((message:string) => setLogs(old => [new Date().toLocaleTimeString()+' · '+message,...old].slice(0,40)),[]);
    const send = useCallback((payload:Record<string,unknown>) => {
        if (!socket.current || socket.current.readyState !== WebSocket.OPEN) return false;
        socket.current.send(JSON.stringify(payload)); return true;
    },[]);
    const halt = useCallback((message:string) => {
        active.current=false; setAnalysis(false); setEngine('STOPPED'); log(message);
    },[log]);
    logRef.current=log;
    haltRef.current=halt;

    const settle = useCallback((contract:Contract) => {
        const pnl=Number(contract.profit||0), won=String(contract.status||'').toLowerCase()==='won'||pnl>0;
        const tradeDigit=pending.current?.digit ?? 2;
        total.current+=pnl; dailyPL.current+=pnl; count.current+=1; losses.current=won?0:losses.current+1;
        try{localStorage.setItem('seven_daily_'+loginId+'_'+new Date().toISOString().slice(0,10),String(dailyPL.current));}catch{}
        setProfit(total.current); setDailyProfit(dailyPL.current); setProgress(count.current); setLastPL((pnl>=0?'+':'')+pnl.toFixed(2)+' '+currency);
        setRecoveryLevel(won?1:Math.min(3,losses.current+1));
        setOutcome(won?'PREDICTED WIN 🏆':'LOSS 😔');
        setCelebration(won?'win':'loss');
        setHistory(old=>[{market:marketRef.current,won,pnl,digit:tradeDigit},...old].slice(0,50));
        log((won?'WIN 🏆 ':'LOSS ')+(pnl>=0?'+':'')+pnl.toFixed(2)+' '+currency);
        pending.current=null; busy.current=false;
        if(dailyPL.current<=-Math.max(0.01,Number(dailyLoss)||5)) halt('Capital Protection: daily loss limit reached. Trading stopped.');
        else if(losses.current>=Math.min(3,Math.max(1,Number(maxLoss)||3))) halt('Capital Protection: consecutive-loss limit reached. Trading stopped.');
        else if(dailyPL.current>=Math.max(0.01,Number(target)||5)) halt('Capital Protection: daily profit target reached. Trading stopped to protect gains.');
        else if(count.current>=Math.max(1,Number(maxRuns)||1)) halt('Trade limit reached. Bot stopped.');
        else if(active.current){cooldownUntil.current=Date.now()+(won?0:(losses.current>=2?60000:30000));setEngine(won?'SCANNING':'COOLDOWN');setAnalysis(won);log(won?'Recovery cleared. Returning to Level 1.':('Recovery '+(losses.current+1)+' armed; cooldown '+(losses.current>=2?'60':'30')+' seconds.'));}
    },[currency,dailyLoss,halt,log,loginId,maxLoss,maxRuns,target]);
    settleRef.current=settle;

    const connectSocket = useCallback((url:string,account:DerivAccount) => {
        socket.current?.close();
        const ws=new WebSocket(url); socket.current=ws;
        setAccountType(account.account_type); setLoginId(account.account_id);
        setBalance(Number(account.balance||0).toFixed(2)); setCurrency(account.currency||'USD');
        ws.onopen=()=>{if(socket.current!==ws)return;setConnected(true);setConnecting(false);setStatus('Connected · '+account.account_type.toUpperCase());setConnectionStage('Data synchronized');setWelcomeVisible(true);logRef.current('Secure Deriv '+account.account_type+' session connected.');ws.send(JSON.stringify({balance:1,subscribe:1}));};
        ws.onmessage=event=>{
            if(socket.current!==ws)return;
            let data:any;try{data=JSON.parse(event.data);}catch{return;}
            if(data.error){logRef.current(data.error.message||'Deriv API error');setStatus(data.error.message||'API error');if(pending.current&&(data.req_id===pending.current.reqId||Object.values(pending.current.quoteReqIds).includes(Number(data.req_id)))){pending.current=null;busy.current=false;setEngine('SCANNING');setAnalysis(active.current);}return;}
            if(data.msg_type==='balance'&&data.balance){setBalance(Number(data.balance.balance||0).toFixed(2));setCurrency(data.balance.currency||'USD');}
            if(data.msg_type==='tick'&&data.tick){
                const symbol=data.tick.symbol, decimals=Number(data.tick.pip_size||2);
                const digit=Number(Number(data.tick.quote).toFixed(decimals).replace('.','').slice(-1));
                const samples=tickMap.current.get(symbol)||[];samples.push({digit,epoch:Number(data.tick.epoch)});if(samples.length>120)samples.shift();tickMap.current.set(symbol,samples);
                if(samples.length>=40){
                    const rate=samples.slice(-40).filter(x=>x.digit>=3).length/40;
                    setScores(old=>({...old,[symbol]:rate}));
                    if(active.current) checkSignalRef.current(symbol,digit,rate);
                }
            }
            if(data.msg_type==='proposal'&&pending.current&&Object.values(pending.current.quoteReqIds).includes(Number(data.req_id))){
                if(!active.current){pending.current=null;busy.current=false;logRef.current('Stop received before quotes returned; order cancelled.');return;}
                const signal=pending.current, duration=Number(Object.keys(signal.quoteReqIds).find(k=>signal.quoteReqIds[Number(k)]===Number(data.req_id)));
                if(data.proposal?.id)signal.quotes[duration]=data.proposal;
                else {pending.current=null;busy.current=false;logRef.current('A duration quote was unavailable; skipping this entry.');return;}
                if(signal.quotes[1]&&signal.quotes[2]){
                    const samples=tickMap.current.get(signal.symbol)||[];
                    const estimates={1:estimateDuration(samples,1),2:estimateDuration(samples,2)};
                    const selected=chooseBestDuration(estimates,signal.quotes,signal.stake);
                    if(!selected){pending.current=null;busy.current=false;setEngine('SCANNING');setAnalysis(true);logRef.current('No duration passed the historical-sample and payout filter. Entry skipped.');return;}
                    const quote=signal.quotes[selected.duration];
                    const buyId=++req.current;pending.current={...signal,reqId:buyId};
                    setEngine('EXECUTING');setAnalysis(false);
                    logRef.current('Sniper timing selected '+selected.duration+' tick(s); estimated hit rate '+Math.round(selected.probability*100)+'%.');
                    if(!send({buy:quote.id,price:Number(quote.ask_price),req_id:buyId})){pending.current=null;busy.current=false;}
                }
            }
            if(data.msg_type==='buy'&&pending.current&&data.req_id===pending.current.reqId){
                if(!data.buy?.contract_id){logRef.current('Buy response did not include a contract ID.');pending.current=null;busy.current=false;return;}
                logRef.current('Over 2 contract opened on '+(NAMES[pending.current.symbol]||pending.current.symbol)+'.');
                send({proposal_open_contract:1,contract_id:data.buy.contract_id,subscribe:1});
            }
            if(data.msg_type==='proposal_open_contract'&&data.proposal_open_contract?.is_sold)settleRef.current(data.proposal_open_contract);
        };
        ws.onerror=()=>{if(socket.current!==ws)return;setConnected(false);setStatus('Connection error');haltRef.current('WebSocket error. Bot stopped.');};
        ws.onclose=()=>{if(socket.current!==ws)return;setConnected(false);setStatus('Disconnected');haltRef.current('Deriv disconnected. Bot stopped.');};
    },[send]);

    const checkSignal = useCallback((symbol:string,digit:number,rate:number)=>{
        if(!active.current||busy.current||Date.now()-lastTrade.current<12000||Date.now()<cooldownUntil.current)return;
        if(scanStartedAt.current&&Date.now()-scanStartedAt.current>15*60*1000){halt('Capital Protection: 15-minute scan window ended without a qualifying trade. Restart only when ready.');return;}
        if((digit!==1&&digit!==2)||rate<0.75)return;
        const ranked=[...tickMap.current.entries()].filter(([,v])=>v.length>=40).map(([key,v])=>({key,rate:v.slice(-40).filter(x=>x.digit>=3).length/40,fresh:Date.now()-v[v.length-1].epoch*1000<15000})).filter(x=>x.fresh).sort((a,b)=>b.rate-a.rate);
        if(!ranked.length||ranked[0].key!==symbol||ranked[0].rate<0.75)return;
        if(marketRef.current!==symbol){marketRef.current=symbol;setMarket(NAMES[symbol]||symbol);log('Strongest qualifying market: '+(NAMES[symbol]||symbol)+'.');}
        const base=Number(stake), amount=recoveryStake(base,losses.current), bal=Number(balance), cap=Math.min(10,bal*0.02);
        if(!Number.isFinite(amount)||amount<=0||amount>cap){halt('Capital Protection blocked the '+(losses.current?'1.5× recovery ':'')+'stake: '+amount.toFixed(2)+' exceeds the 2% balance cap of '+cap.toFixed(2)+' '+currency+'.');return;}
        if(dailyPL.current-amount<=-Math.max(0.01,Number(dailyLoss)||5)){halt('Capital Protection blocked this entry because its full stake could breach the remaining daily-loss allowance.');return;}
        if(accountType==='real'&&!realConfirmed.current){halt('Real account confirmation is required.');return;}
        busy.current=true;lastTrade.current=Date.now();setAnalysis(false);setEngine('SIGNAL');setEntryDigit(String(digit));setOutcome('Analyzing…');
        const req1=++req.current, req2=++req.current;pending.current={reqId:req1,symbol,digit,stake:amount,quoteReqIds:{1:req1,2:req2},quotes:{}};
        log('Entry digit '+digit+' qualified. Testing 1-tick and 2-tick Over 2 quotes; recovery stake '+amount.toFixed(2)+' '+currency+'.');
        const common={amount,basis:'stake',contract_type:'DIGITOVER',currency,duration_unit:'t',underlying_symbol:symbol,barrier:'2',subscribe:1};
        if(!send({proposal:1,...common,duration:1,req_id:req1})||!send({proposal:1,...common,duration:2,req_id:req2})){pending.current=null;busy.current=false;halt('Socket unavailable. Bot stopped.');}
    },[accountType,balance,currency,dailyLoss,halt,log,send,stake]);

    checkSignalRef.current=checkSignal;

    const start=useCallback(()=>{
        if(!connected||!socket.current||socket.current.readyState!==WebSocket.OPEN){setStatus('Connect Deriv first');log('Start blocked: connect a Deriv account first.');return;}
        const amount=Number(stake),cap=Math.min(10,Number(balance)*0.02);
        if(!Number.isFinite(amount)||amount<=0||amount>cap){log('Stake must be positive and no more than 2% of balance (maximum '+cap.toFixed(2)+' '+currency+').');return;}
        if(accountType==='real'&&!window.confirm('REAL ACCOUNT WARNING: trades use deposited money and can lose money. Start automated Over 2 trading?'))return;
        realConfirmed.current=true;tickMap.current.clear();const dayKey='seven_daily_'+loginId+'_'+new Date().toISOString().slice(0,10);const savedDaily=Number(localStorage.getItem(dayKey)||'0');dailyPL.current=Number.isFinite(savedDaily)?savedDaily:0;
        if(dailyPL.current<=-Math.max(0.01,Number(dailyLoss)||5)){log('Capital Protection: today’s loss limit has already been reached. Trading remains locked.');return;}
        if(dailyPL.current>=Math.max(0.01,Number(target)||5)){log('Capital Protection: today’s profit target has already been reached. Trading remains locked.');return;}
        losses.current=0;count.current=0;total.current=0;cooldownUntil.current=0;busy.current=false;pending.current=null;marketRef.current='';lastTrade.current=0;
        scanStartedAt.current=Date.now();setScores({});setProgress(0);setProfit(0);setDailyProfit(dailyPL.current);setRecoveryLevel(1);setLastPL('---');setOutcome('Scanning…');setAnalysis(true);active.current=true;setEngine('SCANNING');
        log('Started 13-market scan. Only entry digits 1 or 2 can trigger a 1- or 2-tick DIGITOVER barrier 2 trade.');
        INDICES.forEach(s=>send({ticks:s,subscribe:1}));
    },[accountType,balance,connected,currency,dailyLoss,loginId,log,send,stake]);

    const stop=useCallback(()=>{realConfirmed.current=false;halt('Stop pressed. No new trades will be opened; any open contract can settle.');},[halt]);

    useEffect(()=>{if(!welcomeVisible)return;const timer=window.setTimeout(()=>setWelcomeVisible(false),7000);return()=>window.clearTimeout(timer);},[welcomeVisible]);
    useEffect(()=>{if(!celebration)return;const timer=window.setTimeout(()=>setCelebration(null),2600);return()=>window.clearTimeout(timer);},[celebration]);

    const switchAccount=useCallback(async(type:'demo'|'real')=>{
        const account=accounts.find(a=>a.account_type===type);
        if(!account){log('No '+type+' account was returned by Deriv. Reconnect and authorize it.');return;}
        if(type==='real'&&!window.confirm('Switch to REAL account? This uses your deposited balance.'))return;
        halt('Switching account. Bot stopped.');realConfirmed.current=false;
        localStorage.setItem('active_loginid',account.account_id);localStorage.setItem('account_type',type);
        const auth=getAuthInfo();
        if(!auth?.access_token){socket.current?.close();log('Reconnect to Deriv to establish the selected account session.');return;}
        try{const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,account.account_id);connectSocket(url,account);}
        catch(e){log(e instanceof Error?e.message:'Account switch failed.');}
    },[accounts,connectSocket,halt,log]);

    useEffect(()=>{
        const params=new URLSearchParams(window.location.search);
        if(params.has('code'))(async()=>{
            try{
                const auth=await handleOAuthCallback(window.location.href,{clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});
                const list=await DerivWSAccountsService.fetchAccountsList(auth.access_token);
                if(!list.length)throw new Error('No Deriv accounts returned.');
                DerivWSAccountsService.storeAccounts(list);setAccounts(list);
                const account=list.find(a=>a.account_type==='demo')||list[0];
                localStorage.setItem('active_loginid',account.account_id);localStorage.setItem('account_type',account.account_type);
                const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,account.account_id);connectSocket(url,account);
            }catch(e){setStatus(e instanceof Error?e.message:'Authorization failed');log(e instanceof Error?e.message:'Authorization failed');}
            finally{cleanupUrl(window.location.origin);}
        })();
        else{const saved=DerivWSAccountsService.getStoredAccounts()||[];setAccounts(saved);const activeId=localStorage.getItem('active_loginid');const selected=saved.find(a=>a.account_id===activeId)||saved.find(a=>a.account_type==='demo');if(selected){setAccountType(selected.account_type);setLoginId(selected.account_id);}}
        return()=>{active.current=false;socket.current?.close();};
    },[connectSocket]);

    const connectAccount=async()=>{setConnecting(true);setConnectionStage('Securely connecting to Deriv');try{await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});}catch(e){setConnecting(false);log(e instanceof Error?e.message:'Unable to connect Deriv');}};
    const scanned=Object.keys(scores).length;
    return <main className="flash-app seven-app">
        {(connecting||welcomeVisible)&&<div className="seven-welcome"><div className="seven-welcome-card"><div className="seven-logo large"><span>7</span><i>✦</i></div>{connecting?<><div className="seven-satellite">🛰️ <span className="seven-data-line">················</span> 💻</div><h2>GENERATING SECURE DATA</h2><p>{connectionStage||'Connecting to Deriv trading network'}</p><div className="seven-loader"><i/></div></>:<><h1>WELCOME TO SEVEN 7 BOT</h1><p>Intelligent market scanning · Precision execution</p><div className="seven-loader"><i/></div></>}</div></div>}
        {celebration&&<div className={celebration==='win'?'seven-celebration win':'seven-celebration loss'}><span>{celebration==='win'?'🏆':'💔'}</span><b>{celebration==='win'?'WIN':'LOSS'}</b><small>{celebration==='win'?'Excellent execution!':'Trade closed'}</small></div>}
        <header className="seven-topbar"><div className="seven-brand"><div className="seven-logo"><span>7</span><i>✦</i></div><div><h1>SEVEN 7 BOT</h1><p>INTELLIGENT TRADING SYSTEM</p></div></div><div className="seven-status"><i className={connected?'online':''}/>{connected?'CONNECTED':'OFFLINE'}</div></header>
        <main className="seven-dashboard">
            <section className="seven-overview">
                <div className="seven-overview-heading"><div><small>TRADING TERMINAL</small><h2>Over 2 Strategy</h2><p>Precision entry · Digit 1 / 2 · Barrier Over 2</p></div><div className="seven-mode">{accountType.toUpperCase()}</div></div>
                <div className="seven-balance"><small>{accountType.toUpperCase()} ACCOUNT BALANCE</small><div><strong>{balance}</strong><b>{currency}</b></div><span>◈</span></div>
                <div className="seven-account">
                    <div className="seven-account-switch"><button className={accountType==='demo'?'selected':''} onClick={()=>switchAccount('demo')}>DEMO ACCOUNT</button><button className={accountType==='real'?'selected real':''} onClick={()=>switchAccount('real')}>REAL ACCOUNT</button></div>
                    <div className="seven-account-bottom"><div><small>ACTIVE LOGIN</small><b>{loginId||'Not connected'}</b></div><button onClick={connectAccount}>{connected?'RECONNECT':'CONNECT TO DERIV'}</button></div>
                </div>
            </section>
            <section className="seven-controls">
                <div className="seven-section-heading"><div><small>CONFIGURATION</small><h3>Trading parameters</h3></div><span>LIVE SESSION</span></div>
                <div className="seven-fields">
                    <label>STAKE ({currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label>
                    <label>MAXIMUM TRADES<input type="number" min="1" max="100" value={maxRuns} onChange={e=>setMaxRuns(e.target.value)}/></label>
                    <label>DAILY PROFIT TARGET ({currency})<input type="number" min="0.01" step="0.01" value={target} onChange={e=>setTarget(e.target.value)}/></label>
                    <label>MAX CONSECUTIVE LOSSES<input type="number" min="1" max="3" value={maxLoss} onChange={e=>setMaxLoss(e.target.value)}/></label>
                    <label>DAILY LOSS LIMIT ({currency})<input type="number" min="0.01" step="0.01" value={dailyLoss} onChange={e=>setDailyLoss(e.target.value)}/></label>
                </div>
                <p className="seven-safety">Capital protection active · 2% balance cap · 1.5× recovery capped by risk limits · 30/60s loss cooldown · duplicate-order lock</p>
                <div className="seven-actions"><button className="seven-start" onClick={start} disabled={engine==='SCANNING'||engine==='SIGNAL'}>▶ START BOT</button><button className="seven-stop" onClick={stop} disabled={engine==='IDLE'||engine==='STOPPED'}>■ STOP BOT</button></div>
            </section>
            <section className="seven-live">
                <div className="seven-section-heading"><div><small>EXECUTION MONITOR</small><h3>Live trade status</h3></div><span className={engine==='SCANNING'?'scanning':''}>{engine}</span></div>
                {analysis&&<div className="seven-ai-scan"><div className="seven-radar"><i>✦</i></div><div><b>AI MARKET SCAN IN PROGRESS</b><p>Evaluating 13 volatility indices for a qualifying entry. No trade without a strong filter match.</p></div></div>}
                <div className="seven-trade-grid">
                    <div><small>SELECTED MARKET</small><b>{market}</b></div><div><small>STRATEGY</small><b>DIGIT OVER 2</b></div>
                    <div><small>ENTRY DIGIT</small><b>{entryDigit}</b></div><div><small>TRADE OUTCOME</small><b className={outcome.includes('WIN')?'seven-green':outcome.includes('LOSS')?'seven-red':''}>{outcome}</b></div>
                </div>
                <div className="seven-last-pl"><div><small>LAST TRADE P/L</small><b className={lastPL.startsWith('-')&&lastPL!=='---'?'seven-red':'seven-green'}>{lastPL}</b></div><span>{lastPL.startsWith('-')?'😔':'🏆'}</span></div>
                <div className="seven-profit-strip"><div><small>TOTAL PROFIT</small><b className={profit>=0?'seven-green':'seven-red'}>{profit>=0?'+':''}{profit.toFixed(2)} {currency}</b></div><div><small>DAILY P/L</small><b className={dailyProfit>=0?'seven-green':'seven-red'}>{dailyProfit>=0?'+':''}{dailyProfit.toFixed(2)} {currency}</b></div></div>
                <div className="seven-recovery-grid"><div className={recoveryLevel===1?'active':''}><b>LEVEL 1</b><small>{recoveryLevel===1?'ACTIVE':'BASE MODE'}</small></div><div className={recoveryLevel===2?'active recovery-two':''}><b>RECOVERY 2</b><small>{recoveryLevel===2?'ACTIVE':'STANDBY'}</small></div><div className={recoveryLevel===3?'active recovery-three':''}><b>RECOVERY 3</b><small>{recoveryLevel===3?'ACTIVE':'STANDBY'}</small></div></div>
                <div className="seven-market-footer"><span>13 VOLATILITY MARKETS</span><b>{scanned} / 13 DATA STREAMS READY</b></div>
            </section>
            <section className="seven-history">
                <div className="seven-section-heading"><div><small>RECENT ACTIVITY</small><h3>Trade results</h3></div><button onClick={()=>setTab(tab==='history'?'bot':'history')}>{tab==='history'?'HIDE HISTORY':'VIEW HISTORY'}</button></div>
                {tab==='history'?(history.length?history.map((h,i)=><div className="seven-history-row" key={i}><span>{h.won?'🏆 WIN':'😔 LOSS'} · {h.market} · entry {h.digit}</span><b className={h.pnl>=0?'seven-green':'seven-red'}>{h.pnl>=0?'+':''}{h.pnl.toFixed(2)} {currency}</b></div>):<p className="seven-empty">No completed trades yet.</p>):<div className="seven-empty">Trade outcomes will appear here after each contract settles.</div>}
            </section>
            <footer className="seven-footer">SEVEN 7 BOT <span>·</span> SMART SCAN · DISCIPLINED EXECUTION</footer>
        </main>
        <p className="seven-disclaimer">Digit outcomes are random. Recent digit frequency does not predict the next tick or guarantee an edge. This is a rules-based market scanner, not a guaranteed AI prediction. Real trades can lose deposited funds. Stop prevents new purchases; an open contract settles normally.</p>
    </main>;
}
