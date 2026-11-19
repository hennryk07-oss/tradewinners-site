import React, { useCallback, useEffect, useRef, useState } from 'react';
import { initiateLogin, getAuthInfo } from '@/external/deriv-core';
import { DerivWSAccountsService, type DerivAccount } from '@/services/derivws-accounts.service';
import './flash-bot.scss';
import { recognizeDigit, processSamples, analyzeMarketDirection, detectRepetition } from './engine';
import { VolatilityMarketScanner, type MarketSnapshot } from './intelligence/market-scanner';
import { isEligibleDigit, type DurationEvidence } from './intelligence/analytics';
import { analyzeParity, selectParityRecoveryQuote, type ParityContract, type ParityEvidence } from './intelligence/recovery-engine';
import { buildDerivBuyRequest, selectPositiveExpectedValueQuote, SingleTradeGate, CapitalEfficiencyGuardian } from './intelligence/execution-controller';
import { AdaptiveStrategyEvaluator } from './intelligence/strategy-evaluator';

const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const NAMES: Record<string,string> = {R_10:'Volatility 10',R_25:'Volatility 25',R_50:'Volatility 50',R_75:'Volatility 75',R_100:'Volatility 100','1HZ10V':'Volatility 10 (1s)','1HZ15V':'Volatility 15 (1s)','1HZ25V':'Volatility 25 (1s)','1HZ30V':'Volatility 30 (1s)','1HZ50V':'Volatility 50 (1s)','1HZ75V':'Volatility 75 (1s)','1HZ90V':'Volatility 90 (1s)','1HZ100V':'Volatility 100 (1s)'};
type Sample = {digit:number; epoch:number; quote?:number};
type Pending = {mode:'normal'|'recovery'; reqId:number; symbol:string; digit:number; stake:number; quoteReqIds:Record<number,number>; receivedQuoteReqIds:number[]; quotes:Record<number,any>; parityReqIds?:Record<ParityContract,number>; parityReceivedReqIds?:number[]; parityQuotes?:Partial<Record<ParityContract,any>>; parityEvidence?:ParityEvidence; contractType?:'DIGITOVER'|ParityContract; phase:'initial-quotes'|'recovery-quotes'|'buy'; signalKey:string; evidence:Record<1|2,DurationEvidence>};
type ContractMeta = {symbol:string; digit:number; signalKey:string; stake:number; accountType:'demo'|'real'; mode:'normal'|'recovery'; contractType:'DIGITOVER'|ParityContract};
type Contract = {contract_id?:number|string; is_sold?:boolean; status?:string; profit?:number};

