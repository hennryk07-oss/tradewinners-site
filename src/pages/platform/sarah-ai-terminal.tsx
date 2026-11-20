import { useCallback, useEffect, useRef, useState } from 'react';
import ChartWrapper from '@/pages/chart/chart-wrapper';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import './sarah-ai-terminal.scss';

type Candle = { epoch: number; open: number; high: number; low: number; close: number };
type Analysis = { direction: 'RISE'|'FALL'|'SIDEWAYS'; contract_type: 'DIGITEVEN'|'DIGITODD'|null; confidence: number; should_trade: boolean; reason: string; digit_even_rate: number; digit_odd_rate: number };

const SYMBOLS = ['1HZ100V','R_100','1HZ50V','R_50','1HZ75V','R_75','1HZ25V','R_25','1HZ10V','R_10'];
const SarahAITerminal = () => {
    const [symbol,setSymbol] = useState('1HZ100V');
    const [granularity,setGranularity] = useState(60);
    const [contractPreference,setContractPreference] = useState<'AUTO'|'DIGITEVEN'|'DIGITODD'>('AUTO');
    const [running,setRunning] = useState(false);
    const [status,setStatus] = useState('Connect to Deriv to load live market data.');
    const [analysis,setAnalysis] = useState<Analysis|null>(null);
    const [candles,setCandles] = useState<Candle[]>([]);
    const [tickCount,setTickCount] = useState(0);
    const [busy,setBusy] = useState(false);
    const reqId = useRef(7000);
    const digits = useRef<number[]>([]);
    const candlesRef = useRef<Candle[]>([]);
    const lastAnalyzedEpoch = useRef(0);
    const subscription = useRef<{unsubscribe?:()=>void}|null>(null);
    const requestIds = useRef<Set<number>>(new Set());
    const marketSubscriptions = useRef<Set<string>>(new Set());
    const active = useRef(false);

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
            const result = await response.json() as {ok?:boolean;analysis?:Analysis;error?:string};
            if(!response.ok || !result.ok || !result.analysis) throw new Error(result.error || 'Sarah AI analysis is unavailable.');
            if(active.current){setAnalysis(result.analysis);setStatus(result.analysis.should_trade?'Analysis complete. This is a signal assessment, not a promise of an edge.':'Sarah recommends waiting; no sufficiently supported entry was found.');}
        } catch(error) {
            if(active.current)setStatus(error instanceof Error?error.message:'Sarah AI could not complete the analysis.');
        } finally { setBusy(false); }
    },[symbol,granularity,contractPreference]);

    const stop = useCallback(() => {
        active.current=false;
        setRunning(false);
        try { if(subscription.current) subscription.current.unsubscribe?.(); } catch {}
        subscription.current=null;
        try { marketSubscriptions.current.forEach(id=>chart_api.api?.send({forget:id})); } catch {}
        marketSubscriptions.current.clear();
        requestIds.current.clear();
        setStatus('Sarah AI stopped. No new market analysis will be requested.');
    },[]);

    const start = useCallback(() => {
        const api=chart_api.api;
        if(!api){setStatus('Deriv market connection is not ready. Open the Deriv workspace and reconnect.');return;}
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
            if(data.error)return;
            if(data.msg_type==='candles' && Array.isArray(data.candles)){
                const parsed=data.candles.map((c:any)=>({epoch:Number(c.epoch),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)})).filter((c:Candle)=>Object.values(c).every(Number.isFinite));
                candlesRef.current=parsed;
                setCandles(parsed);
                setStatus('Live Deriv candle feed connected. Waiting for fresh candle updates and digit observations…');
            }
            if(data.msg_type==='ohlc' && data.ohlc){
                const c=data.ohlc;
                const next={epoch:Number(c.open_time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)};
                if(Object.values(next).every(Number.isFinite)){
                    const old=candlesRef.current;
                    const updated=old.length && old[old.length-1].epoch===next.epoch?[...old.slice(0,-1),next]:[...old,next].slice(-100);
                    candlesRef.current=updated;
                    setCandles(updated);
                    if(old.length && old[old.length-1].epoch!==next.epoch)void runAnalysis(old);
                }
            }
            if(data.msg_type==='tick' && data.tick){
                const price=Number(data.tick.quote);
                if(Number.isFinite(price)){
                    const decimals=Number(data.tick.pip_size ?? 2);
                    const digit=Number(price.toFixed(decimals).replace('.','').slice(-1));
                    if(Number.isInteger(digit)&&digit>=0&&digit<=9){digits.current=[...digits.current,digit].slice(-1000);setTickCount(digits.current.length);}
                }
            }
        });
        const candleRequestId=++reqId.current;
        const tickRequestId=++reqId.current;
        requestIds.current=new Set([candleRequestId,tickRequestId]);
        api.send({ticks_history:symbol,style:'candles',granularity,count:80,end:'latest',subscribe:1,req_id:candleRequestId});
        api.send({ticks:symbol,subscribe:1,req_id:tickRequestId});
    },[granularity,runAnalysis,stop,symbol]);

    useEffect(()=>()=>{active.current=false;try{subscription.current?.unsubscribe?.();}catch{};try{marketSubscriptions.current.forEach(id=>chart_api.api?.send({forget:id}));}catch{};marketSubscriptions.current.clear();},[]);

    const evenRate=analysis?.digit_even_rate;
    const oddRate=analysis?.digit_odd_rate;
    return <section className='sarah-terminal'>
        <div className='sarah-terminal__heading'><div><small>SEVEN 7 · LIVE DERIV TERMINAL</small><h2>Sarah AI Market Desk</h2><p>Official Deriv SmartCharts with live candle and tick analysis.</p></div><span className={running?'is-live':''}>{running?'LIVE ANALYSIS':'STOPPED'}</span></div>
        <div className='sarah-terminal__chart'><ChartWrapper show_digits_stats={false}/></div>
        <div className='sarah-terminal__controls'>
            <label>Market<select value={symbol} onChange={e=>setSymbol(e.target.value)} disabled={running}>{SYMBOLS.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
            <label>Candle interval<select value={granularity} onChange={e=>setGranularity(Number(e.target.value))} disabled={running}><option value={60}>1 minute</option><option value={300}>5 minutes</option><option value={900}>15 minutes</option><option value={3600}>1 hour</option></select></label>
            <label>contract_type<select value={contractPreference} onChange={e=>setContractPreference(e.target.value as any)} disabled={running}><option value='AUTO'>Sarah chooses Even / Odd</option><option value='DIGITEVEN'>DIGITEVEN</option><option value='DIGITODD'>DIGITODD</option></select></label>
            <div className='sarah-terminal__buttons'><button onClick={start} disabled={running||busy}>▶ START</button><button onClick={stop} disabled={!running}>■ STOP</button></div>
        </div>
        <div className='sarah-terminal__status'><i className={running?'is-live':''}/>{status}</div>
        <div className='sarah-terminal__insights'>
            <div><small>LIVE CANDLES</small><b>{candles.length}</b></div><div><small>LAST DIGITS COLLECTED</small><b>{tickCount}</b></div><div><small>MARKET DIRECTION</small><b>{analysis?.direction||'WAITING'}</b></div><div><small>AI contract_type</small><b>{analysis?.contract_type||'NO SIGNAL'}</b></div>
        </div>
        {analysis&&<div className='sarah-terminal__analysis'><div className='sarah-terminal__analysis-top'><b>Sarah AI assessment</b><strong>{analysis.should_trade?'SIGNAL CANDIDATE':'WAIT / NO TRADE'}</strong></div><p>{analysis.reason}</p><div className='sarah-terminal__rates'><span>Even last digits: {((evenRate||0)*100).toFixed(1)}%</span><span>Odd last digits: {((oddRate||0)*100).toFixed(1)}%</span><span>Confidence: {(analysis.confidence*100).toFixed(0)}%</span></div></div>}
        <p className='sarah-terminal__disclaimer'>This panel currently provides live charting and AI analysis only. Automated purchases are not enabled in this stage. Even/Odd outcomes depend on the final price digit, not candle colour; historical frequencies do not guarantee future outcomes. Test on demo before any real-money trading.</p>
    </section>;
};
export default SarahAITerminal;
