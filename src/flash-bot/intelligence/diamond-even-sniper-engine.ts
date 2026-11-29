import type { TickSample } from '../engine';
export type DiamondParitySniperSnapshot = { samples:number; latestDigit:number|null; latestParity:'EVEN'|'ODD'|null; selectedDigit:number|null; digitRanking:Array<{digit:number;observedRate:number;recentRate:number;recency:number;score:number}>; repetitionRun:number; distributionDrift:number|null; timingReady:boolean; entryEligible:boolean; reason:string };
/** Live-tick parity selector; historical frequencies are diagnostics, never predictions. */
export function runDiamondParitySniperAnalysis(raw:TickSample[]):DiamondParitySniperSnapshot {
 const samples=raw.filter(s=>Number.isFinite(s.quote)&&Number.isFinite(s.epoch)&&Number.isInteger(s.digit)&&s.digit>=0&&s.digit<=9).slice(-1200), latest=samples[samples.length-1], latestDigit=latest?.digit??null, latestParity=latestDigit===null?null:latestDigit%2===0?'EVEN':'ODD', recent=samples.slice(-50), prior=samples.slice(-100,-50);
 const counts=Array(10).fill(0) as number[], recentCounts=Array(10).fill(0) as number[], lastSeen=Array(10).fill(-1) as number[];
 samples.forEach((s,i)=>{counts[s.digit]++;lastSeen[s.digit]=i});recent.forEach(s=>recentCounts[s.digit]++);
 const digitRanking=Array.from({length:10},(_,digit)=>{const observedRate=counts[digit]/(samples.length||1),recentRate=recentCounts[digit]/(recent.length||1),recency=lastSeen[digit]<0?0:1/(1+samples.length-1-lastSeen[digit]);return{digit,observedRate,recentRate,recency,score:observedRate*.45+recentRate*.4+recency*.15}}).sort((a,b)=>b.score-a.score||a.digit-b.digit);
 const freq=(w:TickSample[])=>{const c=Array(10).fill(0) as number[];w.forEach(s=>c[s.digit]++);return c.map(n=>n/(w.length||1))},a=freq(recent),b=freq(prior),distributionDrift=prior.length===50?a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/2:null;
 let repetitionRun=0;if(latestDigit!==null)for(let i=samples.length-1;i>=0&&samples[i].digit===latestDigit;i--)repetitionRun++;
 const age=latest?Date.now()/1000-latest.epoch:Infinity,timingReady=samples.length>=100&&age>=-2&&age<=2&&latestParity!==null,entryEligible=timingReady&&repetitionRun<=3;
 let reason='Warming up live Deriv ticks; 100 valid samples and a fresh tick are required.';
 if(samples.length>=100&&!timingReady)reason='Waiting for a fresh Deriv tick; stale ticks cannot trigger an order.';
 else if(timingReady&&repetitionRun>3)reason='Repetition filter is cooling down an extended same-digit streak.';
 else if(entryEligible)reason='Live final digit '+latestDigit+' selected '+latestParity+'. Fresh quote and capital checks remain mandatory.';
 return{samples:samples.length,latestDigit,latestParity,selectedDigit:latestDigit,digitRanking,repetitionRun,distributionDrift,timingReady,entryEligible,reason};
}