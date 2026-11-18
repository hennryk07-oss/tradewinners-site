export type TickSample = {digit:number; epoch:number};
export type DurationEstimate = {duration:number; observations:number; wins:number; probability:number};
export function estimateDuration(samples:TickSample[], duration:number):DurationEstimate {
  let observations=0,wins=0;
  for(let i=0;i+duration<samples.length;i++) if(samples[i].digit===1||samples[i].digit===2){observations++;if(samples[i+duration].digit>=3)wins++;}
  return {duration,observations,wins,probability:(wins+1)/(observations+2)};
}
// Rolling historical estimate only; it is not a validated predictive edge.
export function chooseBestDuration(estimates:Record<number,DurationEstimate>,quotes:Record<number,any>,stake:number):{duration:number;probability:number;expectedNet:number}|null {
  const candidates=[1,2].map(duration=>{const e=estimates[duration],q=quotes[duration];if(!e||e.observations<8||!q?.id)return null;const payout=Number(q.payout),cost=Number(q.ask_price);if(!Number.isFinite(payout)||!Number.isFinite(cost)||cost<=0||cost>stake)return null;return {duration,probability:e.probability,expectedNet:e.probability*payout-cost};}).filter((x):x is {duration:number;probability:number;expectedNet:number}=>Boolean(x));
  candidates.sort((a,b)=>b.expectedNet-a.expectedNet);return candidates.length&&candidates[0].expectedNet>0?candidates[0]:null;
}
export function recoveryStake(base:number,consecutiveLosses:number):number{return Number((base*Math.pow(1.5,Math.max(0,Math.min(2,consecutiveLosses)))).toFixed(2));}
