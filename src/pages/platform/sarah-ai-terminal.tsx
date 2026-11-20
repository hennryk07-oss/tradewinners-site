import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { useApiBase } from '@/hooks/useApiBase';
import { isDemoAccount } from '@/utils/account-helpers';
import ChartWrapper from '@/pages/chart/chart-wrapper';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { api_base } from '@/external/bot-skeleton';
import './sarah-ai-terminal.scss';

type Candle = { epoch: number; open: number; high: number; low: number; close: number };
type Strategy = 'RISE_FALL' | 'EVEN_ODD';
type ContractMode = 'CALL_PUT'|'ONLY_UP'|'ONLY_DOWN'|'IN'|'OUT';
type EntryPoint = {epoch:number;price:number;contract:string;direction:string};
type Analysis = {
    direction: 'RISE'|'FALL'|'SIDEWAYS';
    contract_type: 'CALL'|'PUT'|'DIGITEVEN'|'DIGITODD'|null;
    confidence: number;
    should_trade: boolean;
    reason: string;
    digit_even_rate: number;
    digit_odd_rate: number;
    indicators: { macd: number; macd_signal: number; rsi: number; bop: number };
};
const isDemoLogin = (loginid:string) => isDemoAccount(loginid) || loginid.startsWith('VRT');
const SYMBOLS = ['1HZ100V','R_100','1HZ50V','R_50','1HZ75V','R_75','1HZ25V','R_25','1HZ10V','R_10'];

