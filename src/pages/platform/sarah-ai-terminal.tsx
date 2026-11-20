import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import ChartWrapper from '@/pages/chart/chart-wrapper';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { api_base } from '@/external/bot-skeleton';
import './sarah-ai-terminal.scss';

type Candle = { epoch: number; open: number; high: number; low: number; close: number };
type Analysis = { direction: 'RISE'|'FALL'|'SIDEWAYS'; contract_type: 'DIGITEVEN'|'DIGITODD'|null; confidence: number; should_trade: boolean; reason: string; digit_even_rate: number; digit_odd_rate: number };

const SYMBOLS = ['1HZ100V','R_100','1HZ50V','R_50','1HZ75V','R_75','1HZ25V','R_25','1HZ10V','R_10'];
const SarahAITerminal = () => {
    const { chart_store } = useStore();
    const [symbol,setSymbol] = useState('1HZ100V');
    const [granularity,setGranularity] = useState(60);
    const [contractPreference,setContractPreference] = useState<'AUTO'|'DIGITEVEN'|'DIGITODD'>('AUTO');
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
    const tradeBusy = useRef(false);
    const tradeSubscription = useRef<any>(null);
    const tradeApiRef = useRef<any>(null);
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

    // Mount SmartCharts only after its dedicated Deriv socket is actually open.
    // The shared chart adapter otherwise misses late socket initialization.
    useEffect(() => {
        chart_store.onSymbolChange(symbol);
    }, [chart_store, symbol]);

    useEffect(() => {
        chart_store.updateGranularity(granularity);
    }, [chart_store, granularity]);

    useEffect(() => {
        let cancelled = false;
        let attempts = 0;
        const waitForChartSocket = () => {
            const socket = chart_api.api?.connection;
            if (socket?.readyState === 1) {
                if (!cancelled) {
                    setChartReady(true);
                    setStatus('Official Deriv chart connection is ready.');
                }
                return;
            }
            attempts += 1;
            if (attempts >= 80) {
                if (!cancelled) setStatus('Chart connection is taking too long. Reconnect to Deriv and refresh this page.');
                return;
            }
            if (!cancelled) window.setTimeout(waitForChartSocket, 250);
        };
        waitForChartSocket();
        return () => { cancelled = true; };
    }, []);

    const runAnalysis = useCallback(async (nextCandles: Candle[]) => {
        if (!active.current || nextCandles.length < 12 || digits.current.length < 100) {
            setStatus('Sarah is collecting enough live candles and last-digit observations before making a cautious assessment.');
            return;
        }
        const latestEpoch = nextCandles[nextCandles.length-1]?.epoch || 0;
        if (latestEpoch === lastAnalyzedEpoch.current) return;
        lastAnalyzedEpoch.current = latestEpoch;
        setBusy(true);
        setStatus('Sarah AI is analysing candle direction and recent last-digit distribution…');
        try {
            const response = await fetch('/api/ai/market-analysis',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({symbol,granularity,contractPreference,candles:nextCandles.slice(-50),lastDigits:digits.current.slice(-500)})});
            const responseText = await response.text();
            let result: {ok?:boolean;analysis?:Analysis;error?:string};
            try { result = JSON.parse(responseText) as {ok?:boolean;analysis?:Analysis;error?:string}; }
            catch { throw new Error(response.ok ? 'Sarah AI returned an unexpected server response. Refresh the terminal and try again.' : 'Sarah AI service is unavailable right now. Please retry shortly.'); }
            if(!response.ok || !result.ok || !result.analysis) throw new Error(result.error || 'Sarah AI analysis is unavailable.');
            if(active.current){
                setAnalysis(result.analysis);
                setStatus(result.analysis.should_trade?'Sarah found a candidate. Checking Deriv contract pricing and account limits…':'Sarah recommends waiting; no sufficiently supported entry was found.');
                if(result.analysis.should_trade && result.analysis.contract_type && !tradeBusy.current){
                    const api=api_base.api;
                    const currency=String((api_base.account_info as any)?.currency||'');
                    const amount=Number(stake);
                    if(!api || !api_base.is_authorized || !currency || !Number.isFinite(amount) || amount<=0){setTradeStatus('Purchase blocked: authorize a Deriv account and enter a valid stake.');}
                    else if(sessionTrades.current>=Math.max(1,Number(maxTrades)||1)){active.current=false;setRunning(false);setTradeStatus('Session trade limit reached.');setStatus('Sarah AI stopped at the configured trade limit.');}
                    else if(sessionNet.current<=-Math.max(0.35,Number(maxDailyLoss)||2)){active.current=false;setRunning(false);setTradeStatus('Session loss limit reached.');setStatus('Sarah AI stopped at the configured session-loss limit.');}
                    else {
                        tradeBusy.current=true;
                        proposalReq.current=++reqId.current;
                        setTradeStatus('Requesting a fresh '+result.analysis.contract_type+' proposal…');
                        api.send({proposal:1,amount,basis:'stake',contract_type:result.analysis.contract_type,currency,duration:1,duration_unit:'t',underlying_symbol:symbol,req_id:proposalReq.current});
                    }
                }
            }
        } catch(error) {
            if(active.current)setStatus(error instanceof Error?error.message:'Sarah AI could not complete the analysis.');
        } finally { setBusy(false); }
    },[symbol,granularity,contractPreference,stake,maxDailyLoss,maxTrades]);

    const attachTradeListener = () => {
        if(!api_base.api)return;
        if(tradeSubscription.current && tradeApiRef.current===api_base.api)return;
        try{tradeSubscription.current?.unsubscribe?.();}catch{}
        tradeApiRef.current=api_base.api;
        tradeSubscription.current=api_base.api.onMessage().subscribe(({data}:any)=>{
            if(!data)return;
            if(data.error && (Number(data.req_id)===proposalReq.current || Number(data.req_id)===buyReq.current)){
                tradeBusy.current=false;
                setTradeStatus('Deriv rejected the request: '+String(data.error.message||'unknown error'));
                return;
            }
            if(data.msg_type==='proposal' && Number(data.req_id)===proposalReq.current){
                if(!active.current){tradeBusy.current=false;setTradeStatus('Stopped before purchase; no contract was bought.');return;}
                const proposal=data.proposal;
                const price=Number(proposal?.ask_price);
                if(!proposal?.id || !Number.isFinite(price) || price<=0){tradeBusy.current=false;setTradeStatus('No valid Deriv proposal returned; no purchase made.');return;}
                buyReq.current=++reqId.current;
                setTradeStatus('Proposal accepted. Sending user-authorized purchase…');
                api_base.api?.send({buy:proposal.id,price,req_id:buyReq.current});
            }
            if(data.msg_type==='buy' && Number(data.req_id)===buyReq.current){
                const id=data.buy?.contract_id;
                if(!id){tradeBusy.current=false;setTradeStatus('Purchase response had no contract ID. Check Deriv portfolio before restarting.');return;}
                openContractId.current=String(id);
                setTradeStatus('Contract '+id+' opened. Monitoring settlement; Stop blocks future purchases.');
                api_base.api?.send({proposal_open_contract:1,contract_id:id,subscribe:1});
            }
            if(data.msg_type==='proposal_open_contract' && openContractId.current && String(data.proposal_open_contract?.contract_id)===openContractId.current){
                const contract=data.proposal_open_contract;
                if(contract.is_sold || (contract.status && contract.status!=='open')){
                    const pnl=Number(contract.profit)||0;
                    sessionNet.current+=pnl;sessionTrades.current+=1;
                    setTradeStatus('Contract settled: '+(pnl>=0?'+':'')+pnl.toFixed(2)+' '+String((api_base.account_info as any)?.currency||''));
                    openContractId.current=null;tradeBusy.current=false;
                    if(sessionNet.current<=-Math.max(0.35,Number(maxDailyLoss)||2)){active.current=false;setRunning(false);setTradeStatus('Session loss limit reached. New purchases stopped.');}
                }
            }
        });
    };

    const stop = useCallback(() => {
        active.current=false;
        setRunning(false);
        try { if(subscription.current) subscription.current.unsubscribe?.(); } catch {}
        subscription.current=null;
        try { marketSubscriptions.current.forEach(id=>chart_api.api?.send({forget:id})); } catch {}
        marketSubscriptions.current.clear();
        requestIds.current.clear();
        setStatus('Sarah AI stopped. No new market analysis or purchases will be initiated. Any contract already bought will settle normally.');
    },[]);

    const start = useCallback(() => {
        const api=chart_api.api;
        if(!api || api.connection?.readyState !== 1){setStatus('Deriv market connection is not ready. Wait for the chart to connect, then retry.');return;}
        if(!api_base.api || api_base.api.connection?.readyState !== 1 || !api_base.is_authorized){setStatus('Connect and authorize a Deriv trading account before starting Sarah AI.');return;}
        const loginId=String((api_base.account_info as any)?.loginid||'');
        const isReal=!!loginId && !loginId.startsWith('VRT') && !loginId.startsWith('VRTC');
        if(isReal && !window.confirm('REAL ACCOUNT WARNING: Sarah AI will place one-tick Even/Odd contracts using your deposited funds. Losses are possible. Continue?'))return;
        if(tradeBusy.current || openContractId.current){setStatus('A previous contract is still being processed or settled. Wait before starting another session.');return;}
        attachTradeListener();
        sessionTrades.current=0;sessionNet.current=0;
        setTradeStatus('Ready · '+(isReal?'REAL':'DEMO')+' account');
        stop();
        active.current=true;
        digits.current=[];
        candlesRef.current=[];
        lastAnalyzedEpoch.current=0;
        setCandles([]);
        setTickCount(0);
        setAnalysis(null);
        setRunning(true);
        setStatus('Connecting to live Deriv candles and tick data…');
        subscription.current=api.onMessage().subscribe(({data}:any)=>{
            if(!active.current || !data)return;
            if(data.subscription?.id && requestIds.current.has(Number(data.req_id)))marketSubscriptions.current.add(String(data.subscription.id));
            if(data.error){if(requestIds.current.has(Number(data.req_id))){const message='Deriv market feed error: '+String(data.error.message||'request rejected')+'. Check the selected market and reconnect if needed.';stop();setStatus(message);}return;}
            if(data.msg_type==='candles' && Array.isArray(data.candles)){
                const parsed=data.candles.map((c:any)=>({epoch:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)})).filter((c:Candle)=>Object.values(c).every(Number.isFinite));
                candlesRef.current=parsed;
                setCandles(parsed);
                setStatus('Live Deriv candle feed connected. Collecting tick digits for Sarah AI…');
                if(digits.current.length>=100)void runAnalysis(parsed);
            }
            if(data.msg_type==='ohlc' && data.ohlc){
                const c=data.ohlc;
                const next={epoch:Number(c.open_time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)};
                if(Object.values(next).every(Number.isFinite)){
                    const old=candlesRef.current;
                    const updated=old.length && old[old.length-1].epoch===next.epoch?[...old.slice(0,-1),next]:[...old,next].slice(-100);
                    candlesRef.current=updated;
                    setCandles(updated);
                    if(old.length && old[old.length-1].epoch!==next.epoch)void runAnalysis(updated);
                }
            }
            if(data.msg_type==='tick' && data.tick){
                const price=Number(data.tick.quote);
                if(Number.isFinite(price)){
                    const decimals=Number(data.tick.pip_size ?? 2);
                    const digit=Number(price.toFixed(decimals).replace('.','').slice(-1));
                    if(Number.isInteger(digit)&&digit>=0&&digit<=9){digits.current=[...digits.current,digit].slice(-1000);setTickCount(digits.current.length);if(digits.current.length===100&&candlesRef.current.length>=12)void runAnalysis(candlesRef.current);}
                }
            }
        });
        const candleRequestId=++reqId.current;
        const tickRequestId=++reqId.current;
        requestIds.current=new Set([candleRequestId,tickRequestId]);
        api.send({ticks_history:symbol,style:'candles',granularity,count:80,end:'latest',subscribe:1,req_id:candleRequestId});
        api.send({ticks:symbol,subscribe:1,req_id:tickRequestId});
    },[granularity,runAnalysis,stop,symbol,stake,maxDailyLoss,maxTrades]);

    useEffect(()=>()=>{active.current=false;try{subscription.current?.unsubscribe?.();}catch{};try{marketSubscriptions.current.forEach(id=>chart_api.api?.send({forget:id}));}catch{};marketSubscriptions.current.clear();try{tradeSubscription.current?.unsubscribe?.();}catch{};tradeSubscription.current=null;tradeApiRef.current=null;},[]);

    const evenRate=analysis?.digit_even_rate;
    const oddRate=analysis?.digit_odd_rate;
    return <><section id='sarah-market-desk' className='sarah-terminal'>
        <div className='sarah-terminal__heading'><div><small>SEVEN 7 · LIVE DERIV TERMINAL</small><h2>Sarah AI Market Desk</h2><p>Official Deriv SmartCharts with live candle and tick analysis.</p></div><span className={running?'is-live':''}>{running?'LIVE ANALYSIS':'STOPPED'}</span></div>
        <div className='sarah-terminal__chart'>{chartReady?<ChartWrapper show_digits_stats={false}/>:<div className='sarah-terminal__chart-loading'>Connecting to the official Deriv SmartCharts feed…</div>}</div>
        <div className='sarah-terminal__controls'>
            <label>Market<select value={symbol} onChange={e=>setSymbol(e.target.value)} disabled={running}>{SYMBOLS.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
            <label>Candle interval<select value={granularity} onChange={e=>setGranularity(Number(e.target.value))} disabled={running}><option value={60}>1 minute</option><option value={300}>5 minutes</option><option value={900}>15 minutes</option><option value={3600}>1 hour</option></select></label>
            <label>contract_type<select value={contractPreference} onChange={e=>setContractPreference(e.target.value as any)} disabled={running}><option value='AUTO'>Sarah chooses Even / Odd</option><option value='DIGITEVEN'>DIGITEVEN</option><option value='DIGITODD'>DIGITODD</option></select></label>
            <label>Stake amount<input type='number' min='0.35' step='0.01' value={stake} onChange={e=>setStake(e.target.value)} disabled={running}/></label>
            <label>Max session loss<input type='number' min='0.35' step='0.01' value={maxDailyLoss} onChange={e=>setMaxDailyLoss(e.target.value)} disabled={running}/></label>
            <label>Max trades<input type='number' min='1' max='100' value={maxTrades} onChange={e=>setMaxTrades(e.target.value)} disabled={running}/></label>
            <div className='sarah-terminal__buttons'><button onClick={start} disabled={running||busy}>▶ START</button><button onClick={stop} disabled={!running}>■ STOP</button></div>
        </div>
        <div className='sarah-terminal__status'><i className={running?'is-live':''}/>{status}</div>
        <div className='sarah-terminal__status'><i className={tradeBusy.current?'is-live':''}/>{tradeStatus}</div>
        <div className='sarah-terminal__insights'>
            <div><small>LIVE CANDLES</small><b>{candles.length}</b></div><div><small>LAST DIGITS COLLECTED</small><b>{tickCount}</b></div><div><small>MARKET DIRECTION</small><b>{analysis?.direction||'WAITING'}</b></div><div><small>AI contract_type</small><b>{analysis?.contract_type||'NO SIGNAL'}</b></div>
        </div>
        {analysis&&<div className='sarah-terminal__analysis'><div className='sarah-terminal__analysis-top'><b>Sarah AI assessment</b><strong>{analysis.should_trade?'SIGNAL CANDIDATE':'WAIT / NO TRADE'}</strong></div><p>{analysis.reason}</p><div className='sarah-terminal__rates'><span>Even last digits: {((evenRate||0)*100).toFixed(1)}%</span><span>Odd last digits: {((oddRate||0)*100).toFixed(1)}%</span><span>Confidence: {(analysis.confidence*100).toFixed(0)}%</span></div></div>}
        <p className='sarah-terminal__disclaimer'>Sarah AI can request and buy a one-tick DIGITEVEN or DIGITODD contract after a signal passes the AI and parity filters. Stop blocks new purchases; an already-bought contract settles normally. Even/Odd outcomes depend on the final price digit, not candle colour; historical frequencies do not guarantee future outcomes. Test on demo before any real-money trading.</p>
    </section><aside className='sarah-floating-assistant' aria-live='polite'><span className={running?'is-live':''}></span><div><b>Sarah AI</b><small>{running?'LIVE · '+(analysis?.direction||'ANALYSING'):chartReady?'READY · MARKET DESK':'CONNECTING'}</small></div><button type='button' onClick={()=>document.getElementById('sarah-market-desk')?.scrollIntoView({behavior:'smooth',block:'start'})}>Open desk ↑</button></aside></>;
};
export default SarahAITerminal;