export default function FlashBot() {
    const socket = useRef<WebSocket|null>(null);
    const winAudioRef = useRef<HTMLAudioElement|null>(null);
    const soundContextRef = useRef<AudioContext|null>(null);
    const active = useRef(false);
    const busy = useRef(false);
    const req = useRef(10);
    const pending = useRef<Pending|null>(null);
    const tickMap = useRef<Map<string,Sample[]>>(new Map());
    const lastTrade = useRef(0);
    const losses = useRef(0);
    const recoveryMode = useRef(false);
    const recoveryDeficit = useRef(0);
    const recoveryAttempts = useRef(0);
    const count = useRef(0);
    const total = useRef(0);
    const marketRef = useRef('');
    const realConfirmed = useRef(false);
    const activeContracts = useRef<Map<string,ContractMeta>>(new Map());
    const intelligence = useRef(new VolatilityMarketScanner());
    const signalGate = useRef(new SingleTradeGate());
    const riskGuardian = useRef(new CapitalEfficiencyGuardian());
    const strategyEvaluator = useRef(new AdaptiveStrategyEvaluator());
    const portfolioReady = useRef(false);
    const batchOpen = useRef(0);
    const batchSubmitting = useRef(false);
    const balanceRef = useRef(0);
    const currencyRef = useRef('USD');
    const takeProfitRef = useRef(1);
    const restoreInProgress = useRef(false);
    const checkSignalRef = useRef<(symbol:string,digit:number,rate:number,epoch:number)=>void>(()=>{});
    const checkRecoveryRef = useRef<(symbol:string,digit:number,rate:number,epoch:number)=>void>(()=>{});
    const settleRef = useRef<(contract:Contract)=>void>(()=>{});
    const logRef = useRef<(message:string)=>void>(()=>{});
    const haltRef = useRef<(message:string)=>void>(()=>{});
    const [status,setStatus] = useState('Offline');
    const [engine,setEngine] = useState('IDLE');
    const [connected,setConnected] = useState(false);
    const [balance,setBalance] = useState('--');
    const [currency,setCurrency] = useState('USD');
    const [accounts,setAccounts] = useState<DerivAccount[]>([]);
    const [accountType,setAccountType] = useState<'demo'|'real'>('demo');
    const [loginId,setLoginId] = useState('');
    const [stake,setStake] = useState('0.35');
    const [takeProfitTarget,setTakeProfitTarget] = useState('1.00');
    const [maxDailyLoss,setMaxDailyLoss] = useState('5.00');
    const [maxRuns,setMaxRuns] = useState('10');
    const [maxLoss,setMaxLoss] = useState('3');
    const [progress,setProgress] = useState(0);
    const [profit,setProfit] = useState(0);
    const [lastPL,setLastPL] = useState('---');
    const [market,setMarket] = useState('Waiting for signal');
    const [entryDigit,setEntryDigit] = useState('—');
    const [marketDirection,setMarketDirection] = useState('ANALYZING');
    const [outcome,setOutcome] = useState('Waiting...');
    const [analysis,setAnalysis] = useState(false);
    const [stopReason,setStopReason] = useState('');
    const [scores,setScores] = useState<Record<string,number>>({});
    const [marketRows,setMarketRows] = useState<MarketSnapshot[]>([]);
    const [quoteMetrics,setQuoteMetrics] = useState<{payout:number;netProfit:number;expectedNet:number}|null>(null);
    const [strategyStats,setStrategyStats] = useState<{observations:number;winRate:number;netPnl:number;netReturnPerStake:number;maxDrawdown:number;outOfSampleWinRate:number;validated:boolean;enabled:boolean}|null>(null);
    const [logs,setLogs] = useState<string[]>([]);
    const [history,setHistory] = useState<Array<{market:string;won:boolean;pnl:number;digit:number;accountType:'demo'|'real'}>>([]);
    const [tab,setTab] = useState<'bot'|'history'>('bot');
    const [connecting,setConnecting] = useState(false);
    const [welcomeVisible,setWelcomeVisible] = useState(false);
    const [connectionStage,setConnectionStage] = useState('');


    const log = useCallback((message:string) => setLogs(old => [new Date().toLocaleTimeString()+' · '+message,...old].slice(0,40)),[]);
    const send = useCallback((payload:Record<string,unknown>) => {
        if (!socket.current || socket.current.readyState !== WebSocket.OPEN) return false;
        socket.current.send(JSON.stringify(payload)); return true;
    },[]);
    const halt = useCallback((message:string) => {
        active.current=false; setAnalysis(false); setEngine('STOPPED'); setStopReason(message); log(message);
    },[log]);
    logRef.current=log;
    haltRef.current=halt;

    const unlockOutcomeSounds = useCallback(() => {
        const audio=winAudioRef.current;
        if(audio){audio.muted=true;const attempt=audio.play();if(attempt)attempt.then(()=>{audio.pause();audio.currentTime=0;audio.muted=false;}).catch(()=>{audio.muted=false;});}
        if(typeof window!=='undefined'&&window.AudioContext){const context=soundContextRef.current||new window.AudioContext();soundContextRef.current=context;if(context.state==='suspended')void context.resume();}
    },[]);

    const settle = useCallback((contract:Contract) => {
        const meta=activeContracts.current.get(String(contract.contract_id));
        const reportedPnl=Number(contract.profit||0), contractStatus=String(contract.status||'').toLowerCase();
        const pnl=contractStatus==='lost'&&reportedPnl>=0&&meta?-meta.stake:reportedPnl;
        const won=contractStatus==='won'||(contractStatus!=='lost'&&pnl>0);
        if(meta){
            riskGuardian.current.settled(pnl);signalGate.current.finish(meta.signalKey);
            strategyEvaluator.current.record({signalId:String(contract.contract_id),strategyId:meta.mode==='normal'?'over2-fixed-stake-3-9':'parity-recovery-even-odd',timestamp:Date.now(),stake:meta.stake,netPnl:pnl,won});
            setStrategyStats(strategyEvaluator.current.evaluate('over2-fixed-stake-3-9'));
            if(meta.mode==='normal'&&pnl<0){recoveryDeficit.current+=Math.abs(pnl);recoveryMode.current=true;recoveryAttempts.current=0;logRef.current('Loss recorded. Normal 3–9 entries paused; fixed-stake Even/Odd recovery analysis is now active.');}
            else if(meta.mode==='recovery'){
                recoveryAttempts.current+=1;
                if(pnl>0)recoveryDeficit.current=Math.max(0,recoveryDeficit.current-pnl);
                else recoveryDeficit.current+=Math.abs(pnl);
                if(recoveryDeficit.current<=0.000001){recoveryDeficit.current=0;recoveryMode.current=false;recoveryAttempts.current=0;logRef.current('Cumulative loss fully recovered by realized net profit. Normal 3–9 Over 2 entries are re-enabled.');}
                else logRef.current('Recovery settlement processed. Remaining unrecovered loss: '+recoveryDeficit.current.toFixed(2)+' '+currencyRef.current+'.');
            }
            try {
                const accountKey=loginId||localStorage.getItem('active_loginid')||'';
                if(accountKey)localStorage.setItem('seven7-recovery:'+accountKey,JSON.stringify({deficit:recoveryDeficit.current,attempts:recoveryAttempts.current,updatedAt:Date.now()}));
            } catch { logRef.current('Could not persist the recovery checkpoint in this browser session.'); }
        }
        const tradeDigit=meta?.digit ?? 2;
        const tradeMarket=meta?.symbol ?? marketRef.current;
        activeContracts.current.delete(String(contract.contract_id));
        batchOpen.current=Math.max(0,batchOpen.current-1);
        if(activeContracts.current.size===0&&!pending.current){portfolioReady.current=false;send({portfolio:1,req_id:++req.current});}
        if(won){
            const playFallbackWinTone=()=>{
                const context=soundContextRef.current;
                if(!context)return;
                if(context.state==='suspended')void context.resume();
                const now=context.currentTime;
                [660,880,1046].forEach((frequency,index)=>{
                    const oscillator=context.createOscillator(),gain=context.createGain(),start=now+index*0.13;
                    oscillator.type='sine';oscillator.frequency.setValueAtTime(frequency,start);
                    gain.gain.setValueAtTime(0.0001,start);gain.gain.exponentialRampToValueAtTime(0.13,start+0.025);gain.gain.exponentialRampToValueAtTime(0.0001,start+0.24);
                    oscillator.connect(gain);gain.connect(context.destination);oscillator.start(start);oscillator.stop(start+0.25);
                });
            };
            const audio=winAudioRef.current;
            if(audio){
                audio.volume=1;audio.muted=false;audio.currentTime=0;
                void audio.play().catch(()=>{logRef.current('WIN audio file could not play; using the built-in win chime instead.');playFallbackWinTone();});
            }else playFallbackWinTone();
        }
        else {const context=soundContextRef.current;if(context){if(context.state==='suspended')void context.resume();const now=context.currentTime;const oscillator=context.createOscillator();const gain=context.createGain();oscillator.type='triangle';oscillator.frequency.setValueAtTime(480,now);oscillator.frequency.exponentialRampToValueAtTime(175,now+0.42);gain.gain.setValueAtTime(0.0001,now);gain.gain.exponentialRampToValueAtTime(0.16,now+0.025);gain.gain.exponentialRampToValueAtTime(0.0001,now+0.48);oscillator.connect(gain);gain.connect(context.destination);oscillator.start(now);oscillator.stop(now+0.5);}}
        total.current+=pnl; count.current+=1; losses.current=won?0:losses.current+1;
        setProfit(total.current); setProgress(count.current); setLastPL((pnl>=0?'+':'')+pnl.toFixed(2)+' '+currency);
        setOutcome(won?'WIN 🏆':'LOSS');
        setHistory(old=>[{market:NAMES[tradeMarket]||tradeMarket,won,pnl,digit:tradeDigit,accountType:meta?.accountType||accountType},...old].slice(0,100));
        log((won?'WIN ':'LOSS ')+(pnl>=0?'+':'')+pnl.toFixed(2)+' '+currency);
        if(losses.current>=Math.min(3,Math.max(1,Number(maxLoss)||3))) { pending.current=null; batchSubmitting.current=false; halt('Capital Protection: consecutive-loss limit reached. Trading stopped.'); }
        else if(recoveryMode.current&&recoveryAttempts.current>=Math.min(3,Math.max(1,Number(maxLoss)||3))&&recoveryDeficit.current>0.000001) { pending.current=null; batchSubmitting.current=false; halt('Recovery attempt limit reached with an outstanding loss. Bot stopped; no further recovery risk will be taken.'); }
        else if(takeProfitRef.current>0&&total.current>=takeProfitRef.current) { pending.current=null; batchSubmitting.current=false; halt('Take-profit target reached. No new purchases will be opened; any open contract will settle.'); }
        else if(count.current>=Math.max(1,Number(maxRuns)||1)) { pending.current=null; batchSubmitting.current=false; halt('Trade limit reached. Bot stopped.'); }
        else if(batchOpen.current===0&&!batchSubmitting.current) {
            busy.current=false;
            if(active.current){setEngine(recoveryMode.current?'RECOVERY WAIT':'SCANNING');setAnalysis(true);log(recoveryMode.current?'Recovery remains active. Normal 3–9 entries stay locked until the cumulative loss is recovered.':'Win settled. Continuing the normal 3–9 Over 2 scan.');}
        }
    },[currency,halt,log,loginId,maxLoss,maxRuns,send]);
    settleRef.current=settle;

    const connectSocket = useCallback((url:string,account:DerivAccount) => {
        socket.current?.close();
        const ws=new WebSocket(url); socket.current=ws;
        try {
            const saved=JSON.parse(localStorage.getItem('seven7-recovery:'+account.account_id)||'null');
            recoveryDeficit.current=Math.max(0,Number(saved?.deficit)||0);
            recoveryAttempts.current=Math.max(0,Math.floor(Number(saved?.attempts)||0));
            recoveryMode.current=recoveryDeficit.current>0.000001;
        } catch { recoveryDeficit.current=0;recoveryAttempts.current=0;recoveryMode.current=false; }
        setAccountType(account.account_type); setLoginId(account.account_id);
        const initialBalance=Number(account.balance);
        if(Number.isFinite(initialBalance)){balanceRef.current=initialBalance;setBalance(initialBalance.toFixed(2));}else{balanceRef.current=0;setBalance('--');}
        currencyRef.current=account.currency||'USD';setCurrency(currencyRef.current);
        ws.onopen=()=>{if(socket.current!==ws)return;portfolioReady.current=false;setConnected(true);setConnecting(false);setStatus('Connected · '+account.account_type.toUpperCase());setConnectionStage('Synchronizing account balance and open positions');setWelcomeVisible(true);logRef.current('Secure Deriv '+account.account_type+' session connected. Checking balance and reconciling outstanding contracts before enabling trading.');ws.send(JSON.stringify({balance:1,subscribe:1,req_id:1}));ws.send(JSON.stringify({portfolio:1,req_id:2}));};
        ws.onmessage=event=>{
            if(socket.current!==ws)return;
            let data:any;try{data=JSON.parse(event.data);}catch{return;}
            const scanUpdate=intelligence.current.handleMessage(data,payload=>{if(ws.readyState!==WebSocket.OPEN)return false;ws.send(JSON.stringify(payload));return true;});
            if(scanUpdate){setMarketRows(scanUpdate.markets);const selected=scanUpdate.markets.find(item=>item.selected);setMarket(selected?(NAMES[selected.symbol]||selected.label):active.current?'ANALYZING…':'Waiting for signal');if(!selected&&active.current){setMarketDirection('ANALYZING');setOutcome('ANALYZING…');}if(scanUpdate.opportunity&&active.current&&!recoveryMode.current)checkSignalRef.current(scanUpdate.opportunity.symbol,scanUpdate.opportunity.digit,scanUpdate.opportunity.quote,scanUpdate.opportunity.epoch);if(active.current&&recoveryMode.current&&data.msg_type==='tick'){const tickSymbol=String(data.tick?.symbol||'');const recoveryMarket=scanUpdate.markets.find(item=>item.symbol===tickSymbol&&item.connection==='SUBSCRIBED'&&item.lastDigit!==null&&item.latestQuote!==null);if(recoveryMarket)checkRecoveryRef.current(recoveryMarket.symbol,Number(recoveryMarket.lastDigit),Number(recoveryMarket.latestQuote),recoveryMarket.latestEpoch);}}
            if(data.error){
                logRef.current(data.error.message||'Deriv API error');setStatus(data.error.message||'API error');
                const signal=pending.current;
                if(signal?.mode==='recovery'&&signal.phase==='recovery-quotes'&&Object.values(signal.parityReqIds||{}).includes(Number(data.req_id))){
                    if(!signal.parityReceivedReqIds?.includes(Number(data.req_id)))signal.parityReceivedReqIds?.push(Number(data.req_id));
                    logRef.current('Deriv did not return one parity recovery proposal: '+(data.error.message||'unavailable')+'.');
                    if(signal.parityReceivedReqIds?.length===2){signalGate.current.finish(signal.signalKey);pending.current=null;busy.current=false;setEngine('RECOVERY WAIT');setAnalysis(true);}
                    return;
                }
                if(signal&&signal.phase==='initial-quotes'&&Object.values(signal.quoteReqIds).includes(Number(data.req_id))){
                    if(!signal.receivedQuoteReqIds.includes(Number(data.req_id)))signal.receivedQuoteReqIds.push(Number(data.req_id));
                    logRef.current('One validated duration quote was rejected by Deriv; checking the remaining validated quote.');
                    if(Object.values(signal.quoteReqIds).every(id=>signal.receivedQuoteReqIds.includes(id))){
                        signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;busy.current=batchOpen.current>0;
                        if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                    }
                }else if(signal&&(data.req_id===signal.reqId||Object.values(signal.quoteReqIds).includes(Number(data.req_id)))){
                    signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;busy.current=batchOpen.current>0;
                    if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                    setEngine(active.current?'SCANNING':'STOPPED');setAnalysis(active.current&&batchOpen.current===0);
                }
                return;
            }
            if(data.msg_type==='portfolio'){
                const openContracts=data.portfolio?.contracts;
                if(!Array.isArray(openContracts)){
                    portfolioReady.current=false;
                    logRef.current('Portfolio response was incomplete. Trading remains blocked until the open-contract check succeeds.');
                }else if(openContracts.length===0){
                    portfolioReady.current=true;activeContracts.current.clear();pending.current=null;batchOpen.current=0;busy.current=false;batchSubmitting.current=false;
                    logRef.current('Portfolio reconciled: no outstanding contracts. The account is clear for a new session.');
                }else{
                    portfolioReady.current=false;
                    logRef.current('Portfolio reconciliation found '+openContracts.length+' outstanding contract(s). New automated entries are blocked until they settle; press Start again to refresh the check.');
                }
            }
            if(data.msg_type==='balance'){
                const balancePayload=data.balance;
                const liveBalance=Number(balancePayload?.balance ?? balancePayload?.amount);
                const liveCurrency=balancePayload?.currency;
                if(Number.isFinite(liveBalance)&&balancePayload!==undefined){
                    balanceRef.current=liveBalance;
                    if(typeof liveCurrency==='string'&&liveCurrency)currencyRef.current=liveCurrency;
                    setBalance(liveBalance.toFixed(2));setCurrency(currencyRef.current);
                    setStatus('Connected · '+account.account_type.toUpperCase()+' · balance synced');
                    setConnectionStage('Account balance synchronized');
                    logRef.current('Live Deriv balance synchronized: '+liveBalance.toFixed(2)+' '+currencyRef.current+'.');
                }else{logRef.current('Deriv returned a balance message without a readable amount.');}
            }
            if(data.msg_type==='tick'&&data.tick){
                const symbol=data.tick.symbol, decimals=Number(data.tick.pip_size||2);
                const digit=recognizeDigit(Number(data.tick.quote),decimals);
                const samples=processSamples([...(tickMap.current.get(symbol)||[]),{digit,epoch:Number(data.tick.epoch),quote:Number(data.tick.quote)}]);tickMap.current.set(symbol,samples);
                // Show stream readiness as soon as a tick arrives. Do not wait for
                // a historical sample window or frequency score before checking
                // the requested 3–8 entry trigger.
                setScores(old=>old[symbol]===undefined?({...old,[symbol]:0}):old);
                setMarketDirection(analyzeMarketDirection(samples));
            }
            if(data.msg_type==='proposal'&&pending.current){
                const signal=pending.current;
                if(signal.mode==='recovery'&&signal.phase==='recovery-quotes'&&signal.parityReqIds&&Object.values(signal.parityReqIds).includes(Number(data.req_id))){
                    if(!active.current){signalGate.current.finish(signal.signalKey);pending.current=null;busy.current=false;logRef.current('Stop received before recovery quotes returned; no purchase submitted.');return;}
                    const contractType=Object.keys(signal.parityReqIds).find(key=>signal.parityReqIds?.[key as ParityContract]===Number(data.req_id)) as ParityContract|undefined;
                    if(contractType&&!signal.parityReceivedReqIds?.includes(Number(data.req_id)))signal.parityReceivedReqIds?.push(Number(data.req_id));
                    if(contractType&&data.proposal?.id)signal.parityQuotes![contractType]={...data.proposal,streamed:Boolean(data.subscription?.id),contract_type:data.echo_req?.contract_type,underlying_symbol:data.echo_req?.underlying_symbol};
                    if(signal.parityReceivedReqIds?.length===2){
                        const selected=selectParityRecoveryQuote(signal.parityQuotes||{},signal.parityEvidence!,{symbol:signal.symbol,stake:signal.stake,balance:balanceRef.current});
                        if(!selected){signalGate.current.finish(signal.signalKey);pending.current=null;busy.current=false;batchSubmitting.current=false;setEngine('RECOVERY WAIT');setAnalysis(true);logRef.current('Neither Even nor Odd passed the fresh quote, fixed-stake, expiry and conservative parity checks. Waiting; no purchase made.');return;}
                        signal.phase='buy';signal.reqId=++req.current;signal.contractType=selected.contractType;
                        setEngine('RECOVERY EXECUTING');setOutcome('Recovery '+selected.contractType+' selected');
                        setQuoteMetrics({payout:selected.payout,netProfit:selected.payout-selected.cost,expectedNet:selected.conservativeExpectedNet});
                        logRef.current('Recovery selected '+selected.contractType+' at the unchanged stake. Conservative expected net: '+selected.conservativeExpectedNet.toFixed(4)+' '+currencyRef.current+'.');
                        const payload=buildDerivBuyRequest({proposal:selected.proposal,cost:selected.cost,reqId:signal.reqId,stake:signal.stake,symbol:signal.symbol,currency:currencyRef.current,duration:1,contractType:selected.contractType});
                        if(!send(payload)){signalGate.current.finish(signal.signalKey);pending.current=null;busy.current=false;haltRef.current('Recovery purchase could not be sent. No retry submitted.');}
                    }
                }else if(signal.mode==='normal'&&signal.phase==='initial-quotes'&&Object.values(signal.quoteReqIds).includes(Number(data.req_id))){
                    if(!active.current){
                        signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;
                        busy.current=batchOpen.current>0;
                        logRef.current('Stop received before quotes returned; no purchase submitted.');
                        return;
                    }
                    const duration=Number(Object.keys(signal.quoteReqIds).find(k=>signal.quoteReqIds[Number(k)]===Number(data.req_id)));
                    if(!signal.receivedQuoteReqIds.includes(Number(data.req_id)))signal.receivedQuoteReqIds.push(Number(data.req_id));
                    if(data.proposal?.id){
                        signal.quotes[duration]={...data.proposal,streamed:Boolean(data.subscription?.id),contract_type:data.echo_req?.contract_type,barrier:data.echo_req?.barrier,underlying_symbol:data.echo_req?.underlying_symbol};
                    }else{
                        logRef.current('A validated duration quote was unavailable; checking the other validated duration if present.');
                    }
                    if(Object.values(signal.quoteReqIds).every(id=>signal.receivedQuoteReqIds.includes(id))){
                        if(!isEligibleDigit(signal.digit)){
                            signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;
                            busy.current=batchOpen.current>0;
                            if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                            logRef.current('Entry rejected: only digits 3–9 are eligible.');
                            return;
                        }
                        const quoteSelection=selectPositiveExpectedValueQuote(signal.quotes as Record<1|2,any>,signal.evidence,{symbol:signal.symbol,stake:signal.stake,balance:balanceRef.current});
                        if(!quoteSelection){
                            signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;
                            busy.current=batchOpen.current>0;
                            if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                            logRef.current('No fresh proposal passed fixed-stake, expiry, payout and conservative out-of-sample EV checks. No purchase made.');
                            return;
                        }
                        const quote=quoteSelection.proposal;
                        setQuoteMetrics({payout:quoteSelection.grossPayout,netProfit:quoteSelection.netProfitIfWon,expectedNet:quoteSelection.conservativeExpectedNet});
                        if(!Number.isFinite(quoteSelection.cost)||quoteSelection.cost>balanceRef.current){
                            signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;
                            busy.current=batchOpen.current>0;
                            if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                            logRef.current('Entry skipped: the single fixed-stake proposal exceeds available balance.');
                            return;
                        }
                        signal.phase='buy';
                        const buyId=++req.current;signal.reqId=buyId;
                        setEngine('EXECUTING');setAnalysis(false);
                        logRef.current('Validated signal. One fixed-stake purchase only. Conservative out-of-sample expected net: '+quoteSelection.conservativeExpectedNet.toFixed(4)+' '+currencyRef.current+'.');
                        const buyPayload=buildDerivBuyRequest({proposal:quote,cost:quoteSelection.cost,reqId:buyId,stake:signal.stake,symbol:signal.symbol,currency:currencyRef.current,duration:quoteSelection.duration,contractType:'DIGITOVER'});
                        if(!send(buyPayload)){
                            signalGate.current.finish(signal.signalKey);pending.current=null;batchSubmitting.current=false;
                            busy.current=batchOpen.current>0;
                            if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                            logRef.current('Purchase request could not be sent. No retry will be attempted for this signal.');
                        }
                    }
                }
            }
            if(data.msg_type==='buy'&&pending.current&&data.req_id===pending.current.reqId){
                const signal=pending.current;
                if(!data.buy?.contract_id){
                    logRef.current('Buy response did not include a contract ID; reconcile the Deriv portfolio before restarting.');
                    signalGate.current.finish(signal.signalKey);
                    pending.current=null;batchSubmitting.current=false;busy.current=batchOpen.current>0;
                    if(!busy.current&&active.current){setEngine('SCANNING');setAnalysis(true);}
                    return;
                }
                const contractId=String(data.buy.contract_id);
                activeContracts.current.set(contractId,{symbol:signal.symbol,digit:signal.digit,signalKey:signal.signalKey,stake:signal.stake,accountType,mode:signal.mode,contractType:signal.contractType||'DIGITOVER'});
                portfolioReady.current=false;
                riskGuardian.current.opened();signalGate.current.finish(signal.signalKey);
                batchOpen.current+=1;
                logRef.current('Single purchase opened on '+(NAMES[signal.symbol]||signal.symbol)+'; contract '+contractId+'.');
                send({proposal_open_contract:1,contract_id:data.buy.contract_id,subscribe:1});
                pending.current=null;batchSubmitting.current=false;
            }
            if(data.msg_type==='proposal_open_contract'&&data.proposal_open_contract?.is_sold&&activeContracts.current.has(String(data.proposal_open_contract.contract_id))){
                settleRef.current(data.proposal_open_contract);
            }
        };
        ws.onerror=()=>{if(socket.current!==ws)return;portfolioReady.current=false;intelligence.current.stop();setMarketRows(intelligence.current.snapshot());setConnected(false);setStatus('Connection error');logRef.current('Deriv WebSocket encountered a connection error while synchronizing account data.');haltRef.current('WebSocket error. Bot stopped.');};
        ws.onclose=()=>{if(socket.current!==ws)return;portfolioReady.current=false;intelligence.current.stop();setMarketRows(intelligence.current.snapshot());setConnected(false);setStatus('Disconnected');haltRef.current('Deriv disconnected. Bot stopped.');};
    },[send]);

    const checkRecovery = useCallback((symbol:string,digit:number,_rate:number,epoch:number)=>{
        if(!active.current||!recoveryMode.current||recoveryDeficit.current<=0||!portfolioReady.current||busy.current||Date.now()-lastTrade.current<12000)return;
        const attemptLimit=Math.min(3,Math.max(1,Number(maxLoss)||3));
        const dailyLossLimit=Math.max(0.35,Number(maxDailyLoss)||5);
        if(recoveryDeficit.current>=dailyLossLimit){halt('Outstanding recovery loss has reached the configured daily loss limit. Trading stopped.');return;}
        if(recoveryAttempts.current>=attemptLimit){halt('Recovery attempt limit reached. Outstanding loss remains; trading stopped.');return;}
        const samples=intelligence.current.getSamples(symbol);
        const marketState=intelligence.current.snapshot().find(item=>item.symbol===symbol);
        if(!marketState||marketState.connection!=='SUBSCRIBED'||marketState.regime!=='FAVOURABLE'||marketState.score<55||!marketState.contractSupported||detectRepetition(samples))return;
        const parityEvidence=analyzeParity(samples);
        if(parityEvidence.observations<200)return;
        const amount=Number(stake);
        if(!Number.isFinite(amount)||amount<0.35||amount>balanceRef.current)return;
        const risk=riskGuardian.current.canOpen(amount,balanceRef.current);
        if(!risk.allowed){log('Recovery blocked by capital protection: '+risk.reason);return;}
        if(accountType==='real'&&!realConfirmed.current)return;
        const signalKey='recovery:'+symbol+':'+String(epoch);
        if(!signalGate.current.begin(signalKey))return;
        busy.current=true;lastTrade.current=Date.now();setAnalysis(false);setEngine('RECOVERY ANALYSIS');
        setMarket(NAMES[symbol]||symbol);setEntryDigit(digit%2===0?'EVEN':'ODD');setMarketDirection('EVEN/ODD EVIDENCE CHECK');
        setOutcome('Checking fresh Even/Odd recovery quotes…');
        const parityReqIds:Record<ParityContract,number>={DIGITEVEN:++req.current,DIGITODD:++req.current};
        const emptyEvidence:DurationEvidence={duration:1,trainObservations:0,validationObservations:0,testObservations:0,testWins:0,trainWinRate:0,validationWinRate:0,testWinRate:0,lowerBound:0,validated:false};
        pending.current={mode:'recovery',reqId:parityReqIds.DIGITEVEN,symbol,digit,stake:amount,quoteReqIds:{},receivedQuoteReqIds:[],quotes:{},parityReqIds,parityReceivedReqIds:[],parityQuotes:{},parityEvidence,phase:'recovery-quotes',signalKey,evidence:{1:emptyEvidence,2:{...emptyEvidence,duration:2}}};
        log('Recovery analysis: '+parityEvidence.observations+' recent ticks; even '+(parityEvidence.evenProbability*100).toFixed(1)+'% / odd '+(parityEvidence.oddProbability*100).toFixed(1)+'%. Comparing fresh same-stake proposals. Past parity is descriptive, not a prediction.');
        const common={amount,basis:'stake',currency,duration:1,duration_unit:'t',underlying_symbol:symbol,subscribe:1};
        const sentEven=send({proposal:1,...common,contract_type:'DIGITEVEN',req_id:parityReqIds.DIGITEVEN});
        const sentOdd=send({proposal:1,...common,contract_type:'DIGITODD',req_id:parityReqIds.DIGITODD});
        if(!sentEven||!sentOdd){signalGate.current.finish(signalKey);pending.current=null;busy.current=false;halt('Recovery quote request could not be sent. No recovery purchase submitted.');}
    },[accountType,currency,halt,log,maxDailyLoss,maxLoss,send,stake]);
    checkRecoveryRef.current=checkRecovery;

    const checkSignal = useCallback((symbol:string,digit:number,_rate:number,epoch:number)=>{
        if(!active.current||recoveryMode.current||!portfolioReady.current||busy.current||Date.now()-lastTrade.current<12000)return;
        if(!isEligibleDigit(digit))return;
        const evidence=intelligence.current.getEvidence(symbol);
        if(!evidence||(!evidence[1].validated&&!evidence[2].validated))return;
        const signalKey=symbol+':'+String(epoch), amount=Number(stake);
        if(!Number.isFinite(amount)||amount<0.35){log('Stake must be at least 0.35 '+currency+'.');return;}
        if(count.current>=Math.max(1,Number(maxRuns)||1)){halt('Maximum completed-contract limit reached.');return;}
        const risk=riskGuardian.current.canOpen(amount,balanceRef.current);
        if(!risk.allowed){log('Capital guardian blocked entry: '+risk.reason);return;}
        if(accountType==='real'&&!realConfirmed.current){halt('Real account confirmation is required.');return;}
        if(!signalGate.current.begin(signalKey))return;
        busy.current=true;lastTrade.current=Date.now();setAnalysis(false);setEngine('SIGNAL');setEntryDigit(String(digit));setMarket(NAMES[symbol]||symbol);setMarketDirection('FAVOURABLE · OOS VALIDATED');setOutcome('Checking live proposal…');
        const validatedDurations=([1,2] as const).filter(duration=>evidence[duration].validated);
        const quoteReqIds:Record<number,number>={};
        validatedDurations.forEach(duration=>{quoteReqIds[duration]=++req.current;});
        const firstReqId=quoteReqIds[validatedDurations[0]];
        batchSubmitting.current=true;
        pending.current={mode:'normal',reqId:firstReqId,symbol,digit,stake:amount,quoteReqIds,receivedQuoteReqIds:[],quotes:{},phase:'initial-quotes',signalKey,evidence,contractType:'DIGITOVER'};
        log('Verified market selected: '+(NAMES[symbol]||symbol)+'. Eligible entry digit '+digit+'. Requesting fresh DIGITOVER barrier 2 quotes for validated durations.');
        const common={amount,basis:'stake',contract_type:'DIGITOVER',currency,duration_unit:'t',underlying_symbol:symbol,barrier:'2',subscribe:1};
        const sentAll=validatedDurations.every(duration=>send({proposal:1,...common,duration,req_id:quoteReqIds[duration]}));
        if(!sentAll){
            signalGate.current.finish(signalKey);pending.current=null;busy.current=false;batchSubmitting.current=false;halt('Socket unavailable while requesting the validated duration proposal. No purchase submitted.');
        }
    },[accountType,currency,halt,log,maxRuns,send,stake]);

    checkSignalRef.current=checkSignal;

    const start=useCallback(()=>{
        if(!connected||!socket.current||socket.current.readyState!==WebSocket.OPEN){setStatus('Connect Deriv first');log('Start blocked: connect a Deriv account first.');return;}
        if(!portfolioReady.current){send({portfolio:1,req_id:++req.current});log('Trading remains blocked while Deriv outstanding contracts are reconciled. A fresh portfolio check has been requested; press Start again after it confirms zero open contracts.');return;}
        const amount=Number(stake);
        const takeProfit=Number(takeProfitTarget);
        if(!Number.isFinite(amount)||amount<0.35){log('Enter a valid stake of at least 0.35 '+currency+'.');return;}
        if(!Number.isFinite(takeProfit)||takeProfit<0){log('Take-profit must be zero (disabled) or a positive amount.');return;}
        if(amount>balanceRef.current){log('Insufficient available balance for the configured fixed stake.');return;}
        if(accountType==='real'&&!window.confirm('REAL ACCOUNT WARNING: trades use deposited money and can lose money. Start automated Over 2 trading?'))return;
        unlockOutcomeSounds();
        realConfirmed.current=true;tickMap.current.clear();
        losses.current=0;count.current=0;total.current=0;busy.current=false;pending.current=null;activeContracts.current.clear();batchOpen.current=0;batchSubmitting.current=false;marketRef.current='';lastTrade.current=0;
        signalGate.current=new SingleTradeGate();riskGuardian.current=new CapitalEfficiencyGuardian({maxDailyLoss:Math.max(0.35,Number(maxDailyLoss)||5),maxConsecutiveLosses:Math.max(1,Math.min(3,Number(maxLoss)||3)),maxSimultaneousExposure:1,minimumBalance:0.35});
        takeProfitRef.current=takeProfit;
        setStopReason('');setScores({});setMarketRows([]);setQuoteMetrics(null);setStrategyStats(null);setProgress(0);setProfit(0);setLastPL('---');setMarketDirection('ANALYZING');setOutcome(recoveryMode.current?'RECOVERY PENDING':'ANALYZING…');setAnalysis(true);active.current=true;setEngine(recoveryMode.current?'RECOVERY WAIT':'SCANNING');
        intelligence.current.start(send);setMarketRows(intelligence.current.snapshot());
        log(recoveryMode.current?'SEVEN 7 resumed with an outstanding recovery deficit of '+recoveryDeficit.current.toFixed(2)+' '+currency+'. Normal 3–9 entries remain locked until recovered.':'SEVEN 7 background intelligence started in '+accountType.toUpperCase()+'. Normal entries are DIGITOVER barrier 2 on last digits 3–9 only. After a loss, normal entries pause and the bot evaluates fresh DIGITEVEN/DIGITODD recovery proposals at the same stake; it waits when evidence, quote or risk checks fail.');
    },[accountType,connected,currency,log,maxDailyLoss,maxLoss,send,stake,takeProfitTarget,unlockOutcomeSounds]);

    const stop=useCallback(()=>{realConfirmed.current=false;intelligence.current.stop(send);setMarketRows(intelligence.current.snapshot());halt('Emergency STOP pressed. New trades are blocked; any open contract settles normally.');},[halt,send]);

    useEffect(()=>{if(!welcomeVisible)return;const timer=window.setTimeout(()=>setWelcomeVisible(false),7000);return()=>window.clearTimeout(timer);},[welcomeVisible]);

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
        let cancelled=false;
        const restoreSession=async()=>{
            if(restoreInProgress.current)return;
            restoreInProgress.current=true;
            const auth=getAuthInfo();
            try{
                let saved=DerivWSAccountsService.getStoredAccounts()||[];
                if(auth?.access_token){
                    try{saved=await DerivWSAccountsService.fetchAccountsList(auth.access_token);}
                    catch(error){logRef.current('Could not refresh Deriv account details; trying the last saved account list.');}
                    saved=saved.length?saved:(DerivWSAccountsService.getStoredAccounts()||[]);
                }
                if(cancelled)return;
                setAccounts(saved);
                const activeId=localStorage.getItem('active_loginid');
                const selected=saved.find(a=>a.account_id===activeId)||saved.find(a=>a.account_type==='demo')||saved[0];
                if(!selected)return;
                setAccountType(selected.account_type);setLoginId(selected.account_id);
                if(!auth?.access_token)return;
                setConnecting(true);setConnectionStage('Restoring secure Deriv session');
                const url=await DerivWSAccountsService.fetchOTPWebSocketURL(auth.access_token,selected.account_id);
                if(!cancelled)connectSocket(url,selected);
            }catch(e){
                if(!cancelled){setStatus(e instanceof Error?e.message:'Unable to restore Deriv session');log(e instanceof Error?e.message:'Unable to restore Deriv session');}
            }finally{
                restoreInProgress.current=false;
                if(!cancelled)setConnecting(false);
            }
        };
        void restoreSession();
        window.addEventListener('seven7-deriv-authorized',restoreSession);
        return()=>{cancelled=true;window.removeEventListener('seven7-deriv-authorized',restoreSession);active.current=false;socket.current?.close();};
    },[connectSocket]);

    const connectAccount=async()=>{setConnecting(true);setConnectionStage('Securely connecting to Deriv');try{await initiateLogin({clientId:APP_ID,redirectUri:window.location.origin,scopes:'trade'});}catch(e){setConnecting(false);log(e instanceof Error?e.message:'Unable to connect Deriv');}};
    return <main className="flash-app seven-app">
        <audio ref={winAudioRef} src="/sounds/win.mp3" preload="auto" />
        {(connecting||welcomeVisible)&&<div className="seven-welcome"><div className="seven-welcome-card"><div className="seven-logo large"><span>7</span><i>✦</i></div>{connecting?<><div className="seven-satellite">SECURE DATA LINK <span className="seven-data-line">················</span></div><h2>GENERATING SECURE DATA</h2><p>{connectionStage||'Connecting to Deriv trading network'}</p><div className="seven-loader"><i/></div></>:<><h1>WELCOME TO SEVEN 7 BOT</h1><p>Intelligent market scanning · Precision execution</p><div className="seven-loader"><i/></div></>}</div></div>}
        <header className="seven-topbar"><div className="seven-brand"><div className="seven-logo"><span>7</span><i>✦</i></div><div><h1>SEVEN 7 BOT</h1><p>SEVEN 7 PLATFORM WORKSPACE</p></div></div><nav className="seven-topbar-links" aria-label="Platform navigation"><a href="/">Platform Home</a><a href="/funds">Account &amp; Funds</a></nav><div className="seven-status"><i className={connected?'online':''}/>{connected?'CONNECTED':'OFFLINE'}</div></header>
        <main className="seven-dashboard">
            <section className="seven-overview">
                <div className="seven-overview-heading"><div><small>TRADING TERMINAL</small><h2>Over 2 Strategy</h2><p>Entry trigger · Last digit 3–9 · Barrier Over 2</p></div><div className="seven-mode">{accountType.toUpperCase()}</div></div>
                <div className="seven-balance"><small>{accountType.toUpperCase()} ACCOUNT BALANCE</small><div><strong>{balance}</strong><b>{currency}</b></div><span>◈</span></div>
                <div className="seven-account">
                    <div className="seven-account-switch"><button className={accountType==='demo'?'selected':''} onClick={()=>switchAccount('demo')}>DEMO ACCOUNT</button><button className={accountType==='real'?'selected real':''} onClick={()=>switchAccount('real')}>REAL ACCOUNT</button></div>
                    <div className="seven-account-bottom"><div><small>ACTIVE LOGIN</small><b>{loginId||'Not connected'}</b></div><button onClick={connectAccount}>{connected?'RECONNECT':'CONNECT TO DERIV'}</button></div>
                </div>
            </section>
            <section className="seven-controls">
                <div className="seven-section-heading"><div><small>CONFIGURATION</small><h3>Trading parameters</h3></div><span>LIVE SESSION</span></div>
                <div className="seven-fields">
                    <label>STAKE PER PURCHASE ({currency})<input type="number" min="0.35" step="0.01" value={stake} onChange={e=>setStake(e.target.value)}/></label>
                    <label>TAKE-PROFIT TARGET ({currency})<input type="number" min="0" step="0.01" value={takeProfitTarget} onChange={e=>{setTakeProfitTarget(e.target.value);takeProfitRef.current=Number(e.target.value);}}/></label>
                    <label>MAXIMUM CONTRACTS<input type="number" min="1" max="100" value={maxRuns} onChange={e=>setMaxRuns(e.target.value)}/></label>
                    <label>MAX CONSECUTIVE LOSSES<input type="number" min="1" max="3" value={maxLoss} onChange={e=>setMaxLoss(e.target.value)}/></label>
                    <label>MAX DAILY LOSS ({currency})<input type="number" min="0.35" step="0.01" value={maxDailyLoss} onChange={e=>setMaxDailyLoss(e.target.value)}/></label>
                </div>
                <p className="seven-safety">Fixed stake only · one contract at a time · 3–9 Over 2 entries; guarded Even/Odd recovery after losses · daily and consecutive-loss limits apply · take-profit stops new entries (0 disables it)</p>
                <div className="seven-actions"><button className="seven-start" onClick={start} disabled={['SCANNING','SIGNAL','EXECUTING','RECOVERY WAIT','RECOVERY ANALYSIS','RECOVERY EXECUTING'].includes(engine)}>▶ START BOT</button><button className="seven-stop" onClick={stop} disabled={engine==='IDLE'||engine==='STOPPED'}>■ STOP BOT</button></div>
            </section>
            <section className="seven-live">
                <div className="seven-section-heading"><div><small>EXECUTION MONITOR</small><h3>Live trade status</h3></div><span className={engine==='SCANNING'?'scanning':''}>{engine}</span></div>
                {analysis&&<div className="seven-ai-scan"><div className="seven-radar"><i>✦</i></div><div><b>AI MARKET SCAN IN PROGRESS</b><p>Scanning candidate markets in the background. Weak, stale or unvalidated conditions are skipped automatically. No signal means no trade.</p></div></div>}
                {analysis&&<div className="seven-scan-diagnostics"><small>LIVE SCANNER DIAGNOSTICS</small><b>{marketRows.filter(item=>item.connection==='SUBSCRIBED').length} / {marketRows.length} markets streaming</b><p>{marketRows.length===0?'Waiting for Deriv market discovery response.':marketRows.every(item=>item.connection==='UNAVAILABLE')?'Deriv did not confirm any configured markets for DIGITOVER. Check the latest event below.':marketRows.some(item=>item.connection==='SUBSCRIBED')?'Live ticks received. The bot will request a contract only when the 3–9 entry, market-regime, repetition and risk checks pass.':'Waiting for Deriv to confirm market contracts and start tick streams.'}</p>{marketRows.length>0&&<p>{marketRows.filter(item=>item.historyStatus==='PENDING').length} history requests pending · {marketRows.filter(item=>item.historyStatus==='FAILED'||item.historyStatus==='TIMED_OUT').length} history fallbacks · {marketRows.filter(item=>item.contractSupported).length} markets support Over 2.</p>}{logs[0]&&<p>Latest event: {logs[0].split(' · ').slice(1).join(' · ')}</p>}</div>}
                <div className="seven-trade-grid">
                    <div><small>SELECTED MARKET</small><b>{market}</b></div><div><small>STRATEGY</small><b>{recoveryMode.current?'EVEN / ODD RECOVERY':'DIGIT OVER 2'}</b></div>
                    <div><small>ENTRY DIGIT</small><b>{entryDigit}</b></div><div><small>TRADE OUTCOME</small><b className={outcome.includes('WIN')?'seven-green':outcome.includes('LOSS')?'seven-red':''}>{outcome}</b></div>
                </div>
                <div className="seven-last-pl"><div><small>LAST TRADE P/L</small><b className={lastPL.startsWith('-')&&lastPL!=='---'?'seven-red':'seven-green'}>{lastPL}</b></div><span>{lastPL==='---'?'—':lastPL.startsWith('-')?'LOSS':'WIN'}</span></div>
                <div className="seven-profit-strip"><div><small>TOTAL PROFIT</small><b className={profit>=0?'seven-green':'seven-red'}>{profit>=0?'+':''}{profit.toFixed(2)} {currency}</b></div></div>
                <div className="seven-trade-grid"><div><small>MARKET DIRECTION</small><b>{marketDirection}</b></div><div><small>ENTRY FILTER</small><b>{recoveryMode.current?'RECOVERY: EVEN / ODD':'NORMAL: DIGITS 3–9 ONLY'}</b></div></div>
                {quoteMetrics&&<div className="seven-profit-strip"><div><small>LIVE PROPOSAL · GROSS PAYOUT / NET IF WON / CONSERVATIVE OOS EXPECTED NET</small><b>{quoteMetrics.payout.toFixed(2)} / {quoteMetrics.netProfit.toFixed(2)} / {quoteMetrics.expectedNet.toFixed(4)} {currency}</b></div></div>}
                {strategyStats&&<div className="seven-profit-strip"><div><small>SETTLED STRATEGY · {strategyStats.validated?'OUT-OF-SAMPLE VALIDATED':'EVIDENCE INSUFFICIENT'} · {strategyStats.observations} CONTRACTS</small><b>Win rate {(strategyStats.winRate*100).toFixed(1)}% · Net {strategyStats.netPnl.toFixed(2)} · Return/stake {(strategyStats.netReturnPerStake*100).toFixed(1)}% · Drawdown {strategyStats.maxDrawdown.toFixed(2)}</b></div></div>}
                {stopReason&&<div className="seven-stop-reason"><b>BOT STOP REASON</b><p>{stopReason}</p></div>}
                
            </section>
            <section className="seven-history">
                <div className="seven-section-heading"><div><small>RECENT ACTIVITY</small><h3>Trade results</h3></div><button onClick={()=>setTab(tab==='history'?'bot':'history')}>{tab==='history'?'HIDE HISTORY':'VIEW HISTORY'}</button></div>
                {tab==='history'?(history.filter(h=>h.accountType===accountType).length?history.filter(h=>h.accountType===accountType).map((h,i)=><div className="seven-history-row" key={i}><span>{h.won?'WIN':'LOSS'} · {h.market} · entry {h.digit}</span><b className={h.pnl>=0?'seven-green':'seven-red'}>{h.pnl>=0?'+':''}{h.pnl.toFixed(2)} {currency}</b></div>):<p className="seven-empty">No completed trades yet.</p>):<div className="seven-empty">Trade outcomes will appear here after each contract settles.</div>}
            </section>
            <footer className="seven-footer">SEVEN 7 BOT <span>·</span> SMART SCAN · DISCIPLINED EXECUTION</footer>
        </main>
        <p className="seven-disclaimer">Digit outcomes are random. Historical parity and market patterns do not predict the next tick or guarantee recovery. The bot uses the same stake, pauses normal 3–9 entries after a loss, and stops if its recovery or loss limits are reached. Real trades can lose deposited funds. Stop prevents new purchases; an open contract settles normally.</p>
    </main>;
}