const SarahAITerminal = () => {
    const { chart_store, client } = useStore();
    const { accountList, activeLoginid } = useApiBase();
    const [symbol,setSymbol] = useState('1HZ100V');
    const [granularity,setGranularity] = useState(60);
    const [strategy,setStrategy] = useState<Strategy>('RISE_FALL');
    const [parityChoice,setParityChoice] = useState<'AUTO'|'DIGITEVEN'|'DIGITODD'>('AUTO');
    const [contractMode,setContractMode] = useState<ContractMode>('CALL_PUT');
    const [entryPoint,setEntryPoint] = useState<EntryPoint|null>(null);
    const [livePrice,setLivePrice] = useState<number|null>(null);
    const [running,setRunning] = useState(false);
    const [chartReady,setChartReady] = useState(false);
    const [status,setStatus] = useState('Connect to Deriv to load live market data.');
    const [analysis,setAnalysis] = useState<Analysis|null>(null);
    const [candles,setCandles] = useState<Candle[]>([]);
    const [tickCount,setTickCount] = useState(0);
    const [busy,setBusy] = useState(false);
    const [stake,setStake] = useState('0.35');
    const [maxDailyLoss,setMaxDailyLoss] = useState('2.00');
    const [maxTrades,setMaxTrades] = useState('10');
    const [tradeStatus,setTradeStatus] = useState('Trading is stopped');
    const [tradeCount,setTradeCount] = useState(0);
    const [sessionPnl,setSessionPnl] = useState(0);
    const [clock,setClock] = useState(new Date());
    const tradeBusy = useRef(false);
    const buyPending = useRef(false);
    const tradeSubscription = useRef<any>(null);
    const tradeApiRef = useRef<any>(null);
    const analysisAbort = useRef<AbortController|null>(null);
    const tradeTimeout = useRef<number|null>(null);
    const analysisRef = useRef<Analysis|null>(null);
    const proposalReq = useRef(0);
    const buyReq = useRef(0);
    const openContractId = useRef<string|null>(null);
    const sessionTrades = useRef(0);
    const sessionNet = useRef(0);
    const reqId = useRef(7000);
    const digits = useRef<number[]>([]);
    const candlesRef = useRef<Candle[]>([]);
    const lastAnalyzedEpoch = useRef(0);
    const subscription = useRef<{unsubscribe?:()=>void}|null>(null);
    const requestIds = useRef<Set<number>>(new Set());
    const marketSubscriptions = useRef<Set<string>>(new Set());
    const active = useRef(false);
    const isDemo = isDemoLogin(String(activeLoginid || ''));
    const currency = String((api_base.account_info as any)?.currency || '');

    useEffect(() => { const timer=window.setInterval(()=>setClock(new Date()),1000); return ()=>window.clearInterval(timer); },[]);
    useEffect(() => { chart_store.onSymbolChange(symbol); }, [chart_store, symbol]);
    useEffect(() => { chart_store.updateGranularity(granularity); }, [chart_store, granularity]);

    useEffect(() => {
        let cancelled=false, attempts=0;
        const waitForChartSocket=()=>{
            if(chart_api.api?.connection?.readyState===1){if(!cancelled){setChartReady(true);setStatus('Official Deriv chart connection is ready.');}return;}
            attempts+=1;
            if(attempts>=100){if(!cancelled)setStatus('Chart connection timed out. Reconnect to Deriv, then refresh.');return;}
            if(!cancelled)window.setTimeout(waitForChartSocket,250);
        };
        waitForChartSocket();
        return ()=>{cancelled=true;};
    },[]);

    const switchAccount = useCallback((demo:boolean) => {
        if(running || tradeBusy.current || openContractId.current){setStatus('Stop Sarah and wait for any open contract to settle before switching accounts.');return;}
        const target=accountList?.find((account:any)=>{const loginid=String(account.loginid||'');const virtual=account.is_virtual===true||Number(account.is_virtual)===1||isDemoLogin(loginid);return virtual===demo;});
        if(!target){setStatus(demo?'No authorized Demo account is linked. Add a Deriv Demo account first.':'No authorized Real account is linked. Add a Deriv Real account first.');return;}
        if(!demo && !window.confirm('Switch to your REAL Deriv account? Any trades started there can use deposited funds and may lose money.'))return;
        localStorage.setItem('active_loginid',String(target.loginid));
        client?.checkAndRegenerateWebSocket();
        setStatus('Switching Deriv account. Waiting for the selected account to authorize…');
        setAnalysis(null);
        setTradeStatus('Account switch requested · '+(demo?'DEMO':'REAL'));
    },[accountList,client,running]);

    const attachTradeListener = useCallback(() => {
        if(!api_base.api)return;
        // Rebind on each Start so current risk settings and strategy mode are captured.
        try{tradeSubscription.current?.unsubscribe?.();}catch{}
        tradeApiRef.current=api_base.api;
        tradeSubscription.current=api_base.api.onMessage().subscribe(({data}:any)=>{
            if(!data)return;
            if(data.error && (Number(data.req_id)===proposalReq.current || Number(data.req_id)===buyReq.current)){
                if(Number(data.req_id)===buyReq.current)buyPending.current=false;
                if(tradeTimeout.current!==null){window.clearTimeout(tradeTimeout.current);tradeTimeout.current=null;}
                tradeBusy.current=false;
                setTradeStatus('Deriv rejected the trade request: '+String(data.error.message||'unknown error'));
                return;
            }
            if(data.msg_type==='proposal' && Number(data.req_id)===proposalReq.current){
                if(tradeTimeout.current!==null){window.clearTimeout(tradeTimeout.current);tradeTimeout.current=null;}
                if(!active.current){tradeBusy.current=false;setTradeStatus('Stopped before purchase; no contract was bought.');return;}
                const proposal=data.proposal, price=Number(proposal?.ask_price);
                if(!proposal?.id || !Number.isFinite(price) || price<=0){tradeBusy.current=false;setTradeStatus('Deriv did not return a valid price; no purchase made.');return;}
                buyReq.current=++reqId.current;buyPending.current=true;
                setTradeStatus('Valid proposal received. Sending purchase request…');
                api_base.api?.send({buy:proposal.id,price,req_id:buyReq.current});
                const expectedBuyReq=buyReq.current;
                tradeTimeout.current=window.setTimeout(()=>{if(tradeBusy.current&&buyReq.current===expectedBuyReq){active.current=false;setRunning(false);setTradeStatus('Purchase confirmation timed out. Trading is paused; check Deriv portfolio before restarting to avoid a duplicate purchase.');}},15000);
            }
            if(data.msg_type==='buy' && Number(data.req_id)===buyReq.current){
                buyPending.current=false;
                if(tradeTimeout.current!==null){window.clearTimeout(tradeTimeout.current);tradeTimeout.current=null;}
                const id=data.buy?.contract_id;
                if(!id){tradeBusy.current=false;setTradeStatus('No contract ID returned. Check Deriv portfolio before restarting.');return;}
                openContractId.current=String(id);
                const candle=candlesRef.current[candlesRef.current.length-1];
                if(candle)setEntryPoint({epoch:candle.epoch,price:candle.close,contract:String(data.buy?.contract_type||contractMode),direction:analysisRef.current?.direction||'—'});
                setTradeStatus('Contract '+id+' purchased · entry confirmed · monitoring settlement.');
                api_base.api?.send({proposal_open_contract:1,contract_id:id,subscribe:1});
            }
            if(data.msg_type==='proposal_open_contract' && openContractId.current && String(data.proposal_open_contract?.contract_id)===openContractId.current){
                const contract=data.proposal_open_contract;
                if(contract.is_sold || (contract.status && contract.status!=='open')){
                    const pnl=Number(contract.profit)||0;
                    sessionNet.current+=pnl;sessionTrades.current+=1;
                    setSessionPnl(sessionNet.current);setTradeCount(sessionTrades.current);
                    setTradeStatus('Settled '+(pnl>=0?'+':'')+pnl.toFixed(2)+' '+currency);
                    openContractId.current=null;tradeBusy.current=false;
                    if(tradeTimeout.current!==null){window.clearTimeout(tradeTimeout.current);tradeTimeout.current=null;}
                    if(sessionNet.current<=-Math.max(0.35,Number(maxDailyLoss)||2)){active.current=false;setRunning(false);setTradeStatus('Session loss limit reached. New trades stopped.');}
                    else if(sessionTrades.current>=Math.max(1,Number(maxTrades)||1)){active.current=false;setRunning(false);setStatus('Sarah stopped at the configured trade limit.');}
                }
            }
        });
    },[currency,maxDailyLoss,maxTrades,analysis,contractMode]);

    const stop = useCallback(() => {
        active.current=false;setRunning(false);
        analysisAbort.current?.abort();analysisAbort.current=null;
        if(!buyPending.current&&!openContractId.current){tradeBusy.current=false;proposalReq.current=++reqId.current;if(tradeTimeout.current!==null){window.clearTimeout(tradeTimeout.current);tradeTimeout.current=null;}}
        setBusy(false);
        try{subscription.current?.unsubscribe?.();}catch{}
        subscription.current=null;
        try{marketSubscriptions.current.forEach(id=>chart_api.api?.send({forget:id}));}catch{}
        marketSubscriptions.current.clear();requestIds.current.clear();
        setStatus('Sarah stopped. No new analysis or purchases will start. Already purchased contracts settle normally.');
    },[]);

    const runAnalysis = useCallback(async(nextCandles:Candle[])=>{
        if(!active.current || analysisAbort.current || nextCandles.length<35 || (strategy==='EVEN_ODD' && digits.current.length<200))return;
        const epoch=nextCandles[nextCandles.length-1]?.epoch||0;
        if(epoch===lastAnalyzedEpoch.current)return;
        lastAnalyzedEpoch.current=epoch;
        setBusy(true);
        const controller=new AbortController();analysisAbort.current=controller;
        const analysisTimeout=window.setTimeout(()=>controller.abort(),15000);
        setStatus(strategy==='RISE_FALL'?'Sarah is calculating MACD, RSI and Balance of Power, then checking the candle structure…':'Sarah is analysing the last-digit sample for Even/Odd…');
        try{
            const response=await fetch('/api/ai/market-analysis',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({symbol,granularity,strategy,parityChoice,candles:nextCandles.slice(-100),lastDigits:digits.current.slice(-500)}),signal:controller.signal});
            const responseText=await response.text();
            let result:{ok?:boolean;analysis?:Analysis;error?:string};
            try{result=JSON.parse(responseText);}catch{throw new Error(response.ok?'Sarah AI returned an invalid server response.':'Sarah AI service is unavailable.');}
            if(!response.ok||!result.ok||!result.analysis)throw new Error(result.error||'Sarah analysis failed.');
            if(!active.current)return;
            setAnalysis(result.analysis);
            analysisRef.current=result.analysis;
            if(!result.analysis.should_trade||!result.analysis.contract_type){setStatus('Sarah recommends WAIT. The required signal filters are not aligned.');return;}
            let executionContract:string=result.analysis.contract_type;
            if(strategy==='RISE_FALL'){
                if(contractMode==='ONLY_UP'){if(result.analysis.direction!=='RISE'){setStatus('Sarah is waiting for a confirmed RISE signal before Only Ups.');return;}executionContract='RUNHIGH';}
                else if(contractMode==='ONLY_DOWN'){if(result.analysis.direction!=='FALL'){setStatus('Sarah is waiting for a confirmed FALL signal before Only Downs.');return;}executionContract='RUNLOW';}
                else if(contractMode==='IN')executionContract='EXPIRYRANGE';
                else if(contractMode==='OUT')executionContract='EXPIRYMISS';
            }
            if(tradeBusy.current||openContractId.current){setStatus('Signal noted; waiting for the current contract to settle before another trade.');return;}
            const api=api_base.api, tradeCurrency=String((api_base.account_info as any)?.currency||'');
            const amount=Number(stake);
            if(!api||!api_base.is_authorized||api.connection?.readyState!==1||!tradeCurrency||!Number.isFinite(amount)||amount<=0){setTradeStatus('Trade blocked: selected Deriv account is not authorized or stake is invalid.');return;}
            if(sessionTrades.current>=Math.max(1,Number(maxTrades)||1)){active.current=false;setRunning(false);setTradeStatus('Session trade limit reached.');return;}
            if(sessionNet.current<=-Math.max(0.35,Number(maxDailyLoss)||2)){active.current=false;setRunning(false);setTradeStatus('Session loss limit reached.');return;}
            tradeBusy.current=true;proposalReq.current=++reqId.current;
            const expectedProposalReq=proposalReq.current;
            tradeTimeout.current=window.setTimeout(()=>{if(tradeBusy.current&&proposalReq.current===expectedProposalReq&&!openContractId.current){tradeBusy.current=false;proposalReq.current=++reqId.current;setTradeStatus('Deriv proposal timed out. No purchase was confirmed; Sarah will wait for the next fresh candle.');}},12000);
            setTradeStatus('Requesting Deriv '+executionContract+' proposal…');
            const tickDuration=(contractMode==='ONLY_UP'||contractMode==='ONLY_DOWN'||contractMode==='IN'||contractMode==='OUT')?3:1;
            const request:any={proposal:1,amount,basis:'stake',contract_type:executionContract,currency:tradeCurrency,duration:tickDuration,duration_unit:'t',underlying_symbol:symbol,req_id:proposalReq.current};
            if(contractMode==='IN'||contractMode==='OUT'){
                const recent=candlesRef.current.slice(-14);
                const atr=recent.reduce((sum,c)=>sum+Math.max(c.high-c.low,Math.abs(c.high-c.close),Math.abs(c.low-c.close)),0)/Math.max(1,recent.length);
                const offset=Math.max(atr*0.6,Math.abs(recent[recent.length-1]?.close||1)*0.0002);
                request.barrier='+'+offset.toFixed(5);request.barrier2='-'+offset.toFixed(5);
            }
            api.send(request);
        }catch(error){if(active.current)setStatus(controller.signal.aborted?'Sarah AI analysis timed out after 15 seconds. Waiting for the next candle to retry.':error instanceof Error?error.message:'Sarah could not complete the analysis.');}
        finally{window.clearTimeout(analysisTimeout);if(analysisAbort.current===controller)analysisAbort.current=null;setBusy(false);}
    },[symbol,granularity,strategy,parityChoice,stake,maxDailyLoss,maxTrades,contractMode]);

    const start=useCallback(()=>{
        const marketApi=chart_api.api, tradingApi=api_base.api;
        if(!marketApi||marketApi.connection?.readyState!==1){setStatus('Deriv market feed is not connected. Wait for the chart connection, then retry.');return;}
        if(!tradingApi||tradingApi.connection?.readyState!==1||!api_base.is_authorized){setStatus('Authorize the selected Deriv account before starting Sarah.');return;}
        const loginId=String((api_base.account_info as any)?.loginid||activeLoginid||'');
        if(!loginId){setStatus('Deriv did not provide an active account ID. Reconnect and retry.');return;}
        const actualDemo=isDemoLogin(loginId);
        if(!actualDemo&&!window.confirm('REAL ACCOUNT WARNING: Sarah can automatically purchase one-tick contracts using deposited funds. Losses are possible. Continue?'))return;
        if(tradeBusy.current||openContractId.current){setStatus('A previous contract is still processing or settling. Wait before restarting.');return;}
        attachTradeListener();sessionTrades.current=0;sessionNet.current=0;setTradeCount(0);setSessionPnl(0);
        stop();active.current=true;digits.current=[];candlesRef.current=[];lastAnalyzedEpoch.current=0;
        setCandles([]);setTickCount(0);setAnalysis(null);setRunning(true);
        setTradeStatus('Ready · '+(actualDemo?'DEMO':'REAL')+' · '+loginId);
        setStatus('Subscribing to live candles and tick prices…');
        subscription.current=marketApi.onMessage().subscribe(({data}:any)=>{
            if(!active.current||!data)return;
            if(data.subscription?.id&&requestIds.current.has(Number(data.req_id)))marketSubscriptions.current.add(String(data.subscription.id));
            if(data.error){if(requestIds.current.has(Number(data.req_id))){const message='Deriv feed error: '+String(data.error.message||'request rejected');stop();setStatus(message);}return;}
            if(data.msg_type==='candles'&&Array.isArray(data.candles)){
                const parsed=data.candles.map((c:any)=>({epoch:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)})).filter((c:Candle)=>Object.values(c).every(Number.isFinite));
                candlesRef.current=parsed;setCandles(parsed);
                if(strategy==='RISE_FALL'||digits.current.length>=200)void runAnalysis(parsed);
            }
            if(data.msg_type==='ohlc'&&data.ohlc){
                const c=data.ohlc,next={epoch:Number(c.open_time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)};
                if(Object.values(next).every(Number.isFinite)){
                    const old=candlesRef.current,updated=old.length&&old[old.length-1].epoch===next.epoch?[...old.slice(0,-1),next]:[...old,next].slice(-120);
                    candlesRef.current=updated;setCandles(updated);
                    if(old.length&&old[old.length-1].epoch!==next.epoch)void runAnalysis(updated);
                }
            }
            if(data.msg_type==='tick'&&data.tick){
                const price=Number(data.tick.quote);
                if(Number.isFinite(price)){
                    setLivePrice(price);
                    const decimals=Number(data.tick.pip_size??2),digit=Number(price.toFixed(decimals).replace('.','').slice(-1));
                    if(Number.isInteger(digit)&&digit>=0&&digit<=9){digits.current=[...digits.current,digit].slice(-1000);setTickCount(digits.current.length);
                        if(strategy==='EVEN_ODD'&&digits.current.length>=200&&digits.current.length%10===0&&candlesRef.current.length>=35)void runAnalysis(candlesRef.current);
                    }
                }
            }
        });
        const candleId=++reqId.current,tickId=++reqId.current;
        requestIds.current=new Set([candleId,tickId]);
        marketApi.send({ticks_history:symbol,style:'candles',granularity,count:100,end:'latest',subscribe:1,req_id:candleId});
        marketApi.send({ticks:symbol,subscribe:1,req_id:tickId});
    },[activeLoginid,attachTradeListener,granularity,runAnalysis,stop,strategy,symbol]);

    useEffect(()=>()=>{active.current=false;try{subscription.current?.unsubscribe?.();}catch{};try{marketSubscriptions.current.forEach(id=>chart_api.api?.send({forget:id}));}catch{};marketSubscriptions.current.clear();try{tradeSubscription.current?.unsubscribe?.();}catch{};tradeSubscription.current=null;tradeApiRef.current=null;},[]);

    const accountLabel=isDemo?'DEMO ACCOUNT':'REAL ACCOUNT';
    const fmt=(n:number)=>Number.isFinite(n)?n.toFixed(4):'—';
    const miniCandles=candles.slice(-20);
    const miniHigh=miniCandles.length?Math.max(...miniCandles.map(c=>c.high)):1;
    const miniLow=miniCandles.length?Math.min(...miniCandles.map(c=>c.low)):0;
    const miniRange=Math.max(miniHigh-miniLow,0.000001);
    const miniY=(price:number)=>6+(miniHigh-price)/miniRange*108;
    return <><section id='sarah-market-desk' className='sarah-terminal'>
        <div className='sarah-terminal__heading'><div><small>SEVEN 7 · LIVE DERIV TERMINAL</small><h2>Sarah AI Market Desk</h2><p>Live Deriv SmartCharts · indicator-led analysis · automatic execution.</p></div><span className={running?'is-live':''}>{running?'LIVE ANALYSIS':'STOPPED'}</span></div>
        <div className='sarah-terminal__account-bar'><div><small>ACTIVE DERIV ACCOUNT</small><b>{accountLabel} · {String(activeLoginid||'NOT CONNECTED')}</b><strong>Balance: {String((api_base.account_info as any)?.balance??'—')} {currency}</strong></div><div className='sarah-terminal__account-buttons'><button className={isDemo?'selected':''} onClick={()=>switchAccount(true)} disabled={running}>DEMO ACCOUNT</button><button className={!isDemo&&!!activeLoginid?'selected real':''} onClick={()=>switchAccount(false)} disabled={running}>REAL ACCOUNT</button></div></div>
        <div className='sarah-terminal__chart-layout'>
            <div className='sarah-terminal__chart'>{chartReady?<ChartWrapper show_digits_stats={false}/>:<div className='sarah-terminal__chart-loading'>Connecting to official Deriv SmartCharts…</div>}</div>
            <aside className='sarah-terminal__live-panel' aria-live='polite'>
                <div className='sarah-terminal__live-panel-head'><b>Sarah AI · LIVE DESK</b><span className={running?'is-live':''}>{running?(busy?'ANALYSING':'MONITORING'):'STANDBY'}</span></div>
                <div className='sarah-terminal__assistant-status'>{busy?'Sarah is calculating the latest market indicators…':analysis?.reason||'Sarah is ready. Press Start to begin live candle analysis.'}</div>
                <div className='sarah-terminal__mini-chart-head'><span>LIVE CANDLE MOVEMENT</span><b>{livePrice===null?'—':livePrice.toFixed(5)}</b></div>
                <svg className='sarah-terminal__mini-chart' viewBox='0 0 320 122' role='img' aria-label='Live candlestick movement with Sarah AI entry marker'>
                    {miniCandles.map((c,i)=>{const x=8+i*(304/Math.max(1,miniCandles.length));const up=c.close>=c.open;const yo=miniY(c.open);const yc=miniY(c.close);return <g key={c.epoch}><line x1={x+5} x2={x+5} y1={miniY(c.high)} y2={miniY(c.low)} stroke={up?'#21c995':'#f06b78'} strokeWidth='1.5'/><rect x={x+1} y={Math.min(yo,yc)} width='8' height={Math.max(2,Math.abs(yc-yo))} rx='1' fill={up?'#21c995':'#f06b78'}/></g>;})}
                    {entryPoint&&entryPoint.price>=miniLow&&entryPoint.price<=miniHigh&&<g><line x1='0' x2='320' y1={miniY(entryPoint.price)} y2={miniY(entryPoint.price)} stroke='#f5c45e' strokeDasharray='5 4' strokeWidth='1.5'/><circle cx='160' cy={miniY(entryPoint.price)} r='4' fill='#f5c45e'/><text x='165' y={Math.max(10,miniY(entryPoint.price)-5)} fill='#f5c45e' fontSize='9'>ENTRY CONFIRMED</text></g>}
                </svg>
                <div className='sarah-terminal__entry-readout'>{entryPoint?<><b>ENTRY CONFIRMED</b><span>{entryPoint.contract} · {entryPoint.direction}</span><span>{entryPoint.price.toFixed(5)} · {new Date(entryPoint.epoch*1000).toLocaleTimeString()}</span></>:<span>No trade entry yet · waiting for confirmation</span>}</div>
                <div className='sarah-terminal__signal-readout'><b>{analysis?.direction||'WAITING'}</b><span>{analysis?.should_trade?'Signal confirmed':'No confirmed entry signal'}</span><span>MACD {analysis?analysis.indicators.macd.toFixed(4):'—'} · RSI {analysis?analysis.indicators.rsi.toFixed(1):'—'} · BOP {analysis?analysis.indicators.bop.toFixed(3):'—'}</span></div>
            </aside>
        </div>
        <div className='sarah-terminal__controls'>
            <label>Market<select value={symbol} onChange={e=>setSymbol(e.target.value)} disabled={running}>{SYMBOLS.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
            <label>Candle interval<select value={granularity} onChange={e=>setGranularity(Number(e.target.value))} disabled={running}><option value={60}>1 minute</option><option value={300}>5 minutes</option><option value={900}>15 minutes</option><option value={3600}>1 hour</option></select></label>
            <label>Trading strategy<select value={strategy} onChange={e=>setStrategy(e.target.value as Strategy)} disabled={running}><option value='RISE_FALL'>Sarah AI · Rise / Fall (MACD + RSI + BOP)</option><option value='EVEN_ODD'>Even / Odd · last-digit analysis only</option></select></label>
            {strategy==='RISE_FALL'&&<label>Contract type<select value={contractMode} onChange={e=>setContractMode(e.target.value as ContractMode)} disabled={running}><option value='CALL_PUT'>Rise / Fall · CALL / PUT</option><option value='ONLY_UP'>Only Ups · RUNHIGH (3 ticks)</option><option value='ONLY_DOWN'>Only Downs · RUNLOW (3 ticks)</option><option value='IN'>In · Ends Between (3 ticks)</option><option value='OUT'>Out · Ends Outside (3 ticks)</option></select></label>}
            {strategy==='EVEN_ODD'&&<label>Even / Odd choice<select value={parityChoice} onChange={e=>setParityChoice(e.target.value as any)} disabled={running}><option value='AUTO'>Sarah chooses Even or Odd</option><option value='DIGITEVEN'>Even only</option><option value='DIGITODD'>Odd only</option></select></label>}
            <label>Stake ({currency||'account currency'})<input type='number' min='0.35' step='0.01' value={stake} onChange={e=>setStake(e.target.value)} disabled={running}/></label>
            <label>Max session loss<input type='number' min='0.35' step='0.01' value={maxDailyLoss} onChange={e=>setMaxDailyLoss(e.target.value)} disabled={running}/></label>
            <label>Max trades<input type='number' min='1' max='100' value={maxTrades} onChange={e=>setMaxTrades(e.target.value)} disabled={running}/></label>
            <div className='sarah-terminal__buttons'><button onClick={start} disabled={running||busy}>▶ START SARAH</button><button onClick={stop} disabled={!running}>■ STOP</button></div>
        </div>
        <div className='sarah-terminal__status'><i className={running?'is-live':''}/>{status}</div>
        <div className='sarah-terminal__status'><i className={tradeBusy.current?'is-live':''}/>{tradeStatus}</div>
        <div className='sarah-terminal__risk-strip'><div><small>STAKE AMOUNT</small><b>{stake} {currency}</b></div><div><small>STOP-LOSS / MAX SESSION LOSS</small><b>{maxDailyLoss} {currency}</b></div><div><small>NUMBER OF RUNS / MAX TRADES</small><b>{maxTrades}</b></div></div>
        <div className='sarah-terminal__insights'>
            <div><small>LOCAL TIME</small><b>{clock.toLocaleTimeString()}</b></div><div><small>LIVE CANDLES</small><b>{candles.length}</b></div><div><small>TICK DIGITS</small><b>{tickCount}</b></div><div><small>SESSION TRADES</small><b>{tradeCount}</b></div>
            <div><small>MACD / SIGNAL</small><b>{analysis?fmt(analysis.indicators.macd)+' / '+fmt(analysis.indicators.macd_signal):'Calculating…'}</b></div><div><small>RSI (14)</small><b>{analysis?analysis.indicators.rsi.toFixed(2):'Calculating…'}</b></div><div><small>BALANCE OF POWER</small><b>{analysis?fmt(analysis.indicators.bop):'Calculating…'}</b></div><div><small>SESSION P/L</small><b>{sessionPnl>=0?'+':''}{sessionPnl.toFixed(2)} {currency}</b></div>
        </div>
        {analysis&&<div className='sarah-terminal__analysis'><div className='sarah-terminal__analysis-top'><b>Sarah AI · {strategy==='RISE_FALL'?'INDICATOR ANALYSIS':'LAST-DIGIT ANALYSIS'}</b><strong>{analysis.should_trade?'TRADE SIGNAL':'WAIT · NO TRADE'}</strong></div><p>{analysis.reason}</p><div className='sarah-terminal__rates'><span>Direction: {analysis.direction}</span><span>Contract: {analysis.contract_type||'NONE'}</span><span>Confidence: {(analysis.confidence*100).toFixed(0)}%</span>{strategy==='EVEN_ODD'&&<><span>Even: {(analysis.digit_even_rate*100).toFixed(1)}%</span><span>Odd: {(analysis.digit_odd_rate*100).toFixed(1)}%</span></>}</div></div>}
        <p className='sarah-terminal__disclaimer'>Rise/Fall uses MACD, RSI and Balance of Power. Even/Odd uses last-digit statistics only and does not use those indicators. Sarah requests a fresh Deriv price proposal before each purchase. Execution is subject to market data, network, Deriv approval and configured limits; it is not guaranteed instant. One-tick contracts can lose the full stake. Demo-test before considering real funds.</p>
    </section><aside className='sarah-floating-assistant' aria-live='polite'><span className={running?'is-live':''}></span><div><b>Sarah AI</b><small>{running?'LIVE · '+(busy?'ANALYSING':analysis?.direction||'COLLECTING DATA'):chartReady?'READY · '+accountLabel:'CONNECTING'}</small></div><button type='button' onClick={()=>document.getElementById('sarah-market-desk')?.scrollIntoView({behavior:'smooth',block:'start'})}>Open dashboard ↑</button></aside></>;
};
export default SarahAITerminal;
